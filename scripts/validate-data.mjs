/**
 * Validation agent for pending victim entries.
 *
 * Two-phase validation:
 *   1. Structural — required fields, format, deduplication
 *   2. AI — Claude Haiku reviews entries for plausibility
 *
 * Reads logs/pending-entries.json, validates, writes accepted entries
 * to the appropriate victim JSON files, and logs an audit trail.
 *
 * Usage:
 *   ANTHROPIC_API_KEY=sk-... node scripts/validate-data.mjs
 *   ANTHROPIC_API_KEY=sk-... node scripts/validate-data.mjs --dry-run
 *   node scripts/validate-data.mjs --structural-only   # skip AI validation
 *
 * Environment variables:
 *   ANTHROPIC_API_KEY  — required (unless --structural-only)
 *   UPDATE_MODEL       — model to use (default: claude-haiku-4-5-20251001)
 */

import Anthropic from "@anthropic-ai/sdk";
import { readFileSync, writeFileSync, mkdirSync, existsSync, unlinkSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const DATA_DIR = join(ROOT, "src", "data", "victims");
const LOG_DIR = join(ROOT, "logs");
const PENDING_FILE = join(LOG_DIR, "pending-entries.json");

const MODEL = process.env.UPDATE_MODEL || "claude-haiku-4-5-20251001";
const DRY_RUN = process.argv.includes("--dry-run");
const STRUCTURAL_ONLY = process.argv.includes("--structural-only");
const AI_BATCH_SIZE = 50;

function readJSON(path) {
  return JSON.parse(readFileSync(path, "utf-8"));
}
function writeJSON(path, data) {
  writeFileSync(path, JSON.stringify(data, null, 2) + "\n", "utf-8");
}
function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(line);
  if (!existsSync(LOG_DIR)) mkdirSync(LOG_DIR, { recursive: true });
  writeFileSync(
    join(LOG_DIR, `validate-${new Date().toISOString().slice(0, 10)}.log`),
    line + "\n",
    { flag: "a" }
  );
}

// Valid conflict slugs and their date ranges
const CONFLICT_META = {
  gaza: { prefix: "gz", startDate: "2023-10-07", nationalities: ["Palestinian", "Israeli", "Various", "Unknown"] },
  "russia-ukraine": { prefix: "ru", startDate: "2022-02-24", nationalities: ["Ukrainian", "Russian", "Various", "Unknown"] },
  iran: { prefix: "ir", startDate: "2024-04-01", nationalities: ["Iranian", "Israeli", "Various", "Unknown"] },
};

/**
 * Phase 1: Structural validation
 */
function structuralValidation(entries, existingByConflict) {
  const accepted = [];
  const rejected = [];
  const seenNames = new Set();

  for (const entry of entries) {
    const errors = [];

    // Required fields
    if (!entry.name || typeof entry.name !== "string" || entry.name.trim().length < 2) {
      errors.push("missing or invalid name");
    }
    if (!entry.conflict || !CONFLICT_META[entry.conflict]) {
      errors.push(`invalid conflict: ${entry.conflict}`);
    }
    if (!entry.source || !entry.source.startsWith("http")) {
      errors.push("missing or invalid source URL");
    }
    if (!entry.id || typeof entry.id !== "string") {
      errors.push("missing id");
    }
    if (!["civilian", "military"].includes(entry.identity)) {
      errors.push(`invalid identity: ${entry.identity}`);
    }
    if (entry.gender && !["male", "female", "other"].includes(entry.gender)) {
      errors.push(`invalid gender: ${entry.gender}`);
    }

    // Date format check
    if (entry.dateOfDeath && !/^\d{4}-\d{2}-\d{2}$/.test(entry.dateOfDeath)) {
      errors.push(`invalid date format: ${entry.dateOfDeath}`);
    }

    // Date range check
    if (entry.dateOfDeath && entry.conflict && CONFLICT_META[entry.conflict]) {
      const meta = CONFLICT_META[entry.conflict];
      if (entry.dateOfDeath < meta.startDate) {
        errors.push(`date ${entry.dateOfDeath} is before conflict start ${meta.startDate}`);
      }
    }

    // Deduplicate within batch
    const nameLower = (entry.name || "").toLowerCase().trim();
    if (seenNames.has(nameLower)) {
      errors.push("duplicate within pending batch");
    }

    // Deduplicate against existing data
    if (entry.conflict && CONFLICT_META[entry.conflict]) {
      const existing = existingByConflict[entry.conflict] || [];
      const isDup = existing.some(
        (v) =>
          v.name.toLowerCase().trim() === nameLower ||
          (v.nameOriginal && entry.nameOriginal && v.nameOriginal === entry.nameOriginal)
      );
      if (isDup) {
        errors.push("duplicate of existing record");
      }
    }

    if (errors.length > 0) {
      rejected.push({ entry, phase: "structural", reasons: errors });
      log(`  REJECT (structural): ${entry.name || "unknown"} — ${errors.join("; ")}`);
    } else {
      accepted.push(entry);
      seenNames.add(nameLower);
    }
  }

  return { accepted, rejected };
}

