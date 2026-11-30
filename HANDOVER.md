# Handover: Streaming Machine

This is for whoever (person or Claude session) picks the project up next. It describes the project as of 30 Nov 2026.
Start here, then read `README.md` for setup detail.

## What it is

A consumer "what to watch" dashboard for UK Netflix series, built on a fully automated daily survey:

- **Viewer-rated chart.** Every day a paid Prolific study asks UK adults which of this week's Netflix series they've watched and what they thought of them. The results are weighted to the UK adult population and published as a Viewer Score (0–100).
- **People like me.** Visitors describe themselves at the top of the page ("Best for a woman aged 35–44, with kids…"), and the chart re-ranks using similar respondents. There is no login, and the profile is stored in the browser only.
- **Natural-language search.** "Something gripping I can finish this weekend" is turned into filters by Claude (`claude-haiku-5-5`), with a rules-based fallback.
- **UK Pulse** (`/uk`) is a second tracker riding on the same survey. It asks 10 fixed statements about life in the UK, plus 2024 vote, of *every* respondent (including non-Netflix screen-outs). Results are weighted to UK adults and 2024 GE vote, and shown as 7-day rolling % agree with trend lines.

Owner: Tom (GitHub `tomceotsinvest`). Started 17 Nov 2026; first live fieldwork 21 Nov.

## Live URLs

