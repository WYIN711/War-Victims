/**
 * Crop individual portrait photos from the Tehran Times front page.
 *
 * SMART approach:
 * 1. Scan horizontal + vertical lines through the image to find all red borders
 * 2. Red borders appear as clusters — gaps between clusters = photo interiors
 * 3. This gives precise column X and row Y positions automatically
 * 4. Crop each photo using detected positions + fixed inset
 * 5. Manual OVERRIDES for any remaining issues
 */

import sharp from "sharp";
import { mkdirSync, existsSync, readFileSync, writeFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const OUTPUT_DIR = join(ROOT, "public", "photos", "iran");
const SOURCE = "/Users/williamydh/Downloads/HC-UVxbagAEYfOu.jpeg";
const DATA_FILE = join(ROOT, "src", "data", "victims", "iran.json");

if (!existsSync(OUTPUT_DIR)) mkdirSync(OUTPUT_DIR, { recursive: true });

const ROWS = [
  ["Reza Habashian","Zahra Bahrami","Niyayesh Salehi","Helma Ghsamy","Nazanin Zahra Behroozi","Samira Malahi","Arisa Arabkishi","Zahra Soleimani","Mahna Bahrami","Fatemeh Derazehi","Masoumeh Nazari"],
  ["Amirhossein Jafari","Zahra Sharafi","Khadijeh Darvidhi","Asra Zakeri","Fadia Shahmiri","Sanar Salari","Zeinab Makizadeh","Zoha Pasand","Zahra Ansarifar","Liana Mohammadi","Fatemezahra Karimi"],
  ["Aliakbar Keriani","Baran Ghasemy","Fatemeh Rahdar","Asma Zakeri","Setayesh Alihosseini","Salma Zakeri","Atena Chamali","Farimah Fakhari","Hannaneh Zakerikhah","Hanieh Ahmadi","Raha Zareie"],
  ["Masiha Salari","Ali Zareie Gholam","Parsa Mokhtari","Makan Nasiri","Amirmohammad Boostani","Amir Mohammadi","Danial Faghirdoost","Zeinab Bahrami","Reyhane Zakeri","Atena Ahmadzadeh","Setayesh Alihossein"],
  ["Hami Sadeghi","Mohammadhesam Raisi","Hossein Rahsepar","Mohammad Abadizadeh","Sina Zakeri","Aliasghar Zareie","Alireza Zareie","Mohammadsadegh Gholami","Saleh Abbasi","Mohammad Loghmani","Hani Paritaghinejhad"],
  ["Sobhan Ahmadi","Mohammadreza Shahsavari","Amirali Jadavi","Moien Zeinali","Mohammad Raofinia","Aliasghar Foroozafar","Araz Ahmadizade","Soheil Chamalipour","Mohammad Jamali","Alireza Shahrjoo","Reza Barani"],
  ["Sepehr Karimi","Ali Salari","Ehsan Saleminia","Sorena Hosseinpour","Amin Ahmadzade","Homayoon Zeinali","Heidar Salehi","Mohammad Shahdoosti","Amirali Boostani","Reza Ranjbar","Amirmohammad Bagheri"],
  ["Javad Sartakzade","Mohammadmahdi Jangichi","Sobhan Shahdadi","Benyamin Jangjoo","Mohammadkian Bahrami","Amirghasem Zaiee","Mahdi Salari","Amirali Kamali","Arsha Mirani","Hamed Paritaghinejhad","Arash Golazin"],
  ["Saman Karamzade","Mohammadali Keriani","Amir Mohammadi","Arya Bahadori","Parham Ranjbari","Mohammadsadra Zareiepour","Mahdi Delavari","Mohammadtaha Jafari","Mohammadtaha Malahi","Amirmohammad Ghasemy"],
];
const SPECIAL = ["Maryam Bazarak", "Athare Zareeie"];

function slug(name) {
  return name.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "");
}

function isRed(pixels, w, x, y) {
  const i = (y * w + x) * 4;
  const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
  return r > 120 && (r - g) > 25 && (r - b) > 20;
}

/**
 * Scan a horizontal or vertical line and find "clusters" of red pixels.
 * Returns array of { start, end } for each cluster (frame border).
 * Between pairs of clusters are the photo interiors.
 */
function findRedClusters(pixels, w, h, direction, pos) {
  const len = direction === "h" ? w : h;
  const redLine = [];

  for (let i = 0; i < len; i++) {
    const x = direction === "h" ? i : pos;
    const y = direction === "h" ? pos : i;
    // Check a small band (±2px) to handle zigzag pattern
    let found = false;
    for (let d = -2; d <= 2 && !found; d++) {
      const cx = direction === "h" ? i : pos + d;
      const cy = direction === "h" ? pos + d : i;
      if (cx >= 0 && cx < w && cy >= 0 && cy < h && isRed(pixels, w, cx, cy)) {
        found = true;
      }
    }
    redLine.push(found);
  }

  // Group consecutive red pixels into clusters (allow small gaps of 3px)
  const clusters = [];
  let inCluster = false;
  let start = 0;
  let gapCount = 0;

  for (let i = 0; i < len; i++) {
    if (redLine[i]) {
      if (!inCluster) { start = i; inCluster = true; }
      gapCount = 0;
    } else if (inCluster) {
      gapCount++;
      if (gapCount > 3) {
        clusters.push({ start, end: i - gapCount });
        inCluster = false;
      }
    }
  }
  if (inCluster) clusters.push({ start, end: len - 1 });

  return clusters;
}

