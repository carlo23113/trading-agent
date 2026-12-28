import { z } from "zod";
import Decimal from "decimal.js";
const object = z.strictObject;
const id = z.string().trim().min(1).max(128);
const utc = z.iso.datetime({ precision: 0 });
const alias = z.enum(["XAUUSD", "XAUUSD.demo"]);
const price = z
  .string()
  .regex(/^(?!0(?:\.0+)?$)(?:0|[1-9]\d{0,13})(?:\.\d{1,10})?$/);
const count = z.int().nonnegative();
const source = z.enum(["SIMULATED", "DEMO_BROKER"]);
const symbol = z.literal("XAUUSD");
export const timeframe = z.enum(["M5", "M15", "H1", "H4", "D1"]);
const ids = z
  .array(id)
  .max(64)
  .refine((a) => new Set(a).size === a.length);
const side = z.enum(["BUY", "SELL"]);
export const Quote = object({
  bid: price,
  ask: price,
  brokerAt: z.iso.datetime(),
  receivedAt: z.iso.datetime(),
  sequence: count,
  source,
}).refine(
  (q) =>
    Date.parse(q.brokerAt) <= Date.parse(q.receivedAt) &&
    new Decimal(q.ask).gte(q.bid),
);
export const Bar = object({
  source,
  brokerSymbol: alias,
  timeframe,
  openAt: utc,
  closeAt: utc,
  availableAt: utc,
  open: price,
  high: price,
  low: price,
  close: price,
  tickVolume: count,
  spreadPoints: count,
  closed: z.literal(true),
  revision: count,
}).refine(
  (b) =>
    b.openAt < b.closeAt &&
    b.closeAt <= b.availableAt &&
    [b.open, b.close].every(
      (v) => new Decimal(v).gte(b.low) && new Decimal(v).lte(b.high),
    ),
);
const operation = z.enum([
  "OPEN",
  "REDUCE",
  "MODIFY_PROTECTION",
  "CLOSE",
  "CANCEL",
]);
export const InstrumentSpec = object({
  symbol,
  brokerSymbol: alias,
  digits: count,
  point: price,
  tickSize: price,
  tickValue: price,
  contractSize: price,
  volumeMin: price,
  volumeMax: price,
  volumeStep: price,
  stopsLevel: count,
  freezeLevel: count,
  allowedFilling: ids,
  allowedOperations: z.array(operation),
  marginCurrency: id,
  profitCurrency: id,
  version: id,
  capturedAt: utc,
}).refine((s) => new Decimal(s.volumeMin).lte(s.volumeMax));
export const MarketSnapshot = object({
  id,
  asOf: utc,
  symbol,
  source,
  bars: z.partialRecord(timeframe, ids),
  quoteId: id,
  specId: id,
  featureVersion: id,
  features: z.record(
    id,
    object({ value: z.number(), availableAt: utc, version: id }),
  ),
  regime: id,
  macroSnapshotId: id,
  missing: ids,
  freshness: z.enum(["FRESH", "STALE", "UNKNOWN"]),
  status: z.enum(["READY", "UNAVAILABLE"]),
}).refine((s) =>
  Object.values(s.features).every((f) => f.availableAt <= s.asOf),
);
const levels = {
  side,
  entryMin: price,
  entryMax: price,
  stopLoss: price,
  takeProfit: price,
};
function geometry(v: {
  side: string;
  entryMin: string;
  entryMax: string;
  stopLoss: string;
  takeProfit: string;
}) {
  const min = new Decimal(v.entryMin),
    max = new Decimal(v.entryMax);
  return (
    min.lte(max) &&
    (v.side === "BUY"
      ? min.gt(v.stopLoss) && max.lt(v.takeProfit)
      : max.lt(v.stopLoss) && min.gt(v.takeProfit))
  );
}
export const Candidate = object({
  ...levels,
  candidateId: id,
  snapshotId: id,
  strategyId: id,
  strategyVersion: id,
  symbol,
  entryType: z.literal("MARKET"),
  expiresAt: utc,
  evidenceIds: ids.min(1),
  invalidationCode: id,
  regime: id,
}).refine(geometry);
export const Decision = object({
  action: z.enum(["SELECT", "WAIT"]),
  snapshotId: id,
  candidateId: id.nullable(),
  evidenceIds: ids,
  reasonCode: z.enum([
    "SETUP_ELIGIBLE",
    "NO_SETUP",
    "CONFLICT",
    "DATA_UNAVAILABLE",
    "NEWS_RISK",
  ]),
  summary: z.string().max(500),
}).refine((d) =>
  d.action === "WAIT"
    ? d.candidateId === null && d.reasonCode !== "SETUP_ELIGIBLE"
    : d.candidateId !== null &&
      d.reasonCode === "SETUP_ELIGIBLE" &&
      d.evidenceIds.length > 0,
);
export const ApprovedIntent = object({
  ...levels,
  intentId: id,
  idempotencyKey: id,
  accountId: id,
  mode: z.literal("PAPER"),
  symbol,
  operation: z.literal("OPEN"),
  snapshotId: id,
  candidateId: id,
  riskCheckId: id,
  policyHash: id,
  specVersion: id,
  stopEpoch: count,
  quantity: price,
  expiresAt: utc,
})
  .refine(geometry)
  .readonly();
