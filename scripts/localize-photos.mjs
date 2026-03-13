/**
 * Downloads all external photo URLs, resizes to 200x200, uploads to S3,
 * and updates victim JSON files to use local /photos/ paths.
 *
 * Photos go to S3 (served via CloudFront), NOT into git.
 *
 * Usage: node scripts/localize-photos.mjs [--dry-run]
 */

import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';
import sharp from 'sharp';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const TMP = join(ROOT, '.photo-cache');
const DRY_RUN = process.argv.includes('--dry-run');
const S3_BUCKET = 'war-victims-memorial-site';
const AWS_PROFILE = 'binky';
const AWS_REGION = 'ap-northeast-1';

mkdirSync(TMP, { recursive: true });

function slugify(name) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 60);
}

function s3Exists(key) {
  try {
    execSync(
      `aws s3api head-object --bucket ${S3_BUCKET} --key "${key}" --profile ${AWS_PROFILE} --region ${AWS_REGION} 2>/dev/null`,
      { stdio: 'pipe' }
    );
    return true;
  } catch {
    return false;
  }
}

function s3Upload(localFile, key) {
  execSync(
    `aws s3 cp "${localFile}" "s3://${S3_BUCKET}/${key}" --profile ${AWS_PROFILE} --region ${AWS_REGION} --content-type image/jpeg --cache-control "public, max-age=31536000, immutable"`,
    { stdio: 'pipe' }
  );
}

const conflicts = ['gaza', 'russia-ukraine', 'iran'];
let totalDownloaded = 0;
let totalFailed = 0;
let totalSkipped = 0;

for (const conflict of conflicts) {
  const dataPath = join(ROOT, `src/data/victims/${conflict}.json`);
  const data = JSON.parse(readFileSync(dataPath, 'utf-8'));

  const external = data.filter(v => v.photo && v.photo.startsWith('http'));
  if (!external.length) continue;

  console.log(`\n${conflict}: ${external.length} external photos`);

  for (const victim of external) {
    const slug = slugify(victim.name);
    const s3Key = `photos/${conflict}/${slug}.jpg`;
    const localPath = `/${s3Key}`;
    const tmpFile = join(TMP, `${slug}.jpg`);

    // Check if already on S3
    if (s3Exists(s3Key)) {
      victim.photo = localPath;
      totalSkipped++;
      continue;
    }

    if (DRY_RUN) {
      console.log(`  [dry-run] ${victim.id}: ${victim.photo.slice(0, 60)}...`);
      continue;
    }

    try {
      const res = await fetch(victim.photo, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; WarVictimsMemorial/1.0)' },
        signal: AbortSignal.timeout(15000),
      });

      if (!res.ok) {
        console.log(`  FAIL ${res.status}: ${victim.id} ${victim.name}`);
        totalFailed++;
        continue;
      }

      const buffer = Buffer.from(await res.arrayBuffer());

      // Resize to 200x200 for consistent small file size
      await sharp(buffer)
        .resize(200, 200, { fit: 'cover', position: 'attention' })
        .jpeg({ quality: 82 })
        .toFile(tmpFile);

      // Upload to S3 with long cache
      s3Upload(tmpFile, s3Key);

      // Also save to public/ so photos survive deploy sync
      const publicDir = join(ROOT, 'public', 'photos', conflict);
      mkdirSync(publicDir, { recursive: true });
      copyFileSync(tmpFile, join(ROOT, 'public', s3Key));

      victim.photo = localPath;
      totalDownloaded++;
      console.log(`  OK: ${victim.id} ${victim.name}`);
    } catch (err) {
      console.log(`  FAIL: ${victim.id} ${victim.name} — ${err.message}`);
      totalFailed++;
    }
  }

  // Update JSON (photo paths changed from http to /photos/...)
  writeFileSync(dataPath, JSON.stringify(data, null, 2) + '\n');
  console.log(`  → ${dataPath.split('/').pop()} updated`);
}

console.log(`\nDone: ${totalDownloaded} downloaded+uploaded, ${totalSkipped} already on S3, ${totalFailed} failed`);

// Cleanup temp
execSync(`rm -rf "${TMP}"`);
