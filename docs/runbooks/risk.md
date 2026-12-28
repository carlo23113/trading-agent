# Phase 5 risk and simulation

## Upgrade and verify

With the Phase 4 worker stopped and local PostgreSQL and Redis running, use the existing private environment and run

```sh
pnpm db:migrate:dev
pnpm db:seed:fixtures
npm run dev
```

Migration 0006 adds risk policies, account ledgers, checks, reservations, order intents, outbox and risk events. It leaves market and decision evidence in place. Keep the database volume. For new installations follow [local setup](foundation.md).

Open http://127.0.0.1:3000 and refresh after worker startup. The authenticated reader uses `GET /api/v1/accounts/paper-1/risk`. Expect simulated USD equity of 10000, a 25.00 per-trade ceiling, zero reserved and open risk and a paused account unless previously halted. WAIT comes from the existing calendar blackout. The ceiling is a calculation only. If the ledger is unavailable, verify the migration, fixture seed and worker output. Leave entries disabled.

## Offline drill

Run `pnpm risk:replay`. A separate in-memory scenario sizes 0.23 simulated lots at 24.02 estimated loss. A later quote fills the order. Entries pause and a gap through the stop produces a 35.52 simulated loss including costs. This demonstrates that an adverse fill can exceed the estimate. It creates no database position and uses no broker.

The explicit fixture settings live in packages/test-fixtures/risk.ts. They include a synthetic USD contract, cost schedule, slippage, spread, drift, margin, cooldown and weekday session. The calculator checks both executable sides, rejects off-grid levels, sizes down by volume step and recomputes all estimates. Timestamps follow replay time. The ledger uses UTC midnight marks, reconciled cash flows, marked equity and incremental remaining position risk. Missing boundary evidence or unexplained balance movements halt entries. These assumptions apply only to the fixtures.

## Emergency procedure

- Run `pnpm risk:stop PAUSE_ENTRIES` locally to increment the epoch and invalidate pending approvals. Managed protection continues in the simulator when subsequent quotes arrive.
- Run `pnpm risk:stop HALT` to persist a lock across worker restarts. This is intentionally one-way in this release. Review the ledger, risk events, open positions, reservations and decision evidence before considering any future recovery. Do not delete evidence to clear the lock.
- For an uncertain outcome, retain the reservation. Never resend the open. Match the intent to simulated evidence before recording rejection or a fill. A partial fill leaves managed exposure even after cancelling the remainder.
- For missing protection, the simulator models a single repair of the original levels. Failed repair locks the account and requests a close on the next verified quote. Without a quote the position remains unresolved. Confirm closure in the position history.
- FLATTEN is exercised in the isolated database drill. It requires the managed intent ID, matching version, explicit account and ID confirmation, and fresh quote. It cannot issue a broker command. There is no browser control or broker connection in this phase.
- Run `pnpm test:e2e` to exercise race, rollback, restart, unknown, partial and flatten paths in disposable local schemas. Keep this project off public networks. Access to the private local database is privileged.
