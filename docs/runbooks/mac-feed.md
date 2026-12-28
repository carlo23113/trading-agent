# Read-only MT5 demo chart on macOS

GoldDemoFeed is an MQL5 custom indicator for a dedicated MT5 demo terminal on the same Mac. It exports prices only. Keep Algo Trading off. No WebRequest permission, DLL, password, broker API token, external service or Windows VPS is required.

## Connect

1. Stop the old development process with Ctrl+C in its terminal and restart with `npm run dev`. Use the existing local database and fixture setup. A newly added Nest route requires a full restart.
2. In MT5, verify the demo account and open the broker's gold chart. Supported chart names are XAUUSD, XAUUSD.demo, XAUUSDm and GOLD. The terminal must identify the base and profit currencies as XAU and USD.
3. Choose View → Navigator, right-click Indicators and select Refresh. Drag GoldDemoFeed onto that chart and confirm. Attach it to only one chart. Leave MT5 running.
4. Open http://127.0.0.1:3000. The badge changes to MT5 DEMO · READ ONLY after a fresh quote and synchronized history arrive. Choose View paper replay to inspect the independent December 1 fixture.

If installing on a different Mac, use MetaEditor to compile services/mac-feed/GoldDemoFeed.mq5 under MQL5/Indicators in that terminal's data folder. Alternatively run `sh scripts/compile-mac.sh` from the project root with the standard MetaQuotes macOS installation, then copy the source and compiled file from the printed build folder into MQL5/Indicators. Refresh Navigator. Do not overwrite an unrelated indicator.

## Verify the connection

Check MT5's Experts log for GoldDemoFeed messages. Quotes require a connected demo account, fresh ticks, synchronized M5/M15/H1/H4 candles and an accurate Mac clock. Version 1.01 and later pause during a disconnect and resumes only after verifying the original demo login, server and symbol. A detected account change stops the timer. Verify the dedicated demo account before reattaching. To reload an older stopped copy, remove GoldDemoFeed from the chart, refresh Indicators in Navigator and attach it once. During closed sessions the page may initially show the historical fixture. Once demo data is on screen it stays visibly stale after three seconds without fresh ticks. It never silently turns into a simulated quote.

The standard terminal data folder is under ~/Library/Application Support/net.metaquotes.wine.metatrader5/drive_c/Program Files/MetaTrader 5. The indicator replaces MQL5/Files/GoldDemoFeed-v1.json on each observed quote change, at most once per second. The live quote reader uses this fixed file. Extended chart history uses separate files described below. Custom installations may use a different data directory. Do not use symlinks. The authenticated route is GET /api/v1/market/demo-chart. A 404 from the local API usually means the old process is still running. The dashboard uses a same-origin Nuxt relay and keeps the reader token on the server.

The last candle is forming. The display uses the current broker UTC offset for all candles, rounded to 15 minutes. Older timestamps across daylight-saving changes can be off. Treat the local file as untrusted. It supports read-only technical analysis. It cannot drive risk, execution or backtests. Paper activity stays separate. Remove the indicator from the chart to stop exporting. The last price-only file remains on disk and expires automatically.

## Closed-candle research

Apply `pnpm db:migrate:dev` and restart `npm run dev` after upgrading. Extended chart history needs version 1.02. The worker sends up to 48 closed candles per timeframe to local Python. Look below the chart for the mock trend review and trend pullback evidence. The review always waits because the demo feed lacks a verified economic calendar. Display precision approximates tick size. Session gaps are counted and never filled.

The strategy evaluates at observation time. An M5 trigger expires 60 seconds after close. Research updates on corrections, new bars and trigger expiry. A stale quote hides the review. If the panel stays pending, check the worker, migration and analysis service and confirm all four timeframes have a recently closed bar. Removing the indicator stops updates. Previously recorded closed bars and results remain in the local database.

## Demo context version 2

Restart the development stack after updating. Keep the existing indicator attached. The worker stores a new observation on the next fresh export. Older reports retain their original schema and identity.