export const Account = object({
  accountId: z.literal("paper-1"),
  mode: z.literal("PAPER"),
  tradeMode: z.literal("SIMULATED"),
  brokerServer: z.literal("FIXTURE"),
});
const signed = z.string().regex(/^-?(?:0|[1-9]\d{0,13})(?:\.\d{1,10})?$/);
export const AccountSnapshot = object({
  accountId: id,
  mode: z.enum(["PAPER", "DEMO"]),
  source,
  brokerServer: id,
  currency: z.string().regex(/^[A-Z]{3}$/),
  brokerAt: utc,
  equity: signed,
  balance: signed,
  availableMargin: signed,
  marginUsed: z.string().regex(/^(?:0|[1-9]\d{0,13})(?:\.\d{1,10})?$/),
  positionsFingerprint: id,
  ordersFingerprint: id,
}).refine((a) =>
  a.mode === "PAPER"
    ? a.source === "SIMULATED" && a.brokerServer === "FIXTURE"
    : a.source === "DEMO_BROKER" && a.brokerServer !== "FIXTURE",
);
export const intervals = z.enum(["M5", "M15", "H1", "H4"]);
export const MarketView = object({
  snapshot: MarketSnapshot,
  quote: Quote,
  spec: InstrumentSpec,
  series: z.record(intervals, z.array(Bar).min(1).max(48)),
});
export const contracts = {
  AccountSnapshot,
  Quote,
  Bar,
  InstrumentSpec,
  MarketSnapshot,
  Candidate,
  Decision,
  ApprovedIntent,
  Account,
};

export const baseline = object({
  enabled: z.literal(true),
  emaBars: z.literal(20),
  atrBars: z.literal(14),
  left: z.literal(2),
  right: z.literal(2),
  zoneTicks: z.literal(5),
  breakTicks: z.literal(1),
  stopAtrPct: z.literal(25),
  entryTicks: z.literal(2),
  rewardR: z.literal(2),
  ttlSeconds: z.literal(60),
  session: z.literal("Either"),
});
const evidence = object({
  id: z.enum([
    "H1_EMA",
    "H1_SLOPE",
    "H4_EMA",
    "H4_SLOPE",
    "M15_PRIOR_EMA",
    "M15_PULLBACK",
    "M5_BODY",
    "M5_ATR",
    "M5_SWING_LOW",
    "M5_SWING_HIGH",
  ]),
  timeframe: intervals,
  value: z.union([signed, z.enum(["TOUCH", "MISS"])]),
  availableAt: utc,
  barId: z.string().regex(/^[a-f0-9]{64}$/),
  version: z.literal("1.0.0"),
});
export const Analysis = object({
  snapshotId: id,
  asOf: utc,
  strategyId: z.literal("trend_pullback_v1"),
  strategyVersion: z.literal("1.0.0"),
  featureVersion: z.literal("1.0.0"),
  parameters: baseline,
  evidence: z.array(evidence).max(9),
  reason: z.enum([
    "WARMUP",
    "SESSION_CLOSED",
    "BIAS_CONFLICT",
    "NO_PULLBACK",
    "NO_TRIGGER",
    "NO_SWING",
    "SWING_BREAK",
    "EXPIRED",
    "INVALID_GEOMETRY",
    "SETUP",
  ]),
  candidates: z.array(Candidate).max(1),
  entryEligible: z.literal(false),
});
export const DashboardView = MarketView.extend({
  analysis: Analysis.nullable(),
});
