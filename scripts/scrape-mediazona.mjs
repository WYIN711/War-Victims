/**
 * Mediazona (200.zona.media) scraper for Russian military casualties.
 *
 * Phase 1: Extracts ~11,000 person page URLs from XML sitemaps
 * Phase 2: Scrapes individual person pages for structured data
 *
 * Usage:
 *   node scripts/scrape-mediazona.mjs                      # full run (sitemap + scrape)
 *   node scripts/scrape-mediazona.mjs --sitemaps-only       # only download sitemaps & extract URLs
 *   node scripts/scrape-mediazona.mjs --scrape-only         # scrape from saved URL list
 *   node scripts/scrape-mediazona.mjs --limit=100           # limit number of pages to scrape
 *   node scripts/scrape-mediazona.mjs --dry-run             # preview without writing
 *   node scripts/scrape-mediazona.mjs --delay=1500          # delay between requests in ms (default: 1000)
 *   node scripts/scrape-mediazona.mjs --start-from=500      # resume from Nth URL
 *   node scripts/scrape-mediazona.mjs --merge               # merge scraped data into russia-ukraine.json
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const DATA_DIR = join(ROOT, "src", "data", "victims");
const LOG_DIR = join(ROOT, "logs");
const CACHE_DIR = join(LOG_DIR, "mediazona-cache");

// --- CLI args ---
const DRY_RUN = process.argv.includes("--dry-run");
const SITEMAPS_ONLY = process.argv.includes("--sitemaps-only");
const SCRAPE_ONLY = process.argv.includes("--scrape-only");
const MERGE_ONLY = process.argv.includes("--merge");
const LIMIT = parseInt(
  process.argv.find((a) => a.startsWith("--limit="))?.split("=")[1] || "0"
);
const DELAY = parseInt(
  process.argv.find((a) => a.startsWith("--delay="))?.split("=")[1] || "1000"
);
const START_FROM = parseInt(
  process.argv.find((a) => a.startsWith("--start-from="))?.split("=")[1] || "0"
);

const URLS_FILE = join(CACHE_DIR, "person-urls.json");
const SCRAPED_FILE = join(CACHE_DIR, "scraped-persons.json");
const PROGRESS_FILE = join(CACHE_DIR, "progress.json");

// --- Helpers ---
function ensureDir(dir) {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
}

function readJSON(path) {
  return JSON.parse(readFileSync(path, "utf-8"));
}

function writeJSON(path, data) {
  writeFileSync(path, JSON.stringify(data, null, 2) + "\n", "utf-8");
}

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(line);
  ensureDir(LOG_DIR);
  const logFile = join(LOG_DIR, `mediazona-${new Date().toISOString().slice(0, 10)}.log`);
  writeFileSync(logFile, line + "\n", { flag: "a" });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Transliterate Cyrillic to Latin (simplified Russian transliteration).
 */
function transliterate(text) {
  const map = {
    А: "A", Б: "B", В: "V", Г: "G", Д: "D", Е: "E", Ё: "Yo",
    Ж: "Zh", З: "Z", И: "I", Й: "Y", К: "K", Л: "L", М: "M",
    Н: "N", О: "O", П: "P", Р: "R", С: "S", Т: "T", У: "U",
    Ф: "F", Х: "Kh", Ц: "Ts", Ч: "Ch", Ш: "Sh", Щ: "Shch",
    Ъ: "", Ы: "Y", Ь: "", Э: "E", Ю: "Yu", Я: "Ya",
    а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo",
    ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m",
    н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u",
    ф: "f", х: "kh", ц: "ts", ч: "ch", ш: "sh", щ: "shch",
    ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
  };
  return text
    .split("")
    .map((c) => map[c] ?? c)
    .join("");
}

/**
 * Convert Russian full name "Фамилия Имя Отчество" to English "Imya Familiya".
 * Russian order: Surname FirstName Patronymic
 * English order: FirstName Surname (drop patronymic for display)
 */
