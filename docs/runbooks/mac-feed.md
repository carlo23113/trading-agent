# Read-only MT5 demo chart on macOS

GoldDemoFeed is an MQL5 custom indicator for a dedicated MT5 demo terminal on the same Mac. It exports prices only. Keep Algo Trading off. No WebRequest permission, DLL, password, broker API token, external service or Windows VPS is required.

## Connect

1. Stop the old development process with Ctrl+C in its terminal and restart with `npm run dev`. Use the existing local database and fixture setup. A newly added Nest route requires a full restart.
2. In MT5, verify the demo account and open the broker's gold chart. Supported chart names are XAUUSD, XAUUSD.demo, XAUUSDm and GOLD. The terminal must identify the base and profit currencies as XAU and USD.
3. Choose View → Navigator, right-click Indicators and select Refresh. Drag GoldDemoFeed onto that chart and confirm. Attach it to only one chart. Leave MT5 running.
4. Open http://127.0.0.1:3000. The badge changes to MT5 DEMO · READ ONLY after a fresh quote and synchronized history arrive. Choose View paper replay to inspect the independent December 1 fixture.

If installing on a different Mac, use MetaEditor to compile services/mac-feed/GoldDemoFeed.mq5 under MQL5/Indicators in that terminal's data folder. Alternatively run `sh scripts/compile-mac.sh` from the project root with the standard MetaQuotes macOS installation, then copy the source and compiled file from the printed build folder into MQL5/Indicators. Refresh Navigator. Do not overwrite an unrelated indicator.

## Verify the connection

Check MT5's Experts log for GoldDemoFeed messages. Quotes require a connected demo account, fresh ticks, synchronized M5/M15/H1/H4 candles and an accurate Mac clock. Version 1.01 pauses during a disconnect and resumes only after verifying the original demo login, server and symbol. A detected account change stops the timer. Verify the dedicated demo account before reattaching. To reload an older stopped copy, remove GoldDemoFeed from the chart, refresh Indicators in Navigator and attach it once. During closed sessions the page may initially show the historical fixture. Once demo data is on screen it stays visibly stale after three seconds without fresh ticks. It never silently turns into a simulated quote.

The standard terminal data folder is under ~/Library/Application Support/net.metaquotes.wine.metatrader5/drive_c/Program Files/MetaTrader 5. The indicator replaces MQL5/Files/GoldDemoFeed-v1.json on each observed quote change, at most once per second. The API reads this fixed file only. Custom installations may use a different data directory. Do not use symlinks. The authenticated route is GET /api/v1/market/demo-chart. A 404 from the local API usually means the old process is still running. The dashboard uses a same-origin Nuxt relay and keeps the reader token on the server.

The last candle is forming. The display uses the current broker UTC offset for all candles, rounded to 15 minutes. Older timestamps across daylight-saving changes can be off. Treat the local file as untrusted. It supports read-only technical analysis. It cannot drive risk, execution or backtests. Paper activity stays separate. Remove the indicator from the chart to stop exporting. The last price-only file remains on disk and expires automatically.

## Closed-candle research

Apply `pnpm db:migrate:dev` and restart `npm run dev` after upgrading. The existing indicator needs no changes. The worker sends up to 48 closed candles per timeframe to local Python. Look below the chart for the mock trend review and trend pullback evidence. The review always waits because the demo feed lacks a verified economic calendar. Display precision approximates tick size. Session gaps are counted and never filled.

The strategy evaluates at observation time. An M5 trigger expires 60 seconds after close. Research updates on corrections, new bars and trigger expiry. A stale quote hides the review. If the panel stays pending, check the worker, migration and analysis service and confirm all four timeframes have a recently closed bar. Removing the indicator stops updates. Previously recorded closed bars and results remain in the local database.

## Demo context version 2

Restart the development stack after updating. Keep the existing indicator attached. The worker stores a new observation on the next fresh export. Older reports retain their original schema and identity.

The USD panel uses four selected dates from the [official January 2027 BLS list](https://www.bls.gov/schedule/2027/01_sched_list.htm). The review timestamp, source, revision and normalized event hash travel with the report. The panel switches between PHT and UTC. Each window spans 30 minutes before and after the scheduled release. Coverage is always partial. A past window says nothing about publication. The snapshot does not refresh itself or contain actuals, previous values or forecasts. Keep older vintages intact when adding a reviewed revision and bump the context version. Never use this panel to clear a blackout.

The local M5 model groups the previous 24–47 consecutive closed high–low ranges into two clusters. It compares the last closed range with those centers. HIGHER and LOWER describe range size only. A gap resets the sample. Flat history, tiny clusters and insufficient data return UNAVAILABLE. No external inference or model credentials are required. The separate mock decision remains WAIT.
