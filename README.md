# Names of War Victims

A static memorial website documenting individual victims of military conflicts by name. Built with Astro, Tailwind CSS, and Pagefind.

This project takes no political stance. It exists to record and honor every life lost, regardless of nationality or allegiance.

**Live site**: https://www.war-victims.info

## Conflicts Covered

| Conflict | Entries | Photos | Date Range |
|----------|---------|--------|------------|
| Gaza Conflict | 60,334 | — | 2023 – Present |
| Russia-Ukraine Conflict | 12,804 | — | 2022 – Present |
| Iran — US/Israel Conflict | 174 | 100 (Minab) | 2024 – Present |

**Total: 73,312 documented victims**

## Tech Stack

- [Astro](https://astro.build/) — Static site generator
- [Tailwind CSS](https://tailwindcss.com/) — Styling
- [Pagefind](https://pagefind.app/) — Client-side search (runs after build)

## Quick Start

```bash
# Install dependencies
npm install

# Start dev server
npm run dev

# Build for production
npm run build

# Preview production build
npm run preview
```

## Project Structure

```
War Victims/
├── aws/
│   ├── lambda/
│   │   └── submit-report/
│   │       └── index.mjs         # Lambda handler for report submissions
│   ├── template.yaml             # SAM/CloudFormation template (API GW + Lambda + DynamoDB)
│   └── samconfig.toml            # SAM deploy config (profile, region, stack name)
├── public/
│   ├── photos/
│   │   └── iran/               # 100 cropped portrait photos (Minab victims)
│   ├── favicon.png
│   └── placeholder.svg
├── src/
│   ├── components/
│   │   ├── Header.astro         # Nav bar: Home, About, Report
│   │   ├── Footer.astro         # Quote, methodology link, @ydh_AI credit
│   │   ├── ConflictCard.astro
│   │   ├── VictimCard.astro     # Shows photo, name, details, source link
│   │   ├── ContentWarning.astro
│   │   ├── SearchDialog.astro
│   │   └── Pagination.astro
│   ├── data/
│   │   ├── conflicts.json       # Conflict metadata (slug, name, description)
│   │   └── victims/
│   │       ├── gaza.json            (60,334 entries)
│   │       ├── russia-ukraine.json  (12,804 entries)
│   │       └── iran.json            (174 entries, 100 with photos)
│   ├── layouts/
│   │   └── Layout.astro         # HTML shell with ViewTransitions
│   ├── lib/
│   │   └── data.ts              # Data loading: getConflicts(), getVictimsByConflict(), etc.
│   ├── pages/
│   │   ├── index.astro          # Homepage with conflict cards + search
│   │   ├── about.astro          # Mission, methodology, data sources
│   │   ├── report.astro         # Report / feedback submission form
│   │   └── conflict/
│   │       └── [...slug].astro  # Conflict detail page with pagination
│   └── styles/
│       └── global.css
├── scripts/
│   ├── scrape-sources.mjs       # Multi-source web scraper (TFP, CPJ, UA Losses, B'Tselem)
│   ├── update-data.mjs          # Claude AI research agent with web search
│   ├── research-iran.mjs        # Event-based Iran conflict research with web search
│   ├── validate-data.mjs        # AI validation agent for pending entries
│   ├── crop-minab-photos.mjs    # Auto-detects & crops portraits from newspaper image
│   └── update-gaza-photos.mjs   # Batch photo URL updates for Gaza victims
├── docs/
│   ├── DATA-SOURCES.md          # Data source evaluations, scraping lessons, known gaps
│   └── OPERATIONS.md            # Deployment, sync, and pipeline operations guide
├── .github/workflows/
│   ├── daily-update.yml         # Daily automated data update pipeline
│   └── deploy.yml               # Auto-deploy on push to main (site content changes)
├── logs/                         # Pipeline logs, backups, and audit trails
├── astro.config.mjs
├── tailwind.config.mjs
└── package.json
```

## Pages

| Path | Page | Description |
|------|------|-------------|
| `/` | Home | Hero text, content warning, search, conflict cards |
| `/about` | About | Mission, methodology, data disclaimer, data sources list, contributing & corrections |
| `/report` | Report | Feedback/correction form (POST to API Gateway) |
| `/conflict/:slug` | Conflict | Paginated victim list for a specific conflict |
| `/conflict/:slug/:page` | Conflict (page N) | Pagination for large conflicts |

## Daily Update Pipeline

Automated data pipeline runs daily at 08:00 UTC (16:00 HKT) via GitHub Actions.

```
Step 1: Scrape structured sources (TFP, UA Losses, CPJ) → pending-entries.json
Step 2: AI Research Agent (Claude + web search) → appends to pending
Step 3: AI Validation Agent (structural + AI review) → writes to victim JSON
Step 4: Git commit + push (if changes)
Step 5: Astro build
Step 6: S3 sync + CloudFront invalidation
```

### Run locally

```bash
# Full pipeline
npm run pipeline

# Individual steps
npm run scrape                           # Scrape all sources
npm run research                         # AI research (all conflicts)
npm run research:iran                    # Iran-specific research
npm run validate                         # Validate pending entries

# With options
node scripts/scrape-sources.mjs --output-pending --limit=200
node scripts/update-data.mjs --output-pending --skip-gaza --dry-run
node scripts/research-iran.mjs --output-pending --recent-only
node scripts/validate-data.mjs --structural-only
```

### Scheduling

| Task | Time (HKT) | Workflow |
|------|------------|----------|
| Full data update pipeline | Daily 16:00 | `daily-update.yml` |
| Auto-deploy on push | On push to main | `deploy.yml` |

### Local Data → Cloud Sync

```bash
# Option A: Direct deploy from local machine
npm run deploy          # build + S3 sync + CloudFront invalidation

# Option B: Push to GitHub (triggers auto-deploy)
npm run sync            # git add + commit + push → triggers deploy.yml
```

See `docs/OPERATIONS.md` for full operations guide.

## Scripts

### `scrape-sources.mjs`

Multi-source web scraper pulling from TFP (Gaza), UA Losses (Ukraine military), CPJ (journalists), and B'Tselem. Supports `--output-pending` mode for pipeline use.

### `update-data.mjs`

Claude AI research agent with web search. Finds newly documented victims from credible news sources across all sides of each conflict. Uses Claude Haiku by default for cost efficiency. Includes conflict-specific guidance to address data coverage gaps (see `docs/DATA-SOURCES.md`).

### `research-iran.mjs`

Event-based Iran conflict research with web search. Covers 8 predefined events from the Damascus consulate strike (2024) through ongoing 2026 strikes. Supports `--recent-only` to focus on last 30 days.

### `validate-data.mjs`

Two-phase validation agent:
1. **Structural**: Required fields, date ranges, dedup against existing data
2. **AI** (Claude Haiku): Name plausibility, source credibility, location consistency

Falls back to structural-only if Claude API is unavailable.

### `crop-minab-photos.mjs`

Extracts 100 individual portrait photos from a Tehran Times front-page image of Minab school attack victims.

## Environment Variables

| Variable | Description | Required |
|----------|-------------|----------|
| `ANTHROPIC_API_KEY` | Anthropic API key for AI scripts | For research/validate |
| `UPDATE_MODEL` | Override Claude model (default: `claude-haiku-4-5-20251001`) | No |
| `PUBLIC_REPORT_API_URL` | API Gateway endpoint for report submissions | For report form |
| `AWS_ACCESS_KEY_ID` | AWS credentials for S3 deployment | CI only |
| `AWS_SECRET_ACCESS_KEY` | AWS credentials for S3 deployment | CI only |
| `S3_BUCKET` | S3 bucket name for site hosting | CI only |
| `CLOUDFRONT_DISTRIBUTION_ID` | CloudFront distribution for cache invalidation | CI only |

## Data Schema

Each victim entry in `src/data/victims/*.json`:

```json
{
  "id": "ir-001",
  "name": "Name in English",
  "nameOriginal": "Name in original script",
  "nationality": "Iranian",
  "identity": "civilian",
  "age": 12,
  "gender": "female",
  "dateOfDeath": "2026-03-02",
  "location": "Minab, Hormozgan Province",
  "photo": "/photos/iran/name-slug.jpg",
  "source": "https://credible-source-url",
  "conflict": "iran"
}
```

## Contributing Data

1. Fork the repository
2. Add entries to the appropriate JSON file in `src/data/victims/`
3. Use the next sequential ID (e.g., `ir-175`, `ru-12805`, `gz-60335`)
4. Include a `source` URL for verification
5. Submit a pull request

Or use the [Report page](/report) on the live site to submit corrections or new data.

## Deployment

### Infrastructure (AWS, profile: binky, region: ap-northeast-1)

| Resource | ID / Name |
|----------|-----------|
| S3 Bucket | `war-victims-memorial-site` |
| CloudFront Distribution | `E2PBRZEIZTMVXL` |
| CloudFront URL | `https://d3m789ll7srfhm.cloudfront.net` |
| Custom Domain | `https://www.war-victims.info` |
| ACM Certificate | `arn:aws:acm:us-east-1:135532122176:certificate/45bde797-...` |
| Report API (API Gateway) | `https://catoh9h05g.execute-api.ap-northeast-1.amazonaws.com/reports` |
| DynamoDB Table | `WarVictimsReports` |
| SAM Stack | `war-victims-reports` |

### Deploy site manually

```bash
npm run build
aws s3 sync dist/ s3://war-victims-memorial-site --delete --profile binky --region ap-northeast-1
aws cloudfront create-invalidation --distribution-id E2PBRZEIZTMVXL --paths "/*" --profile binky
```

### Deploy report API

```bash
cd aws
sam build
sam deploy          # uses samconfig.toml defaults
```

### CI/CD

Production deployment is automated via GitHub Actions (`daily-update.yml`). Requires these GitHub secrets:
- `ANTHROPIC_API_KEY`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`
- `S3_BUCKET` = `war-victims-memorial-site`
- `CLOUDFRONT_DISTRIBUTION_ID` = `E2PBRZEIZTMVXL`

## Report / Feedback API

The `/report` page lets visitors submit data corrections, new victim information, or general feedback. Submissions are stored in DynamoDB via API Gateway + Lambda.

### Architecture

- **API Gateway v2** (HTTP API) — receives POST `/reports`
- **Lambda** (Node.js 20, 128 MB) — validates input, writes to DynamoDB
- **DynamoDB** (`WarVictimsReports`) — PAY_PER_REQUEST, stores reports with status tracking

## Search

Search is powered by Pagefind, which indexes the site at build time. Search only works on the production build (`npm run build && npm run preview`), not during development.

## Documentation

- `docs/DATA-SOURCES.md` — Comprehensive guide to all data sources, known coverage gaps, scraping lessons learned, and AI agent guidelines. **Must-read before running data update tasks.**
