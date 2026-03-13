/**
 * Convert Mediazona sitemap URLs → russia-ukraine.json victim records.
 *
 * Parses 201K sitemap URLs to extract name, age, region, unit type.
 * No API calls needed — all data comes from the URL structure.
 *
 * Usage:
 *   node scripts/convert-mediazona.mjs              # convert and merge
 *   node scripts/convert-mediazona.mjs --dry-run     # preview without writing
 *   node scripts/convert-mediazona.mjs --limit=1000  # limit records
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const DATA_DIR = join(ROOT, "src", "data", "victims");
const LOG_DIR = join(ROOT, "logs");
const CACHE_DIR = join(LOG_DIR, "mediazona-cache");

const DRY_RUN = process.argv.includes("--dry-run");
const LIMIT = parseInt(
  process.argv.find((a) => a.startsWith("--limit="))?.split("=")[1] || "0"
);

const URLS_FILE = join(CACHE_DIR, "person-urls.json");
const UKRAINE_FILE = join(DATA_DIR, "russia-ukraine.json");

// --- Transliteration ---
const TRANSLIT = {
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

function transliterate(text) {
  return text.split("").map((c) => TRANSLIT[c] ?? c).join("");
}

/**
 * Convert "Фамилия Имя Отчество" → "Imya Otchestvo Familiya"
 * Keeps patronymic to avoid collisions (e.g. two "Ivan Ivanov" with different patronymics).
 */
function toEnglishName(cyrillicName) {
  const parts = cyrillicName.trim().split(/\s+/);
  if (parts.length < 2) return transliterate(cyrillicName);
  // Russian order: Surname FirstName Patronymic → English: FirstName Patronymic Surname
  const surname = transliterate(parts[0]);
  const rest = parts.slice(1).map(transliterate);
  return `${rest.join(" ")} ${surname}`;
}

// --- Unit type translation ---
const UNIT_MAP = {
  "добровольцы": "Volunteers",
  "мобилизованные": "Mobilized",
  "заключенные": "Prisoners/Convicts",
  "ЧВК": "PMC (Wagner)",
  "ВДВ": "Airborne (VDV)",
  "мотострелковые войска": "Motorized Infantry",
  "танковые войска": "Tank Forces",
  "морпехи": "Marines",
  "спецназ": "Special Forces",
  "артиллерия": "Artillery",
  "нацгвардия": "National Guard",
  "инженерные войска": "Engineers",
  "военмед": "Military Medical",
  "войсковая ПВО": "Air Defense",
  "МВД": "Interior Ministry (MVD)",
  "РХБЗ": "NBC Protection",
  "ФСБ": "FSB",
  "наземные авиаслужбы": "Air Support",
  "военная полиция": "Military Police",
  "войска связи": "Signal Corps",
  "военные пилоты": "Military Pilots",
  "военные моряки": "Navy",
  "нет данных": "Unknown",
  "другие войска": "Other",
};

function translateUnit(ru) {
  return UNIT_MAP[ru] || transliterate(ru);
}

// --- Region translation (common ones) ---
const REGION_MAP = {
  "Москва": "Moscow",
  "Московская область": "Moscow Oblast",
  "Санкт-Петербург": "Saint Petersburg",
  "Республика Дагестан": "Dagestan",
  "Республика Башкортостан": "Bashkortostan",
  "Чеченская Республика": "Chechnya",
  "Краснодарский край": "Krasnodar Krai",
  "Свердловская область": "Sverdlovsk Oblast",
  "Ростовская область": "Rostov Oblast",
  "Волгоградская область": "Volgograd Oblast",
};

function translateRegion(ru) {
  return REGION_MAP[ru] || transliterate(ru);
}

