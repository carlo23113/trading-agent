import { expect, it, beforeAll } from "vitest";
import { historyWindow, dataset } from "../packages/test-fixtures/history";
import { fixturePolicy } from "../packages/test-fixtures/risk";
import { digest } from "../packages/trading-domain/market";
import { replayWindow } from "../packages/trading-domain/backtest";
import { summarize } from "../packages/trading-domain/metrics";
import {
  asObserved,
  cached,
  prepare,
  freezeMock,
  type Observation,
} from "../scripts/history";
import { experiment } from "../scripts/backtest";
import { propose, dispatch } from "../packages/trading-domain/execution";
import { scenario, nextTick } from "../packages/test-fixtures/risk";
import { D } from "../packages/trading-domain/risk";

const w = historyWindow(0);
const policy = fixturePolicy(digest(w.spec));
let row: Observation;
beforeAll(() => {
  row = prepare([w])[0];
});
it("future ticks and unavailable revisions cannot affect the decision", () => {
  const changed = structuredClone(w);
  changed.ticks[2].bid = "1";
  const revision = changed.calendar.versions.at(-1);
  if (!revision) throw Error("Missing test event");
  revision.ingestedAt = "2026-09-01T14:05:05Z";
  const before = asObserved(changed, w.now);
  expect(before.versions.some((v) => v.status === "REVISED")).toBe(false);
  expect(asObserved(changed, w.now + 4000).versions.at(-1)?.status).toBe(
    "REVISED",
  );
  changed.calendar = w.calendar;
  expect(prepare([changed])[0].report).toEqual(row.report);
  const broken = structuredClone(w);
  broken.bars[broken.bars.length - 1].availableAt = "2026-09-01T14:05:05Z";
  expect(() => prepare([broken])).toThrow();
});
it("replays costs using only next eligible ticks and rejects ambiguous or incomplete sequences", () => {
  const run = replayWindow(row, w.ticks, policy, "LOW_COST");
  expect(run.trade?.entryAt).toBe(w.ticks[1].brokerAt);
  expect(run.trade?.entry).toBe("99.99");
  expect(run.trade?.exitReason).toBe("TP");
  expect(() =>
    replayWindow(row, [w.ticks[0], ...w.ticks], policy, "LOW_COST"),
  ).toThrow();
  expect(() =>
    replayWindow(row, w.ticks.slice(0, 2), policy, "LOW_COST"),
  ).toThrow("Unresolved");
  expect(replayWindow(row, w.ticks, policy, "BASELINE").reason).toBe(
    "RISK_CONSTRAINT",
  );
  const gap = replayWindow(row, w.ticks, policy, "GAP").trade;
  if (!gap) throw Error("Expected stop");
  expect(new D(gap.net).neg().gt(gap.initialRisk)).toBe(true);
});
it("matches the shared risk and execution path for the same frame", () => {
  const { l, f, p } = scenario();
  const result = propose(f, l, p);
  const again = propose(f, scenario().l, p);
  expect(result).toEqual(again);
  if (!result.order) throw Error("Expected approval");
  dispatch(result.order, l, p, nextTick(f), "FILLED");
  expect(result.order?.position?.lots).toBe("0.23");
});
it("requires exact tool-cache keys and rejects missing, altered or mismatched entries", async () => {
  const cache = freezeMock([row]);
  expect((await cached(row, cache)).decision.action).toBe("SELECT");
  expect((await cached(row, {})).decision.action).toBe("WAIT");
  Object.values(cache)[0].ctx.bid = "42";
  expect((await cached(row, cache)).decision.action).toBe("WAIT");
});
it("handles zero denominators and chronological marked drawdown", () => {
  const empty = summarize([replayWindow(row, w.ticks, policy, "BASELINE")], 1);
  expect(empty).toMatchObject({
    profitFactor: null,
    averageR: null,
    sharpe: null,
    sortino: null,
    net: "0.00",
  });
  const win = summarize([replayWindow(row, w.ticks, policy, "LOW_COST")], 1);
  expect(win.wins).toBe(1);
  expect(Number(win.maxDrawdown)).toBeGreaterThan(0);
  expect(win.profitFactor).toBeNull();
});
it("reproduces the fixed manifest, held-out folds, model cache, cost and outage trials", async () => {
  const data = dataset();
  const first = await experiment(data);
  const second = await experiment(data, first.cache);
  expect(first.report.id).toBe(second.report.id);
  const trials = Object.fromEntries(
    first.report.results.map((r) => [r.trial, r]),
  );
  expect(trials.BASELINE.metrics.count).toBe(0);
  expect(trials.LOW_COST.metrics.count).toBeGreaterThan(0);
  expect(trials.LOW_COST_MOCK.rows).toEqual(trials.LOW_COST.rows);
  expect(trials.GAP.metrics.losses).toBe(trials.GAP.metrics.count);
  for (const id of [
    "LATENCY",
    "OUTAGE",
    "NO_CALENDAR",
    "NO_MODEL",
    "HIGH_SLIPPAGE",
    "WIDE_SPREAD",
  ])
    expect(trials[id].metrics.count).toBe(0);
  expect(trials.LOW_COST.holdout.observations).toBe(4);
  expect(
    trials.LOW_COST.walkForward[1].trainingEnd < trials.LOW_COST.holdout.from,
  ).toBe(true);
  data.windows[0].ticks[0].bid = "1";
  await expect(experiment(data)).rejects.toThrow("Dataset drift");
}, 30000);

it("expires a pending proposal when new calendar information arrives before the fill", () => {
  const atFill = (now: number) => ({ ...asObserved(w, now), health: [] });
  expect(
    replayWindow(row, w.ticks, policy, "LOW_COST", undefined, atFill),
  ).toMatchObject({ reason: "CALENDAR_CHANGED", trade: null });
});