/**
 * From red clusters along a line, extract frame positions.
 * Each frame has a left border cluster and right border cluster.
 * The photo interior is between consecutive border edges.
 */
function extractFrameInteriors(clusters, minGap = 30) {
  // Filter small noise clusters (< 5px wide)
  const significant = clusters.filter(c => (c.end - c.start) >= 3);

  // Photo interiors are the gaps between border clusters that are wide enough
  const interiors = [];
  for (let i = 0; i < significant.length - 1; i++) {
    const gapStart = significant[i].end + 1;
    const gapEnd = significant[i + 1].start - 1;
    const gapWidth = gapEnd - gapStart;
    if (gapWidth >= minGap) {
      interiors.push({ start: gapStart, end: gapEnd, size: gapWidth });
    }
  }
  return interiors;
}

async function main() {
  const img = sharp(SOURCE);
  const { width: imgW, height: imgH } = await img.metadata();
  console.log(`Image: ${imgW}x${imgH}`);

  // Load full image as raw pixels
  const { data: pixels, info } = await sharp(SOURCE)
    .raw().ensureAlpha()
    .toBuffer({ resolveWithObject: true });

  const W = info.width, H = info.height;

  // === STEP 1: Find column positions ===
  // Scan multiple horizontal lines through the photo grid area and aggregate
  const colScans = [450, 460, 470, 480]; // y positions through row 1 photos
  const allColInteriors = [];

  for (const scanY of colScans) {
    const clusters = findRedClusters(pixels, W, H, "h", scanY);
    const interiors = extractFrameInteriors(clusters, 30);
    allColInteriors.push(interiors);
  }

  // Use the scan that found the most interiors
  allColInteriors.sort((a, b) => b.length - a.length);
  // Filter: photo interiors are >= 45px wide (border gaps are 30-35px)
  const bestCols = allColInteriors[0].filter(c => c.size >= 45);
  console.log(`Found ${bestCols.length} column interiors (filtered >= 45px)`);
  bestCols.forEach((c, i) => console.log(`  Col ${i+1}: x=${c.start}-${c.end} (${c.size}px)`));

  // === STEP 2: Find row positions ===
  // Scan vertical lines through a middle column
  const midColX = bestCols.length > 5
    ? Math.floor((bestCols[5].start + bestCols[5].end) / 2)
    : 680;

  const rowScans = [midColX - 5, midColX, midColX + 5];
  const allRowInteriors = [];

  for (const scanX of rowScans) {
    const clusters = findRedClusters(pixels, W, H, "v", scanX);
    const interiors = extractFrameInteriors(clusters, 30);
    allRowInteriors.push(interiors);
  }

  allRowInteriors.sort((a, b) => b.length - a.length);
  // Filter: photo interiors are >= 65px tall, skip headline (>200px)
  let bestRows = allRowInteriors[0].filter(r => r.size >= 65 && r.size <= 200);
  // Post-process: if any interior > 100px, it's photo+name merged. Take top ~85px only.
  bestRows = bestRows.map(r => {
    if (r.size > 100) {
      return { start: r.start, end: r.start + 85, size: 85 };
    }
    return r;
  });
  console.log(`Found ${bestRows.length} row interiors (processed)`);
  bestRows.forEach((r, i) => console.log(`  Row ${i+1}: y=${r.start}-${r.end} (${r.size}px)`));

  // If we have < 9 rows, extrapolate row 9 from the pattern
  if (bestRows.length === 8) {
    // Average spacing between rows
    const spacings = [];
    for (let i = 1; i < bestRows.length; i++) {
      spacings.push(bestRows[i].start - bestRows[i - 1].start);
    }
    const avgSpacing = spacings.reduce((a, b) => a + b, 0) / spacings.length;
    const row9Start = Math.round(bestRows[7].start + avgSpacing);
    const row9 = { start: row9Start, end: row9Start + 85, size: 85 };
    bestRows.push(row9);
    console.log(`  Row 9 (extrapolated, spacing=${Math.round(avgSpacing)}): y=${row9.start}-${row9.end}`);
  }

  // === STEP 3: Find Row 9 column positions (different spacing) ===
  // Row 9 is the last row, scan at its Y center
  let row9Cols = bestCols; // fallback
  if (bestRows.length >= 9) {
    const r9center = Math.floor((bestRows[8].start + bestRows[8].end) / 2);
    // But row 9 might also be detected from the last row interior
  }
  // Scan row 9 columns at the extrapolated Y center
  if (bestRows.length >= 9) {
    const r9y = Math.floor((bestRows[8].start + bestRows[8].end) / 2);
    const r9clusters = findRedClusters(pixels, W, H, "h", r9y);
    const r9ints = extractFrameInteriors(r9clusters, 30).filter(c => c.size >= 45);
    if (r9ints.length >= 8) {
      row9Cols = r9ints;
      console.log(`Row 9: found ${r9ints.length} columns at y=${r9y}`);
      r9ints.forEach((c, i) => console.log(`  R9 Col ${i+1}: x=${c.start}-${c.end} (${c.size}px)`));
    }
  }

  // === STEP 4: Find special photo positions ===
  // Special photos are around y=250-350, scan there
  const spClusters = findRedClusters(pixels, W, H, "h", 300);
  const spInteriors = extractFrameInteriors(spClusters, 30);
  console.log(`Special area: found ${spInteriors.length} interiors at y=300`);
  spInteriors.forEach((c, i) => console.log(`  Sp ${i+1}: x=${c.start}-${c.end} (${c.size}px)`));

  // For special photos, also find their Y range
  let sp1Rows = null, sp2Rows = null;
  if (spInteriors.length >= 2) {
    const sp1x = Math.floor((spInteriors[0].start + spInteriors[0].end) / 2);
    const sp1VClusters = findRedClusters(pixels, W, H, "v", sp1x);
    const sp1VInt = extractFrameInteriors(sp1VClusters, 30);
    if (sp1VInt.length > 0) sp1Rows = sp1VInt[0]; // first interior should be the special photo

    const sp2x = Math.floor((spInteriors[spInteriors.length - 1].start + spInteriors[spInteriors.length - 1].end) / 2);
    const sp2VClusters = findRedClusters(pixels, W, H, "v", sp2x);
    const sp2VInt = extractFrameInteriors(sp2VClusters, 30);
    if (sp2VInt.length > 0) sp2Rows = sp2VInt[0];
  }

  // === STEP 5: Crop all photos ===
  // Per-photo right-edge overrides: trim pixels from right to remove red border bleed
  const RIGHT_TRIM = {
    "Aliasghar Zareie": 10,
    "Aliasghar Foroozafar": 10,
    "Homayoon Zeinali": 10,
    "Amirghasem Zaiee": 10,
  };

  const photoMap = {};
  let count = 0;

  async function cropAndSave(name, x1, y1, x2, y2) {
    const fn = slug(name) + ".jpg";
    // Apply per-photo overrides
    if (RIGHT_TRIM[name]) x2 -= RIGHT_TRIM[name];
    const cx = Math.max(0, x1);
    const cy = Math.max(0, y1);
    const cw = Math.min(x2 - x1, W - cx);
    const ch = Math.min(y2 - y1, H - cy);
    if (cw < 10 || ch < 10) return;

    await sharp(SOURCE)
      .extract({ left: cx, top: cy, width: cw, height: ch })
      .resize(200, 240, { fit: "cover", position: "north" })
      .jpeg({ quality: 92 })
      .toFile(join(OUTPUT_DIR, fn));
    photoMap[name] = `/photos/iran/${fn}`;
    count++;
  }

  // Special photos — use first and last interiors (skip the headline gap in the middle)
  const spPhotos = spInteriors.filter(s => s.size < 100); // exclude headline (1016px)
  if (spPhotos.length >= 2 && sp1Rows) {
    await cropAndSave(SPECIAL[0], spPhotos[0].start, sp1Rows.start, spPhotos[0].end, sp1Rows.end);
  }
  if (spPhotos.length >= 2 && sp2Rows) {
    const last = spPhotos[spPhotos.length - 1];
    await cropAndSave(SPECIAL[1], last.start, sp2Rows.start, last.end, sp2Rows.end);
  }

  // Main grid (rows 1-8 use bestCols, row 9 uses row9Cols)
  for (let r = 0; r < ROWS.length; r++) {
    const names = ROWS[r];
    const isRow9 = r === 8;
    const cols = isRow9 ? row9Cols : bestCols;
    const rowInt = bestRows[r];

    if (!rowInt) {
      console.log(`WARNING: No row interior found for row ${r + 1}, skipping`);
      continue;
    }

    for (let c = 0; c < names.length; c++) {
      const colInt = cols[c];
      if (!colInt) {
        console.log(`WARNING: No col interior for R${r+1}C${c+1} ${names[c]}`);
        continue;
      }
      await cropAndSave(names[c], colInt.start, rowInt.start, colInt.end, rowInt.end);
    }
  }

  console.log(`\nCropped ${count} photos`);

  // Update iran.json
  const data = JSON.parse(readFileSync(DATA_FILE, "utf-8"));
  let updated = 0;
  for (const v of data) {
    const path = photoMap[v.name];
    if (path) { v.photo = path; updated++; }
  }
  writeFileSync(DATA_FILE, JSON.stringify(data, null, 2) + "\n");
  console.log(`Updated ${updated} entries in iran.json`);
}

main().catch(console.error);
