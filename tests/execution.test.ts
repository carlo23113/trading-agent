import { expect, it } from "vitest";
import { scenario, nextTick } from "../packages/test-fixtures/risk";
import {
  dispatch,
  move,
  propose,
  reconcile,
  watch,
} from "../packages/trading-domain/execution";
import { stop, D } from "../packages/trading-domain/risk";

function approved(side: "BUY" | "SELL" = "BUY") {
  const { f, l, p } = scenario(side),
    { order } = propose(f, l, p);
  if (!order) throw Error("Expected approval");
  return { f, l, p, o: order, next: nextTick(f) };
}
it.each(["BUY", "SELL"] as const)(
  "gap exits %s beyond planned loss while paused",
  (side) => {
    const { l, p, o, next } = approved(side);
    dispatch(o, l, p, next, "FILLED");
    expect(l.positions).toBe(1);
    stop(l, "PAUSE", false);
    const q = nextTick(next).quote;
    Object.assign(
      q,
      side === "BUY"
        ? { bid: "3940", ask: "3940.2" }
        : { bid: "4060", ask: "4060.2" },
    );
    watch(o, l, p, q);
    expect(o.position?.state).toBe("CLOSED");
    expect(new D(o.position?.net ?? 0).lt(new D(o.loss).neg())).toBe(true);
    expect(l).toMatchObject({
      state: "HALTED",
      alert: "DAILY_LOSS",
      positions: 0,
      losses: 1,
    });
    watch(o, l, p, q);
    expect(l.losses).toBe(1);
  },
);
it("holds unknown, forbids resend and reconciles only matching evidence", () => {
  const { l, p, o, next } = approved();
  dispatch(o, l, p, next, "UNKNOWN");
  dispatch(o, l, p, next, "FILLED");
  expect(l).toMatchObject({ reserved: o.loss, state: "HALTED", unknown: true });
  expect(() =>
    reconcile(o, l, p, { intentId: "other", outcome: "FILLED" }),
  ).toThrow();
  reconcile(o, l, p, { intentId: o.intent.intentId, outcome: "PARTIAL" });
  expect(o.history).toEqual([
    "APPROVED",
    "DISPATCHING",
    "UNKNOWN",
    "ACKNOWLEDGED",
    "PARTIAL",
    "CANCELLED",
  ]);
  expect(o.position?.lots).toBe("0.11");
  expect(l).toMatchObject({
    reserved: "0",
    positions: 1,
    unknown: false,
    state: "HALTED",
  });
  expect(() => move(o, "FILLED")).toThrow();
});
it.each([
  "epoch",
  "lease",
  "expired",
  "same quote",
  "changed stops",
  "margin",
  "halt",
  "drift",
])("expires on %s", (reason) => {
  const { l, p, o, next, f } = approved();
  if (reason === "epoch") l.epoch++;
  if (reason === "lease") l.leaseUntil = next.now;
  if (reason === "expired") next.now = Date.parse(f.candidate.expiresAt);
  if (reason === "same quote") next.quote = f.quote;
  if (reason === "changed stops") next.candidate.stopLoss = "3990.01";
  if (reason === "margin") next.account.availableMargin = "0";
  if (reason === "halt") stop(l, "HALT");
  if (reason === "drift") next.quote.ask = "4001";
  dispatch(o, l, p, next, "FILLED");
  expect(o.state).toBe("EXPIRED");
  expect(l.reserved).toBe("0");
});
it("releases confirmed rejection and never fills after rejection", () => {
  const { l, p, o, next } = approved();
  dispatch(o, l, p, next, "REJECTED");
  dispatch(o, l, p, next, "FILLED");
  expect(o.state).toBe("REJECTED");
  expect(l.reserved).toBe("0");
});
it("keeps unprotected exposure until a fresh emergency close", () => {
  const { l, p, o, next } = approved();
  dispatch(o, l, p, next, "MISSING_STOPS");
  expect(l.alert).toBe("PROTECTION");
  expect(o.position?.state).toBe("RECONCILIATION_REQUIRED");
  expect(() => watch(o, l, p, next.quote)).toThrow();
  watch(o, l, p, nextTick(next).quote);
  expect(o.position?.state).toBe("CLOSED");
});
it("marks floating equity without double-counting loss and never widens", () => {
  const { l, p, o, next } = approved();
  dispatch(o, l, p, next, "FILLED");
  const q = { ...nextTick(next).quote, bid: "3995" };
  watch(o, l, p, q);
  expect(
    new D(l.equity).minus(l.openRisk).eq(new D("10000").minus(o.loss)),
  ).toBe(true);
  expect(o.intent.stopLoss).toBe("3990.00");
});
it("verifies exact repair and accounts for immediate spread and costs", () => {
  const { o, l, p, next } = approved();
  dispatch(o, l, p, next, "REPAIRED");
  expect(o.position).toMatchObject({
    repairAttempts: 1,
    protection: {
      stopLoss: o.intent.stopLoss,
      takeProfit: o.intent.takeProfit,
    },
    state: "OPEN_PROTECTED",
  });
  expect(l.state).toBe("HALTED");
  expect(l.equity).toBe("9998.80");
  expect(
    new D(l.equity).minus(l.openRisk).eq(new D(l.balance).minus(o.loss)),
  ).toBe(true);
  expect(() => watch(o, l, p, nextTick(next).quote, "foreign")).toThrow();
});
