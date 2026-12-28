import { CalendarInput } from "../contracts/calendar";
import { calendarClear } from "./calendar";
import Decimal from "decimal.js";
import { z } from "zod";
import {
  AccountSnapshot,
  Candidate,
  Decision,
  InstrumentSpec,
  Quote,
} from "../contracts";
import { digest } from "./market";

export const D = Decimal.clone({ precision: 60 });
const positive = z.int().positive();
const usd = z
  .string()
  .regex(/^[0-9]{1,12}(\.\d{1,2})?$/)
  .refine((v) => new D(v).gt(0));
export const Policy = z
  .strictObject({
    version: z.literal(1),
    mode: z.literal("PAPER"),
    server: z.literal("FIXTURE"),
    account: z.literal("paper-1"),
    zone: z.literal("UTC"),
    alias: z.literal("XAUUSD"),
    specHash: z.string().regex(/^[a-f0-9]{64}$/),
    perTradeBps: positive.max(25),
    aggregateBps: positive.max(50),
    dailyBps: positive.max(100),
    peakBps: positive.max(300),
    maxPositions: z.literal(1),
    maxEntries: positive.max(3),
    lossStreak: positive.max(2),
    minRR: positive.min(2),
    quoteMs: positive.max(3000),
    accountMs: positive.max(3000),
    decisionMs: positive.max(30000),
    calendarMs: positive.max(900000),
    barMs: positive.max(300000),
    spreadTicks: positive,
    spreadAtrBps: positive.max(10000),
    slipTicks: positive,
    driftTicks: positive,
    freeMargin: usd,
    marginLevelPct: positive,
    lotCap: usd,
    notionalCap: usd,
    leverage: positive,
    cooldownMs: positive,
    startHour: z.int().min(0).max(23),
    endHour: positive.max(24),
    commissionPerLot: usd,
    minCommission: usd,
    feesPerLot: usd,
    financingPerLot: usd,
    allowLive: z.literal(false),
    allowStopWidening: z.literal(false),
    allowPyramiding: z.literal(false),
    allowAveragingDown: z.literal(false),
  })
  .refine((p) => p.startHour < p.endHour);
export type Limits = z.infer<typeof Policy>;
export type Account = z.infer<typeof AccountSnapshot>;
const amount = z.string().regex(/^-?\d{1,15}(\.\d{1,10})?$/);
const count = z.int().nonnegative();
export const LedgerSchema = z
  .strictObject({
    state: z.enum(["PAUSED", "RUNNING", "HALTED"]),
    epoch: count,
    leaseUntil: count,
    day: z.iso.date(),
    baseline: amount,
    peak: amount,
    balance: amount,
    equity: amount,
    asOf: count,
    entries: count,
    losses: count,
    lastExit: count,
    reserved: amount,
    openRisk: amount,
    positions: count,
    unknown: z.boolean(),
    alert: z.string().max(64).nullable(),
  })
  .refine((l) => new D(l.reserved).gte(0) && new D(l.openRisk).gte(0));
