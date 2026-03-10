/**
 * Structured data scraper for War Victims memorial.
 *
 * Pulls victim data from multiple public databases and converts to our
 * JSON format. Deduplicates against existing records before appending.
 *
 * Usage:
 *   node scripts/scrape-sources.mjs                    # scrape all sources
 *   node scripts/scrape-sources.mjs --source=tfp       # TechForPalestine (Gaza)
 *   node scripts/scrape-sources.mjs --source=cpj       # CPJ journalists
 *   node scripts/scrape-sources.mjs --source=ualosses  # UA Losses (Ukraine military)
 *   node scripts/scrape-sources.mjs --dry-run           # preview without writing
 *   node scripts/scrape-sources.mjs --limit=500         # limit records per source
 *   node scripts/scrape-sources.mjs --output-pending    # write to logs/pending-entries.json
 *
 * Sources:
 *   tfp       — TechForPalestine killed-in-gaza dataset (60K+ named victims)
 *   cpj       — Committee to Protect Journalists killed database
 *   ualosses  — Ukrainian military losses database
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const DATA_DIR = join(ROOT, "src", "data", "victims");
const LOG_DIR = join(ROOT, "logs");

// --- CLI args ---
const DRY_RUN = process.argv.includes("--dry-run");
const OUTPUT_PENDING = process.argv.includes("--output-pending");
const SINGLE_SOURCE = process.argv
  .find((a) => a.startsWith("--source="))
  ?.split("=")[1];
const LIMIT = parseInt(
  process.argv.find((a) => a.startsWith("--limit="))?.split("=")[1] || "0"
);
const START_PAGE = parseInt(
  process.argv.find((a) => a.startsWith("--start-page="))?.split("=")[1] || "1"
);
const PENDING_FILE = join(LOG_DIR, "pending-entries.json");

// --- Helpers ---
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
  const logFile = join(LOG_DIR, `scrape-${new Date().toISOString().slice(0, 10)}.log`);
  writeFileSync(logFile, line + "\n", { flag: "a" });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Check if a name already exists in the victim list (case-insensitive).
 */
function isDuplicate(name, existing) {
  const lower = name.toLowerCase().trim();
  return existing.some(
    (v) =>
      v.name.toLowerCase().trim() === lower ||
      (v.nameOriginal && v.nameOriginal === name)
  );
}

/**
 * Get next ID for a conflict.
 */
function getNextId(prefix, existing) {
  const maxNum = existing.reduce((max, v) => {
    const match = v.id.match(new RegExp(`^${prefix}-(\\d+)$`));
    return match ? Math.max(max, parseInt(match[1])) : max;
  }, 0);
  return maxNum + 1;
}