function russianNameToEnglish(cyrillicName) {
  const parts = cyrillicName.trim().split(/\s+/);
  if (parts.length < 2) return transliterate(cyrillicName);
  // Russian convention: Surname, FirstName, Patronymic
  const surname = transliterate(parts[0]);
  const firstName = transliterate(parts[1]);
  // Keep patronymic for disambiguation but put it after first name
  if (parts.length >= 3) {
    const patronymic = transliterate(parts[2]);
    return `${firstName} ${patronymic} ${surname}`;
  }
  return `${firstName} ${surname}`;
}

/**
 * Convert date from DD.MM.YYYY to YYYY-MM-DD format.
 */
function convertDate(dateStr) {
  if (!dateStr) return null;
  const match = dateStr.match(/(\d{2})\.(\d{2})\.(\d{4})/);
  if (!match) return null;
  return `${match[3]}-${match[2]}-${match[1]}`;
}

/**
 * Map unit type from Russian to English.
 */
const UNIT_TYPE_MAP = {
  добровольцы: "Volunteers",
  мобилизованные: "Mobilized",
  заключенные: "Prisoners/Convicts",
  ЧВК: "PMC (Wagner)",
  ВДВ: "Airborne (VDV)",
  мотострелковые_войска: "Motorized Infantry",
  танковые_войска: "Tank Forces",
  морпехи: "Marines",
  спецназ: "Special Forces",
  артиллерия: "Artillery",
  нацгвардия: "National Guard (Rosgvardia)",
  инженерные_войска: "Engineers",
  военмед: "Military Medical",
  войсковая_ПВО: "Air Defense",
  МВД: "Interior Ministry (MVD)",
  РХБЗ: "NBC Protection",
  ФСБ: "Federal Security Service (FSB)",
  наземные_авиаслужбы: "Air Support",
  военная_полиция: "Military Police",
  войска_связи: "Signal Corps",
  нет_данных: "Unknown",
  другие_войска: "Other Forces",
};

function translateUnit(unitRu) {
  if (!unitRu) return "Unknown";
  const key = unitRu.replace(/\s+/g, "_");
  return UNIT_TYPE_MAP[key] || transliterate(unitRu);
}

// =============================================================================
// Phase 1: Download sitemaps and extract person URLs
// =============================================================================
async function downloadSitemaps() {
  log("=== Phase 1: Downloading person sitemaps ===");
  ensureDir(CACHE_DIR);

  const allUrls = [];

  for (let i = 1; i <= 21; i++) {
    const num = String(i).padStart(4, "0");
    const sitemapUrl = `https://200.zona.media/sitemap/sitemap-persons-${num}.xml`;
    log(`Fetching sitemap ${num}...`);

    try {
      const resp = await fetch(sitemapUrl, {
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; WarVictimsMemorial/1.0)",
          Accept: "application/xml",
        },
      });

      if (!resp.ok) {
        log(`  WARNING: HTTP ${resp.status} for sitemap ${num}`);
        if (resp.status === 404) break; // No more sitemaps
        continue;
      }

      const xml = await resp.text();

      // Extract URLs from <loc> tags
      const locRegex = /<loc>(.*?)<\/loc>/g;
      let match;
      const urls = [];
      while ((match = locRegex.exec(xml)) !== null) {
        urls.push(match[1]);
      }

      log(`  Sitemap ${num}: ${urls.length} URLs`);
      allUrls.push(...urls);
      await sleep(300);
    } catch (err) {
      log(`  ERROR on sitemap ${num}: ${err.message}`);
    }
  }

  log(`Total person URLs from sitemaps: ${allUrls.length}`);

  // Save URL list
  writeJSON(URLS_FILE, allUrls);
  log(`Saved URL list to ${URLS_FILE}`);

  return allUrls;
}

// =============================================================================
// Phase 2: Scrape individual person pages
// =============================================================================

/**
 * Parse a person page HTML and extract structured data.
 */
