<script setup lang="ts">
import type { paths } from "../../../packages/contracts/client";
type View =
  paths["/api/v1/market/snapshot/latest"]["get"]["responses"][200]["content"]["application/json"];
type Report = NonNullable<View["analysis"]>;
const props = defineProps<{ report: Report; demo?: boolean }>();
const candidate = computed(() => props.report.candidates[0]);
const reasons: Record<Report["reason"], string> = {
  BIAS_CONFLICT: "H1 and H4 do not confirm the same trend.",
  WARMUP: "More closed candles are needed.",
  SESSION_CLOSED: "Outside the configured research session.",
  NO_PULLBACK: "The M15 candle missed the prior EMA zone.",
  NO_TRIGGER: "No subsequent M5 candle confirmed the direction.",
  NO_SWING: "No confirmed swing for a protective stop.",
  SWING_BREAK: "A close broke the confirmed swing.",
  EXPIRED: "The trigger expired before evaluation.",
  INVALID_GEOMETRY: "Price levels failed the tick or distance checks.",
  SETUP:
    "Research setup only. Entry remains disabled pending all safety checks.",
};
const labels: Record<Report["evidence"][number]["id"], string> = {
  H1_EMA: "H1 · EMA 20",
  H1_SLOPE: "H1 · EMA change",
  H4_EMA: "H4 · EMA 20",
  H4_SLOPE: "H4 · EMA change",
  M15_PRIOR_EMA: "M15 · Prior EMA",
  M15_PULLBACK: "M15 · Pullback",
  M5_ATR: "M5 · ATR 14",
  M5_BODY: "M5 · Close − open",
  M5_SWING_LOW: "M5 · Swing low",
  M5_SWING_HIGH: "M5 · Swing high",
};
function value(id: string, v: string) {
  if (!Number.isFinite(Number(v))) return v;
  return (
    (id.endsWith("SLOPE") && Number(v) > 0 ? "+" : "") + Number(v).toFixed(4)
  );
}
</script>
<template>
  <article aria-label="Strategy evidence">
    <div class="meta">
      <small>STRATEGY RESEARCH</small
      ><span
        >v{{ report.strategyVersion }} ·
        {{ demo ? "MT5 demo" : "Simulated" }}</span
      >
    </div>
    <h2>Trend pullback</h2>
    <div class="reason">
      <strong>{{
        candidate ? candidate.side + " setup" : "No setup"
      }}</strong><span>{{ reasons[report.reason] }}</span>
    </div>
    <ul>
      <li v-for="item in report.evidence" :key="item.id">
        <small>{{ labels[item.id] }}</small><strong
          :class="
            item.id.endsWith('SLOPE')
              ? Number(item.value) > 0
                ? 'up'
                : 'down'
              : ''
          "
          >{{ value(item.id, item.value) }}</strong
        >
      </li>
    </ul>
    <div v-if="candidate && !demo" class="levels">
      <p>
        Entry {{ candidate.entryMin }} – {{ candidate.entryMax }} · Stop
        {{ candidate.stopLoss }} · Target {{ candidate.takeProfit }}
      </p>
      <p>
        Replay expiry {{ candidate.expiresAt }} ·
        {{ candidate.invalidationCode }} · No order submitted
      </p>
    </div>
    <details>
      <summary>Source bars and confirmation times</summary>
      <p>
        Recorded at {{ report.asOf }} · Feature version
        {{ report.featureVersion }} · {{ report.reason }}
      </p>
      <table>
        <thead>
          <tr>
            <th>Feature</th>
            <th>Available (UTC)</th>
            <th>Source bar ID</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in report.evidence" :key="item.id">
            <td>{{ labels[item.id] }}</td>
            <td>{{ item.availableAt }}</td>
            <td>
              <code>{{ item.barId }}</code>
            </td>
          </tr>
        </tbody>
      </table>
    </details>
  </article>
</template>
<style scoped>
.meta,
.reason {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.meta {
  justify-content: space-between;
  font-size: 13px;
}
.meta span,
.reason span,
li small {
  color: var(--muted);
}
.reason strong {
  color: var(--accent);
}
h2 {
  margin: 12px 0;
}
ul {
  list-style: none;
  padding: 0;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 1px;
  background: var(--line);
  border: 1px solid var(--line);
  border-radius: 10px;
  overflow: hidden;
  margin: 20px 0;
}
li {
  background: var(--bg);
  padding: 16px;
}
li small {
  letter-spacing: 0;
  font-size: 13px;
}
li strong {
  display: block;
  margin-top: 8px;
  font-variant-numeric: tabular-nums;
  font-size: 19px;
}
.up {
  color: #56d6b5;
}
.down {
  color: #fa9581;
}
@media (prefers-color-scheme: light) {
  .up {
    color: #00755a;
  }
  .down {
    color: #ac422c;
  }
}
@media (max-width: 760px) {
  ul {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  li {
    padding: 9px;
  }
  li strong {
    font-size: 16px;
  }
}
summary {
  cursor: pointer;
}
details {
  overflow: auto;
  font-size: 14px;
}
td,
th {
  padding: 8px;
  text-align: left;
  white-space: nowrap;
  border-bottom: 1px solid var(--line);
}
</style>
