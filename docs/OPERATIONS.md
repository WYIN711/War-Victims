# Operations Guide

How to update data, deploy the site, and manage the automated pipeline.

## Quick Reference

| Task | Command | Where |
|------|---------|-------|
| Local data → Cloud | `npm run deploy` | Local terminal |
| Push data to GitHub | `npm run sync` | Local terminal |
| Localize external photos | `node scripts/localize-photos.mjs` | Local terminal |
| Full pipeline (local) | `npm run pipeline` | Local terminal |
| Manual deploy (CI) | GitHub Actions → Deploy Site → Run workflow | GitHub UI |
| Manual pipeline (CI) | GitHub Actions → Daily Data Update → Run workflow | GitHub UI |

## 1. Local Data Update → Cloud Sync

When you've updated victim data locally (e.g., added entries to `src/data/victims/*.json`), follow these steps:

### Option A: Direct deploy (fastest)

Build and deploy directly from your machine. Requires AWS SSO session.

```bash
# 1. Verify SSO session is active
aws sts get-caller-identity --profile binky

# 2. Build + deploy to S3 + invalidate CloudFront
npm run deploy
```

This runs: `npm run build` → `aws s3 sync` → `aws cloudfront create-invalidation`

### Option B: Push to GitHub (recommended for tracking)

Push changes to GitHub. The **Deploy Site** workflow auto-triggers on pushes that change files in `src/data/`, `src/pages/`, `src/components/`, `public/`, etc.

```bash
# 1. Commit and push
git add src/data/victims/iran.json src/data/conflicts.json
git commit -m "feat: add 18 new Iran conflict entries"
git push

# 2. The deploy.yml workflow triggers automatically
# Monitor at: https://github.com/WYIN711/War-Victims/actions
```

Or use the shorthand:

```bash
npm run sync  # stages all, commits, pushes
```

### Option C: Manual GitHub Actions trigger

If the auto-trigger didn't fire (e.g., you pushed only workflow files):

1. Go to **Actions** → **Deploy Site** → **Run workflow**
2. Or via CLI: `gh workflow run deploy.yml`

## 2. Automated Daily Pipeline

### How it works

The **Daily Data Update** workflow runs every day at **08:00 UTC (16:00 HKT)** via GitHub Actions.

```
┌─────────────────────────────────────────────────────────────┐
│  Step 1: Scrape structured sources (TFP, UA Losses, CPJ)   │
│          → pending-entries.json                             │
│                                                             │
│  Step 2: AI Research Agent (Claude + web search)            │
│          → appends to pending                               │
│                                                             │
│  Step 3: AI Validation Agent (structural + AI review)       │
│          → writes validated entries to victim JSON files     │
│                                                             │
│  Step 4: Git commit + push (if new data found)              │
│                                                             │
│  Step 5: Astro build                                        │
│                                                             │
│  Step 6: S3 sync + CloudFront invalidation                  │
└─────────────────────────────────────────────────────────────┘
```

### Workflow files

| Workflow | File | Trigger |
|----------|------|---------|
| Daily Data Update | `.github/workflows/daily-update.yml` | Cron 08:00 UTC, manual |
| Deploy Site | `.github/workflows/deploy.yml` | Push to main (site files), manual |

### Run pipeline manually

**On GitHub:**
- Actions → Daily Data Update → Run workflow

**Via CLI:**
```bash
gh workflow run daily-update.yml
gh run watch  # monitor progress
```

**Locally:**
```bash
# Full pipeline (scrape → research → validate)
npm run pipeline

# Individual steps
npm run scrape                              # Scrape structured sources
npm run research                            # AI research (all conflicts)
npm run research:iran                       # Iran-specific research
npm run validate                            # Validate pending entries

# With options
node scripts/scrape-sources.mjs --output-pending --limit=200
node scripts/update-data.mjs --output-pending --skip-gaza --dry-run
node scripts/research-iran.mjs --output-pending --recent-only
node scripts/validate-data.mjs --structural-only
```

### Monitor pipeline runs

```bash
# List recent runs
gh run list --limit 10

# Watch a running workflow
gh run watch <run-id>

# View logs of a completed run
gh run view <run-id> --log

# Download artifacts (logs)
gh run download <run-id>
```

## 3. GitHub Secrets

All secrets are configured in the repository settings. Current secrets:

| Secret | Description | Set? |
|--------|-------------|------|
| `ANTHROPIC_API_KEY` | Claude API key for AI research/validation scripts | Yes |
| `AWS_ACCESS_KEY_ID` | IAM user `war-victims-ci` access key | Yes |
| `AWS_SECRET_ACCESS_KEY` | IAM user `war-victims-ci` secret key | Yes |
| `S3_BUCKET` | `war-victims-memorial-site` | Yes |
| `CLOUDFRONT_DISTRIBUTION_ID` | `E2PBRZEIZTMVXL` | Yes |