function parsePersonPage(html, url) {
  const data = {};

  // Extract name from page title: "Фамилия Имя Отчество, погиб DD.MM.YYYY"
  const titleMatch = html.match(/<title>([^<]+)<\/title>/);
  if (titleMatch) {
    const title = titleMatch[1];
    const nameFromTitle = title.split(",")[0].trim();
    data.nameOriginal = nameFromTitle;
  }

  // Extract name from h2 tag (more reliable)
  const h2Match = html.match(/<h2[^>]*>([^<]+)<\/h2>/);
  if (h2Match) {
    data.nameOriginal = h2Match[1].trim();
  }

  // Extract dates: "DD.MM.YYYY — DD.MM.YYYY (NN лет/год/года)"
  // Pattern appears in the page content as birth-death dates
  const datePattern = /(\d{2}\.\d{2}\.\d{4})\s*[—–-]\s*(\d{2}\.\d{2}\.\d{4})\s*\((\d+)\s/;
  const dateMatch = html.match(datePattern);
  if (dateMatch) {
    data.dateOfBirth = dateMatch[1];
    data.dateOfDeath = dateMatch[2];
    data.age = parseInt(dateMatch[3]);
  } else {
    // Try death date only from title
    const titleDateMatch = html.match(/погиб[а]?\s+(\d{2}\.\d{2}\.\d{4})/);
    if (titleDateMatch) {
      data.dateOfDeath = titleDateMatch[1];
    }
  }

  // Extract photo URL from s3.zona.media
  const photoMatch = html.match(/src="(https:\/\/s3\.zona\.media\/infographics\/g200w\/imgs\/[^"]+)"/);
  if (photoMatch) {
    data.photo = photoMatch[1];
  }

  // Extract region and city from URL path
  // URL: https://200.zona.media/Region/UnitType/Name_Age.html
  try {
    const urlObj = new URL(url);
    const pathParts = decodeURIComponent(urlObj.pathname).split("/").filter(Boolean);
    if (pathParts.length >= 3) {
      data.region = pathParts[0].replace(/_/g, " ");
      data.unitType = pathParts[1].replace(/_/g, " ");
    }
  } catch {}

  // Extract city/settlement from page links
  // Look for city link near region info
  const cityLinkPattern = /(?:город|посёлок|село|деревня|станица)?(?:<\/[^>]+>)?\s*<a[^>]*href="[^"]*"[^>]*>([^<]+)<\/a>/g;
  // Simpler: look for links after region
  const settlementMatch = html.match(
    /(?:Населённый пункт|Settlement|город|Город)[^<]*<[^>]*>([^<]+)</i
  );
  if (settlementMatch) {
    data.city = settlementMatch[1].trim();
  }

  // Extract source/proof links
  const sourceSection = html.match(/Источник[^<]*(?:<[^>]*>)*\s*(?:<a[^>]*href="([^"]+)")/i);
  if (sourceSection) {
    data.sourceLink = sourceSection[1];
  }

  // Check for "не указано" (not specified) source
  if (html.includes("не указано") || !data.sourceLink) {
    // Use the page URL itself as source
    data.sourceLink = url;
  }

  return data;
}

