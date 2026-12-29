<script setup lang="ts">
import type { paths } from "../../../packages/contracts/client";
type Chart =
  paths["/api/v1/market/demo-chart"]["get"]["responses"][200]["content"]["application/json"];
const props = defineProps<{
  account?: Chart["account"];
  preview?: Chart["preview"];
}>();
const labels = {
  usdHedging: "USD hedging",
  flat: "Flat account",
  marketExecution: "Market execution",
  fillOrKill: "Fill or kill",
  attachedProtection: "Attached SL and TP",
  fullSymbolMode: "Full symbol mode",
  automatedTradingOff: "Algo Trading off",
  externalPythonTradingOff: "Python trading disabled",
};
const pending = computed(
  () => Object.values(props.account?.checks ?? {}).filter((v) => !v).length,
);
</script>
<template>
  <article aria-label="Demo account monitor">
    <div class="heading">
      <h2>Demo account</h2>
      <strong>Execution disabled</strong>
    </div>
    <template v-if="account">
      <p>
        Windows reader · XAUUSDm · USD · Tick
        {{ new Date(account.tickMs).toISOString() }}
      </p>
      <dl>
        <div>
          <dt>Balance</dt>
          <dd>{{ account.balance }}</dd>
        </div>
        <div>
          <dt>Equity</dt>
          <dd>{{ account.equity }}</dd>
        </div>
        <div>
          <dt>Free margin</dt>
          <dd>{{ account.freeMargin }}</dd>
        </div>
        <div>
          <dt>Margin used</dt>
          <dd>{{ account.margin }}</dd>
        </div>
        <div>
          <dt>Positions</dt>
          <dd>{{ account.positions }}</dd>
        </div>
        <div>
          <dt>Pending orders</dt>
          <dd>{{ account.orders }}</dd>
        </div>
      </dl>
      <p class="warning" v-if="!account.checks.externalPythonTradingOff">
        Python restriction · {{ account.pythonRestriction }}. Keep Algo Trading
        off.
      </p>
      <details open>
        <summary>Broker checks · {{ pending }} unresolved</summary>
        <ul>
          <li v-for="(label, key) in labels" :key="key">
            {{ label }}
            <span :class="{ warning: !account.checks[key] }">{{
              account.checks[key] ? "Pass" : "Review"
            }}</span>
          </li>
        </ul>
      </details>
      <details v-if="account.valuation" open>
        <summary>Broker valuation ? Hypothetical minimum volume</summary>
        <p>
          {{ account.valuation.quantity }} lots ? USD ? 10 adverse ticks plus
          spread and one tick of slippage per side.
        </p>
        <p>
          BUY price loss {{ account.valuation.buyLoss }} ? Margin
          {{ account.valuation.buyMargin }}
        </p>
        <p>
          SELL price loss {{ account.valuation.sellLoss }} ? Margin
          {{ account.valuation.sellMargin }}
        </p>
        <p>
          Excludes fees and financing. These estimates do not authorize a trade.
        </p>
      </details>
      <p v-else>Broker valuation unavailable for the current observation.</p>
      <details>
        <summary>Hypothetical loss · 100 adverse ticks</summary>
        <p>
          Tick size {{ account.tickSize }} · Loss per tick per lot USD
          {{ account.tickLoss }} · Minimum {{ account.volumeMin }} lots · Step
          {{ account.volumeStep }}
        </p>
        <p v-if="preview">
          Example budget of 0.25% equity · USD {{ preview.budget }}. At
          {{ preview.lots }} lots, estimated price loss is USD
          {{ preview.loss }}.
        </p>
        <p v-else>Example unavailable for this exposure or contract.</p>
        <p>
          Illustration only. Excludes spread, fees, financing, slippage and
          margin constraints. No order or risk approval.
        </p>
      </details>
    </template>
    <p v-else>
      Account data unavailable. Check fresh quotes and the Windows read-only
      monitor.
    </p>
  </article>
</template>
<style scoped>
.heading,
li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
h2 {
  margin: 0;
  font-size: 20px;
}
strong,
.warning {
  color: var(--accent);
}
strong,
dt,
p,
li {
  font-size: 14px;
}
p,
dt {
  color: var(--muted);
}
dl,
ul {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 155px), 1fr));
  gap: 16px;
  padding: 0;
}
dd {
  margin: 5px 0 0;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
  font-size: 19px;
}
ul {
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 270px), 1fr));
}
details {
  border-top: 1px solid var(--line);
  padding-top: 14px;
  margin-top: 14px;
}
summary {
  cursor: pointer;
}
</style>