// =============================================================================
// SOURCE: TechForPalestine — killed-in-gaza dataset
// API: https://data.techforpalestine.org/api/v3/killed-in-gaza.min.json
// Fields: name (Arabic), en_name (English), id, dob, sex, age
// =============================================================================
async function scrapeTechForPalestine(existing) {
  log("=== TechForPalestine: Fetching killed-in-gaza dataset ===");

  // Use paginated API for reliability (100 records per page, up to 602 pages)
  // Or use the full minified JSON (large but single request)
  const url = "https://data.techforpalestine.org/api/v3/killed-in-gaza.min.json";

  log(`Fetching ${url} ...`);
  let allRecords;
  try {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    allRecords = await resp.json();
  } catch (err) {
    log(`ERROR: Failed to fetch TFP data: ${err.message}`);
    // Fallback to paginated API
    log("Attempting paginated fallback...");
    allRecords = [];
    for (let page = 1; page <= 602; page++) {
      try {
        const pageUrl = `https://data.techforpalestine.org/api/v2/killed-in-gaza/page-${page}.json`;
        const resp = await fetch(pageUrl);
        if (!resp.ok) break;
        const data = await resp.json();
        if (!data.length) break;
        allRecords.push(...data);
        if (page % 50 === 0) log(`  Fetched page ${page} (${allRecords.length} records so far)`);
        await sleep(100); // Rate limit
      } catch {
        break;
      }
    }
  }

  log(`Total raw records from TFP: ${allRecords.length}`);

  // v3 minified format: first element is the header row, rest are data arrays
  // Header: ["id", "en_name", "ar_name", "age", "dob", "sex", "update"]
  const header = allRecords[0];
  const dataRows = allRecords.slice(1);

  // Build column index from header
  const col = {};
  header.forEach((name, idx) => {
    col[name] = idx;
  });
  log(`Columns: ${header.join(", ")}`);
  log(`Data rows: ${dataRows.length}`);

  // Map column names — handle both v2 (objects) and v3 (arrays)
  const enNameIdx = col["en_name"] ?? col["1"];
  const arNameIdx = col["ar_name"] ?? col["name"] ?? col["2"];
  const ageIdx = col["age"] ?? col["3"];
  const dobIdx = col["dob"] ?? col["4"];
  const sexIdx = col["sex"] ?? col["5"];

  // Filter: must have English name
  const withName = dataRows.filter((r) => {
    const name = r[enNameIdx];
    return name && typeof name === "string" && name.trim().length > 0;
  });
  log(`Records with English name: ${withName.length}`);

  // Apply limit
  const toProcess = LIMIT > 0 ? withName.slice(0, LIMIT) : withName;

  // Convert to our format
  const prefix = "gz";
  let nextNum = getNextId(prefix, existing);
  const newEntries = [];
  let dupes = 0;

  for (const r of toProcess) {
    const name = r[enNameIdx].trim();
    if (isDuplicate(name, existing) || isDuplicate(name, newEntries)) {
      dupes++;
      continue;
    }

    const sex = r[sexIdx];
    const gender = sex === "m" ? "male" : sex === "f" ? "female" : "male";
    const rawAge = r[ageIdx];
    const age = rawAge != null && rawAge > 0 ? rawAge : null;
    const arabicName = r[arNameIdx] || null;

    const entry = {
      id: `${prefix}-${String(nextNum).padStart(3, "0")}`,
      name: name,
      nameOriginal: arabicName,
      nationality: "Palestinian",
      identity: "civilian",
      age: age,
      gender: gender,
      dateOfDeath: null,
      location: "Gaza Strip",
      photo: null,
      source: "https://data.techforpalestine.org/docs/killed-in-gaza/",
      conflict: "gaza",
    };

    newEntries.push(entry);
    nextNum++;
  }

  log(`TFP: ${newEntries.length} new entries, ${dupes} duplicates skipped`);
  return newEntries;
}