async function scrapePersonPages(urls) {
  log(`=== Phase 2: Scraping ${urls.length} person pages ===`);
  ensureDir(CACHE_DIR);

  // Load existing progress
  let scraped = [];
  let startIdx = START_FROM;
  if (existsSync(SCRAPED_FILE) && startIdx === 0) {
    scraped = readJSON(SCRAPED_FILE);
    log(`Loaded ${scraped.length} previously scraped entries`);
    // Find where we left off based on URL
    if (existsSync(PROGRESS_FILE)) {
      const progress = readJSON(PROGRESS_FILE);
      startIdx = progress.lastIndex || 0;
      log(`Resuming from index ${startIdx}`);
    }
  }

  const endIdx = LIMIT > 0 ? Math.min(startIdx + LIMIT, urls.length) : urls.length;
  let successCount = 0;
  let errorCount = 0;
  let saveCounter = 0;

  for (let i = startIdx; i < endIdx; i++) {
    const url = urls[i];

    try {
      const resp = await fetch(url, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          Accept: "text/html,application/xhtml+xml",
          "Accept-Language": "ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7",
        },
      });

      if (!resp.ok) {
        log(`  [${i}/${endIdx}] HTTP ${resp.status}: ${url}`);
        errorCount++;
        if (resp.status === 429) {
          log("  Rate limited! Waiting 10 seconds...");
          await sleep(10000);
        }
        continue;
      }

      const html = await resp.text();
      const data = parsePersonPage(html, url);
      data.url = url;
      data.scrapedAt = new Date().toISOString();

      scraped.push(data);
      successCount++;

      if ((i + 1) % 50 === 0 || i === endIdx - 1) {
        log(`  [${i + 1}/${endIdx}] Scraped ${successCount} OK, ${errorCount} errors. Latest: ${data.nameOriginal || "?"}`);
      }

      // Save progress every 100 entries
      saveCounter++;
      if (saveCounter >= 100) {
        writeJSON(SCRAPED_FILE, scraped);
        writeJSON(PROGRESS_FILE, { lastIndex: i + 1, total: urls.length, scraped: scraped.length });
        saveCounter = 0;
      }
    } catch (err) {
      log(`  [${i}/${endIdx}] ERROR: ${err.message}`);
      errorCount++;
    }

    await sleep(DELAY);
  }

  // Final save
  writeJSON(SCRAPED_FILE, scraped);
  writeJSON(PROGRESS_FILE, {
    lastIndex: endIdx,
    total: urls.length,
    scraped: scraped.length,
    completedAt: new Date().toISOString(),
  });

  log(`Phase 2 complete: ${successCount} scraped, ${errorCount} errors, ${scraped.length} total`);
  return scraped;
}

// =============================================================================
// Phase 3: Convert scraped data to our Victim JSON format and merge
// =============================================================================
function convertToVictimFormat(scrapedData, existingVictims) {
  log(`=== Phase 3: Converting ${scrapedData.length} entries to victim format ===`);

  const prefix = "ru";
  // Find the highest existing ID number
  let nextNum = existingVictims.reduce((max, v) => {
    const match = v.id.match(/^ru-(\d+)$/);
    return match ? Math.max(max, parseInt(match[1])) : max;
  }, 0) + 1;

  // Build a set of existing names for dedup
  const existingNames = new Set(
    existingVictims.map((v) => v.name.toLowerCase().trim())
  );
  const existingOriginalNames = new Set(
    existingVictims
      .filter((v) => v.nameOriginal)
      .map((v) => v.nameOriginal.toLowerCase().trim())
  );

  const newEntries = [];
  let dupes = 0;
  let incomplete = 0;

  for (const raw of scrapedData) {
    if (!raw.nameOriginal) {
      incomplete++;
      continue;
    }

    // Check for duplicates
    const lowerOriginal = raw.nameOriginal.toLowerCase().trim();
    const englishName = russianNameToEnglish(raw.nameOriginal);
    const lowerEnglish = englishName.toLowerCase().trim();

    if (
      existingNames.has(lowerEnglish) ||
      existingOriginalNames.has(lowerOriginal) ||
      newEntries.some(
        (e) =>
          e.name.toLowerCase() === lowerEnglish ||
          (e.nameOriginal && e.nameOriginal.toLowerCase() === lowerOriginal)
      )
    ) {
      dupes++;
      continue;
    }

    const deathDate = convertDate(raw.dateOfDeath);
    const region = raw.region || "Russia";
    const city = raw.city || "";
    const location = city ? `${city}, ${region}` : region;
    const unitType = translateUnit(raw.unitType);

    const entry = {
      id: `${prefix}-${String(nextNum).padStart(5, "0")}`,
      name: englishName,
      nameOriginal: raw.nameOriginal,
      nationality: "Russian",
      identity: "military",
      age: raw.age || null,
      gender: "male",
      dateOfDeath: deathDate,
      location: `${location} — ${unitType}`,
      photo: raw.photo || null,
      source: raw.sourceLink || raw.url || "https://200.zona.media",
      conflict: "russia-ukraine",
    };

    newEntries.push(entry);
    nextNum++;
  }

  log(`Conversion: ${newEntries.length} new, ${dupes} duplicates, ${incomplete} incomplete`);
  return newEntries;
}