/**
 * Phase 2: AI validation with Claude
 */
async function aiValidation(client, entries) {
  const accepted = [];
  const rejected = [];

  // Process in batches
  for (let i = 0; i < entries.length; i += AI_BATCH_SIZE) {
    const batch = entries.slice(i, i + AI_BATCH_SIZE);
    log(`  AI validation batch ${Math.floor(i / AI_BATCH_SIZE) + 1}: ${batch.length} entries`);

    const prompt = `You are a data quality reviewer for a war victims memorial database. Review each entry below and determine if it should be ACCEPTED or REJECTED.

## Validation criteria
For each entry, check:
1. **Name plausibility**: Is the name realistic for the stated nationality? (e.g., Arabic names for Palestinian, Ukrainian/Russian names for Ukraine conflict, Persian names for Iranian)
2. **Date validity**: Is the date within the conflict period and not in the future?
3. **Source credibility**: Is the source URL from a credible news outlet or human rights organization?
4. **Location match**: Does the location make sense for the stated conflict?
5. **Internal consistency**: Do nationality, conflict, and location align?

## Entries to review
${JSON.stringify(batch, null, 2)}

## Output format
Return a JSON array with one object per entry:
\`\`\`json
[
  { "name": "Entry Name", "verdict": "ACCEPT", "reason": "All fields consistent and plausible" },
  { "name": "Entry Name", "verdict": "REJECT", "reason": "Name does not match stated nationality" }
]
\`\`\`

Return ONLY the JSON array, no other text. Every entry must have a verdict.`;

    try {
      const response = await client.messages.create({
        model: MODEL,
        max_tokens: 4096,
        messages: [{ role: "user", content: prompt }],
      });

      const text = response.content
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("\n");

      const jsonMatch = text.match(/\[[\s\S]*\]/);
      if (!jsonMatch) {
        log(`  WARNING: No JSON in AI response, accepting batch by default`);
        accepted.push(...batch);
        continue;
      }

      const verdicts = JSON.parse(jsonMatch[0]);
      if (!Array.isArray(verdicts)) {
        log(`  WARNING: Invalid AI response format, accepting batch by default`);
        accepted.push(...batch);
        continue;
      }

      // Map verdicts to entries
      for (const entry of batch) {
        const verdict = verdicts.find(
          (v) => v.name && v.name.toLowerCase() === entry.name.toLowerCase()
        );
        if (!verdict || verdict.verdict === "ACCEPT") {
          accepted.push(entry);
        } else {
          rejected.push({
            entry,
            phase: "ai",
            reasons: [verdict.reason || "Rejected by AI reviewer"],
          });
          log(`  REJECT (AI): ${entry.name} — ${verdict.reason || "no reason given"}`);
        }
      }
    } catch (err) {
      log(`  WARNING: AI validation failed (${err.message}), accepting batch by structural validation only`);
      accepted.push(...batch);
    }
  }

  return { accepted, rejected };
}

/**
 * Reassign sequential IDs to avoid gaps/conflicts
 */
function reassignIds(entries, existingByConflict) {
  for (const entry of entries) {
    const meta = CONFLICT_META[entry.conflict];
    if (!meta) continue;
    const existing = existingByConflict[entry.conflict] || [];
    const maxNum = existing.reduce((max, v) => {
      const m = v.id.match(/-(\d+)$/);
      return m ? Math.max(max, parseInt(m[1])) : max;
    }, 0);
    entry.id = `${meta.prefix}-${String(maxNum + 1).padStart(3, "0")}`;
    // Add to existing so next entry gets the right ID
    existingByConflict[entry.conflict] = [...(existingByConflict[entry.conflict] || []), entry];
  }
}