// =============================================================================
// Main
// =============================================================================
function main() {
  console.log("=== Mediazona → Victim Records Converter ===");

  // Load sitemap URLs
  if (!existsSync(URLS_FILE)) {
    console.error(`ERROR: ${URLS_FILE} not found. Run scrape-mediazona.mjs --sitemaps-only first.`);
    process.exit(1);
  }
  const urls = JSON.parse(readFileSync(URLS_FILE, "utf-8"));
  console.log(`Loaded ${urls.length} sitemap URLs`);

  // Load existing data
  const existing = JSON.parse(readFileSync(UKRAINE_FILE, "utf-8"));
  console.log(`Existing records: ${existing.length}`);

  // Build dedup sets from existing
  const existingOrigNames = new Set(
    existing.filter((v) => v.nameOriginal).map((v) => v.nameOriginal.trim())
  );
  const existingNames = new Set(
    existing.map((v) => v.name.toLowerCase().trim())
  );

  // Parse URLs and convert
  const toProcess = LIMIT > 0 ? urls.slice(0, LIMIT) : urls;
  let nextNum = existing.reduce((max, v) => {
    const m = v.id.match(/^ru-(\d+)$/);
    return m ? Math.max(max, parseInt(m[1])) : max;
  }, 0) + 1;

  const newEntries = [];
  let skipped = 0;
  let parseErrors = 0;

  for (const url of toProcess) {
    try {
      const decoded = decodeURIComponent(new URL(url).pathname);
      const parts = decoded.split("/").filter(Boolean);
      if (parts.length < 3) { parseErrors++; continue; }

      const region = parts[0].replace(/_/g, " ");
      const unitType = parts[1].replace(/_/g, " ");
      const namePart = parts[2].replace(/\.html$/, "").replace(/_/g, " ");

      // Extract age from end
      const tokens = namePart.split(" ");
      let age = null;
      let nameRu = namePart;
      const lastToken = tokens[tokens.length - 1];
      if (/^\d{1,3}$/.test(lastToken) && parseInt(lastToken) < 100) {
        age = parseInt(lastToken);
        nameRu = tokens.slice(0, -1).join(" ");
      }

      if (!nameRu || nameRu.length < 3) { parseErrors++; continue; }

      // Dedup
      if (existingOrigNames.has(nameRu)) { skipped++; continue; }
      const engName = toEnglishName(nameRu);
      if (existingNames.has(engName.toLowerCase())) { skipped++; continue; }
      // Also dedup within new entries
      if (newEntries.some((e) => e.nameOriginal === nameRu)) { skipped++; continue; }

      const entry = {
        id: `ru-${String(nextNum).padStart(6, "0")}`,
        name: engName,
        nameOriginal: nameRu,
        nationality: "Russian",
        identity: "military",
        age: age,
        gender: "male",
        dateOfDeath: null,
        location: `${translateRegion(region)} — ${translateUnit(unitType)}`,
        photo: null,
        source: url,
        conflict: "russia-ukraine",
      };

      newEntries.push(entry);
      existingOrigNames.add(nameRu);
      existingNames.add(engName.toLowerCase());
      nextNum++;
    } catch (err) {
      parseErrors++;
    }
  }

  console.log(`\n=== Results ===`);
  console.log(`Parsed: ${toProcess.length}`);
  console.log(`New entries: ${newEntries.length}`);
  console.log(`Duplicates skipped: ${skipped}`);
  console.log(`Parse errors: ${parseErrors}`);

  if (newEntries.length === 0) {
    console.log("Nothing to add.");
    return;
  }

  // Show samples
  console.log(`\nSample entries:`);
  for (const e of newEntries.slice(0, 5)) {
    console.log(`  ${e.name} (${e.nameOriginal}) | Age: ${e.age} | ${e.location}`);
  }

  if (DRY_RUN) {
    console.log(`\nDRY RUN — no files written.`);
    return;
  }

  // Backup
  const backupDir = join(LOG_DIR, "backups");
  if (!existsSync(backupDir)) mkdirSync(backupDir, { recursive: true });
  writeFileSync(
    join(backupDir, `russia-ukraine-pre-mediazona-${Date.now()}.json`),
    readFileSync(UKRAINE_FILE)
  );
  console.log(`Backup saved.`);

  // Write merged file
  const merged = [...existing, ...newEntries];
  writeFileSync(UKRAINE_FILE, JSON.stringify(merged, null, 2) + "\n", "utf-8");
  console.log(`\nWRITTEN: russia-ukraine.json — ${existing.length} → ${merged.length} (+${newEntries.length})`);
}

main();
