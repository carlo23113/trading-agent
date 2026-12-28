# Local checkout

Use Node 24.16 with Corepack, Docker Compose v2 or newer and uv 0.10.9 on macOS or Linux. uv provisions Python 3.12. From the repository root run

```sh
corepack enable
pnpm install --frozen-lockfile
uv sync --locked --project services/analysis
pnpm init:local
docker compose up -d --wait postgres redis
pnpm db:migrate:dev
pnpm db:seed:fixtures
pnpm dev
```

Run init once instead of copying the template. It creates a private random local .env and refuses overwrites. Keep the file for the lifetime of the database volume. PostgreSQL uses 127.0.0.1 port 55432, Redis 6379. The migration job runs on the host after Compose health checks. Migration 0001 adds the simulated datasets table. Migration 0002 adds immutable market and account evidence. Migration 0003 adds [strategy research](strategy.md). Migration 0004 adds [calendar evidence](calendar.md) and market snapshot revisions. Migration 0005 adds the [decision journal](decisions.md). Migration 0006 adds the [risk ledger and simulator](risk.md). Migration 0007 adds [synthetic backtest reports](backtests.md). See [market data](market.md). Seeding by checksum is repeatable. Use an empty project database. Never aim these commands at an existing broker or production database.

Open http://127.0.0.1:3000 and refresh after startup. API port 3100 serves /api/v1/health and /api/v1/ready. Readiness checks the seeded market snapshot, Redis and analysis on port 8000. The worker evaluates the seeded snapshot once on startup and logs a heartbeat. No account login or trading is possible. Stop with Ctrl-C. Keep Compose up for verification.

```sh
pnpm generate
git diff --exit-code -- packages/contracts
pnpm lint
pnpm typecheck
pnpm test
pnpm exec playwright install chromium --only-shell
pnpm test:e2e
docker compose down
```

The browser suite builds first and starts its own services on ports 3300, 3310 and 8300. Use pnpm build for a standalone build. Compose down retains the database volume. Run the same startup sequence without init to restart. No migration rollback or previous schema is required for a fresh checkout. Export any wanted fixtures before discarding a disposable volume.

Root package scripts use uv from PATH when available and fall back to .tools/bin/uv. With the local binary, use `./.tools/bin/uv sync --locked --project services/analysis` for initial setup. Both `npm run dev` and `pnpm dev` use the same runner. Keep pnpm installed for the web workspace.
