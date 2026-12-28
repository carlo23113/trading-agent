# Phase 1 market replay

For a new checkout follow [local setup](foundation.md). For an existing Phase 0 installation retain .env and the database. Stop the old development runner and run

```sh
pnpm install --frozen-lockfile
docker compose up -d --wait postgres redis
pnpm db:migrate:dev
pnpm db:seed:fixtures
npm run dev
```

Migration 0002 adds bars, quotes, instrument specs, account snapshots and market snapshots with append-only row triggers. Database owners remain trusted. Seed writes the synthetic dataset and evidence in one transaction. Repeating the same seed verifies links and reuses matching hashes. If the seed fails, check schema and database access. Preserve evidence and use a new feed version for changed inputs.

The overview at http://127.0.0.1:3000 reads one fixed historical replay unless the optional [Mac demo chart](mac-feed.md) is receiving fresh quotes. The synthetic session runs continuously over 2,304 M5 intervals. It does not model exchange hours. The snapshot at 2026-12-01T14:05:02Z references 48 closed candles each for M5, M15 and H1 and 47 for H4. The clock is two seconds beyond the quote, within the three-second fixture limit. Wall-clock age on the page is separate. Snapshot revision 2 links the [synthetic calendar](calendar.md). Its news blackout blocks entry. Refresh reads the same snapshot.

Nest requires a temporary server-side bearer credential for GET /api/v1/market/snapshot/latest?accountId=paper-1 and /api/v1/market/bars. Bars accepts symbol XAUUSD, tf M5/M15/H1/H4 and whole-second UTC from and to spanning at most ten days. It returns only complete bars within the latest snapshot window. The trading worker consumes synthetic data only. The optional demo display has its own price-only endpoint.

## Optional Windows verification

No terminal is needed for CI. The bridge has only been exercised against fake terminal objects. Never use a shared or real account terminal. MT5 initialization can launch the specified executable using cached credentials. Only after separately configuring a dedicated demo-only Windows user, manually confirm the correct terminal, account and server. Keep automated trading disabled. Do not store any terminal password in the project.

On that isolated host use Python 3.12 x64 and uv sync --locked inside services/mt5-bridge. Provision through protected service configuration

- TRADING_MODE=DEMO, MT5_READ_ONLY=true and both live flags false
- MT5_TERMINAL_PATH pointing to the dedicated terminal64.exe, MT5_EXPECTED_DEMO_ACCOUNT, MT5_EXPECTED_DEMO_SERVER and MT5_SYMBOL matching XAUUSD, XAUUSD.demo or XAUUSDm
- BRIDGE_CERT, BRIDGE_KEY and BRIDGE_CLIENT_CA paths for mutually authenticated TLS and a random BRIDGE_READER_TOKEN of at least 32 ASCII characters

The separate entry point is python -m app.main. It binds only Windows loopback port 8443. Keep it private. Use an authorized local mTLS client with bearer authentication for GET /internal/v1/health, /demo-check, /account, /instruments, /quotes and /bars under the same prefix. Health is process-only. Inspect trade mode, metadata and timestamps before relying on reads. The account broker clock is the most recent validated symbol tick, not a broker account update guarantee. Bars start at index one. Only continuous UTC-aligned history is accepted. Sessions, holidays, broker-specific H4 alignment or gaps can therefore cause rejection. Do not weaken checks to bypass missing data. Stop on any discrepancy. No positions, history or execution endpoint is exposed.
