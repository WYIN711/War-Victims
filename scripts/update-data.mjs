/**
 * Automated data update script using Claude API.
 *
 * Responsibilities:
 *   1. Read existing victim JSON data
 *   2. Ask Claude to research recent conflict casualties with web search
 *   3. Validate & deduplicate against existing records
 *   4. Append new entries and write back to JSON files
 *   5. Log every change to an audit trail
 *
 * Usage:
 *   ANTHROPIC_API_KEY=sk-... node scripts/update-data.mjs
 *   ANTHROPIC_API_KEY=sk-... node scripts/update-data.mjs --conflict=gaza
 *   ANTHROPIC_API_KEY=sk-... node scripts/update-data.mjs --dry-run
 *   ANTHROPIC_API_KEY=sk-... node scripts/update-data.mjs --output-pending
 *   ANTHROPIC_API_KEY=sk-... node scripts/update-data.mjs --skip-gaza
 *
 * Environment variables:
 *   ANTHROPIC_API_KEY  — required
 *   UPDATE_MODEL       — model to use (default: claude-haiku-4-5-20251001)
 */

import Anthropic from "@anthropic-ai/sdk";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const DATA_DIR = join(ROOT, "src", "data", "victims");
const LOG_DIR = join(ROOT, "logs");
const CONFLICTS_FILE = join(ROOT, "src", "data", "conflicts.json");

// --- Config ---
const MODEL = process.env.UPDATE_MODEL || "claude-haiku-4-5-20251001";
const DRY_RUN = process.argv.includes("--dry-run");
const OUTPUT_PENDING = process.argv.includes("--output-pending");
const SKIP_GAZA = process.argv.includes("--skip-gaza");
const SINGLE_CONFLICT = process.argv
  .find((a) => a.startsWith("--conflict="))
  ?.split("=")[1];
const PENDING_FILE = join(LOG_DIR, "pending-entries.json");

// Credible news domains for web search
// NOTE: This list MUST cover sources from ALL sides of each conflict.
// See docs/DATA-SOURCES.md for lessons learned about domain bias.
const ALLOWED_DOMAINS = [
  // International / wire services
  "reuters.com", "bbc.com", "aljazeera.com", "apnews.com", "theguardian.com",
  // Human rights & international organizations
  "ohchr.org", "hrw.org", "amnesty.org", "icrc.org", "cpj.org", "msf.org", "who.int",
  // Israel / Palestine
  "timesofisrael.com", "jpost.com", "ynetnews.com", "middleeasteye.net",
  // Ukraine
  "kyivindependent.com",
  // Russian independent media (critical for Russian casualty coverage)
  "mediazona.io", "en.zona.media", "istories.media", "meduza.io",
  // Iran
  "irna.ir", "presstv.ir",
  // Turkey (regional coverage)
  "aa.com.tr",
  // US military
  "defense.gov",
];

// --- Helpers ---
function readJSON(path) {
  return JSON.parse(readFileSync(path, "utf-8"));
}

function writeJSON(path, data) {
  writeFileSync(path, JSON.stringify(data, null, 2) + "\n", "utf-8");
}

function getTimestamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(line);
  if (!existsSync(LOG_DIR)) mkdirSync(LOG_DIR, { recursive: true });
  const logFile = join(LOG_DIR, `update-${getTimestamp().slice(0, 10)}.log`);
  writeFileSync(logFile, line + "\n", { flag: "a" });
}

