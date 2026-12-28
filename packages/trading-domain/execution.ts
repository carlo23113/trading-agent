import type { z } from "zod";
import { ApprovedIntent, Quote } from "../contracts";
import { digest, iso } from "./market";
import {
  D,
  type Frame,
  type Ledger,
  type Limits,
  mark,
  preflight,
  simulate,
  stop,
} from "./risk";

const transitions = {
  APPROVED: ["EXPIRED", "DISPATCHING"],
  DISPATCHING: ["REJECTED", "UNKNOWN", "ACKNOWLEDGED", "PARTIAL"],
  ACKNOWLEDGED: ["PARTIAL", "FILLED", "CANCELLED"],
  UNKNOWN: ["REJECTED", "CANCELLED", "PARTIAL", "FILLED", "ACKNOWLEDGED"],
  PARTIAL: ["CANCELLED", "FILLED"],
  CANCELLED: [],
  FILLED: [],
  REJECTED: [],
  EXPIRED: [],
};
export type State = keyof typeof transitions;
export type Order = {
  intent: z.infer<typeof ApprovedIntent>;
  state: State;
  history: State[];
  frame: Frame;
  loss: string;
  position: null | {
    id: string;
    state: "OPEN_PROTECTED" | "RECONCILIATION_REQUIRED" | "CLOSED";
    lots: string;
    price: string;
    at: number;
    cost: string;
    repairAttempts: number;
    protection: null | { stopLoss: string; takeProfit: string };
    exit?: string;
    net?: string;
  };
  reservation: "HELD" | "CONVERTED" | "RELEASED";
};
export function move(o: Order, next: State) {
  if (!(transitions[o.state] as string[]).includes(next))
    throw Error("Illegal transition");
  o.history.push(next);
  o.state = next;
}
export const key = (f: Frame) =>
  digest([
    "PAPER",
    "paper-1",
    f.candidate.snapshotId,
    f.candidate.candidateId,
    "OPEN",
    0,
  ]);
export function propose(f: Frame, l: Ledger, p: Limits) {
  const check = preflight(f, l, p);
  if (!check.approved) return { check, order: null };
  const {
    snapshotId,
    candidateId,
    side,
    entryMin,
    entryMax,
    stopLoss,
    takeProfit,
    expiresAt,
  } = f.candidate;
  const id = key(f);
  const intent = ApprovedIntent.parse({
    intentId: id,
    idempotencyKey: id,
    riskCheckId: id,
    accountId: p.account,
    mode: p.mode,
    symbol: "XAUUSD",
    operation: "OPEN",
    snapshotId,
    candidateId,
    side,
    entryMin,
    entryMax,
    stopLoss,
    takeProfit,
    expiresAt,
    stopEpoch: l.epoch,
    policyHash: f.policyHash,
    specVersion: f.spec.version,
    quantity: check.lots,
  });
  const order: Order = {
    state: "APPROVED",
    history: ["APPROVED"],
    intent,
    loss: check.loss,
    frame: structuredClone(f),
    position: null,
    reservation: "HELD",
  };
  l.reserved = check.loss;
  return { check, order };
}
export function expire(o: Order, l: Ledger) {
  move(o, "EXPIRED");
  release(o, l);
}
function release(o: Order, l: Ledger) {
  if (o.reservation !== "HELD" || !new D(l.reserved).eq(o.loss))
    throw Error("Reservation mismatch");
  l.reserved = "0";
  o.reservation = "RELEASED";
}
export type Outcome =
  "FILLED" | "REJECTED" | "UNKNOWN" | "PARTIAL" | "MISSING_STOPS" | "REPAIRED";
