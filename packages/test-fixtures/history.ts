import { Bar, Quote } from "../contracts";
import { CalendarInput } from "../contracts/calendar";
import { digest, iso, step } from "../trading-domain/market";
import { scenario } from "./risk";
import paper from "./paper.json";
import releases from "./calendar.json";

const day = 86400000;
const first = Date.parse("2026-09-01T14:05:02Z");
const cents = (value: number) => (value / 100).toFixed(2);
export function historyWindow(index: number) {
  const now = first + index * 7 * day,
    sign = index % 2 === 0 ? 1 : -1;
  const start = now - 2000;
  const { f } = scenario();
  const spec = {
    ...f.spec,
    capturedAt: "2026-08-01T00:00:00Z",
    version: "history-v1",
  };
  const bars = Array.from({ length: 1152 }, (_, i) => {
    const age = 1151 - i;
    const closeAt = start - age * step;
    const trend = index === 3 || index === 7 ? 0 : sign;
    const close = 10000 - trend * Math.floor(age / 12);
    const open =
      age === 0 ? close - sign * 5 : 10000 - trend * Math.floor((age + 1) / 12);
    const swing = age === 4;
    return Bar.parse({
      ...paper.Bar,
      openAt: iso(closeAt - step),
      closeAt: iso(closeAt),
      availableAt: iso(closeAt + 1000),
      open: cents(open),
      close: cents(close),
      spreadPoints: 1,
      high: cents(Math.max(open, close) + 10 + (swing && sign < 0 ? 20 : 0)),
      low: cents(Math.min(open, close) - 10 - (swing && sign > 0 ? 20 : 0)),
    });
  });
  const shift = (stamp: string) =>
    iso(Date.parse(stamp) + now - Date.parse(releases.asOf));
  const calendar = CalendarInput.parse({
    source: "SIMULATED",
    asOf: iso(now),
    health: releases.health.map((h) => ({
      ...h,
      checkedAt: shift(h.checkedAt),
      coverageFrom: shift(h.coverageFrom),
      coverageTo: shift(h.coverageTo),
    })),
    versions: releases.versions
      .filter((v) => v.eventType !== "PPI" || index % 4 === 2)
      .map((v) => {
        const { payloadHash: _, ...raw } = v;
        const body = {
          ...raw,
          period: `SIM-${index}`,
          actualPeriod: v.actualPeriod ? `SIM-${index}` : null,
          scheduledAt: shift(v.scheduledAt),
          firstObservedAt: shift(v.firstObservedAt),
          ingestedAt: shift(v.ingestedAt),
          releasedAt: v.releasedAt ? shift(v.releasedAt) : null,
        };
        return { ...body, payloadHash: digest(body) };
      }),
  });
  const tick = (seconds: number, at: number) =>
    Quote.parse({
      ...paper.Quote,
      bid: cents(at),
      ask: cents(at + 1),
      sequence: index * 100 + seconds + 1,
      brokerAt: iso(now + seconds * 1000),
      receivedAt: iso(now + seconds * 1000),
    });
  const bid = sign > 0 ? 9997 : 10002;
  const exit = [1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, -1][index];
  const ticks = [
    tick(0, bid),
    tick(1, bid),
    tick(3, 10000 + sign * 8),
    tick(7, 10000 + sign * exit * (exit > 0 ? 81 : 38)),
  ];
  return { now, bars, spec, calendar, ticks };
}
export type Window = ReturnType<typeof historyWindow>;
export function dataset() {
  const windows = Array.from({ length: 12 }, (_, i) => historyWindow(i));
  const manifest = {
    revision: 1,
    source: "SIMULATED",
    broker: "FIXTURE",
    symbol: "XAUUSD",
    currency: "USD",
    timezone: "UTC",
    method: "Project-generated deterministic windows",
    license: "Project synthetic fixtures only",
    resolution: "M5 warmup and ordered bid/ask ticks",
    from: windows[0].bars[0].openAt,
    to: windows.at(-1)?.ticks.at(-1)?.receivedAt,
    spec: windows[0].spec,
    calendar: "Synthetic CPI releases and revisions, scheduled PPI/FOMC only",
    gaps: "Weekly independent warmup windows. No trading between windows. Synthetic continuous bars include weekends.",
    windows: windows.map((w) => ({
      start: w.bars[0].openAt,
      decision: iso(w.now),
      end: w.ticks.at(-1)?.receivedAt,
      hash: digest(w),
    })),
  };
  return { manifest, checksum: digest(manifest), windows };
}
