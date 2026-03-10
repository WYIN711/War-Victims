/**
 * Event-based research script for Iran conflict victims.
 *
 * Since no structured database exists for Iran-Israel conflict casualties,
 * this script uses Claude API with web search to systematically research
 * victims event by event.
 *
 * Usage:
 *   ANTHROPIC_API_KEY=sk-... node scripts/research-iran.mjs
 *   ANTHROPIC_API_KEY=sk-... node scripts/research-iran.mjs --dry-run
 *   ANTHROPIC_API_KEY=sk-... node scripts/research-iran.mjs --event=minab
 *   ANTHROPIC_API_KEY=sk-... node scripts/research-iran.mjs --output-pending
 *   ANTHROPIC_API_KEY=sk-... node scripts/research-iran.mjs --recent-only
 *
 * Environment variables:
 *   ANTHROPIC_API_KEY — required
 */

import Anthropic from "@anthropic-ai/sdk";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const DATA_DIR = join(ROOT, "src", "data", "victims");
const LOG_DIR = join(ROOT, "logs");
const IRAN_FILE = join(DATA_DIR, "iran.json");

const DRY_RUN = process.argv.includes("--dry-run");
const OUTPUT_PENDING = process.argv.includes("--output-pending");
const RECENT_ONLY = process.argv.includes("--recent-only");
const SINGLE_EVENT = process.argv
  .find((a) => a.startsWith("--event="))
  ?.split("=")[1];
const MODEL = process.env.UPDATE_MODEL || "claude-haiku-4-5-20251001";
const PENDING_FILE = join(LOG_DIR, "pending-entries.json");

// Credible domains for web search
// NOTE: Must cover Israeli, Iranian, AND US military sources.
// See docs/DATA-SOURCES.md for lessons learned.
const ALLOWED_DOMAINS = [
  // International / wire services
  "reuters.com", "bbc.com", "aljazeera.com", "apnews.com", "theguardian.com",
  // Human rights & international organizations
  "ohchr.org", "hrw.org", "amnesty.org", "icrc.org",
  // Israel (IDF casualty announcements, news)
  "timesofisrael.com", "jpost.com", "ynetnews.com",
  // Iran (IRGC / martyrs info)
  "irna.ir", "presstv.ir",
  // Regional
  "middleeasteye.net", "aa.com.tr",
  // US military (DoD casualty announcements)
  "defense.gov",
];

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
    join(LOG_DIR, `research-iran-${new Date().toISOString().slice(0, 10)}.log`),
    line + "\n",
    { flag: "a" }
  );
}

