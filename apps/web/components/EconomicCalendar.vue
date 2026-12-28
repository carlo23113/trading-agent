<script setup lang="ts">
import type { paths } from "../../../packages/contracts/client";
type Report =
  paths["/api/v1/calendar"]["get"]["responses"][200]["content"]["application/json"];
const props = defineProps<{ report: Report }>();
const zone = ref("Asia/Manila");
const fmt = computed(
  () =>
    new Intl.DateTimeFormat("en-GB", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
      timeZone: zone.value,
    }),
);
function time(utc: string | null) {
  return utc ? fmt.value.format(new Date(utc)) : "—";
}
const remaining = computed(() => {
  const { asOf, blackoutUntil } = props.report;
  if (!blackoutUntil) return null;
  const seconds = (Date.parse(blackoutUntil) - Date.parse(asOf)) / 1000;
  return (
    Math.floor(seconds / 60) +
    "m " +
    String(seconds % 60).padStart(2, "0") +
    "s"
  );
});
const labels: Record<Report["events"][number]["current"]["eventType"], string> =
  {
    CPI: "CPI",
    PPI: "PPI",
    FOMC_DECISION: "FOMC decision",
    FOMC_PRESS: "FOMC press conference",
    PCE: "PCE",
    GDP: "GDP",
    EMPLOYMENT: "Employment",
  };
function display(value: string | null, units: string) {
  if (value === null) return "—";
  return value + (units === "pct" ? "%" : " " + units);
}
</script>
<template>
  <article aria-label="Economic calendar">
    <div class="head">
      <div>
        <small>SIMULATED · FIXED REPLAY</small>
        <h2>Economic calendar</h2>
      </div>
      <div class="zones" role="group" aria-label="Calendar time zone">
        <button
          v-for="z in ['Asia/Manila', 'UTC']"
          :key="z"
          :aria-pressed="zone === z"
          @click="zone = z"
        >
          {{ z === "UTC" ? "UTC" : "PHT" }}
        </button>
      </div>
    </div>
    <div class="gate" role="status">
      <strong>{{
        report.riskFlag === "BLOCK"
          ? "Entries blocked"
          : "Calendar clear · Trading paused"
      }}</strong>
      <div v-if="remaining">
        Blackout until {{ time(report.blackoutUntil) }} ·
        {{ remaining }} remaining at replay time
      </div>
      <div
        v-for="reason in report.reasons.filter((r) => r !== 'NEWS_BLACKOUT')"
        :key="reason"
      >
        {{ reason.replaceAll("_", " ") }}
      </div>
    </div>
    <p>
      As of {{ time(report.asOf) }} {{ zone === "UTC" ? "UTC" : "PHT" }} · All
      events and values are synthetic.
    </p>
    <div class="scroll" tabindex="0" role="region" aria-label="Release values">
      <table>
        <thead>
          <tr>
            <th>Scheduled</th>
            <th>Event</th>
            <th>Status</th>
            <th>Previous</th>
            <th>Forecast</th>
            <th>Actual</th>
            <th>Surprise</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="{ current: v, surprise, conflict } in report.events"
            :key="v.payloadHash"
          >
            <td>{{ time(v.scheduledAt) }}</td>
            <td>
              <strong>{{ labels[v.eventType] }}</strong>
              <div>{{ v.currency }} · {{ v.impact }}</div>
            </td>
            <td>{{ conflict ? "CONFLICT" : v.status }}</td>
            <td>{{ display(v.previous, v.units) }}</td>
            <td>{{ display(v.forecast, v.units) }}</td>
            <td>{{ display(v.actual, v.actualUnits ?? v.units) }}</td>
            <td>
              {{
                surprise === null
                  ? "—"
                  : (Number(surprise) > 0 ? "+" : "") +
                    surprise +
                    (v.units === "pct" ? " pp" : " " + v.units)
              }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-if="!report.events.length">No events in the selected interval.</p>
    <p>— unavailable · pp = percentage points</p>
    <details>
      <summary>Source health, revisions and blackout windows</summary>
      <p v-for="h in report.health" :key="h.provider">
        {{ h.provider }} · {{ h.healthy ? "Connected" : "Unavailable" }} ·
        Checked {{ time(h.checkedAt) }} · Coverage {{ time(h.coverageFrom) }} –
        {{ time(h.coverageTo) }} · Spread stable
        {{ h.spreadStable ?? "unknown" }} · Volatility stable
        {{ h.volatilityStable ?? "unknown" }}
      </p>
      <p v-for="w in report.windows" :key="w.from">
        {{ time(w.from) }} – {{ time(w.to) }} ·
        {{ w.events.length }} high-impact release(s)
      </p>
      <div
        v-for="{ current: v, history, standardized } in report.events"
        :key="v.payloadHash"
        class="history"
      >
        <strong
          >{{ labels[v.eventType] }} · {{ v.period }} · {{ v.provider }}</strong
        >
        <p>
          {{ v.sourceUrl }} · {{ v.timezone }} · Standardized surprise
          {{ standardized ?? "unavailable" }}
        </p>
        <div v-for="r in history" :key="r.payloadHash">
          Revision {{ r.revision }} · {{ r.status }} · Scheduled
          {{ time(r.scheduledAt) }} · Released {{ time(r.releasedAt) }} ·
          Observed {{ time(r.firstObservedAt) }} · Ingested
          {{ time(r.ingestedAt) }} · Previous
          {{ display(r.previous, r.units) }} · Forecast
          {{ display(r.forecast, r.units) }} · Actual
          {{ display(r.actual, r.actualUnits ?? r.units) }}
        </div>
      </div>
    </details>
  </article>
</template>
<style scoped>
.head,
.gate {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
h2 {
  margin: 6px 0 12px;
}
.gate {
  border-left: 3px solid var(--accent);
  padding: 12px;
  background: color-mix(in srgb, var(--accent) 9%, transparent);
  font-size: 14px;
}
.gate strong {
  color: var(--accent);
}
button {
  padding: 8px 14px;
  border: 1px solid var(--line);
  background: transparent;
  color: var(--ink);
  border-radius: 6px;
  cursor: pointer;
}
button[aria-pressed="true"] {
  background: var(--accent);
  color: var(--bg);
}
.zones {
  display: flex;
  gap: 4px;
  margin-bottom: 12px;
}
p,
td div,
th {
  font-size: 13px;
  color: var(--muted);
}
.scroll {
  overflow: auto;
}
table {
  width: 100%;
  border-collapse: collapse;
  font-variant-numeric: tabular-nums;
  font-size: 14px;
}
th,
td {
  padding: 12px 9px;
  text-align: right;
  border-bottom: 1px solid var(--line);
  white-space: nowrap;
}
th:nth-child(-n + 3),
td:nth-child(-n + 3) {
  text-align: left;
}
details {
  font-size: 14px;
  overflow-wrap: anywhere;
}
summary {
  cursor: pointer;
}
.history {
  border-top: 1px solid var(--line);
  padding: 12px 0;
  line-height: 1.65;
}
</style>