// =============================================================================
// SOURCE: CPJ — Committee to Protect Journalists
// Web scrape from: https://cpj.org/data/killed/
// Note: API at api.cpj.org is temporarily down as of 2024
// =============================================================================
async function scrapeCPJ(existingByConflict) {
  log("=== CPJ: Fetching killed journalists data ===");

  // CPJ main data page is client-rendered (React). Try the API first, then
  // fall back to scraping their journalist casualty tracker page which lists
  // names in specific conflict pages.
  const regions = [
    {
      // CPJ Israel-Gaza war page lists individual journalists
      urls: [
        "https://cpj.org/2023/10/journalist-casualties-in-the-israel-gaza-conflict/",
      ],
      conflict: "gaza",
      nationality: "Palestinian",
    },
    {
      urls: [
        "https://cpj.org/europe/ukraine/",
      ],
      conflict: "russia-ukraine",
      nationality: "Ukrainian",
    },
    {
      urls: [
        "https://cpj.org/mideast/iran/",
      ],
      conflict: "iran",
      nationality: "Various",
    },
  ];

  const allEntries = [];

  // First try the API (may be back online)
  try {
    log("  Trying CPJ API...");
    const apiResp = await fetch("https://api.cpj.org/v1/persons/?pagesize=500", {
      headers: { Accept: "application/json" },
    });
    if (apiResp.ok) {
      const data = await apiResp.json();
      log(`  CPJ API returned ${Array.isArray(data) ? data.length : "?"} records`);
      // Process API data if available
      if (Array.isArray(data) && data.length > 0) {
        for (const person of data) {
          const name = person.fullName || person.name;
          if (!name) continue;
          // Determine conflict from country
          let conflict = null;
          const country = (person.country || person.nationality || "").toLowerCase();
          if (country.includes("palestin") || country.includes("gaza") || country.includes("israel")) {
            conflict = "gaza";
          } else if (country.includes("ukrain")) {
            conflict = "russia-ukraine";
          } else if (country.includes("iran")) {
            conflict = "iran";
          }
          if (!conflict) continue;

          const existing = existingByConflict[conflict] || [];
          if (isDuplicate(name, existing) || isDuplicate(name, allEntries)) continue;

          const prefix = conflict === "gaza" ? "gz" : conflict === "russia-ukraine" ? "ru" : "ir";
          const nextNum = getNextId(prefix, [
            ...existing,
            ...allEntries.filter((e) => e.conflict === conflict),
          ]);

          allEntries.push({
            id: `${prefix}-${String(nextNum).padStart(3, "0")}`,
            name: name,
            nameOriginal: null,
            nationality: person.nationality || "Unknown",
            identity: "civilian",
            age: null,
            gender: person.gender === "Male" ? "male" : person.gender === "Female" ? "female" : null,
            dateOfDeath: person.killedDate || null,
            location: `${person.country || "Unknown"} — journalist`,
            photo: null,
            source: "https://cpj.org/data/killed/",
            conflict: conflict,
          });
        }
        log(`  CPJ API: ${allEntries.length} entries extracted`);
        return allEntries;
      }
    } else {
      log(`  CPJ API returned HTTP ${apiResp.status}, falling back to web scrape`);
    }
  } catch (err) {
    log(`  CPJ API unavailable: ${err.message}`);
  }

  // Fallback: scrape the casualty tracker pages
  for (const region of regions) {
    for (const url of region.urls) {
      try {
        log(`  Fetching ${url}...`);
        const resp = await fetch(url);
        if (!resp.ok) {
          log(`    HTTP ${resp.status}`);
          continue;
        }
        const html = await resp.text();

        // CPJ lists journalist names in various patterns:
        // - Bold names: <strong>Name</strong> or <b>Name</b>
        // - Headings: <h2>, <h3>, <h4> with names
        // - List items with names and "killed" keyword nearby
        const patterns = [
          /<strong>\s*([A-Z][a-z]+(?:\s+(?:al-)?[A-Z][a-z]+){1,4})\s*<\/strong>/g,
          /<b>\s*([A-Z][a-z]+(?:\s+(?:al-)?[A-Z][a-z]+){1,4})\s*<\/b>/g,
          /<h[234][^>]*>\s*([A-Z][a-z]+(?:\s+(?:al-)?[A-Z][a-z]+){1,4})\s*<\/h[234]>/g,
        ];

        const names = new Set();
        for (const pattern of patterns) {
          let match;
          while ((match = pattern.exec(html)) !== null) {
            const name = match[1].trim();
            // Filter out common false positives
            if (
              name.length > 5 &&
              name.length < 60 &&
              !name.includes("Committee") &&
              !name.includes("Protect") &&
              !name.includes("Report") &&
              !name.includes("Read") &&
              !name.includes("Click") &&
              !name.includes("Share") &&
              !name.includes("Contact") &&
              !name.includes("Subscribe") &&
              !name.includes("Press") &&
              !name.includes("Join") &&
              !name.includes("Sign") &&
              !name.includes("About") &&
              !name.includes("Privacy") &&
              !name.includes("Search")
            ) {
              names.add(name);
            }
          }
        }

        log(`    Found ${names.size} potential journalist names`);

        const existing = existingByConflict[region.conflict] || [];
        const prefix =
          region.conflict === "gaza" ? "gz" : region.conflict === "russia-ukraine" ? "ru" : "ir";
        let nextNum = getNextId(prefix, [
          ...existing,
          ...allEntries.filter((e) => e.conflict === region.conflict),
        ]);

        for (const name of names) {
          if (isDuplicate(name, existing) || isDuplicate(name, allEntries)) continue;

          allEntries.push({
            id: `${prefix}-${String(nextNum).padStart(3, "0")}`,
            name: name,
            nameOriginal: null,
            nationality: region.nationality,
            identity: "civilian",
            age: null,
            gender: null,
            dateOfDeath: null,
            location: `Killed while reporting — ${region.conflict}`,
            photo: null,
            source: url,
            conflict: region.conflict,
          });
          nextNum++;
        }
      } catch (err) {
        log(`    ERROR: ${err.message}`);
      }
    }
  }

  log(`CPJ: ${allEntries.length} new journalist entries total`);
  return allEntries;
}