// --- Build prompt ---
function buildResearchPrompt(conflictSlug, conflictMeta, existingVictims) {
  const maxId = existingVictims.reduce((max, v) => {
    const m = v.id.match(/-(\d+)$/);
    return m ? Math.max(max, parseInt(m[1])) : max;
  }, 0);
  const prefix = conflictSlug === "russia-ukraine" ? "ru" : conflictSlug === "gaza" ? "gz" : "ir";

  // Send only count + most recent 50 names to keep prompt small
  const recentNames = existingVictims
    .slice(-50)
    .map((v) => v.name)
    .join(", ");

  // Build side-specific guidance based on conflict
  let sideGuidance = "";
  if (conflictSlug === "russia-ukraine") {
    sideGuidance = `
CRITICAL — Our database has a severe imbalance: almost all entries are Ukrainian.
You MUST prioritize searching for these underrepresented groups:
- **Russian military casualties**: Search Mediazona (mediazona.io, en.zona.media), iStories (istories.media), Meduza. These track verified Russian soldier deaths by name.
- **Russian civilian casualties**: Search OHCHR reports for Russian civilian deaths from cross-border strikes (Belgorod, Kursk oblasts).
- **Ukrainian civilian casualties**: We have far fewer civilians than OHCHR reports. Search for named civilians from specific attacks.
- **Foreign volunteers/fighters**: International legion members, Western volunteers killed.
Do NOT add more Ukrainian military from ualosses.org — we already scrape that source.`;
  } else if (conflictSlug === "gaza") {
    sideGuidance = `
CRITICAL — Our database is almost entirely Palestinian civilians (from TechForPalestine).
You MUST prioritize searching for these underrepresented groups:
- **Israeli October 7 victims**: Named civilians and soldiers killed on October 7, 2023. Search Times of Israel, Ynet, October7th.org memorial.
- **IDF soldiers killed in Gaza operations**: IDF publishes names of fallen soldiers.
- **Foreign workers killed on October 7**: Thai, Nepalese, Filipino nationals.
- **Journalists and aid workers**: From both sides.
Do NOT add more Palestinian names from TFP — we already scrape that source.`;
  } else if (conflictSlug === "iran") {
    sideGuidance = `
CRITICAL — Our database is mostly Iranian civilians (especially Minab school attack).
You MUST prioritize searching for these underrepresented groups:
- **Israeli military (IDF) casualties**: From Iranian missile strikes on Israel. Search IDF announcements, Times of Israel, Jerusalem Post.
- **US military casualties**: From US-Israel joint operations. Search defense.gov, AP, Reuters.
- **IRGC/Iranian military casualties**: From Israeli/US strikes. Search IRNA, Press TV.
- **Israeli civilians**: From Iranian attacks on Israeli cities.`;
  }

  return `You are a meticulous conflict researcher compiling a memorial database. Your task is to find NEWLY DOCUMENTED, NAMED victims of the ${conflictMeta.name} who are NOT already in our database.

## Existing database
Total records: ${existingVictims.length}
Most recent 50 names (do NOT repeat these or any earlier entries): ${recentNames}
${sideGuidance}

## Your task
Use web search to find recently reported, NAMED victims from credible sources. Search sources from ALL sides of this conflict — not just Western media.

Focus on:
- Named individuals with verifiable details
- Recent events not yet in our database
- Civilians, journalists, medical workers, aid workers, children
- Military personnel from ALL sides (we are a neutral memorial)
- Victims from underrepresented groups listed above

## Output format
Return a JSON array of new victim records. Each record MUST follow this exact schema:
\`\`\`json
{
  "id": "${prefix}-${String(maxId + 1).padStart(3, "0")}",
  "name": "Full Name in English",
  "nameOriginal": "Name in original script or null",
  "nationality": "Nationality",
  "identity": "civilian" or "military",
  "age": number or null,
  "gender": "male" or "female",
  "dateOfDeath": "YYYY-MM-DD",
  "location": "City/Location — brief context of incident",
  "photo": null,
  "source": "https://credible-source-url",
  "conflict": "${conflictSlug}"
}
\`\`\`

Rules:
- IDs must be sequential starting from ${prefix}-${String(maxId + 1).padStart(3, "0")}
- Do NOT include anyone already in the existing names list
- Every entry MUST have a verifiable source URL
- Prefer specific source URLs (article links) over generic domain URLs
- If unsure about a detail, use null rather than guessing
- Return an empty array [] if you find no new verified victims
- Return ONLY the JSON array, no other text

Return between 0 and 20 new entries.`;
}

// --- Validation ---
function validateEntry(entry, existingVictims) {
  const errors = [];

  if (!entry.id || typeof entry.id !== "string") errors.push("missing/invalid id");
  if (!entry.name || typeof entry.name !== "string") errors.push("missing name");
  if (!entry.nationality) errors.push("missing nationality");
  if (!["civilian", "military"].includes(entry.identity)) errors.push("invalid identity");
  if (!["male", "female"].includes(entry.gender)) errors.push("invalid gender");
  if (!entry.dateOfDeath || !/^\d{4}-\d{2}-\d{2}$/.test(entry.dateOfDeath))
    errors.push("invalid dateOfDeath");
  if (!entry.location) errors.push("missing location");
  if (!entry.source || !entry.source.startsWith("http")) errors.push("missing/invalid source");
  if (!entry.conflict) errors.push("missing conflict");

  // Duplicate check
  const isDup = existingVictims.some(
    (v) =>
      v.name.toLowerCase() === entry.name?.toLowerCase() ||
      (v.nameOriginal && entry.nameOriginal && v.nameOriginal === entry.nameOriginal)
  );
  if (isDup) errors.push("duplicate of existing record");

  return errors;
}

