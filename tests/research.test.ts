import { expect, it } from "vitest";
import { intervals } from "../packages/contracts";
import { clock, feed } from "../packages/test-fixtures/feed";
import examples from "../packages/test-fixtures/strategy.json";
import { digest, ingest } from "../packages/trading-domain/market";
import { verifyReport } from "../packages/trading-domain/research";

const base = ingest(feed(), clock + 1000).view;
// Rebuild the Python test vectors independently from integer cents and UTC cutoffs.
function example(sign: number) {
  const view = structuredClone(base);
  const raw = examples[sign === 1 ? 0 : 1];
  view.snapshot.id = raw.snapshotId;
  view.spec.version = "v1";
  view.spec.capturedAt = "2026-11-01T00:00:00Z";
  for (const tf of intervals.options) {
    view.series[tf] = view.series[tf].slice(-25).map((bar, i) => {
      const price = 10000 + sign * (["H1", "H4"].includes(tf) ? i : 0);
      const open = price - (tf === "M5" && i === 24 ? sign * 5 : 0);
      const pivot = tf === "M5" && i === 20;
      return {
        ...bar,
        tickVolume: 1,
        spreadPoints: 1,
        availableAt: bar.closeAt,
        close: String(price / 100),
        open: String(open / 100),
        high: String(
          (Math.max(open, price) + 10 + (pivot && sign === -1 ? 20 : 0)) / 100,
        ),
        low: String(
          (Math.min(open, price) - 10 - (pivot && sign === 1 ? 20 : 0)) / 100,
        ),
      };
    });
    view.snapshot.bars[tf] = view.series[tf].map(digest);
  }
  return { view, raw: structuredClone(raw) };
}

it.each([1, -1])(
  "binds Python candidate to the expected evidence and tick geometry %s",
  (sign) => {
    const { view, raw } = example(sign);
    expect(verifyReport(view, raw)).toEqual(raw);
  },
);
it.each([
  "snapshot",
  "bar",
  "version",
  "expiry",
  "disabled",
  "price",
  "duplicate",
  "entry",
  "future",
])("rejects manipulated %s", (issue) => {
  const { view, raw } = example(1);
  switch (issue) {
    case "snapshot":
      raw.snapshotId = "other";
      break;
    case "bar":
      raw.evidence[0].barId = "0".repeat(64);
      break;
    case "version":
      raw.strategyVersion = "1.0.1";
      break;
    case "expiry":
      raw.candidates[0].expiresAt = raw.asOf;
      break;
    case "disabled":
      raw.parameters.enabled = false;
      break;
    case "price":
      raw.candidates[0].takeProfit = "101.01";
      break;
    case "duplicate":
      raw.evidence[1] = raw.evidence[0];
      break;
    case "entry":
      raw.entryEligible = true;
      break;
    case "future":
      raw.evidence[0].availableAt = "2027-01-01T00:00:00Z";
      break;
  }
  expect(() => verifyReport(view, raw)).toThrow();
});