// =============================================================================
// SOURCE: UA Losses — Ukrainian military casualties
// Web: https://ualosses.org/
// Paginated, 100 per page, ~1800 pages
// =============================================================================
async function scrapeUALosses(existing) {
  log("=== UA Losses: Fetching Ukrainian military casualties ===");

  // UA Losses uses /en/soldier/ URL pattern. The /en/soldiers/ page has pagination.
  // Each soldier link: /en/soldier/surname-name-patronymic-dob-city/
  const pagesNeeded = LIMIT > 0 ? Math.ceil(LIMIT / 100) : 100;
  const startPage = START_PAGE || 1;
  const maxPages = startPage + pagesNeeded - 1;
  const prefix = "ru";
  let nextNum = getNextId(prefix, existing);
  const newEntries = [];

  for (let page = startPage; page <= maxPages; page++) {
    try {
      const url = page === 1
        ? "https://ualosses.org/en/soldiers/"
        : `https://ualosses.org/en/soldiers/?page=${page}`;
      log(`  Fetching page ${page}/${maxPages}...`);
      const resp = await fetch(url, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (compatible; WarVictimsMemorial/1.0; +https://github.com/WYIN711/War-Victims)",
          Accept: "text/html",
        },
      });
      if (!resp.ok) {
        log(`  WARNING: UA Losses returned HTTP ${resp.status} on page ${page}`);
        break;
      }
      const html = await resp.text();

      // UA Losses uses onclick="document.location='/en/soldier/slug/'" and
      // href="/en/soldier/slug/" patterns. Names are in the slug.
      // Slug format: firstname-lastname-patronymic-YYYY-MM-DD-city
      const slugRegex = /\/en\/soldier\/([\w-]+)\//g;
      let match;
      const slugSet = new Set();
      while ((match = slugRegex.exec(html)) !== null) {
        slugSet.add(match[1]);
      }
      const pageEntries = [];
      for (const slug of slugSet) {
        // Parse name from slug: remove date and city parts
        // Format: surname-name-patronymic-YYYY-MM-DD-city
        const parts = slug.split("-");
        // Find the date part (YYYY) to know where the name ends
        let dateIdx = parts.findIndex((p, i) => i > 0 && /^\d{4}$/.test(p) && parseInt(p) > 1940 && parseInt(p) < 2010);
        let nameParts;
        if (dateIdx > 0) {
          nameParts = parts.slice(0, dateIdx);
        } else {
          // No date found — might be a special slug, take first 3 parts
          nameParts = parts.slice(0, Math.min(parts.length, 3));
        }
        // Capitalize each part
        const name = nameParts
          .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
          .join(" ");

        if (name && name.length > 3) {
          pageEntries.push({ slug, name });
        }
      }

      if (pageEntries.length === 0) {
        log(`  Page ${page}: no soldier entries found, stopping`);
        break;
      }

      for (const entry of pageEntries) {
        if (isDuplicate(entry.name, existing) || isDuplicate(entry.name, newEntries)) continue;

        // Try to extract birth year from slug (format: name-YYYY-MM-DD-city)
        const dobMatch = entry.slug.match(/(\d{4})-(\d{2})-(\d{2})/);
        let age = null;
        if (dobMatch) {
          const birthYear = parseInt(dobMatch[1]);
          if (birthYear > 1950 && birthYear < 2010) {
            age = new Date().getFullYear() - birthYear; // Approximate
          }
        }

        newEntries.push({
          id: `${prefix}-${String(nextNum).padStart(3, "0")}`,
          name: entry.name,
          nameOriginal: null,
          nationality: "Ukrainian",
          identity: "military",
          age: age,
          gender: "male", // Vast majority of military casualties are male
          dateOfDeath: null,
          location: "Ukraine — killed in action",
          photo: null,
          source: `https://ualosses.org/en/soldier/${entry.slug}`,
          conflict: "russia-ukraine",
        });
        nextNum++;

        if (LIMIT > 0 && newEntries.length >= LIMIT) break;
      }

      log(`  Page ${page}/${maxPages}: found ${pageEntries.length} soldiers (total new: ${newEntries.length})`);
      if (LIMIT > 0 && newEntries.length >= LIMIT) break;
      await sleep(500); // Be respectful
    } catch (err) {
      log(`  ERROR on page ${page}: ${err.message}`);
      break;
    }
  }

  log(`UA Losses: ${newEntries.length} new entries`);
  return newEntries;
}

