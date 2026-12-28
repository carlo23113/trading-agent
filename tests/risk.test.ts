import { it, expect } from "vitest";
import { scenario } from "../packages/test-fixtures/risk";
import {
  D,
  capacities,
  mark,
  preflight,
  simulate,
  Policy,
} from "../packages/trading-domain/risk";
import { digest } from "../packages/trading-domain/market";
it.each(["BUY", "SELL"] as const)(
  "sizes %s on executable side with adverse fills",
  (side) => {
    const { f, l, p } = scenario(side);
    expect(preflight(f, l, p)).toMatchObject({
      approved: true,
      lots: "0.23",
      budget: "25.00",
      loss: "24.02",
      reward: "67.98",
    });
  },
);
type Case = [string, (v: ReturnType<typeof scenario>) => void];
const cases: Case[] = [
  ["live", ({ f }) => Object.assign(f.account, { mode: "LIVE" })],
  ["identity", ({ f }) => (f.account.accountId = "other")],
  ["server", ({ f }) => (f.account.brokerServer = "other")],
  ["alias", ({ f }) => (f.spec.brokerSymbol = "XAUUSD.demo")],
  ["version", ({ f }) => (f.spec.version = "new")],
  ["policy", ({ f }) => (f.policyHash = "forged")],
  ["halt", ({ l }) => (l.state = "HALTED")],
  ["paused", ({ l }) => (l.state = "PAUSED")],
  ["lease", ({ l, f }) => (l.leaseUntil = f.now)],
  ["epoch", ({ f }) => f.epoch++],
  ["unknown", ({ l }) => (l.unknown = true)],
  ["unreconciled", ({ f }) => (f.reconciled = false)],
  ["external", ({ f }) => (f.account.positionsFingerprint = "unknown")],
  ["orders", ({ f }) => (f.account.ordersFingerprint = "pending")],
  ["reserved", ({ l }) => (l.reserved = "1")],
  ["position", ({ l }) => l.positions++],
  ["entries", ({ l }) => (l.entries = 3)],
  ["losses", ({ l }) => (l.losses = 2)],
  ["cooldown", ({ l, f }) => (l.lastExit = f.now - 1)],
  ["stale account", ({ l }) => (l.asOf -= 3001)],
  ["future", ({ f }) => f.decisionAt++],
  ["stale quote", ({ f }) => (f.quote.brokerAt = "2026-12-01T14:04:57Z")],
  ["candle", ({ f }) => (f.barAt -= 300000)],
  ["calendar", ({ f }) => (f.calendarAt -= 900000)],
  ["blackout", ({ f }) => (f.calendarClear = false)],
  ["unfinalized", ({ f }) => (f.finalized = false)],
  ["closed", ({ f }) => (f.marketOpen = false)],
  ["unprotected", ({ f }) => (f.protection = false)],
  ["disabled", ({ f }) => (f.strategyEnabled = false)],
  ["expired", ({ f }) => (f.candidate.expiresAt = f.quote.brokerAt)],
  ["wrong evidence", ({ f }) => (f.decision.evidenceIds = ["invented"])],
  ["spread", ({ f }) => (f.quote.bid = "3999.70")],
  ["ATR", ({ f }) => (f.atr = "0.20")],
  ["drift", ({ f }) => (f.reference = "4000")],
  ["tick", ({ f }) => (f.candidate.stopLoss = "3990.001")],
  ["inverted", ({ f }) => (f.candidate.stopLoss = "4010")],
  [
    "freeze",
    ({ f }) =>
      Object.assign(f.candidate, { entryMin: "3999.85", stopLoss: "3999.80" }),
  ],
  ["slippage", ({ f }) => (f.candidate.entryMax = "4000.11")],
  ["net RR", ({ f }) => (f.candidate.takeProfit = "4020.30")],
  ["margin", ({ f }) => (f.account.availableMargin = "2000")],
  ["zero budget", ({ l }) => (l.baseline = "10200")],
  ["below minimum", ({ f }) => (f.candidate.stopLoss = "3000")],
  ["missing setting", ({ p }) => Reflect.deleteProperty(p, "leverage")],
  ["invalid estimate", ({ f }) => (f.atr = "NaN")],
];
it.each(cases)("blocks %s", (_, change) => {
  const ctx = scenario();
  change(ctx);
  const { f, l, p } = ctx;
  expect(preflight(f, l, p).approved).toBe(false);
});
it("checks nonlinear costs and decrements until exact fit", () => {
  const { f, l, p } = scenario();
  expect(
    preflight(f, l, p, (frame, policy, size) => ({
      ...simulate(frame, policy, size),
      loss: size.gt("0.13") ? "28" : size.mul(100).toFixed(),
    })),
  ).toMatchObject({ lots: "0.13" });
  expect(
    preflight(f, l, p, () => {
      throw Error();
    }),
  ).toMatchObject({ approved: false });
  expect(() => Policy.parse({ ...p, allowLive: true })).toThrow();
});
it("bounds lots and rounds down across step and notional limits", () => {
  for (let i = 1; i <= 30; i++) {
    const { f, l, p } = scenario();
    f.spec.volumeMin = f.spec.volumeStep = "0.03";
    f.spec.volumeMax = "0.21";
    p.specHash = digest(f.spec);
    p.lotCap = new D(i).div(100).toFixed();
    p.notionalCap = "7100";
    f.policyHash = digest(p);
    const r = preflight(f, l, p);
    if (i < 3) expect(r.approved).toBe(false);
    else if (r.approved) {
      expect(new D(r.lots).mod("0.03").isZero()).toBe(true);
      expect(new D(r.lots).lte(p.lotCap)).toBe(true);
      expect(new D(r.notional).lte(p.notionalCap)).toBe(true);
    } else throw Error("Expected sized approval");
  }
});
it("subtracts reservations and incremental open risk once", () => {
  const { l, p } = scenario();
  l.reserved = "20";
  l.openRisk = "12";
  expect(capacities(l, p).budget.toFixed()).toBe("18");
});
it("locks at marked daily and peak limits and retains locks over UTC reset", () => {
  for (const peak of [false, true]) {
    const { l, p, f } = scenario();
    if (peak) {
      l.baseline = "9700";
      f.account.equity = "9700";
    } else f.account.equity = "9900";
    mark(l, f.account, p);
    expect(l.alert).toBe(peak ? "DRAWDOWN" : "DAILY_LOSS");
    l.entries = 3;
    f.account.brokerAt = "2026-12-02T00:00:00Z";
    mark(l, f.account, p);
    l.entries = 1;
    mark(l, f.account, p);
    expect(l).toMatchObject({
      state: "HALTED",
      entries: 1,
      baseline: f.account.equity,
    });
  }
});
it("adjusts verified cash and halts on unexplained balance or missing UTC mark", () => {
  const { l, p, f } = scenario();
  f.account.balance = f.account.equity = "9000";
  mark(l, f.account, p, { cashFlow: "-1000", netRealized: "0" });
  expect(l).toMatchObject({ baseline: "9000", peak: "9000", state: "RUNNING" });
  const copy = structuredClone(l);
  mark(copy, { ...f.account, brokerAt: "2026-12-02T01:00:00Z" }, p);
  expect(copy.alert).toBe("MISSING_BOUNDARY");
  mark(l, { ...f.account, balance: "9001" }, p);
  expect(l.alert).toBe("UNRECONCILED");
});
it("rejects forged calendar health and invalid ledger values", () => {
  const { l, f, p } = scenario();
  f.calendar.health[0].healthy = false;
  expect(preflight(f, l, p).approved).toBe(false);
  f.calendar.health[0].healthy = true;
  l.reserved = "-1";
  expect(preflight(f, l, p).approved).toBe(false);
});
it("decrements size under tighter margin level and lot and broker limits", () => {
  const { l, f, p } = scenario();
  p.marginLevelPct = 2000;
  f.policyHash = digest(p);
  expect(preflight(f, l, p)).toMatchObject({ lots: "0.12" });
  f.spec.volumeMax = "0.06";
  p.specHash = digest(f.spec);
  f.policyHash = digest(p);
  expect(preflight(f, l, p)).toMatchObject({ lots: "0.06" });
});
