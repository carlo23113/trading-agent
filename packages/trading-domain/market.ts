import { createHash } from "node:crypto";
import Decimal from "decimal.js";
import type { z } from "zod";
import {
  AccountSnapshot,
  Bar,
  InstrumentSpec,
  Quote,
  MarketView,
  intervals,
} from "../contracts";

type Candle = z.infer<typeof Bar>;
export type Interval = z.infer<typeof intervals>;
export const step = 300000;
const sizes = { M5: 1, M15: 3, H1: 12, H4: 48 };
export const iso = (ms: number) =>
  new Date(ms).toISOString().replace(".000Z", "Z");
export function digest(value: unknown): string {
  return createHash("sha256")
    .update(
      JSON.stringify(value, (_, v) =>
        v && typeof v === "object" && !Array.isArray(v)
          ? Object.fromEntries(
              Object.entries(v).sort(([a], [b]) =>
                a < b ? -1 : a > b ? 1 : 0,
              ),
            )
          : v,
      ),
    )
    .digest("hex");
}
export function normalizeAlias(raw: string, expected: string) {
  if (raw !== expected || !["XAUUSD", "XAUUSD.demo"].includes(raw))
    throw Error("Unexpected broker symbol");
  return "XAUUSD" as const;
}
export function checkQuote(input: unknown, now: number) {
  const quote = Quote.parse(input);
  const age = now - Date.parse(quote.brokerAt);
  if (
    !Number.isFinite(age) ||
    age < 0 ||
    age > 3000 ||
    Date.parse(quote.receivedAt) > now
  )
    throw Error("Stale or future quote");
  return quote;
}
function aggregate(rows: Candle[], tf: Interval) {
  if (tf === "M5") return rows.slice(-48);
  const width = sizes[tf];
  const result: Candle[] = [];
  for (let i = 0; i + width <= rows.length; i++) {
    const first = rows[i];
    if (Date.parse(first.openAt) % (step * width) !== 0) continue;
    const group = rows.slice(i, i + width);
    const last = group[width - 1];
    result.push(
      Bar.parse({
        ...first,
        timeframe: tf,
        close: last.close,
        closeAt: last.closeAt,
        availableAt: last.availableAt,
        high: Decimal.max(...group.map((b) => b.high)).toString(),
        low: Decimal.min(...group.map((b) => b.low)).toString(),
        tickVolume: group.reduce((n, b) => n + b.tickVolume, 0),
        spreadPoints: last.spreadPoints,
      }),
    );
  }
  return result.slice(-48);
}
export function ingest(
  input: { bars: unknown[]; quote: unknown; spec: unknown; account: unknown },
  now: number,
  calendar?: import("../contracts/calendar").Calendar,
) {
  if (calendar && calendar.asOf !== iso(now))
    throw Error("Mismatched calendar clock");
  const account = AccountSnapshot.parse(input.account);
  const spec = InstrumentSpec.parse(input.spec);
  normalizeAlias(spec.brokerSymbol, "XAUUSD");
  const quote = checkQuote(input.quote, now);
  if (
    account.accountId !== "paper-1" ||
    account.mode !== "PAPER" ||
    quote.source !== "SIMULATED" ||
    Date.parse(spec.capturedAt) > now ||
    account.brokerAt !== quote.brokerAt
  )
    throw Error("Fixture scope mismatch");
  const rows: Candle[] = [];
  for (const raw of input.bars) {
    const b = Bar.parse(raw);
    const open = Date.parse(b.openAt);
    const prev = rows.at(-1);
    if (
      b.source !== quote.source ||
      b.brokerSymbol !== spec.brokerSymbol ||
      b.timeframe !== "M5" ||
      open % step ||
      Date.parse(b.closeAt) !== open + step ||
      Date.parse(b.availableAt) > now ||
      (prev && (prev.closeAt !== b.openAt || prev.availableAt > b.availableAt))
    )
      throw Error("Gap, ordering or availability error");
    rows.push(b);
  }
  if (rows.at(-1)?.closeAt !== iso(Math.floor(now / step) * step))
    throw Error("Stale bars");
  const series = Object.fromEntries(
    intervals.options.map((tf) => [tf, aggregate(rows, tf)]),
  );
  const bars = Object.fromEntries(
    Object.entries(series).map(([tf, list]) => [tf, list.map(digest)]),
  );
  const metadata = {
    asOf: iso(now),
    source: "SIMULATED",
    symbol: "XAUUSD",
    bars,
    quoteId: digest(quote),
    specId: digest(spec),
    featureVersion: "none",
    features: {},
    regime: "UNKNOWN",
    macroSnapshotId: calendar?.id ?? "macro-unknown",
    missing: calendar ? ["features"] : ["calendar", "features"],
    freshness: "FRESH",
    status: "UNAVAILABLE",
  };
  const id = digest({ metadata, account });
  return {
    account,
    view: MarketView.parse({
      snapshot: { id, ...metadata },
      spec,
      quote,
      series,
    }),
  };
}
