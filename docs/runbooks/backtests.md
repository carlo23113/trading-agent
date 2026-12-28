# Phase 6 synthetic replay

## Run and verify

Use the [foundation setup](foundation.md). Install locked dependencies and synchronize the analysis environment before going offline. Run from the repository root with Git available. The replay launches Python with uv offline, uses the local mock unconditionally and needs no account or provider credential.

```sh
pnpm backtest
pnpm backtest --verify <report-digest>
```

Replace the placeholder with the 64-character directory name printed by the first command. Verification regenerates the dataset, reuses the archived mock results, checks source/version pins and compares every file byte for byte. Run on the original commit and source tree. Preserve the archive if verification fails. Check the commit, lockfiles, generated contracts, dataset and cache before rerunning. Do not edit an existing run to match a new result.

For dashboard access, start local PostgreSQL and Redis and run the following with the old dev process stopped.

```sh
pnpm db:migrate:dev
pnpm backtest:save
npm run dev
```

Migration 0007 adds backtest runs and trades. Saving the same digest again is idempotent. Open http://127.0.0.1:3000 and refresh. Under Historical replay, select a trial and switch between equity and drawdown. Chart points follow observation order with equal spacing. Hover for UTC and USD values. The authenticated fixture reader supports GET /api/v1/backtests/latest and GET /api/v1/backtests/{digest}/trades. The summary route also accepts a digest.

## Interpret the archive

Each reports/backtests/{digest} folder contains dataset.json with the manifest, synthetic bars, ticks and calendar versions, mock.json with exact requests and responses, report.json with policies and metrics, decisions.csv, equity.csv and summary.md. The archive is ignored by Git. Preserve it alongside the commit for reproduction.

- Weekly windows have 1,152 synthetic M5 warmup bars. The existing aggregator supplies higher timeframes. UTC marks define availability. The strategy applies London and New York local sessions. The synthetic generator includes weekend warmup bars, predetermined exits and a narrow sample of trend and conflict regimes.
- Windows 1–4 are development, 5–8 validation and 9–12 holdout. Expanding evaluation folds stop before the next warmup. No training, tuning or selection takes place. These fixed synthetic evaluations do not substitute for unseen market tests.
- BASELINE and MOCK retain the original policy. Both reject seven setups on risk constraints. Three windows have blackouts and two have conflicting trends. NO_TRADE is the flat control.
- LOW_COST and LOW_COST_MOCK use a hypothetical one-tick adverse move per leg and reduced costs. The remaining drills change one stress condition against that schedule. GAP forces a move through the stop. LATENCY delays execution beyond the observed window. OUTAGE removes executable ticks. Missing calendar and missing model runs must produce no fills.
- Turnover is two-sided USD notional. Spread is measured against midpoints and slippage against executable quotes. Both are already embedded in net results. Fees, commission, financing and rounding reconcile to the additional charged amount. R uses the initial estimated loss. Null ratios have insufficient observations or a zero denominator.
- Marked equity joins independent fixed-stake P&L increments. Time underwater includes elapsed gaps to recovery or the last mark. Exposure divides held time by observed seven-second windows. Ratios use weekly fixed-stake returns with a zero benchmark and no annualization. The two-event circular block bootstrap is illustrative only. There are no partial fills in this study. Phase 5 tests cover partial and ambiguous fills separately.

No generated run promotes a strategy, modifies a paper risk limit or enables demo or live execution.
