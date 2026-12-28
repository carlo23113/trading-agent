# Phase 3 calendar replay

The economic events, estimates and actual values are synthetic test cases. No external provider, real-world publication or broker is involved. For a clean checkout use [local setup](foundation.md). For an existing checkout keep .env and the database volume. Stop the previous development runner with Ctrl+C, then run

```sh
pnpm install --frozen-lockfile
docker compose up -d --wait postgres redis
pnpm db:migrate:dev
pnpm db:seed:fixtures
npm run dev
```

Open http://127.0.0.1:3000 and refresh after worker startup. Restart all services together after backend changes. Nuxt can reload while the API is still running older compiled code. The server-only credentials rotate on each full restart.

## What to expect

The dashboard uses the fixed cutoff 2026-12-01T14:05:02Z. Manila time is the default. The calendar and chart each have their own zone control. The chart marks a publication on the closed bar containing its release time. Expand the calendar to inspect source health, initial estimates, publication and observation times, revisions and merged windows. The remaining interval uses the replay clock and stays fixed on refresh.

The CPI fixture has a 0.2% forecast, 0.4% release and a 0.3% revision known at cutoff. Its surprise is +0.1 percentage points. A later revision is excluded. PPI has no observed actual. Its window overlaps CPI, blocking entries until 14:45 UTC, subject to another check. The two later FOMC events have distinct identities and overlapping windows. The technical engine still records its independent research result.

Run `pnpm calendar:replay` to normalize the Python provider fixtures again and compare their report hash against the checked-in vintage. Run `pnpm research:replay` for the linked strategy output. Neither command requires a database. No API key is needed.

## Gate and persistence

Migration 0004 preserves old market snapshots as revision 1. It replaces the unique feed/time index with a unique feed/time/revision index and adds economic_events, economic_event_versions, macro_snapshots and macro_event_versions. Seed links revision 2 and validates all hashes within the same transaction. Repeated runs reuse the same content. Use a new revision for future input changes. Never edit earlier observations to resolve a mismatch.

The server authenticates GET /api/v1/calendar using the local reader token. Supply whole-second UTC from and to parameters spanning at most seven days. The interval includes its start and excludes its end. Only event rows are filtered. Risk and windows cover the full snapshot. Missing links or invalid hashes cause an unavailable response. Do not infer a clear calendar from an empty table.

Policy 1.0.0 merges high-impact USD intervals from 30 minutes before the earlier of schedule and release through 30 minutes after the later time, excluding the end instant. Stale health over 900 seconds, unverified coverage, late or changed schedules, unresolved conflicts, unknown status, missing required actuals, or unstable spread or volatility independently block new entries. Worker logs and the dashboard surface alerts. Restoring health requires fresh verified evidence. A clear calendar alone never starts trading.

Surprise uses the last compatible forecast ingested before publication. Standardization needs 20 to 60 distinct comparable prior observations and nonzero sample deviation. The bundled fixture lacks that history. No directional prediction is made. Unscheduled news detection, licensed sources, broker orders and position management remain outside this replay.