// =============================================================================
// SOURCE: B'Tselem statistics portal (backup for Gaza)
// =============================================================================
async function scrapeBTselem(existing) {
  log("=== B'Tselem: Attempting fatalities database ===");

  // B'Tselem's statistics portal is JavaScript-rendered.
  // We try the statistics API endpoint that the frontend uses.
  const apiUrl =
    "https://statistics.btselem.org/api/fatalities?conflict=intifada2&region=gaza&population=palestinian&start_date=2023-10-07&end_date=2026-12-31";

  try {
    const resp = await fetch(apiUrl, {
      headers: {
        Accept: "application/json",
        "User-Agent":
          "Mozilla/5.0 (compatible; WarVictimsMemorial/1.0; +https://github.com/WYIN711/War-Victims)",
      },
    });
    if (!resp.ok) {
      log(`  B'Tselem API returned HTTP ${resp.status} — skipping`);
      return [];
    }
    const data = await resp.json();
    log(`  B'Tselem returned ${Array.isArray(data) ? data.length : "unknown"} records`);
    // Process if we get data...
    if (!Array.isArray(data)) return [];

    const prefix = "gz";
    let nextNum = getNextId(prefix, existing);
    const newEntries = [];

    for (const r of data) {
      const name = r.name_en || r.name;
      if (!name) continue;
      if (isDuplicate(name, existing) || isDuplicate(name, newEntries)) continue;

      newEntries.push({
        id: `${prefix}-${String(nextNum).padStart(3, "0")}`,
        name: name,
        nameOriginal: r.name_ar || r.name || null,
        nationality: "Palestinian",
        identity: r.combatant ? "military" : "civilian",
        age: r.age || null,
        gender: r.sex === "M" ? "male" : r.sex === "F" ? "female" : null,
        dateOfDeath: r.date_of_death || r.event_date || null,
        location: r.place || "Gaza Strip",
        photo: null,
        source: "https://www.btselem.org/statistics",
        conflict: "gaza",
      });
      nextNum++;
    }

    log(`  B'Tselem: ${newEntries.length} new entries`);
    return newEntries;
  } catch (err) {
    log(`  B'Tselem scrape failed: ${err.message}`);
    return [];
  }
}