| What | URL |
|---|---|
| Dashboard (published scores) | https://streamingmach.vercel.app |
| Test version (all live data, low thresholds, unpublished) | https://streamingmach.vercel.app/preview |
| UK Pulse | https://streamingmach.vercel.app/uk |
| Survey (what Prolific respondents see; don't submit test answers) | https://streamingmach.vercel.app/survey |
| Status / diagnostics (no secrets) | https://streamingmach.vercel.app/api/health |
| Earlier themes | `/?theme=dark`, `/?theme=paper`, `/?theme=clean` (default is the "chart" design, Dusk palette) |

## Accounts (all owned by Tom personally)

| Service | Used for |
|---|---|
| GitHub `tomceotsinvest/streamingmach` | Code. Pushing to `main` auto-deploys. |
| Vercel (Hobby) | Hosting, env vars, daily cron (05:30 UTC → `/api/cron/daily`) |
| Supabase | Postgres (transaction pooler, port 6543) |
| Prolific | Respondent recruitment and payment (account balance funds the studies) |
| Anthropic API | Search query parsing (optional) |

**Vercel Hobby quirk:** auto-deploys only fire if the commit author is linked to the Vercel account. Commit as
`tomceotsinvest <255088996+tomceotsinvest@users.noreply.github.com>`, or the push won't deploy.

**Secrets:** never paste keys into chats or commit them. Tom adds them in Vercel → Settings → Environment Variables, then redeploys.

## Environment variables (names only)

Set in Vercel. Defaults are in code and `.env.example`.

- **Core:** `DATABASE_URL` (or `POSTGRES_URL`), `APP_URL`, `CRON_SECRET`, `NEXT_PUBLIC_BRAND`, `NEXT_PUBLIC_THEME`
- **Prolific:** `PROLIFIC_API_TOKEN`, `PROLIFIC_PROJECT_ID`, `PROLIFIC_AUTO_PUBLISH` (true = daily paid study), `PROLIFIC_FILTERS_JSON` (optional; the UK-residence filter is looked up automatically), `DAILY_COMPLETES` (**110** at last check), `SURVEY_MINUTES` (8), `PROLIFIC_HOURLY_GBP` (9)
- **Survey content:** `SURVEY_TITLES` (default 20), `SURVEY_INCLUDE_FILMS` (default false: series only), `NETFLIX_TSV_URL` (optional override)
- **Search:** `ANTHROPIC_API_KEY`, `CLAUDE_MODEL`
- **Descriptions:** `TMDB_API_KEY` (**not set yet**; see To-dos)
- **Guardrails:** `GUARD_MIN_WEEKLY_VALID` (300), `GUARD_MAX_EXCLUSION_RATE` (0.25), `GUARD_MAX_SCORE_SWING` (15), `ALERT_WEBHOOK_URL` (optional Slack)

Changing an env var needs a **Redeploy** (Vercel → Deployments → ⋯ → Redeploy).

## How the daily run works (`src/lib/pipeline.ts` → `runDaily`)

1. **Schema.** `ensureSchema()` applies additive column changes, so no manual SQL is needed for new fields.
2. **Chart.** It downloads Netflix's official weekly Top 10 TSV, filters it to GB TV, and stores the last 6 weeks.
3. **Title set.** This is the current week's top 10 plus recent drop-outs, back-filled to 20 (`surveyTitleSet` in `netflix.ts`). It changes weekly because the chart is weekly; recruitment is daily.
4. **Descriptions.** These come from Wikipedia (must mention Netflix and read as a show), or TMDB if a key is set. Each title is stored once and rechecked weekly if missing.
5. **Wave.** It creates today's `survey_waves` row with a decoy title and completion code, then creates and publishes the Prolific study. It verifies the study actually went live; if the balance is too low, the wave is marked `not live: …` on `/api/health`.
6. **Snapshot.** It computes from the last 7 days of completes, checks guardrails, and publishes. If a guardrail fails, the last good snapshot stays live and an alert is sent.

The test version (`/preview`) runs the same computation live on each load, with thresholds `{scored: 10, early: 3}` instead of `{100, 50}`.

## Survey (v1, `src/lib/questionnaire.ts`, UI in `src/app/survey/SurveyApp.tsx`)

Flow:
1. About you: age, region, gender, occupation
2. UK Pulse: the 10 statements, including a "select 2" check line, then 2024 vote
3. Netflix screener (services, hours)
4. Viewing grid (20 series plus one fake decoy)
5. Follow-ups
6. Up to 4 deep-dives: rating, recommend, attributes, occasions, etc.
7. Profile: household, genres, attitudes, attention check

Screen-outs (no Netflix) are **paid** via the normal completion code. Prolific bans unpaid in-study screen-outs, and the account was paused once over this.

**Quality exclusions** (Netflix scores):
- Claiming the decoy title
- Failing the attention check
- Straight-lining the deep-dive grids
- Speeding (under 40% of median time)

**Decoys:** "The Pellworth Inquiry", "Brindle & Vane", "The Kestrel Accord" and "Thistledown Bay", each web-checked for look-alikes. "Saltmarsh" was retired because it resembles Sky's *Under Salt Marsh* (`RETIRED_DECOYS`); claims on it are not excluded.

**UK Pulse exclusions:** failing the "select 2" item, or spending under 12 seconds on the statements page.

**UK Pulse rule:** never edit the wording or order of an existing statement, because it breaks the trend. Add new ones at the end.

## Scoring and weighting

- **Viewer Score:** 50% rescaled rating plus 50% NPS-style recommend. 100 ratings make a full score; 50–99 is "Early".
- **Momentum:** reach change plus plan-to-watch plus word of mouth.
- **Weighting:** rim weighting (raking) by age band, gender, region and ABC1/C2DE, capped at 5× (`weighting.ts`). UK Pulse adds 2024 GE vote among people who recall voting. The targets are **approximate**; swap in exact ONS figures before publishing externally.
- **People like me:** similarity-weighted ratings with shrinkage (`match.ts`). It matches on age, gender, kids, genres, area, living situation, viewing amount and attitude tags. It's computed client-side from compact rater rows in the snapshot.

## Status at last check (27 Nov 2026)

- **Budget:** Tom topped up £1,500 on Prolific on 26 Nov. At 110/day (about £205/day) that lasts until roughly 3 Dec.
- **27 Nov wave:** filled 109/110 in under 2 hours.
- **Last 7 days:** 169 completes, about 464 ratings. After the Saltmarsh fix, exclusions were 12% (13 speeders, 8 decoy claims).
- **Shows:** none had reached 100 ratings yet; the most-rated were around 35. At this pace, the top shows should be fully scored early in the week of 30 Nov.
- **UK Pulse:** first fieldwork was the 28 Nov wave.
- **Unit cost:** about £1.87 per complete at 8 min. The UK Pulse block and the Top 20 change both fit within 8 minutes.

Check `/api/health` for current numbers.

## Open to-dos

1. **TMDB key** (Tom). Wikipedia only covered 6 of 14 shows. Get a free key at themoviedb.org → Settings → API, add `TMDB_API_KEY` in Vercel and redeploy; every title is re-fetched automatically.
2. **Prolific budget** (Tom). Top up before about 3 Dec, or the daily study won't publish.
3. **Prolific quality filter.** Add an approval rate of 98% or more and at least 20 previous studies, to cut speeders (about 8% of completes).
4. **Drop live sport.** "Raw: <date>" (WWE) episodes appear in the chart and aren't really "what to watch" series. Exclude them in `surveyTitleSet`.
5. **Climbing list labels.** It's sorted by overall momentum but shows only reach change. Make the label match the ranking.
6. **Exact weighting targets.** Replace the approximate ONS figures in `UK_ADULT_TARGETS`, and check the GE2024 shares in `questionnaire.ts`.
7. **Name.** The current name is "Streaming Machine". Tom was weighing a rename; options discussed included Telly Verdict, Decider, Sofa Score and Worth Watching. "Watchworthy" is taken. The brand comes from `NEXT_PUBLIC_BRAND`.
8. **GWI Core hook module.** These are 5 questions for future fusion with GWI data (in the spec doc). They need GWI survey-team sign-off before adding.
9. **Health endpoint.** It's public and shows masked DB info plus aggregate counts. Consider protecting it with `CRON_SECRET` if the project becomes public.

## Other material (in Tom's work Claude account; not in this repo)

- **Spec doc** (Claude Docs). It covers product, metrics, weighting, fieldwork costing, data collected and the GWI Core hook module. Parts are stale: it still mentions 3 platforms and films. Export it as Word or Markdown to keep it.
- **Design canvas.** Concepts C (chosen: "The Chart", Dusk palette) and D, 10 palettes, and the two "people like me at the top" mock-ups (B, the sentence, was built). The live site already reflects the chosen design.

## Working on it

```bash
npm install
npm test             # vitest, 22 tests
npm run build
npx tsx scripts/make-demo.ts   # regenerate public/demo-snapshot.json (used when no DATABASE_URL)
npm run dev          # runs on demo data without a database
```

These are the files that matter most:

| File | What it does |
|---|---|
| `src/lib/pipeline.ts` | Daily run |
| `src/lib/questionnaire.ts` | All question wording and options |
| `src/lib/scoring.ts` | Viewer Score and snapshots |
| `src/lib/ukpulse.ts` | UK Pulse |
| `src/app/ChartDashboard.tsx` | Main dashboard |
| `src/app/LikeMe.tsx` | "Best for…" filter |
| `src/app/uk/page.tsx` | UK Pulse page |

To pick this up in a new Claude session: connect this repo and say "read HANDOVER.md".
