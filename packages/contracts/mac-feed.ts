import { z } from "zod";
import Decimal from "decimal.js";
import { Analysis, intervals } from "./index";

const price = z
  .string()
  .regex(/^(?:0|[1-9]\d{0,10})(?:\.\d{1,8})?$/)
  .refine((v) => new Decimal(v).gt(0));
const candle = z.tuple([
  z.int().positive(),
  price,
  price,
  price,
  price,
  z.int().nonnegative(),
]);
const wire = z.strictObject({
  version: z.literal(1),
  mode: z.literal("DEMO"),
  source: z.literal("DEMO_BROKER"),
  symbol: z.enum(["XAUUSD", "XAUUSD.demo", "XAUUSDm", "GOLD"]),
  digits: z.int().min(0).max(8),
  offset: z.int().min(-43200).max(50400).multipleOf(900),
  timeMs: z.int().positive(),
  bid: price,
  ask: price,
  series: z.record(intervals, z.array(candle).min(2).max(49)),
});
const displayBar = z.strictObject({
  openAt: z.iso.datetime(),
  closeAt: z.iso.datetime(),
  open: price,
  high: price,
  low: price,
  close: price,
  tickVolume: z.int().nonnegative(),
});
export const DemoChart = z.strictObject({
  ...wire.omit({ series: true }).shape,
  series: z.record(intervals, z.array(displayBar).min(2).max(49)),
});
export type Feed = z.infer<typeof DemoChart>;
const money = z.string().regex(/^-?(?:0|[1-9]\d{0,13})(?:\.\d{1,10})?$/);
export const DemoAccount = z.strictObject({
  source: z.literal("DEMO_BROKER"),
  symbol: z.literal("XAUUSDm"),
  currency: z.literal("USD"),
  executionEnabled: z.literal(false),
  tickMs: z.int().positive(),
  balance: money,
  equity: money,
  margin: money,
  freeMargin: money,
  positions: z.int().nonnegative(),
  orders: z.int().nonnegative(),
  volumeMin: price,
  volumeMax: price,
  volumeStep: price,
  tickSize: price,
  tickLoss: price,
  valuation: z
    .strictObject({
      tickMs: z.int().positive(),
      quantity: price,
      buyLoss: price,
      sellLoss: price,
      buyMargin: price,
      sellMargin: price,
    })
    .optional(),
  pythonRestriction: z.enum(["SET", "NOT_SET", "UNKNOWN", "CHANGED"]),
  checks: z.strictObject({
    usdHedging: z.boolean(),
    flat: z.boolean(),
    marketExecution: z.boolean(),
    fillOrKill: z.boolean(),
    attachedProtection: z.boolean(),
    fullSymbolMode: z.boolean(),
    automatedTradingOff: z.boolean(),
    externalPythonTradingOff: z.boolean(),
  }),
});
export function accountView(raw: unknown, now: number) {
  const row = DemoAccount.parse(raw);
  const { checks, positions, orders, tickMs } = row;
  const flat =
    positions === 0 &&
    orders === 0 &&
    new Decimal(row.margin).isZero() &&
    new Decimal(row.balance).eq(row.equity);
  if (
    !Number.isSafeInteger(now) ||
    tickMs > now ||
    now - tickMs >= 3000 ||
    new Decimal(row.margin).isNegative() ||
    checks.flat !== flat ||
    checks.externalPythonTradingOff !== (row.pythonRestriction === "SET") ||
    new Decimal(row.volumeMin).gt(row.volumeMax)
  )
    throw Error("Invalid demo observation");
  if (
    row.valuation &&
    (row.valuation.tickMs !== tickMs ||
      row.valuation.quantity !== row.volumeMin ||
      !checks.flat ||
      !checks.automatedTradingOff)
  )
    throw Error("Invalid valuation");
  return row;
}
export const DemoPreview = z.strictObject({
  lots: price,
  loss: money,
  budget: money,
});
export function demoPreview(row: z.infer<typeof DemoAccount>) {
  // A fixed educational example, independent of any trade or order intent.
  if (!row.checks.flat || !row.checks.usdHedging || row.positions || row.orders)
    return null;
  const D = Decimal.clone({ precision: 60 });
  const budget = new D(row.equity).div(400).toDecimalPlaces(2, D.ROUND_FLOOR);
  const lossPerLot = new D(row.tickLoss).times(100);
  const step = new D(row.volumeStep);
  const minimum = new D(row.volumeMin);
  if (!budget.isPositive() || !minimum.mod(step).isZero()) return null;
  const lots = D.min(budget.div(lossPerLot), row.volumeMax)
    .div(step)
    .floor()
    .times(step);
  if (lots.lt(minimum)) return null;
  const loss = lots.times(lossPerLot).toDecimalPlaces(2, D.ROUND_CEIL);
  if (loss.gt(budget)) return null;
  return DemoPreview.parse({
    lots: lots.toFixed(),
    loss: loss.toFixed(2),
    budget: budget.toFixed(2),
  });
}
const widths = { M5: 300, M15: 900, H1: 3600, H4: 14400 };
export function parseFeed(input: unknown, now: number): Feed {
  const { series, ...info } = wire.parse(input);
  if (
    !Number.isFinite(now) ||
    info.timeMs > now + 1000 ||
    now - info.timeMs > 3000 ||
    new Decimal(info.ask).lt(info.bid)
  )
    throw Error("Stale or invalid demo quote");
  const aligned = (v: string) => new Decimal(v).decimalPlaces() <= info.digits;
  if (![info.bid, info.ask].every(aligned)) throw Error("Quote precision");
  const frames = Object.fromEntries(
    intervals.options.map((tf) => {
      const width = widths[tf];
      const bars = series[tf].map(
        ([start, open, high, low, close, tickVolume], i, all) => {
          if (
            start * 1000 > info.timeMs ||
            (start + info.offset) % width !== 0 ||
            (i > 0 && start < all[i - 1][0] + width) ||
            (i === all.length - 1 && (start + width) * 1000 <= info.timeMs) ||
            ![open, high, low, close].every(
              (v) =>
                aligned(v) &&
                new Decimal(v).gte(low) &&
                new Decimal(v).lte(high),
            )
          )
            throw Error("Invalid market history");
          return {
            openAt: new Date(start * 1000).toISOString(),
            closeAt: new Date((start + width) * 1000).toISOString(),
            open,
            high,
            low,
            close,
            tickVolume,
          };
        },
      );
      return [tf, bars];
    }),
  );
  return DemoChart.parse({ ...info, series: frames });
}