// --- Main update flow ---
async function updateConflict(client, conflictSlug, conflictMeta) {
  const filePath = join(DATA_DIR, `${conflictSlug}.json`);
  if (!existsSync(filePath)) {
    log(`SKIP: No data file for ${conflictSlug}`);
    return { added: 0, skipped: 0 };
  }

  const existing = readJSON(filePath);
  log(`Processing ${conflictSlug}: ${existing.length} existing records`);

  const prompt = buildResearchPrompt(conflictSlug, conflictMeta, existing);

  let response;
  try {
    response = await client.messages.create({
      model: MODEL,
      max_tokens: 8192,
      tools: [{
        type: "web_search_20250305",
        name: "web_search",
        max_uses: 5,
        allowed_domains: ALLOWED_DOMAINS,
      }],
      messages: [{ role: "user", content: prompt }],
    });
  } catch (err) {
    log(`ERROR: API call failed for ${conflictSlug}: ${err.message}`);
    return { added: 0, skipped: 0, error: err.message };
  }

  // Extract text from response (may contain web_search_tool_result blocks)
  const text = response.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("\n");

  // Extract JSON array from response
  let newEntries;
  try {
    const jsonMatch = text.match(/\[[\s\S]*\]/);
    if (!jsonMatch) {
      log(`No JSON array found in response for ${conflictSlug}`);
      return { added: 0, skipped: 0 };
    }
    newEntries = JSON.parse(jsonMatch[0]);
  } catch (err) {
    log(`ERROR: Failed to parse JSON for ${conflictSlug}: ${err.message}`);
    return { added: 0, skipped: 0, error: "JSON parse failed" };
  }

  if (!Array.isArray(newEntries) || newEntries.length === 0) {
    log(`No new entries found for ${conflictSlug}`);
    return { added: 0, skipped: 0 };
  }

  // Validate each entry
  const validated = [];
  let skipped = 0;

  for (const entry of newEntries) {
    const errors = validateEntry(entry, existing);
    if (errors.length > 0) {
      log(`  SKIP: ${entry.name || "unknown"} — ${errors.join(", ")}`);
      skipped++;
    } else {
      validated.push(entry);
    }
  }

  if (validated.length === 0) {
    log(`All ${newEntries.length} entries failed validation for ${conflictSlug}`);
    return { added: 0, skipped };
  }

  if (DRY_RUN) {
    log(`DRY RUN: Would add ${validated.length} entries to ${conflictSlug}`);
    for (const v of validated) {
      log(`  + ${v.id}: ${v.name} (${v.nationality}, ${v.dateOfDeath})`);
    }
  } else if (OUTPUT_PENDING) {
    // Append to pending file for later validation
    const existingPending = existsSync(PENDING_FILE) ? readJSON(PENDING_FILE) : [];
    const merged = [...existingPending, ...validated];
    writeJSON(PENDING_FILE, merged);
    log(`PENDING: Added ${validated.length} entries from ${conflictSlug} to pending (total: ${merged.length})`);
    for (const v of validated) {
      log(`  + ${v.id}: ${v.name} (${v.nationality}, ${v.dateOfDeath})`);
    }
  } else {
    // Write directly to victim JSON
    const updated = [...existing, ...validated];
    // Backup existing file
    const backupDir = join(LOG_DIR, "backups");
    if (!existsSync(backupDir)) mkdirSync(backupDir, { recursive: true });
    writeFileSync(
      join(backupDir, `${conflictSlug}-${getTimestamp()}.json`),
      readFileSync(filePath)
    );

    writeJSON(filePath, updated);
    log(`UPDATED: Added ${validated.length} entries to ${conflictSlug} (total: ${updated.length})`);
    for (const v of validated) {
      log(`  + ${v.id}: ${v.name} (${v.nationality}, ${v.dateOfDeath})`);
    }
  }

  return { added: validated.length, skipped };
}

// --- Entry point ---
async function main() {
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error("ERROR: ANTHROPIC_API_KEY environment variable is required");
    process.exit(1);
  }

  log("=== Data update started ===");
  log(`Model: ${MODEL}`);
  if (DRY_RUN) log("Running in DRY RUN mode — no files will be modified");
  if (OUTPUT_PENDING) log("OUTPUT PENDING MODE — writing to pending-entries.json");
  if (SKIP_GAZA) log("Skipping Gaza (covered by structured scraping)");

  const client = new Anthropic();
  const conflicts = readJSON(CONFLICTS_FILE);

  let targetConflicts = SINGLE_CONFLICT
    ? conflicts.filter((c) => c.slug === SINGLE_CONFLICT)
    : conflicts;

  if (SKIP_GAZA) {
    targetConflicts = targetConflicts.filter((c) => c.slug !== "gaza");
  }

  if (targetConflicts.length === 0) {
    log(`ERROR: No conflict found matching "${SINGLE_CONFLICT}"`);
    process.exit(1);
  }

  const results = {};
  for (const conflict of targetConflicts) {
    results[conflict.slug] = await updateConflict(client, conflict.slug, conflict);
  }

  log("=== Summary ===");
  let totalAdded = 0;
  let totalSkipped = 0;
  for (const [slug, result] of Object.entries(results)) {
    log(`  ${slug}: +${result.added} added, ${result.skipped} skipped${result.error ? ` (error: ${result.error})` : ""}`);
    totalAdded += result.added;
    totalSkipped += result.skipped;
  }
  log(`Total: +${totalAdded} added, ${totalSkipped} skipped`);
  log("=== Data update complete ===");
}

main().catch((err) => {
  log(`FATAL: ${err.message}`);
  process.exit(1);
});