### Update a secret

```bash
gh secret set SECRET_NAME --body "new-value"
```

### IAM user permissions

The `war-victims-ci` IAM user has minimal permissions:
- **S3**: PutObject, DeleteObject, GetObject, ListBucket on `war-victims-memorial-site`
- **CloudFront**: CreateInvalidation on distribution `E2PBRZEIZTMVXL`

## 4. Photo Management

Victim photos are stored on **S3** (served via CloudFront), NOT in git. This keeps the repo lean and ensures fast loading from CDN.

### Why localize photos?

External photo URLs break over time — websites restructure, CDNs change, images get removed. By downloading and storing photos on our own S3 bucket, we:
- **Preserve photos permanently** — no dependency on external sites
- **Serve from CloudFront** — fast, globally cached, consistent
- **Standardize sizes** — all resized to 200x200 for small file size (~8-15KB each)
- **Set long cache headers** — `Cache-Control: public, max-age=31536000, immutable`

### Localize new external photos

When new victim entries are added with external photo URLs (`https://...`), run:

```bash
node scripts/localize-photos.mjs
```

This script:
1. Scans all victim JSON files for external `photo` URLs
2. Downloads each image, resizes to 200x200 JPG
3. Uploads to S3 at `photos/{conflict}/{name-slug}.jpg`
4. Saves a copy to `public/photos/` (included in builds, but gitignored)
5. Updates the JSON to use the local `/photos/...` path
6. Skips photos already on S3

**Important**: The deploy workflow uses `--exclude "photos/*"` with `--delete` to prevent wiping photos that were uploaded directly to S3. Photos in `public/photos/` are synced separately without deletion.

After running, commit the JSON changes and push:

```bash
git add src/data/victims/
git commit -m "chore: localize external photos to S3"
git push
```

The photos are already on S3 — the deploy workflow only needs to rebuild the site HTML.

### Add photos manually

To add a photo for a specific victim:

```bash
# 1. Resize to 200x200
npx sharp-cli -i photo.jpg -o resized.jpg resize 200 200 --fit cover

# 2. Upload to S3
aws s3 cp resized.jpg s3://war-victims-memorial-site/photos/{conflict}/{name-slug}.jpg \
  --profile binky --region ap-northeast-1 \
  --content-type image/jpeg \
  --cache-control "public, max-age=31536000, immutable"

# 3. Update the victim's "photo" field in the JSON to "/photos/{conflict}/{name-slug}.jpg"
```

## 5. Manual Deployment (without GitHub Actions)

For deploying directly from your local machine:

```bash
# Prerequisites: AWS SSO session active
aws sso login --profile binky

# Build
npm run build

# Deploy
aws s3 sync dist/ s3://war-victims-memorial-site --delete --profile binky --region ap-northeast-1

# Invalidate CloudFront cache
aws cloudfront create-invalidation --distribution-id E2PBRZEIZTMVXL --paths "/*" --profile binky
```

Or simply: `npm run deploy`

## 5. Infrastructure

| Resource | ID / Endpoint |
|----------|---------------|
| S3 Bucket | `war-victims-memorial-site` (ap-northeast-1) |
| CloudFront | `E2PBRZEIZTMVXL` → `d3m789ll7srfhm.cloudfront.net` |
| Custom Domain | `https://www.war-victims.info` |
| Report API | `https://catoh9h05g.execute-api.ap-northeast-1.amazonaws.com/reports` |
| DynamoDB | `WarVictimsReports` (ap-northeast-1) |
| SAM Stack | `war-victims-reports` (ap-northeast-1) |
| ACM Certificate | us-east-1 (DNS validated, covers `*.war-victims.info`) |
| CloudFront Function | `war-victims-url-rewrite` (URL rewriting for directory routing) |
| IAM CI User | `war-victims-ci` |
| AWS Profile | `binky` (SSO) |

## 6. Troubleshooting

### Site pages return 403/XML error
The CloudFront Function `war-victims-url-rewrite` handles URL rewriting (`/about` → `/about/index.html`). If pages break:
```bash
aws cloudfront describe-function --name war-victims-url-rewrite --profile binky
```

### Deploy fails with "Access Denied"
IAM user `war-victims-ci` may lack permissions, or SSO session expired:
```bash
# For local: re-authenticate
aws sso login --profile binky

# For CI: check GitHub secret values
gh secret list
```

### Pipeline scrape returns 0 results
Some sources may have changed their HTML structure. Check `docs/DATA-SOURCES.md` for source-specific notes and known issues.

### CloudFront shows stale content
Invalidation may still be in progress:
```bash
aws cloudfront list-invalidations --distribution-id E2PBRZEIZTMVXL --profile binky --query 'InvalidationList.Items[0]'
```
