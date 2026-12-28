import { scenario, nextTick } from "../packages/test-fixtures/risk";
import { propose, dispatch, watch } from "../packages/trading-domain/execution";
import { stop } from "../packages/trading-domain/risk";
const { l, f, p } = scenario();
const { order, check } = propose(f, l, p);
if (!order) throw Error("Synthetic approval failed");
const next = nextTick(f);
dispatch(order, l, p, next, "FILLED");
stop(l, "PAUSE_ENTRIES", false);
watch(order, l, p, { ...nextTick(next).quote, bid: "3985", ask: "3985.2" });
console.log(
  JSON.stringify(
    {
      mode: "PAPER",
      source: "SYNTHETIC_OFFLINE",
      check,
      history: order.history,
      position: order.position,
      ledger: l,
    },
    null,
    2,
  ),
);