// =============================================================================
// Main orchestrator
// =============================================================================
async function main() {
  log("========================================");
  log("=== War Victims Data Scraper Started ===");
  log("========================================");
  if (DRY_RUN) log("DRY RUN MODE — no files will be modified");
  if (OUTPUT_PENDING) log("OUTPUT PENDING MODE — writing to pending-entries.json");
  if (LIMIT) log(`Record limit: ${LIMIT} per source`);
  if (SINGLE_SOURCE) log(`Single source mode: ${SINGLE_SOURCE}`);

  // Load existing data
  const gazaPath = join(DATA_DIR, "gaza.json");
  const ukrainePath = join(DATA_DIR, "russia-ukraine.json");
  const iranPath = join(DATA_DIR, "iran.json");

  const gazaExisting = existsSync(gazaPath) ? readJSON(gazaPath) : [];
  const ukraineExisting = existsSync(ukrainePath) ? readJSON(ukrainePath) : [];
  const iranExisting = existsSync(iranPath) ? readJSON(iranPath) : [];

  log(`Existing: Gaza=${gazaExisting.length}, Ukraine=${ukraineExisting.length}, Iran=${iranExisting.length}`);

  const results = { gaza: [], "russia-ukraine": [], iran: [] };

  // --- Run scrapers ---
  const sources = SINGLE_SOURCE ? [SINGLE_SOURCE] : ["tfp", "cpj", "ualosses", "btselem"];

  for (const source of sources) {
    switch (source) {
      case "tfp": {
        const entries = await scrapeTechForPalestine(gazaExisting);
        results.gaza.push(...entries);
        break;
      }
      case "cpj": {
        const existingByConflict = {
          gaza: [...gazaExisting, ...results.gaza],
          "russia-ukraine": [...ukraineExisting, ...results["russia-ukraine"]],
          iran: [...iranExisting, ...results.iran],
        };
        const entries = await scrapeCPJ(existingByConflict);
        for (const e of entries) {
          results[e.conflict].push(e);
        }
        break;
      }
      case "ualosses": {
        const entries = await scrapeUALosses([
          ...ukraineExisting,
          ...results["russia-ukraine"],
        ]);
        results["russia-ukraine"].push(...entries);
        break;
      }
      case "btselem": {
        const entries = await scrapeBTselem([...gazaExisting, ...results.gaza]);
        results.gaza.push(...entries);
        break;
      }
      default:
        log(`Unknown source: ${source}`);
    }
  }

  // --- Write results ---
  const summary = {};

  if (OUTPUT_PENDING) {
    // Append all new entries to pending-entries.json for validation
    const allNew = Object.values(results).flat();
    if (allNew.length > 0) {
      const existingPending = existsSync(PENDING_FILE) ? readJSON(PENDING_FILE) : [];
      const merged = [...existingPending, ...allNew];
      writeJSON(PENDING_FILE, merged);
      log(`PENDING: Wrote ${allNew.length} entries to ${PENDING_FILE} (total pending: ${merged.length})`);
    }
    for (const [conflict, newEntries] of Object.entries(results)) {
      summary[conflict] = { added: newEntries.length, pending: true };
    }
  } else {
    for (const [conflict, newEntries] of Object.entries(results)) {
      if (newEntries.length === 0) {
        summary[conflict] = { added: 0 };
        continue;
      }

      const filePath = join(DATA_DIR, `${conflict}.json`);
      const existing = readJSON(filePath);

      if (DRY_RUN) {
        log(`DRY RUN: Would add ${newEntries.length} entries to ${conflict}`);
        log(`  Sample: ${newEntries.slice(0, 3).map((e) => e.name).join(", ")}...`);
        summary[conflict] = { added: newEntries.length, dryRun: true };
      } else {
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
    }
  }

  // --- Summary ---
  log("========================================");
  log("=== SCRAPE SUMMARY ===");
  for (const [conflict, s] of Object.entries(summary)) {
    log(
      `  ${conflict}: +${s.added}${s.total ? ` (total: ${s.total})` : ""}${s.dryRun ? " [dry run]" : ""}`
    );
  }
  const totalAdded = Object.values(summary).reduce((sum, s) => sum + s.added, 0);
  log(`Total new entries: ${totalAdded}`);
  log("========================================");
}

main().catch((err) => {
  log(`FATAL: ${err.message}`);
  console.error(err);
  process.exit(1);
});