// Define all known events in the Iran-Israel conflict
const EVENTS = [
  {
    id: "damascus",
    name: "Israeli Strike on Iranian Consulate, Damascus",
    date: "2024-04-01",
    prompt: `Search for ALL named casualties of the Israeli airstrike on the Iranian consulate in Damascus, Syria on April 1, 2024.
Known: 7 IRGC members killed including Mohammad Reza Zahedi and Mohammad Hadi Hajriahimi.
Find: All 7 named IRGC officers, plus any Syrian civilian casualties. Search Times of Israel, Reuters, AP, Al Jazeera.`,
  },
  {
    id: "true-promise-1",
    name: "Iran's Operation True Promise I",
    date: "2024-04-13",
    prompt: `Search for any named casualties from Iran's Operation True Promise I (drone and missile attack on Israel) on April 13-14, 2024.
One reported casualty: a Bedouin girl in the Negev. Find her name and details.
Search Israeli news sources: Times of Israel, Ynet, Haaretz.`,
  },
  {
    id: "isfahan",
    name: "Israeli Strike on Isfahan",
    date: "2024-10-26",
    prompt: `Search for named casualties from Israel's retaliatory strikes on Iran on October 26, 2024.
Strikes targeted military sites near Isfahan, Ilam, and Khuzestan.
Iran reported some military casualties. Search Iranian media (IRNA, Press TV, Tasnim), Reuters, AP.`,
  },
  {
    id: "twelve-day-war-israeli",
    name: "Twelve-Day War: Israeli Casualties",
    date: "2026-02-20",
    prompt: `Search for ALL named Israeli civilian and military casualties from the Israel-Iran "Twelve-Day War" (approximately February 20 - March 3, 2026).
Iranian missiles struck multiple Israeli cities including Tel Aviv, Haifa, Beersheba, Bat Yam, Ashkelon, Netanya.
Search for:
- Named civilians killed in each city
- Named IDF soldiers killed
- Named foreign nationals killed (e.g. the Ukrainian family in Bat Yam)
- Named hospital and emergency workers killed
- Named children killed
Search: Times of Israel, Jerusalem Post, Haaretz, Ynet, Reuters, AP, BBC.
Provide as many names as possible with ages, locations, and dates.`,
  },
  {
    id: "twelve-day-war-iranian",
    name: "Twelve-Day War: Iranian Casualties",
    date: "2026-02-20",
    prompt: `Search for ALL named Iranian civilian and military casualties from the Israel-Iran "Twelve-Day War" (approximately February 20 - March 3, 2026).
Israeli/US strikes hit Tehran suburbs, Isfahan, Shiraz, Bandar Abbas, Bushehr, Tabriz and other locations.
Search for:
- Named civilian casualties in each city
- Named IRGC officers and military personnel killed
- Named infrastructure/factory workers killed
- Named medical workers killed while responding
Search: Al Jazeera, Press TV, IRNA, Tasnim, Middle East Eye, Reuters, AP.
Provide as many names as possible.`,
  },
  {
    id: "minab",
    name: "Minab School Attack",
    date: "2026-03-02",
    prompt: `Search for ALL named victims of the school attack in Minab (Bandar Abbas area), Iran on March 2, 2026.
Approximately 165 people were killed, mostly schoolgirls ages 5-16 and some teachers/staff.
Middle East Eye identified 61 victims. Anadolu Agency, IRNA, and other sources may have more names.
Search for:
- All named children killed (we already have 16 from Middle East Eye)
- Named teachers and school staff killed
- Named parents or visitors killed
- Any memorial pages or social media compilations of victim names
Search: Middle East Eye, Anadolu Agency, IRNA, Al Jazeera, BBC Persian, social media compilations.
Find as many names as possible beyond these already known: Hana Dehqani, Zahra Bahrami, Mahdis Nazari, Athena Chamani-nezhad, Fatemeh Dorazehi, Nadia Shahmiri, Fatemeh Rahdar, Sara Shayesteh, Liana Mohammadi, Reza Habashian, Arya Bahadori, Ahmad Soltani, Benyamin Jangjou, Mahna Zarei, Asna Raisi, Ehsan Saleminia.`,
  },
  {
    id: "ongoing-strikes",
    name: "Ongoing US-Israel Strikes on Iran (March 2026)",
    date: "2026-03-05",
    prompt: `Search for named civilian and military casualties from ongoing US and Israeli strikes on Iran in March 2026 (after the Twelve-Day War ceasefire).
Include strikes on military installations near civilian areas, any reported civilian casualties from collateral damage.
Search: Al Jazeera, Middle East Eye, IRNA, Reuters, AP, BBC.`,
  },
  {
    id: "protests",
    name: "Protest-Related Deaths in Iran",
    date: "2026-03-01",
    prompt: `Search for named individuals killed during anti-war or political protests in Iran during the 2024-2026 period related to the Iran-Israel conflict.
Include those killed by security forces during demonstrations.
Search: Amnesty International, Human Rights Watch, HRANA (Human Rights Activists News Agency), Iran Wire, BBC Persian.`,
  },
];

