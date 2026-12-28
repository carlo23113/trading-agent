# Phase 2 strategy research

For a fresh checkout follow [local setup](foundation.md). For an existing Phase 1 installation keep your database and .env. Stop the old runner before restarting it.

```sh
pnpm install --frozen-lockfile
docker compose up -d --wait postgres redis
pnpm db:migrate:dev
pnpm db:seed:fixtures
npm run dev
```

Migration 0003 adds strategies, strategy_evaluations and strategy_candidates. It leaves market data untouched. The local worker reads the latest verified PAPER snapshot, requests analysis on loopback and saves one immutable evaluation per snapshot, strategy and feature version. The stored strategy includes its parameters and Python source hash. Change the version alongside any source or parameter change and update contract pins and tests. A conflicting result cannot replace prior evidence.

Open http://127.0.0.1:3000 and refresh after worker startup. The seeded replay shows **No setup** because the H1 slope is positive and H4 negative. Expand the evidence table for availability times and source hashes. Prices and times are historical simulation. The [Phase 3 snapshot](calendar.md) adds synthetic calendar coverage and an active entry blackout. The separate research record never grants entry eligibility. Research candidates are not broker orders, approvals or LLM decisions.

If the worker logs REPLAY_UNAVAILABLE during startup, it retries with delays up to 30 seconds. For repeated errors verify migration and seed, analysis readiness and code versions. Restart the full stack to rotate local tokens. Previously verified historical evidence can still appear during an analysis outage.

## Reproducibility

Run `pnpm research:replay` without the stack to regenerate the fixture, analyze the same cutoff locally and check the result against the TypeScript contracts. This uses the locked Python environment. The command performs no database writes. Run `pnpm test` for synthetic mirrored setups, negative cases and golden vectors. Run `pnpm test:e2e` with Compose running to compare the persisted result with offline replay and exercise the dashboard.

## Baseline hypothesis

Only trend_pullback_v1 version 1.0.0 is enabled for research. All other registry entries are disabled. Parameters are frozen in the Python model. Offline experiments may pass a new Parameters instance. The worker accepts the pinned baseline only.

- Use the latest 48 closed bars per timeframe where available. The fixed replay has 47 H4 bars. Reject noncontiguous, forming, future, stale or delayed inputs beyond the cutoff.
- Use weekday sessions from 08:00 inclusive to 17:00 exclusive in either Europe/London or America/New_York. These are research windows without holiday modeling.
- Seed EMA20 from the first 20 closes and require a subsequent slope observation. H1 and H4 must agree on close versus EMA and slope sign.
- The M15 range must intersect the preceding EMA20 within five ticks. A later closed M5 candle must have a body in the same direction.
- Require a strict M5 swing low for BUY or high for SELL with two bars on either side. Ties fail. The pivot becomes observable when the second following candle is available. A later adverse close more than one tick beyond the swing invalidates it.
- Use Wilder ATR14 on M5 with a mean true-range seed. Entry bounds are two ticks around the trigger close. Place the stop beyond the swing by the larger of one tick or 25% of ATR, rounding outward to the tick. The target is two times the distance to the stop from the least favorable envelope price. The candidate expires 60 seconds after the trigger close.

These thresholds have no validated profitability. Costs, economic context, broker preflight and risk sizing are outside this phase.
