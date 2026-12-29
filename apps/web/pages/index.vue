<script setup lang="ts">
import createClient from "openapi-fetch";
import type { paths } from "../../../packages/contracts/client";
const origin =
  process.env.FIXTURE_E2E === "1"
    ? "http://127.0.0.1:3310"
    : "http://127.0.0.1:3100";
const { data } = await useAsyncData("probes", async () => {
  if (!import.meta.server)
    return {
      online: false,
      ready: false,
      replay: null,
      lag: 0,
      calendar: null,
      journal: null,
      risk: null,
      backtest: null,
      issue: "Service unavailable",
    };
  const api = createClient<paths>({ baseUrl: origin, redirect: "error" });
  const health = await api
    .GET("/api/v1/health", { signal: AbortSignal.timeout(2000) })
    .catch(() => null);
  const h = health?.data;
  const online =
    h?.mode === "PAPER" &&
    h.state === "PAUSED" &&
    h.entriesEnabled === false &&
    h.source === "SIMULATED";
  const readiness = online
    ? await api
        .GET("/api/v1/ready", { signal: AbortSignal.timeout(6000) })
        .catch(() => null)
    : null;
  const market =
    online && process.env.MARKET_READ_TOKEN
      ? await api
          .GET("/api/v1/market/snapshot/latest", {
            params: { query: { accountId: "paper-1" } },
            headers: {
              Authorization: "Bearer " + process.env.MARKET_READ_TOKEN,
            },
            signal: AbortSignal.timeout(4000),
          })
          .catch(() => null)
      : null;
  const view = market?.data;
  const replay =
    view?.snapshot.source === "SIMULATED" && view.quote.source === "SIMULATED"
      ? view
      : null;
  const date = (offset: number) =>
    new Date(Date.parse(replay?.snapshot.asOf ?? "") + offset)
      .toISOString()
      .replace(".000Z", "Z");
  const calendar = replay
    ? await api
        .GET("/api/v1/calendar", {
          params: { query: { from: date(-86400000), to: date(86400000) } },
          headers: { Authorization: "Bearer " + process.env.MARKET_READ_TOKEN },
          signal: AbortSignal.timeout(4000),
        })
        .catch(() => null)
    : null;
  const journal = replay
    ? await api
        .GET("/api/v1/accounts/{id}/decisions", {
          params: { path: { id: "paper-1" }, query: { limit: 10 } },
          headers: { Authorization: "Bearer " + process.env.MARKET_READ_TOKEN },
          signal: AbortSignal.timeout(4000),
        })
        .catch(() => null)
    : null;
  const risk = replay
    ? await api
        .GET("/api/v1/accounts/{id}/risk", {
          params: { path: { id: "paper-1" } },
          headers: { Authorization: "Bearer " + process.env.MARKET_READ_TOKEN },
          signal: AbortSignal.timeout(4000),
        })
        .catch(() => null)
    : null;
  const history = replay
    ? await api
        .GET("/api/v1/backtests/{id}", {
          params: { path: { id: "latest" } },
          headers: { Authorization: "Bearer " + process.env.MARKET_READ_TOKEN },
          signal: AbortSignal.timeout(4000),
        })
        .catch(() => null)
    : null;
  const report = calendar?.data;
  const issue = !online
    ? "API unavailable. Check the local services."
    : !process.env.MARKET_READ_TOKEN ||
        [401, 404, 422].includes(market?.response.status ?? 0)
      ? "Restart the full development stack with npm run dev to load the current API and reader token."
      : "Check migrations and run pnpm db:seed:fixtures.";
  return {
    backtest: history?.data ?? null,
    risk: risk?.data ?? null,
    journal: journal?.data ?? null,
    calendar:
      report &&
      report.source === "SIMULATED" &&
      report.id === replay?.snapshot.macroSnapshotId &&
      report.asOf === replay.snapshot.asOf
        ? report
        : null,
    issue,
    online,
    ready: readiness?.data?.ready === true,
    replay,
    lag: replay
      ? Math.floor((Date.now() - Date.parse(replay.quote.brokerAt)) / 1000)
      : 0,
  };
});

type Payload =
  paths["/api/v1/market/demo-chart"]["get"]["responses"][200]["content"]["application/json"];