async function main() {
  log("=== Validation Agent Started ===");
  if (DRY_RUN) log("DRY RUN MODE");
  if (STRUCTURAL_ONLY) log("STRUCTURAL ONLY — skipping AI validation");

  // Check for pending entries
  if (!existsSync(PENDING_FILE)) {
    log("No pending entries found. Nothing to validate.");
    return;
  }

  const pending = readJSON(PENDING_FILE);
  if (!Array.isArray(pending) || pending.length === 0) {
    log("Pending file is empty. Nothing to validate.");
    return;
  }

  log(`Loaded ${pending.length} pending entries`);

  // Load existing data for dedup
  const existingByConflict = {};
  for (const [slug] of Object.entries(CONFLICT_META)) {
    const filePath = join(DATA_DIR, `${slug}.json`);
    existingByConflict[slug] = existsSync(filePath) ? readJSON(filePath) : [];
  }

  // Phase 1: Structural validation
  log("--- Phase 1: Structural validation ---");
  const phase1 = structuralValidation(pending, existingByConflict);
  log(`Structural: ${phase1.accepted.length} accepted, ${phase1.rejected.length} rejected`);

  // Phase 2: AI validation
  let finalAccepted;
  let aiRejected = [];

  if (STRUCTURAL_ONLY || phase1.accepted.length === 0) {
    finalAccepted = phase1.accepted;
  } else {
    if (!process.env.ANTHROPIC_API_KEY) {
      log("WARNING: ANTHROPIC_API_KEY not set — falling back to structural-only validation");
      finalAccepted = phase1.accepted;
    } else {
      log("--- Phase 2: AI validation ---");
      const client = new Anthropic();
      const phase2 = await aiValidation(client, phase1.accepted);
      finalAccepted = phase2.accepted;
      aiRejected = phase2.rejected;
      log(`AI: ${phase2.accepted.length} accepted, ${phase2.rejected.length} rejected`);
    }
  }

  if (finalAccepted.length === 0) {
    log("No entries passed validation. Clearing pending file.");
    if (!DRY_RUN) writeJSON(PENDING_FILE, []);
    return;
  }

  // Reassign IDs to avoid conflicts
  // Make a copy of existing data for ID assignment
  const existingCopy = {};
  for (const [slug, data] of Object.entries(existingByConflict)) {
    existingCopy[slug] = [...data];
  }
  reassignIds(finalAccepted, existingCopy);

  // Write accepted entries to victim JSON files
  const summary = {};
  if (DRY_RUN) {
    log("DRY RUN: Would write the following entries:");
    for (const entry of finalAccepted) {
      log(`  + ${entry.id}: ${entry.name} → ${entry.conflict}`);
    }
  } else {
    // Group by conflict
    const grouped = {};
    for (const entry of finalAccepted) {
      if (!grouped[entry.conflict]) grouped[entry.conflict] = [];
      grouped[entry.conflict].push(entry);
    }

    for (const [conflict, newEntries] of Object.entries(grouped)) {
      const filePath = join(DATA_DIR, `${conflict}.json`);
      const existing = readJSON(filePath);

      // Backup
      const backupDir = join(LOG_DIR, "backups");
      if (!existsSync(backupDir)) mkdirSync(backupDir, { recursive: true });
      writeFileSync(
        join(backupDir, `${conflict}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`),
        readFileSync(filePath)
      );

      const updated = [...existing, ...newEntries];
      writeJSON(filePath, updated);
      log(`WRITTEN: ${conflict} — ${existing.length} → ${updated.length} (+${newEntries.length})`);
      summary[conflict] = { added: newEntries.length, total: updated.length };
    }

    // Clear pending file
    writeJSON(PENDING_FILE, []);
    log("Cleared pending-entries.json");
  }

  // Write audit log
  const allRejected = [...phase1.rejected, ...aiRejected];
  const auditLog = {
    timestamp: new Date().toISOString(),
    input: pending.length,
    structuralPass: phase1.accepted.length,
    structuralReject: phase1.rejected.length,
    aiPass: finalAccepted.length,
    aiReject: aiRejected.length,
    totalAccepted: finalAccepted.length,
    totalRejected: allRejected.length,
    rejections: allRejected.map((r) => ({
      name: r.entry.name,
      conflict: r.entry.conflict,
      phase: r.phase,
      reasons: r.reasons,
    })),
    summary,
  };

  const auditPath = join(LOG_DIR, `validation-audit-${new Date().toISOString().slice(0, 10)}.json`);
  writeJSON(auditPath, auditLog);
  log(`Audit log written to ${auditPath}`);

  // Final summary
  log("=== VALIDATION SUMMARY ===");
  log(`  Input: ${pending.length} pending entries`);
  log(`  Structural pass: ${phase1.accepted.length}`);
  log(`  AI pass: ${finalAccepted.length}`);
  log(`  Total accepted: ${finalAccepted.length}`);
  log(`  Total rejected: ${allRejected.length}`);
  log("=== Validation complete ===");
}

main().catch((err) => {
  log(`FATAL: ${err.message}`);
  console.error(err);
  process.exit(1);
});