The USD panel uses four selected dates from the [official January 2027 BLS list](https://www.bls.gov/schedule/2027/01_sched_list.htm). The review timestamp, source, revision and normalized event hash travel with the report. The panel switches between PHT and UTC. Each window spans 30 minutes before and after the scheduled release. Coverage is always partial. A past window says nothing about publication. The snapshot does not refresh itself or contain actuals, previous values or forecasts. Keep older vintages intact when adding a reviewed revision and bump the context version. Never use this panel to clear a blackout.

The local M5 model groups the previous 24–47 consecutive closed high–low ranges into two clusters. It compares the last closed range with those centers. HIGHER and LOWER describe range size only. A gap resets the sample. Flat history, tiny clusters and insufficient data return UNAVAILABLE. No external inference or model credentials are required. The separate mock decision remains WAIT.

## Automatic BEA schedule

Apply `pnpm db:migrate:dev` once and restart the development stack. A fresh local demo export starts the worker's ten-minute refresh of the [official BEA calendar](https://www.bea.gov/news/schedule/ics/online-calendar-subscription.ics). Only the fixed public subscription is requested. No quotes or credentials are sent. Fixture browser tests and CI skip the fetch. Stopping the indicator stops polling after the export expires.

The panel lists selected GDP and personal income and outlays releases within 90 days, including the 30-minute window either side of each release. UTC timestamps come from the provider. Each accepted observation records a payload hash, provider identifiers, sequence numbers and observation time in demo_bea. A failed refresh leaves the previous observation usable for up to 15 minutes from its receipt. Older schedules disappear. Check worker logs for BEA_UNAVAILABLE. Coverage stays partial. The BLS panel remains a separate dated snapshot. Neither source verifies actuals, consensus or trading eligibility.

## Optional OpenAI highlight

The separate mock review stays at WAIT. The default highlight setting is off. No provider account is needed for the local model. Only after accepting API costs and confirming permission to share the derived observations, follow the [provider controls](decisions.md#provider-controls) and set `DEMO_OPENAI_REVIEW=once` in the launching shell. Use the pinned model, LLM_PROVIDER and LLM_ALLOW_PAID settings there. Inject OPENAI_API_KEY through a secret manager outside the repository. Never paste it into chat, source files or the project .env. Restart the stack. The shared provider settings also affect the paper selector.

On the next uncached report with two supported facts, the analysis process may make one request. Restarting resets this per-process allowance. The request includes a snapshot digest, trend labels, range centers and two fact labels. The only output allowed is the selection of a supplied fact. No orders, trade directions, arbitrary text, calendar clearance or account data are available. The highlight is informational. The timeout is at most 1.5 seconds. Failures may still be billed. After the attempt, subsequent uncached observations show LIMIT. Existing reports retain their recorded status. To disable, unset DEMO_OPENAI_REVIEW and the provider key, restore mock defaults and restart.

## One-time terminal review

With a fresh demo feed, run `npm run demo:review` from a second local terminal. The command requires interactive confirmation for one potentially billable request. Enter the key only at the hidden prompt or supply it from a secret manager using OPENAI_API_KEY. Keep the key out of chat, source files and the root .env. A fresh snapshot is read after confirmation. The terminal displays the outcome. No dashboard restart or configuration changes are needed. Each invocation requires new confirmation. A timeout can still incur charges. This command never retries.

## Dashboard reviews and private key

Run `npm run demo:key` in a local terminal at the project root. Paste the OpenAI API key at the hidden prompt. The command creates `services/analysis/.env` with mode 0600 and a single OPENAI_API_KEY entry. The file is plaintext and ignored by Git. Keep it out of shared backups. Re-run the command to rotate the key. The default paper provider stays MOCK. Both manual review commands can use the saved key.

Stop any separate `npm run demo:auto` process with Ctrl+C. Restart `npm run dev` and open the local dashboard. With fresh demo quotes, turn on Auto AI review and confirm the cost limit. Use the same switch to stop future requests. An in-flight request may still finish. Closing the browser leaves the server running. Restarting the API resets the switch to off. The dashboard only controls its own monitor. Failed requests stop the monitor. Allow time for the next eligible M5 close.

## Extended chart history

Reload GoldDemoFeed v1.02 once through the chart's Indicators List and Navigator. Keep Algo Trading off. Choose any standard MT5 timeframe. The first request loads up to 2,048 bars. Load older adds one page. Load all continues to the oldest available candle for the selected timeframe. Fit loaded resets the zoom. MT5 history settings and broker availability determine the limit. Extra intervals refresh by polling. The four original intervals retain their quote stream and the strategy still uses up to 48 closed bars.

Only one history request is served at a time. In MQL5/Files, GoldDemoHistory-v1.txt carries a short-lived request ID, timeframe index, paging boundary and timestamp. GoldDemoHistory-v1.json returns prices. The indicator reads no browser-supplied paths. It checks demo identity and symbol before publishing. A missing or stale reply never replaces the quote or strategy feed. If timeframes fail to load, check the indicator version and allow MT5 to synchronize history.

## Optional terminal monitor

Apply `pnpm db:migrate:dev` once. Start or restart `npm run dev` with the default mock provider. Confirm fresh demo quotes. From a second local terminal in the project root run `npm run demo:auto`. Read the recurring charge prompt and type YES to opt in. Enter the API key only at the hidden prompt. Leave this terminal open. Ctrl+C stops the monitor independently of the dashboard. No key is saved by the command. The monitor does not restart itself.

The monitor checks every three seconds. A fresh export and a verified local report in the first minute after M5 close are required. A setup on that close takes priority over the scheduled review. A later correction revealing a setup can trigger one additional review during that minute. Repeated polls, restarts and multiple monitors share database deduplication. There is no catch-up billing. Insufficient trend or range evidence skips inference. The existing strict descriptive highlight selects a supported observation. The dashboard translates the label into a sentence alongside the strategy reason. The decision remains WAIT.

Automatic reviews share an estimated USD 0.50 daily limit reset at midnight Asia/Manila. Manual and other applications' requests are separate. Each attempt reserves USD 0.013440 before provider access using 16,384 input and 256 output tokens at [GPT-5.4 mini standard rates](https://developers.openai.com/api/docs/models/gpt-5.4-mini). A successful result replaces that reservation with a conservative estimate rounded up to the nearest microdollar. Unknown or failed calls retain their reservation. PENDING can indicate interruption. A provider failure stops the monitor. Inspect the terminal before starting again. No automatic retry is issued. The local ledger cannot enforce a provider account limit or predict price changes. Check provider limits separately.

The demo dashboard shows up to ten recent historical entries while the demo chart is available. The local database retains the append-only attempts and outcomes. No entry authorizes trading.