const monitor = ref<NonNullable<Payload["control"]>["state"] | "UNKNOWN">(
  "UNKNOWN",
);
const running = computed(
  () => monitor.value === "ON" || monitor.value === "LIMIT",
);
const switching = ref(false);
const toggleError = ref("");
async function toggleMonitor() {
  const action = running.value ? "off" : "on";
  if (
    action === "on" &&
    !window.confirm(
      "Enable paid OpenAI reviews for this local app session? Estimated limit $0.50 per Manila day. Trading stays disabled.",
    )
  )
    return;
  switching.value = true;
  toggleError.value = "";
  try {
    const res = await $fetch<NonNullable<Payload["control"]>>(
      "/api/auto-review",
      {
        method: "POST",
        headers: {
          "X-Review-Action": action,
          "Idempotency-Key": crypto.randomUUID(),
        },
        retry: 0,
      },
    );
    monitor.value = res.state;
  } catch {
    toggleError.value =
      action === "on"
        ? "Could not start. Save your key with npm run demo:key and check fresh demo quotes."
        : "Stop not confirmed. Check the local API or stop npm run dev.";
  } finally {
    switching.value = false;
  }
}
const auto = shallowRef<Payload["auto"]>(null);
const bea = shallowRef<Payload["bea"]>(null);
const focusText = {
  TREND_ALIGNMENT: "H1 and H4 trends agree.",
  TREND_CONFLICT: "H1 and H4 trends disagree.",
  WIDER_RANGE: "The M5 range falls in the wider cluster.",
  NARROWER_RANGE: "The M5 range falls in the narrower cluster.",
};
const research = shallowRef<Payload["research"]>(null);
const scheduleZone = ref("Asia/Manila");
function releaseTime(value: string) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: scheduleZone.value,
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}
const demo = shallowRef<Payload["feed"]>(null);
const account = shallowRef<Payload["account"]>();
const preview = shallowRef<Payload["preview"]>();
let accountExpiry: ReturnType<typeof setTimeout> | undefined;
const preferReplay = ref(false);
const fresh = ref(false);
const showingDemo = computed(() => !!demo.value && !preferReplay.value);
let timer: ReturnType<typeof setTimeout> | undefined;
let expiry: ReturnType<typeof setTimeout> | undefined;
let setupExpiry: ReturnType<typeof setTimeout> | undefined;
let disposed = false;
async function poll() {
  const response = await $fetch<Payload>("/api/demo-chart", {
    headers: { "X-Chart-Reader": "dashboard" },
    timeout: 2000,
    retry: 0,
    cache: "no-store",
  }).catch(() => null);
  if (disposed) return;
  if (!switching.value && response?.control)
    monitor.value = response.control.state;
  const next = response?.feed;
  clearTimeout(accountExpiry);
  account.value = undefined;
  preview.value = null;
  const age = next ? Date.now() - next.timeMs : Infinity;
  clearTimeout(expiry);
  clearTimeout(setupExpiry);
  if (
    next?.source === "DEMO_BROKER" &&
    next.mode === "DEMO" &&
    age >= -1000 &&
    age < 3000 &&
    next.timeMs >= (demo.value?.timeMs ?? 0)
  ) {
    demo.value = next;
    const view = response?.account;
    const elapsed = view ? Date.now() - view.tickMs : Infinity;
    if (
      view &&
      view.source === "DEMO_BROKER" &&
      view.symbol === next.symbol &&
      view.executionEnabled === false &&
      elapsed >= 0 &&
      elapsed < 3000
    ) {
      account.value = view;
      preview.value = response?.preview;
      accountExpiry = setTimeout(() => {
        account.value = undefined;
        preview.value = null;
      }, 3000 - elapsed);
    }
    bea.value = response?.bea ?? null;
    auto.value = response?.auto ?? null;
    research.value = response?.research ?? null;
    const setup = research.value?.analysis.candidates[0];
    if (setup) {
      const remaining = Date.parse(setup.expiresAt) - Date.now();
      if (remaining <= 0) research.value = null;
      else
        setupExpiry = setTimeout(() => {
          research.value = null;
        }, remaining);
    }
    fresh.value = true;
    expiry = setTimeout(() => {
      fresh.value = false;
    }, 3000 - age);
  } else fresh.value = false;
  timer = setTimeout(poll, 1200);
}
onMounted(() => {
  void poll();
});
onBeforeUnmount(() => {
  disposed = true;
  clearTimeout(accountExpiry);
  clearTimeout(timer);
  clearTimeout(expiry);
  clearTimeout(setupExpiry);
});
</script>
<template>
  <main>
    <header>
      <strong><span>◆</span> GOLD &nbsp; / &nbsp; XAUUSD</strong
      ><b>{{ showingDemo ? "MT5 DEMO · READ ONLY" : "PAPER · SIMULATED" }}</b>
    </header>
    <section>
      <small>SYSTEM OVERVIEW</small>
      <h1>
        {{
          data?.risk?.state === "HALTED"
            ? "Entries halted"
            : data?.online
              ? "Entries paused"
              : "Status unavailable"
        }}
      </h1>
      <p v-if="showingDemo">
        {{
          fresh
            ? "MT5 demo quotes · Display only"
            : "Demo feed stale · Showing last received data"
        }}
      </p>
      <p v-else>Fixture environment · Historical data only</p>
      <button
        v-if="demo"
        class="feed-switch"
        @click="preferReplay = !preferReplay"
      >
        {{ showingDemo ? "View paper replay" : "View MT5 demo" }}
      </button>
      <details v-else class="feed-help">
        <summary>Waiting for MT5 demo quotes · Setup</summary>
        Open a demo XAU/USD chart in MT5. Refresh Indicators in Navigator, then
        drag GoldDemoFeed onto the chart. Keep Algo Trading off. The chart
        switches automatically when fresh quotes arrive.
      </details>
    </section>
    <section
      v-if="showingDemo || running || monitor === 'FAILED'"
      class="review-control"
    >
      <button
        type="button"
        role="switch"
        aria-label="Automatic AI review"
        :aria-checked="running"
        :disabled="switching || (!running && (!fresh || monitor === 'UNKNOWN'))"
        @click="toggleMonitor"
      >
        <span></span> Auto AI review · {{ switching ? "Updating…" : monitor }}
      </button>
      <p>OpenAI · $0.50 daily estimate cap · Trading disabled</p>
      <p v-if="monitor === 'FAILED'" role="alert">
        Review stopped. Check your API key, quota and connection before
        restarting.
      </p>
      <p v-if="toggleError" role="alert">{{ toggleError }}</p>
    </section>
    <DemoAccountPanel
      v-if="showingDemo && demo?.symbol === 'XAUUSDm'"
      :account="fresh ? account : undefined"
      :preview="fresh ? preview : null"
    />
    <article v-if="showingDemo && demo" aria-label="MT5 demo chart">
      <div class="ticker">
        <strong>{{ demo.symbol }}</strong> Bid {{ demo.bid }} · Ask
        {{ demo.ask }} · Spread
        {{ (Number(demo.ask) - Number(demo.bid)).toFixed(demo.digits) }}
      </div>
      <p role="status">
        {{ fresh ? "Receiving quotes" : "STALE · Last quote" }} ·
        {{ new Date(demo.timeMs).toISOString() }}
      </p>
      <MarketChart
        :series="demo.series"
        :analysis="null"
        :calendar="null"
        :demo-digits="demo.digits"
        :demo-symbol="demo.symbol"
        :fresh="fresh"
        :key="demo.symbol"
      />
      <p>
        Demo data only · Execution disabled · Historical times use the current
        broker UTC offset.
      </p>
      <section v-if="auto" aria-label="Automatic review history">
        <h2>Automatic OpenAI reviews</h2>
        <p>
          Estimated usage including reservations · USD
          {{ (auto.usedMicro / 1000000).toFixed(6) }} /
          {{ (auto.limitMicro / 1000000).toFixed(2) }} · Resets at midnight
          Manila time
        </p>
        <p v-if="auto.usedMicro + 13440 > auto.limitMicro">
          Daily budget too low for another review.
        </p>
        <p v-if="!auto.entries.length">
          No automatic reviews yet. Enable Auto AI review above to start.
        </p>
        <template v-else>
          <p>Last 10 observations · Historical only · All decisions WAIT</p>
          <p v-for="entry in auto.entries" :key="entry.candle + entry.trigger">
            <strong
              >{{ releaseTime(entry.candle) }}
              {{ scheduleZone === "UTC" ? "UTC" : "PHT" }} ·
              {{ entry.trigger }} · {{ entry.status }}</strong
            >
            <br />{{
              entry.focus ? focusText[entry.focus] : "No verified highlight."
            }}
            Strategy · {{ entry.reason.replaceAll("_", " ") }} · USD
            {{ (entry.costMicro / 1000000).toFixed(6) }}
          </p>
        </template>
      </section>
      <section v-if="fresh" aria-label="BEA calendar">
        <h2>BEA · USD releases</h2>
        <template v-if="bea">
          <p>
            <a :href="bea.sourceUrl">Official subscription</a> · Checked
            {{ releaseTime(bea.observedAt) }}
            {{ scheduleZone === "UTC" ? "UTC" : "PHT" }} · Partial coverage
          </p>
          <p v-for="event in bea.events" :key="event.id">
            <strong
              >{{
                event.event === "GDP" ? "GDP" : "Personal income and outlays"
              }}
              · {{ releaseTime(event.scheduledAt) }}</strong
            >
            <br />Blackout {{ releaseTime(event.start) }} –
            {{ releaseTime(event.end) }}
            <strong
              v-if="
                demo.timeMs >= Date.parse(event.start) &&
                demo.timeMs < Date.parse(event.end)
              "
            >
              · Active</strong
            >
            <span v-else-if="demo.timeMs >= Date.parse(event.end)">
              · Past window</span
            >
          </p>
          <p>Schedule only · No forecasts or actuals · Entries blocked</p>
        </template>
        <p v-else>BEA schedule unavailable or stale · Entries blocked</p>
      </section>
      <template v-if="fresh && research">
        <section v-if="research.schedule" aria-label="BLS schedule">
          <h2>USD releases · Partial schedule</h2>
          <p>
            <a
              :href="research.schedule.sourceUrl"
              target="_blank"
              rel="noopener noreferrer"
              >BLS January 2027</a
            >
            · Snapshot {{ releaseTime(research.schedule.observedAt) }} ·
            Revision {{ research.schedule.revision }}
          </p>
          <button
            type="button"
            @click="
              scheduleZone = scheduleZone === 'UTC' ? 'Asia/Manila' : 'UTC'
            "
          >
            {{ scheduleZone === "UTC" ? "UTC" : "PHT" }} ↔
          </button>
          <p v-for="event in research.schedule.events" :key="event.event">
            <strong
              >{{ event.event }} · {{ releaseTime(event.scheduledAt) }}</strong
            >
            · Period {{ event.period }} <br />Blackout
            {{ releaseTime(event.start) }} – {{ releaseTime(event.end) }}
            <strong
              v-if="
                demo.timeMs >= Date.parse(event.start) &&
                demo.timeMs < Date.parse(event.end)
              "
            >
              · Active</strong
            >
            <span v-else-if="demo.timeMs >= Date.parse(event.end)">
              · Past window</span
            >
          </p>
          <p>
            Schedule only. No live updates, forecasts or actuals. Entries remain
            blocked.
          </p>
        </section>
        <section v-if="research.regime" aria-label="Local market model">
          <h2>M5 candle range · {{ research.regime.state }}</h2>
          <p>
            Local k-means · {{ research.regime.samples }} prior closed candles
          </p>
          <p v-if="research.regime.centers">
            The latest high–low range is closer to the
            {{ research.regime.state.toLowerCase() }} of two typical ranges ({{
              research.regime.centers.join(" / ")
            }}
            USD). This describes past movement only.
          </p>
          <p v-else>
            Waiting for enough consecutive candles with distinct ranges.
          </p>
        </section>
        <p v-if="research.summary && research.summary.status !== 'DISABLED'">
          OpenAI highlight · {{ research.summary.status }}
          <span v-if="research.summary.highlight">{{
            focusText[research.summary.highlight.focus]
          }}</span>
        </p>
        <h2>Mock AI review · {{ research.review.action }}</h2>
        <p>
          H1 trend {{ research.review.h1 }} · H4 trend
          {{ research.review.h4 }} · Closed candles only
        </p>
        <p>
          Full calendar coverage unavailable. Research uses display precision as
          an estimated tick size. History gaps across timeframes ·
          {{ research.gaps }}
        </p>
        <StrategyEvidence :report="research.analysis" demo />
      </template>
      <p v-else-if="fresh">Waiting for verified closed-candle analysis.</p>
    </article>
    <template v-else>
      <article v-if="data?.replay">
        <div class="ticker">
          <strong>XAUUSD</strong> Bid {{ data.replay.quote.bid }} · Ask
          {{ data.replay.quote.ask }}
        </div>
        <p class="warning">
          Historical simulation ·
          {{ data.lag > 3 ? "Stale" : "Outside live use" }} ·
          {{ data.lag.toLocaleString("en-US") }} s from wall clock ·
          {{
            data.calendar?.riskFlag === "BLOCK"
              ? "Macro entry block"
              : data.calendar
                ? "Synthetic calendar"
                : "Calendar unavailable · Entries blocked"
          }}
        </p>
        <MarketChart
          :series="data.replay.series"
          :analysis="data.replay.analysis"
          :calendar="data.calendar"
        />
        <p class="stamp">
          Snapshot {{ data.replay.snapshot.id.slice(0, 12) }} ·
          {{ data.replay.snapshot.asOf }} · No entry eligibility
        </p>
      </article>
      <p v-else role="status">Market snapshot unavailable. {{ data?.issue }}</p>
      <EconomicCalendar v-if="data?.calendar" :report="data.calendar" />
      <p v-else-if="data?.replay" role="alert">
        Calendar unavailable. Entries blocked. Check migrations and restart the
        full development stack.
      </p>
      <StrategyEvidence
        v-if="data?.replay?.analysis"
        :report="data.replay.analysis"
      />
      <p v-else-if="data?.replay" role="status">
        Strategy evidence unavailable. Refresh after the worker finishes.
      </p>
      <article v-if="data?.replay" aria-label="Risk ledger">
        <small>SIMULATED · USD · UTC</small>
        <h2>Risk ledger</h2>
        <template v-if="data.risk">
          <p>
            Policy v1 · {{ data.risk.day }} · {{ data.risk.state }} ·
            {{ data.risk.alert ?? data.risk.reason }}
          </p>
          <dl>
            <div>
              <dt>Equity</dt>
              <dd>{{ data.risk.equity }}</dd>
            </div>
            <div>
              <dt>Day baseline / peak</dt>
              <dd>{{ data.risk.baseline }} / {{ data.risk.peak }}</dd>
            </div>
            <div>
              <dt>Open / reserved risk</dt>
              <dd>{{ data.risk.openRisk }} / {{ data.risk.reserved }}</dd>
            </div>
            <div>
              <dt>Per-trade ceiling</dt>
              <dd>{{ data.risk.budget }}</dd>
            </div>
          </dl>
          <p>
            Entries disabled · {{ data.risk.entries }} entries today · Stop
            epoch
            {{ data.risk.epoch }}
          </p>
        </template>
        <p v-else role="status">
          Risk ledger unavailable. Entries remain disabled.
        </p>
      </article>
      <article v-if="data?.replay" aria-label="Historical replay">
        <small>BACKTEST · SYNTHETIC DATA · USD</small>
        <h2>Historical replay</h2>
        <template v-if="data.backtest">
          <p>
            {{ data.backtest.manifest.from.slice(0, 10) }} to
            {{ data.backtest.manifest.to.slice(0, 10) }} ·
            {{ data.backtest.checksum.slice(0, 12) }}
          </p>
          <BacktestCurve :trials="data.backtest.results" />
          <div style="overflow-x: auto">
            <table
              style="
                width: 100%;
                text-align: right;
                font-variant-numeric: tabular-nums;
              "
            >
              <thead>
                <tr>
                  <th style="text-align: left">Trial</th>
                  <th>Trades</th>
                  <th>Net USD</th>
                  <th>Max drawdown</th>
                  <th>Holdout net</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="item in data.backtest.results" :key="item.trial">
                  <th scope="row" style="text-align: left">
                    {{ item.trial.replaceAll("_", " ") }}
                  </th>
                  <td>{{ item.metrics.count }}</td>
                  <td>{{ item.metrics.net }}</td>
                  <td>{{ item.metrics.maxDrawdown }}</td>
                  <td>{{ item.holdout.net }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p>
            Baseline and mock use the original risk policy. Lower-cost and
            stress trials use hypothetical costs. These synthetic results cannot
            establish profitability.
          </p>
        </template>
        <p v-else>
          No verified report available. Run pnpm backtest:save and refresh.
        </p>
      </article>
      <DecisionJournal
        v-if="data?.replay"
        :page="data.journal"
        :snapshot-id="data.replay.snapshot.id"
      />
    </template>
    <dl>
      <div>
        <dt>Control plane</dt>
        <dd>{{ data?.online ? "Online" : "Unverified" }}</dd>
      </div>
      <div>
        <dt>Dependencies</dt>
        <dd>{{ data?.ready ? "Ready" : "Unavailable" }}</dd>
      </div>
      <div>
        <dt>Market data</dt>
        <dd>
          {{
            showingDemo
              ? fresh
                ? "MT5 demo"
                : "Stale"
              : data?.replay
                ? "Fixture replay"
                : "Unavailable"
          }}
        </dd>
      </div>
      <div>
        <dt>Execution</dt>
        <dd>Disabled</dd>
      </div>
    </dl>
    <footer>
      {{
        showingDemo
          ? "Demo quotes refresh automatically"
          : "Checked on page load"
      }}
      <a href="/" @click.prevent="reloadNuxtApp({ force: true })"
        >Refresh status ↻</a
      >
    </footer>
  </main>
</template>
<style>
.feed-help {
  color: var(--muted);
  line-height: 1.6;
}
.feed-help summary {
  cursor: pointer;
  color: var(--accent);
}
.feed-switch {
  cursor: pointer;
  color: var(--accent);
  background: transparent;
  border: 1px solid currentColor;
  border-radius: 6px;
  padding: 8px 14px;
}

:root {
  color-scheme: dark light;
  --bg: #101519;
  --ink: #f3f3ed;
  --line: #354047;
  --accent: #efc378;
  --muted: #adbac2;
}
@media (prefers-color-scheme: light) {
  :root {
    --bg: #faf9f6;
    --ink: #1c252c;
    --line: #cdd3d6;
    --accent: #805000;
    --muted: #465861;
  }
}
body {
  background: var(--bg);
  color: var(--ink);
  margin: 0;
  font: 16px system-ui;
}
main {
  width: min(90%, 1040px);
  margin: auto;
}
header,
footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
  padding: 28px 0;
  font-size: 14px;
}
header {
  border-bottom: 1px solid var(--line);
}
b,
span,
small,
a {
  color: var(--accent);
}
b {
  border: 1px solid;
  padding: 7px 12px;
  border-radius: 20px;
}
section {
  padding: 30px 0 12px;
}
small {
  letter-spacing: 0.18em;
}
h1 {
  font-size: clamp(32px, 5vw, 56px);
  letter-spacing: -0.055em;
  margin: 12px 0;
}
p,
dt,
footer {
  color: var(--muted);
}
dl {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  border-block: 1px solid var(--line);
  padding: 30px 0;
  gap: 28px;
  margin: 0;
}
dd {
  margin: 10px 0 0;
  font-size: 22px;
}
article {
  padding: 22px;
  border: 1px solid var(--line);
  border-radius: 16px;
  margin-bottom: 24px;
}
.ticker {
  font-variant-numeric: tabular-nums;
}
.ticker strong {
  margin-right: 20px;
}
.warning {
  color: var(--accent);
  font-size: 14px;
}
.stamp {
  font-size: 12px;
  overflow-wrap: anywhere;
}
</style>

<style scoped>
.review-control {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
  align-items: center;
  padding: 16px 0;
}
.review-control button {
  font: inherit;
  border-radius: 24px;
  border: 1px solid var(--line);
  padding: 10px 16px;
  display: flex;
  gap: 10px;
  align-items: center;
  color: var(--ink);
  background: transparent;
  cursor: pointer;
}
.review-control span {
  background: #78858b;
  border-radius: 15px;
  padding: 3px;
  width: 34px;
  display: flex;
}
.review-control span::after {
  content: "";
  background: white;
  width: 14px;
  height: 14px;
  border-radius: 50%;
}
.review-control [aria-checked="true"] span {
  background: #008464;
  justify-content: flex-end;
}
.review-control p {
  font-size: 14px;
  margin: 0;
}
</style>