async function researchEvent(client, event, existing) {
  log(`--- Researching: ${event.name} (${event.date}) ---`);

  const existingNames = existing.map((v) => v.name).join(", ");
  const maxId = existing.reduce((max, v) => {
    const m = v.id.match(/^ir-(\d+)$/);
    return m ? Math.max(max, parseInt(m[1])) : max;
  }, 0);

  const fullPrompt = `${event.prompt}

## IMPORTANT CONTEXT
Our database already has these names for the Iran conflict — DO NOT repeat them:
${existingNames}

## Output Format
Return a JSON array of new victim records. Each must follow this schema:
\`\`\`json
{
  "id": "ir-NNN",
  "name": "Full Name in English",
  "nameOriginal": "Name in original script or null",
  "nationality": "Iranian" or "Israeli" or other,
  "identity": "civilian" or "military",
  "age": number or null,
  "gender": "male" or "female",
  "dateOfDeath": "YYYY-MM-DD",
  "location": "City — brief description",
  "photo": null,
  "source": "https://credible-source-url",
  "conflict": "iran"
}
\`\`\`

IDs should be sequential starting from ir-${String(maxId + 1).padStart(3, "0")}.
Every entry MUST have a verifiable source URL from a credible source.
If you cannot find new verified victims, return an empty array [].
Return ONLY the JSON array, no other text.`;

  try {
    const response = await client.messages.create({
      model: MODEL,
      max_tokens: 16384,
      tools: [{
        type: "web_search_20250305",
        name: "web_search",
        max_uses: 5,
        allowed_domains: ALLOWED_DOMAINS,
      }],
      messages: [{ role: "user", content: fullPrompt }],
    });

    // Extract text from response (may contain web_search_tool_result blocks)
    const text = response.content
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join("\n");
    const jsonMatch = text.match(/\[[\s\S]*\]/);
    if (!jsonMatch) {
      log(`  No JSON found in response`);
      return [];
    }

    const entries = JSON.parse(jsonMatch[0]);
    if (!Array.isArray(entries)) return [];

    // Validate
    const valid = [];
    for (const e of entries) {
      if (!e.name || !e.conflict || !e.source) {
        log(`  SKIP invalid: ${e.name || "unknown"}`);
        continue;
      }
      const isDup = existing.some(
        (v) => v.name.toLowerCase() === e.name.toLowerCase()
      );
      if (isDup) {
        log(`  SKIP duplicate: ${e.name}`);
        continue;
      }
      valid.push(e);
    }

    log(`  Found ${valid.length} new entries for ${event.name}`);
    return valid;
  } catch (err) {
    log(`  ERROR: ${err.message}`);
    return [];
  }
}

async function main() {
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error("ERROR: ANTHROPIC_API_KEY environment variable is required");
    process.exit(1);
  }

  log("=== Iran Conflict Research Started ===");
  log(`Model: ${MODEL}`);
  if (DRY_RUN) log("DRY RUN MODE");
  if (OUTPUT_PENDING) log("OUTPUT PENDING MODE — writing to pending-entries.json");
  if (RECENT_ONLY) log("RECENT ONLY — filtering to events within last 30 days");

  const client = new Anthropic();
  let existing = readJSON(IRAN_FILE);
  log(`Existing entries: ${existing.length}`);

  let targetEvents = SINGLE_EVENT
    ? EVENTS.filter((e) => e.id === SINGLE_EVENT)
    : EVENTS;

  // --recent-only: only research events from the last 30 days
  if (RECENT_ONLY) {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 30);
    const cutoffStr = cutoff.toISOString().slice(0, 10);
    targetEvents = targetEvents.filter((e) => e.date >= cutoffStr);
    log(`Filtered to ${targetEvents.length} recent events (since ${cutoffStr})`);
  }

  if (targetEvents.length === 0) {
    log(`No events to process. Available: ${EVENTS.map((e) => e.id).join(", ")}`);
    process.exit(0);
  }

  let totalAdded = 0;
  const allNewEntries = [];

  for (const event of targetEvents) {
    const newEntries = await researchEvent(client, event, existing);

    if (newEntries.length > 0) {
      if (DRY_RUN) {
        log(`DRY RUN: Would add ${newEntries.length} entries from ${event.name}`);
        newEntries.forEach((e) => log(`  + ${e.id}: ${e.name}`));
      } else {
        existing = [...existing, ...newEntries];
        allNewEntries.push(...newEntries);
        totalAdded += newEntries.length;
      }
    }
  }

  if (!DRY_RUN && totalAdded > 0) {
    if (OUTPUT_PENDING) {
      // Append to pending file for validation
      const existingPending = existsSync(PENDING_FILE) ? readJSON(PENDING_FILE) : [];
      const merged = [...existingPending, ...allNewEntries];
      if (!existsSync(LOG_DIR)) mkdirSync(LOG_DIR, { recursive: true });
      writeJSON(PENDING_FILE, merged);
      log(`PENDING: Added ${totalAdded} iran entries to pending (total: ${merged.length})`);
    } else {
      // Write directly to iran.json
      const backupDir = join(LOG_DIR, "backups");
      if (!existsSync(backupDir)) mkdirSync(backupDir, { recursive: true });
      writeFileSync(
        join(backupDir, `iran-${new Date().toISOString().replace(/[:.]/g, "-")}.json`),
        readFileSync(IRAN_FILE)
      );

      writeJSON(IRAN_FILE, existing);
      log(`WRITTEN: iran.json — ${existing.length - totalAdded} → ${existing.length} (+${totalAdded})`);
    }
  }

  log(`=== Research complete: +${totalAdded} entries ===`);
}

main().catch((err) => {
  log(`FATAL: ${err.message}`);
  process.exit(1);
});