export function dispatch(
  o: Order,
  l: Ledger,
  p: Limits,
  current: Frame,
  outcome: Outcome,
) {
  if (o.state !== "APPROVED") return;
  if (
    ![
      "FILLED",
      "REJECTED",
      "UNKNOWN",
      "PARTIAL",
      "MISSING_STOPS",
      "REPAIRED",
    ].includes(outcome)
  )
    throw Error("Missing simulator response");
  if (!new D(l.reserved).eq(o.loss) || o.reservation !== "HELD")
    throw Error("Unreserved");
  // Recreate the entire intent from the fresh frame, excluding only its own hold.
  const fresh = { ...l, reserved: "0" };
  mark(fresh, current.account, p);
  const { order } = propose(current, fresh, p);
  if (
    !order ||
    digest(order.intent) !== digest(o.intent) ||
    current.macroHash !== o.frame.macroHash ||
    current.reference !== o.frame.reference ||
    current.atr !== o.frame.atr ||
    current.barAt !== o.frame.barAt ||
    digest(current.candidate) !== digest(o.frame.candidate) ||
    digest(current.decision) !== digest(o.frame.decision) ||
    current.now <= o.frame.now ||
    Date.parse(current.account.brokerAt) <=
      Date.parse(o.frame.account.brokerAt) ||
    Date.parse(current.quote.brokerAt) <= o.frame.now ||
    current.quote.sequence <= o.frame.quote.sequence ||
    current.decisionAt !== o.frame.decisionAt ||
    new D(order.loss).gt(o.loss)
  ) {
    if (fresh.state === "HALTED" && l.state !== "HALTED")
      stop(l, fresh.alert ?? "UNRECONCILED");
    return expire(o, l);
  }
  Object.assign(l, fresh, { reserved: o.loss });
  o.frame = structuredClone(current);
  move(o, "DISPATCHING");
  if (outcome === "UNKNOWN") {
    move(o, "UNKNOWN");
    l.unknown = true;
    stop(l, "UNKNOWN");
    return;
  }
  settle(o, l, p, outcome);
}
export function reconcile(
  o: Order,
  l: Ledger,
  p: Limits,
  evidence: { intentId: string; outcome: Exclude<Outcome, "UNKNOWN"> },
) {
  if (
    o.state !== "UNKNOWN" ||
    evidence.intentId !== o.intent.intentId ||
    !l.unknown
  )
    throw Error("No matching uncertain order");
  settle(o, l, p, evidence.outcome);
  l.unknown = false;
}
function settle(
  o: Order,
  l: Ledger,
  p: Limits,
  outcome: Exclude<Outcome, "UNKNOWN">,
) {
  if (
    !["FILLED", "REJECTED", "PARTIAL", "MISSING_STOPS", "REPAIRED"].includes(
      outcome,
    )
  )
    throw Error("Missing evidence");
  if (outcome === "REJECTED") {
    move(o, "REJECTED");
    release(o, l);
    return;
  }
  const f = o.frame,
    buy = o.intent.side === "BUY",
    step = new D(f.spec.volumeStep);
  const lots =
    outcome === "PARTIAL"
      ? new D(o.intent.quantity).div(step).div(2).floor().mul(step)
      : new D(o.intent.quantity);
  if (lots.lt(f.spec.volumeMin)) throw Error("Invalid partial");
  move(o, "ACKNOWLEDGED");
  if (outcome === "PARTIAL") {
    move(o, "PARTIAL");
    move(o, "CANCELLED");
  } else move(o, "FILLED");
  release(o, l);
  o.reservation = "CONVERTED";
  const price = new D(buy ? f.quote.ask : f.quote.bid).plus(
    new D(f.spec.tickSize).mul(p.slipTicks).mul(buy ? 1 : -1),
  );
  const estimate = simulate(f, p, lots);
  // Simulated attachment evidence. A missing pair gets one exact-level repair.
  const levels = {
    stopLoss: o.intent.stopLoss,
    takeProfit: o.intent.takeProfit,
  };
  const missing = outcome === "MISSING_STOPS" || outcome === "REPAIRED";
  let protection = missing ? null : levels;
  if (missing) {
    stop(l, "PROTECTION");
    if (outcome === "REPAIRED" && f.protection && digest(f.spec) === p.specHash)
      protection = levels;
  }
  o.position = {
    repairAttempts: missing ? 1 : 0,
    protection,
    id: o.intent.intentId,
    state: !protection ? "RECONCILIATION_REQUIRED" : "OPEN_PROTECTED",
    lots: lots.toFixed(),
    price: price.toFixed(),
    at: f.now,
    cost: estimate.cost,
  };
  l.positions++;
  l.entries++;
  const floating = new D(buy ? f.quote.bid : f.quote.ask)
    .minus(price)
    .mul(buy ? 1 : -1)
    .mul(f.spec.contractSize)
    .mul(lots)
    .minus(estimate.cost)
    .toDecimalPlaces(2, D.ROUND_FLOOR);
  l.openRisk = D.max(0, floating.plus(estimate.loss)).toFixed(2);
  mark(
    l,
    { ...f.account, equity: new D(l.balance).plus(floating).toFixed(2) },
    p,
  );
  if (outcome === "PARTIAL" || new D(estimate.loss).gt(o.loss))
    stop(l, "UNEXPECTED_FILL");
}
export function watch(
  o: Order,
  l: Ledger,
  p: Limits,
  raw: z.infer<typeof Quote>,
  flattenId?: string,
) {
  const pos = o.position;
  if (!pos || pos.state === "CLOSED") return;
  if (flattenId !== undefined && flattenId !== pos.id)
    throw Error("Wrong managed position");
  const q = Quote.parse(raw),
    at = Date.parse(q.brokerAt);
  if (
    q.source !== "SIMULATED" ||
    at <= pos.at ||
    at <= l.asOf ||
    Date.parse(q.receivedAt) - at > p.quoteMs ||
    at % 1000 !== 0 ||
    digest(p) !== o.intent.policyHash
  )
    throw Error("Unverified position quote");
  const buy = o.intent.side === "BUY",
    price = new D(buy ? q.bid : q.ask),
    sign = buy ? 1 : -1;
  const hitStop = price.minus(o.intent.stopLoss).mul(sign).lte(0),
    hitTarget = price.minus(o.intent.takeProfit).mul(sign).gte(0);
  const close =
    hitStop ||
    hitTarget ||
    flattenId === pos.id ||
    pos.state === "RECONCILIATION_REQUIRED";
  const exit = close
    ? price.minus(new D(o.frame.spec.tickSize).mul(p.slipTicks).mul(sign))
    : price;
  const net = exit
    .minus(pos.price)
    .mul(sign)
    .mul(o.frame.spec.contractSize)
    .mul(pos.lots)
    .minus(pos.cost)
    .toDecimalPlaces(2, D.ROUND_FLOOR);
  const equity = new D(l.balance).plus(net).toFixed(2);
  if (close) {
    pos.state = "CLOSED";
    pos.exit = exit.toFixed();
    pos.net = net.toFixed(2);
    l.positions = 0;
    l.lastExit = at;
    l.openRisk = "0";
    l.losses = net.lt(0) ? l.losses + 1 : 0;
  } else
    l.openRisk = D.max(
      0,
      new D(simulate(o.frame, p, new D(pos.lots)).loss).plus(net),
    ).toFixed(2);
  mark(
    l,
    {
      ...o.frame.account,
      brokerAt: iso(at),
      balance: close ? equity : l.balance,
      equity,
    },
    p,
    { cashFlow: "0", netRealized: close ? net.toFixed() : "0" },
  );
}