export type Ledger = z.infer<typeof LedgerSchema>;
export function initial(account: Account): Ledger {
  const a = AccountSnapshot.parse(account);
  if (
    a.accountId !== "paper-1" ||
    a.mode !== "PAPER" ||
    a.currency !== "USD" ||
    !new D(a.equity).gt(0) ||
    !new D(a.balance).eq(a.equity) ||
    a.ordersFingerprint !== "empty" ||
    a.positionsFingerprint !== "empty"
  )
    throw Error("Unverified baseline");
  return {
    state: "PAUSED",
    epoch: 0,
    leaseUntil: 0,
    day: a.brokerAt.slice(0, 10),
    baseline: a.equity,
    peak: a.equity,
    balance: a.balance,
    equity: a.equity,
    asOf: Date.parse(a.brokerAt),
    entries: 0,
    losses: 0,
    lastExit: 0,
    reserved: "0",
    openRisk: "0",
    positions: 0,
    unknown: false,
    alert: null,
  };
}
export function stop(l: Ledger, reason: string, halt = true) {
  l.epoch++;
  l.leaseUntil = 0;
  if (halt || l.state === "HALTED") {
    l.state = "HALTED";
    l.alert ??= reason;
  } else l.state = "PAUSED";
}
const pct = (amount: string, bps: number) => new D(amount).mul(bps).div(10000);
export function capacities(l: Ledger, p: Limits) {
  const used = new D(l.reserved).plus(l.openRisk);
  const left = (base: string, bps: number) =>
    pct(base, bps).minus(D.max(0, new D(base).minus(l.equity)));
  const daily = left(l.baseline, p.dailyBps),
    peak = left(l.peak, p.peakBps);
  const budget = D.min(
    pct(l.equity, p.perTradeBps),
    D.min(pct(l.equity, p.aggregateBps), daily, peak).minus(used),
  ).toDecimalPlaces(2, D.ROUND_FLOOR);
  return { daily, peak, budget: D.max(0, budget) };
}
// Only reconciled ledger events can explain changes in cash balance.
export function mark(
  l: Ledger,
  a: Account,
  p: Limits,
  verified = { cashFlow: "0", netRealized: "0" },
) {
  const at = Date.parse(a.brokerAt),
    day = a.brokerAt.slice(0, 10);
  const cash = new D(verified.cashFlow);
  if (
    a.accountId !== p.account ||
    a.mode !== p.mode ||
    a.brokerServer !== p.server ||
    a.currency !== "USD" ||
    !Number.isFinite(at) ||
    at < l.asOf ||
    !new D(l.balance).plus(cash).plus(verified.netRealized).eq(a.balance) ||
    !new D(l.baseline).gt(0) ||
    !new D(l.peak).gt(0)
  )
    return stop(l, "UNRECONCILED");
  if (day !== l.day) {
    if (
      !a.brokerAt.endsWith("T00:00:00Z") ||
      Date.parse(day) - Date.parse(l.day) !== 86400000
    )
      return stop(l, "MISSING_BOUNDARY");
    l.entries = 0;
    l.day = day;
    l.baseline = a.equity;
  } else l.baseline = new D(l.baseline).plus(cash).toFixed();
  l.peak = D.max(new D(l.peak).plus(cash), a.equity).toFixed();
  l.balance = a.balance;
  l.equity = a.equity;
  l.asOf = at;
  const { daily, peak } = capacities(l, p);
  if (
    peak.lte(0) ||
    daily.lte(0) ||
    new D(l.baseline).lte(0) ||
    l.losses >= p.lossStreak
  )
    stop(
      l,
      peak.lte(0) ? "DRAWDOWN" : daily.lte(0) ? "DAILY_LOSS" : "LOSS_STREAK",
    );
}
export const Frame = z.strictObject({
  account: AccountSnapshot,
  quote: Quote,
  spec: InstrumentSpec,
  candidate: Candidate,
  decision: Decision,
  now: z.int(),
  epoch: z.int().nonnegative(),
  policyHash: z.string(),
  decisionAt: z.int(),
  barAt: z.int(),
  calendarAt: z.int(),
  atr: usd,
  reference: usd,
  calendarClear: z.boolean(),
  calendar: CalendarInput,
  macroHash: z.string(),
  finalized: z.boolean(),
  strategyEnabled: z.boolean(),
  marketOpen: z.boolean(),
  reconciled: z.boolean(),
  protection: z.boolean(),
});
export type Frame = z.infer<typeof Frame>;
export type Estimate = {
  loss: string;
  reward: string;
  margin: string;
  notional: string;
  cost: string;
};
export type Calculator = (f: Frame, p: Limits, lots: Decimal) => Estimate;
const up = (v: Decimal) => v.toDecimalPlaces(2, D.ROUND_CEIL).toFixed(2);
export const simulate: Calculator = (f, p, lots) => {
  const { spec: s, candidate: c, quote: q } = f;
  const sign = c.side === "BUY" ? 1 : -1;
  const slip = new D(s.tickSize).mul(p.slipTicks);
  const entry = new D(sign === 1 ? q.ask : q.bid).plus(slip.mul(sign));
  const units = lots.mul(s.contractSize);
  const cost = new D(
    up(
      D.max(lots.mul(p.commissionPerLot), p.minCommission)
        .plus(lots.mul(p.feesPerLot))
        .plus(lots.mul(p.financingPerLot)),
    ),
  );
  const pnl = (price: string) =>
    new D(price).minus(entry).mul(sign).minus(slip).mul(units).minus(cost);
  const notional = new D(q.ask).plus(slip).mul(units);
  return {
    loss: up(pnl(c.stopLoss).neg()),
    reward: pnl(c.takeProfit).toDecimalPlaces(2, D.ROUND_FLOOR).toFixed(2),
    margin: up(notional.div(p.leverage)),
    notional: up(notional),
    cost: cost.toFixed(2),
  };
};
const reject = (reason: string) => ({ approved: false as const, reason });
export function preflight(
  input: Frame,
  l: Ledger,
  policy: Limits,
  calc: Calculator = simulate,
) {
  try {
    LedgerSchema.parse(l);
    const f = Frame.parse(input),
      p = Policy.parse(policy);
    const { candidate: c, decision: d, account: a, quote: q, spec: s, now } = f;
    const fresh = (at: number, ms: number) => now >= at && now - at <= ms;
    if (
      l.state !== "RUNNING" ||
      l.alert ||
      l.epoch !== f.epoch ||
      now >= l.leaseUntil ||
      f.policyHash !== digest(p)
    )
      return reject("CONTROL");
    if (
      a.accountId !== p.account ||
      a.mode !== p.mode ||
      a.brokerServer !== p.server ||
      a.currency !== "USD" ||
      q.source !== "SIMULATED" ||
      s.brokerSymbol !== p.alias ||
      digest(s) !== p.specHash ||
      s.marginCurrency !== "USD" ||
      s.profitCurrency !== "USD" ||
      Date.parse(s.capturedAt) > now
    )
      return reject("IDENTITY");
    if (
      !f.reconciled ||
      l.unknown ||
      a.positionsFingerprint !== "empty" ||
      a.ordersFingerprint !== "empty" ||
      l.positions >= p.maxPositions ||
      new D(l.openRisk).gt(0) ||
      new D(l.reserved).gt(0) ||
      !new D(a.marginUsed).isZero() ||
      !new D(a.balance).eq(a.equity) ||
      !new D(a.balance).eq(l.balance) ||
      !new D(a.equity).eq(l.equity) ||
      Date.parse(a.brokerAt) !== l.asOf ||
      l.day !== new Date(now).toISOString().slice(0, 10)
    )
      return reject("EXPOSURE");
    if (
      l.entries >= p.maxEntries ||
      l.losses >= p.lossStreak ||
      now - l.lastExit < p.cooldownMs
    )
      return reject("COUNTERS");
    const time = new Date(now);
    if (
      !f.marketOpen ||
      [0, 6].includes(time.getUTCDay()) ||
      time.getUTCHours() < p.startHour ||
      time.getUTCHours() >= p.endHour ||
      !f.protection ||
      !s.allowedOperations.includes("OPEN") ||
      !s.allowedOperations.includes("CLOSE") ||
      !s.allowedFilling.includes("FOK")
    )
      return reject("SESSION");
    if (
      !new D(l.baseline).gt(0) ||
      new D(l.peak).lt(l.equity) ||
      new D(l.equity).lte(0) ||
      new D(a.availableMargin).gt(a.equity)
    )
      return reject("ACCOUNT");
    if (
      !fresh(l.asOf, p.accountMs) ||
      !fresh(Date.parse(q.brokerAt), p.quoteMs) ||
      Date.parse(q.receivedAt) > now ||
      !fresh(f.decisionAt, p.decisionMs) ||
      !fresh(f.barAt, p.barMs) ||
      !fresh(f.calendarAt, p.calendarMs) ||
      !f.calendarClear ||
      !f.finalized ||
      now >= Date.parse(c.expiresAt)
    )
      return reject("STALE_OR_BLOCKED");
    if (
      !calendarClear(f.calendar, f.macroHash, f.calendar.asOf, new Date(now)) ||
      f.calendar.health.some(
        (h) => !fresh(Date.parse(h.checkedAt), p.calendarMs),
      ) ||
      Date.parse(f.calendar.asOf) > f.decisionAt ||
      f.barAt > f.decisionAt
    )
      return reject("CALENDAR");
    if (
      !f.strategyEnabled ||
      c.strategyId !== "trend_pullback_v1" ||
      c.strategyVersion !== "1.0.0" ||
      d.action !== "SELECT" ||
      d.candidateId !== c.candidateId ||
      d.snapshotId !== c.snapshotId ||
      !d.evidenceIds.every((id) => c.evidenceIds.includes(id))
    )
      return reject("PROPOSAL");
    const tick = new D(s.tickSize),
      spread = new D(q.ask).minus(q.bid),
      buy = c.side === "BUY";
    const price = new D(buy ? q.ask : q.bid),
      exit = new D(buy ? q.bid : q.ask);
    const distance = new D(s.point).mul(Math.max(s.stopsLevel, s.freezeLevel));
    if (
      [q.bid, q.ask, c.stopLoss, c.takeProfit, c.entryMin, c.entryMax].some(
        (v) => !new D(v).mod(tick).isZero(),
      ) ||
      !tick.mul(s.contractSize).eq(s.tickValue)
    )
      return reject("TICK");
    if (
      spread.gt(tick.mul(p.spreadTicks)) ||
      spread.gt(pct(f.atr, p.spreadAtrBps)) ||
      price.minus(f.reference).abs().gt(tick.mul(p.driftTicks))
    )
      return reject("SPREAD_OR_DRIFT");
    const worst = price.plus(tick.mul(p.slipTicks).mul(buy ? 1 : -1));
    if (
      [price, worst].some((x) => x.lt(c.entryMin) || x.gt(c.entryMax)) ||
      exit
        .minus(c.stopLoss)
        .mul(buy ? 1 : -1)
        .lte(distance) ||
      new D(c.takeProfit)
        .minus(exit)
        .mul(buy ? 1 : -1)
        .lte(distance)
    )
      return reject("GEOMETRY");
    const { budget } = capacities(l, p);
    if (budget.lte(0)) return reject("ZERO_BUDGET");
    const step = new D(s.volumeStep),
      min = new D(s.volumeMin),
      max = D.min(s.volumeMax, p.lotCap);
    if (!min.mod(step).isZero() || max.lt(min)) return reject("VOLUME");
    function estimate(size: Decimal) {
      const e = calc(f, p, size);
      for (const value of [e.loss, e.margin, e.cost, e.notional])
        usd.parse(value);
      if (!amount.safeParse(e.reward).success || !new D(e.reward).isFinite())
        throw Error("Invalid reward");
      return e;
    }
    const ref = estimate(min);
    let lots = D.min(max, budget.mul(min).div(ref.loss))
      .div(step)
      .floor()
      .mul(step);
    for (let i = 0; lots.gte(min) && i < 10000; i++, lots = lots.minus(step)) {
      const e = estimate(lots);
      const margin = new D(e.margin);
      if (
        new D(e.loss).lte(budget) &&
        new D(e.reward).gte(new D(e.loss).mul(p.minRR)) &&
        new D(e.notional).lte(
          D.min(p.notionalCap, new D(a.equity).mul(p.leverage)),
        ) &&
        D.min(a.availableMargin, a.equity).minus(margin).gte(p.freeMargin) &&
        new D(a.equity).mul(100).gte(margin.mul(p.marginLevelPct))
      )
        return {
          approved: true as const,
          budget: budget.toFixed(2),
          lots: lots.toFixed(),
          ...e,
        };
    }
    return reject("RISK_CONSTRAINT");
  } catch {
    return reject("INVALID_DATA");
  }
}