const bias = z.enum(["UP", "DOWN", "MIXED", "UNKNOWN"]);
export const DemoResearch = z.strictObject({
  analysis: Analysis,
  summary: z
    .strictObject({
      model: z.literal("gpt-5.4-mini-2026-03-17"),
      version: z.literal("focus-v1"),
      status: z.enum([
        "DISABLED",
        "LIMIT",
        "INSUFFICIENT",
        "FAILED",
        "COMPLETED",
      ]),
      inputTokens: z.int().min(0).max(4096),
      outputTokens: z.int().min(0).max(256),
      highlight: z
        .strictObject({
          snapshotId: z.string().regex(/^[a-f0-9]{64}$/),
          focus: z.enum([
            "TREND_ALIGNMENT",
            "TREND_CONFLICT",
            "WIDER_RANGE",
            "NARROWER_RANGE",
          ]),
        })
        .nullable(),
    })
    .optional(),
  regime: z.strictObject({
    modelId: z.literal("m5-range-kmeans-v1"),
    state: z.enum(["LOWER", "HIGHER", "UNAVAILABLE"]),
    samples: z.int().min(0).max(47),
    centers: z
      .array(z.string().regex(/^\d{1,12}\.\d{8}$/))
      .length(2)
      .nullable(),
  }),
  schedule: z
    .strictObject({
      provider: z.literal("BLS"),
      coverage: z.literal("PARTIAL"),
      sourceUrl: z.literal(
        "https://www.bls.gov/schedule/2027/01_sched_list.htm",
      ),
      observedAt: z.iso.datetime(),
      revision: z.literal(1),
      payloadHash: z.string().regex(/^[a-f0-9]{64}$/),
      events: z
        .array(
          z.strictObject({
            event: z.enum(["JOLTS", "EMPLOYMENT", "CPI", "PPI"]),
            period: z.string().regex(/^\d{4}-\d{2}$/),
            scheduledAt: z.iso.datetime(),
            start: z.iso.datetime(),
            end: z.iso.datetime(),
          }),
        )
        .length(4),
    })
    .nullable(),
  gaps: z.int().nonnegative(),
  review: z.strictObject({
    provider: z.literal("MOCK"),
    modelId: z.literal("mock-technical-v1"),
    action: z.literal("WAIT"),
    reason: z.literal("CALENDAR_UNAVAILABLE"),
    h1: bias,
    h4: bias,
  }),
});