async function mergeIntoDataFile(newEntries) {
  const filePath = join(DATA_DIR, "russia-ukraine.json");
  const existing = readJSON(filePath);

  log(`Existing entries: ${existing.length}`);
  log(`New entries to add: ${newEntries.length}`);

  if (DRY_RUN) {
    log("DRY RUN: Would add entries. Sample:");
    for (const e of newEntries.slice(0, 5)) {
      log(`  ${e.name} (${e.nameOriginal}) — died ${e.dateOfDeath || "unknown"} — ${e.location}`);
    }
    return;
  }

  // Backup existing file
  const backupDir = join(LOG_DIR, "backups");
  ensureDir(backupDir);
  const backupPath = join(
    backupDir,
    `russia-ukraine-${new Date().toISOString().replace(/[:.]/g, "-")}.json`
  );
  writeFileSync(backupPath, readFileSync(filePath));
  log(`Backup saved to ${backupPath}`);

  // Merge
  const merged = [...existing, ...newEntries];
  writeJSON(filePath, merged);
  log(`WRITTEN: russia-ukraine.json — ${existing.length} → ${merged.length} (+${newEntries.length})`);
}

// =============================================================================
// Main
// =============================================================================
async function main() {
  log("========================================");
  log("=== Mediazona Scraper Started ===");
  log("========================================");
  if (DRY_RUN) log("DRY RUN MODE");
  if (LIMIT) log(`Limit: ${LIMIT} pages`);
  if (DELAY !== 1000) log(`Delay: ${DELAY}ms between requests`);

  if (MERGE_ONLY) {
    // Just convert and merge already-scraped data
    if (!existsSync(SCRAPED_FILE)) {
      log("ERROR: No scraped data found. Run scraper first.");
      process.exit(1);
    }
    const scraped = readJSON(SCRAPED_FILE);
    const existing = readJSON(join(DATA_DIR, "russia-ukraine.json"));
    const newEntries = convertToVictimFormat(scraped, existing);
    if (newEntries.length > 0) {
      await mergeIntoDataFile(newEntries);
    }
    return;
  }

  // Phase 1: Get URLs
  let urls;
  if (SCRAPE_ONLY) {
    if (!existsSync(URLS_FILE)) {
      log("ERROR: No URL list found. Run with --sitemaps-only first.");
      process.exit(1);
    }
    urls = readJSON(URLS_FILE);
    log(`Loaded ${urls.length} URLs from cache`);
  } else {
    urls = await downloadSitemaps();
  }

  if (SITEMAPS_ONLY) {
    log(`Sitemaps downloaded. ${urls.length} URLs saved. Run --scrape-only to continue.`);
    return;
  }

  // Phase 2: Scrape pages
  const scraped = await scrapePersonPages(urls);

  // Phase 3: Convert and merge
  const existing = readJSON(join(DATA_DIR, "russia-ukraine.json"));
  const newEntries = convertToVictimFormat(scraped, existing);

  if (newEntries.length > 0) {
    await mergeIntoDataFile(newEntries);
  }

  log("========================================");
  log("=== MEDIAZONA SCRAPE COMPLETE ===");
  log(`URLs in sitemaps: ${urls.length}`);
  log(`Pages scraped: ${scraped.length}`);
  log(`New entries added: ${newEntries.length}`);
  log("========================================");
}

main().catch((err) => {
  log(`FATAL: ${err.message}`);
  console.error(err);
  process.exit(1);
});
