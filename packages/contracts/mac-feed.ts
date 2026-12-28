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
