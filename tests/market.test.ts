import { it, expect } from "vitest";
import { clock, feed } from "../packages/test-fixtures/feed";
import {
  ingest,
  normalizeAlias,
  checkQuote,
  digest,
} from "../packages/trading-domain/market";
import { intervals } from "../packages/contracts";
it("replays complete UTC buckets with reproducible references", () => {
  const input = feed();
  const { view } = ingest(input, clock);
  expect(view.snapshot.bars.M5).toEqual(input.bars.slice(-48).map(digest));
  expect(ingest(feed(), clock).view.snapshot.id).toBe(view.snapshot.id);
  for (const tf of intervals.options)
    expect(view.series[tf].map(digest)).toEqual(view.snapshot.bars[tf]);
  expect(view.series.H4.at(-1)?.closeAt).toBe("2026-12-01T12:00:00Z");
  expect(view.series.M15.at(-1)?.closeAt).toBe("2026-12-01T14:00:00Z");
  expect(view.series.H1.at(-1)?.closeAt).toBe("2026-12-01T14:00:00Z");
  expect(view.series.M5.at(-1)?.closeAt).toBe("2026-12-01T14:05:00Z");
  expect(view.series.M15.at(-1)?.tickVolume).toBe(
    input.bars.slice(-4, -1).reduce((s, b) => s + b.tickVolume, 0),
  );
  expect(view.snapshot.status).toBe("UNAVAILABLE");
});
it.each([
  "gap",
  "forming",
  "future",
  "alias",
  "stale",
  "duplicate",
  "offset",
  "mode",
  "wrong spec",
  "out of order",
])("rejects %s", (issue) => {
  const input = feed();
  const b = input.bars[2];
  switch (issue) {
    case "gap":
      input.bars.splice(2, 1);
      break;
    case "forming":
      b.closed = false;
      break;
    case "future":
      b.availableAt = "2027-01-01T00:00:00Z";
      break;
    case "alias":
      b.brokerSymbol = "XAUUSD.demo";
      break;
    case "stale":
      input.bars.pop();
      break;
    case "duplicate":
      input.bars.splice(2, 0, b);
      break;
    case "offset":
      b.openAt = b.openAt.replace("Z", "+00:00");
      break;
    case "mode":
      input.account.mode = "LIVE";
      break;
    case "wrong spec":
      input.spec.brokerSymbol = "XAUUSD.demo";
      break;
    case "out of order":
      input.bars.reverse();
      break;
  }
  expect(() => ingest(input, clock)).toThrow();
});
it("uses exact metadata aliases and quote age boundaries", () => {
  expect(normalizeAlias("XAUUSD.demo", "XAUUSD.demo")).toBe("XAUUSD");
  expect(() => normalizeAlias("GOLD", "GOLD")).toThrow();
  const { quote } = feed();
  expect(checkQuote(quote, clock + 2000)).toEqual(quote);
  for (const offset of [2001, -1, -2000])
    expect(() => checkQuote(quote, clock + offset)).toThrow();
});
it("rejects another account and invalid history queries before reading storage", async () => {
  const { MarketController } = await import("../apps/api/src/market");
  const service = new MarketController();
  await expect(
    service.snapshot({ accountId: "paper-2" }),
  ).rejects.toMatchObject({ status: 403 });
  const valid = {
    symbol: "XAUUSD",
    tf: "M5",
    from: "2026-12-01T12:00:00Z",
    to: "2026-12-01T13:00:00Z",
  };
  for (const change of [
    { tf: "M1" },
    { symbol: "EURUSD" },
    { accountId: "paper-2" },
    { from: valid.to },
    { from: "2025-01-01T00:00:00Z" },
  ])
    await expect(
      service.history({ ...valid, ...change }),
    ).rejects.toMatchObject({ status: 422 });
});