export const AutoJournal = z.strictObject({
  limitMicro: z.literal(500000),
  usedMicro: z.int().nonnegative(),
  entries: z
    .array(
      z.strictObject({
        candle: z.iso.datetime(),
        trigger: z.enum(["M5", "SETUP"]),
        status: z.enum(["PENDING", "COMPLETED", "INSUFFICIENT", "FAILED"]),
        focus: DemoResearch.shape.summary
          .unwrap()
          .shape.highlight.unwrap()
          .shape.focus.nullable(),
        costMicro: z.int().nonnegative(),
        reason: Analysis.shape.reason,
      }),
    )
    .max(10),
});

export const timeframes = [
  "M1",
  "M2",
  "M3",
  "M4",
  "M5",
  "M6",
  "M10",
  "M12",
  "M15",
  "M20",
  "M30",
  "H1",
  "H2",
  "H3",
  "H4",
  "H6",
  "H8",
  "H12",
  "D1",
  "W1",
  "MN1",
] as const;
export const HistoryQuery = z.strictObject({
  tf: z.enum(timeframes),
  before: z.string().regex(/^(0|[1-9]\d{0,9})$/),
});
export const HistoryPage = z.strictObject({
  tf: z.enum(timeframes),
  symbol: wire.shape.symbol,
  more: z.boolean(),
  bars: z.array(displayBar).max(2048),
});
export const Control = z.strictObject({
  state: z.enum(["ON", "OFF", "LIMIT", "FAILED"]),
});

export function historyPage(
  raw: unknown,
  id: string,
  feed: Feed,
  { tf, before }: z.infer<typeof HistoryQuery>,
) {
  const { symbol, offset, more, rows } = z
    .strictObject({
      id: z.literal(id),
      symbol: z.literal(feed.symbol),
      offset: z.literal(feed.offset),
      more: z.boolean(),
      rows: z.array(candle).max(2048),
    })
    .parse(raw);
  if ((more || before === "0") && !rows.length) throw Error("Incomplete page");
  const width =
    tf === "W1"
      ? 604800
      : tf === "D1"
        ? 86400
        : tf === "MN1"
          ? 0
          : Number(tf.slice(1)) * (tf.startsWith("H") ? 3600 : 60);
  let end = 0;
  const bars = rows.map(([start, open, high, low, close, tickVolume]) => {
    const local = new Date((start + offset) * 1000);
    if (width === 0 && local.getUTCDate() !== 1) throw Error("Invalid month");
    local.setUTCMonth(local.getUTCMonth() + 1);
    const until = width ? start + width : local.getTime() / 1000 - offset;
    if (
      start < end ||
      start * 1000 > feed.timeMs + 1000 ||
      (Number(before) > 0 && until > Number(before)) ||
      (start + offset) % (width === 0 || tf === "W1" ? 86400 : width) !== 0 ||
      ![open, high, low, close].every(
        (v) =>
          new Decimal(v).decimalPlaces() <= feed.digits &&
          new Decimal(v).gte(low) &&
          new Decimal(v).lte(high),
      )
    )
      throw Error("Invalid history");
    end = until;
    return {
      openAt: new Date(start * 1000).toISOString(),
      closeAt: new Date(until * 1000).toISOString(),
      open,
      high,
      low,
      close,
      tickVolume,
    };
  });
  if (before === "0" && end * 1000 <= feed.timeMs)
    throw Error("Missing current candle");
  return HistoryPage.parse({ tf, symbol, more, bars });
}
