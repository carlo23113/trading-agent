import type { z } from "zod";
import Decimal from "decimal.js";
import { Analysis, type MarketView } from "../contracts";
import { checkQuote, digest } from "./market";

export type View = z.infer<typeof MarketView>;
export type Report = z.infer<typeof Analysis>;

export function projection(view: View) {
  const { symbol, brokerSymbol, tickSize, version, capturedAt } = view.spec;
  if (
    view.snapshot.source !== "SIMULATED" ||
    view.snapshot.freshness !== "FRESH" ||
    view.quote.source !== "SIMULATED" ||
    brokerSymbol !== "XAUUSD"
  )
    throw Error("Unsupported snapshot");
  checkQuote(view.quote, Date.parse(view.snapshot.asOf));
  return {
    snapshotId: view.snapshot.id,
    asOf: view.snapshot.asOf,
    source: "SIMULATED",
    mode: "PAPER",
    series: view.series,
    spec: { symbol, brokerSymbol, tickSize, version, capturedAt },
  };
}

export function verifyReport(view: View, input: unknown): Report {
  return verifyEvidence(view, input, projection(view).spec);
}

export function verifyEvidence(
  view: {
    snapshot: Pick<View["snapshot"], "id" | "asOf" | "bars">;
    series: Record<
      keyof View["series"],
      Array<{ availableAt: string; closeAt: string; close: string }>
    >;
    spec: { tickSize: string };
  },
  input: unknown,
  spec: unknown,
): Report {
  const report = Analysis.parse(input);
  const {
    snapshotId,
    asOf,
    parameters: p,
    evidence,
    reason,
    candidates,
  } = report;
  const ids = evidence.map((e) => e.id);
  const required = [
    "H1_EMA",
    "H1_SLOPE",
    "H4_EMA",
    "H4_SLOPE",
    "M15_PRIOR_EMA",
    "M15_PULLBACK",
    "M5_BODY",
    "M5_ATR",
  ];
  if (
    snapshotId !== view.snapshot.id ||
    asOf !== view.snapshot.asOf ||
    new Set(ids).size !== ids.length ||
    (reason === "SETUP") !== (candidates.length === 1) ||
    (reason !== "WARMUP" && required.some((k) => !ids.some((i) => i === k)))
  )
    throw Error("Inconsistent research report");
  for (const e of evidence) {
    const rows = view.series[e.timeframe];
    const index = rows.findIndex((b) => digest(b) === e.barId);
    const swing = e.id.startsWith("M5_SWING");
    const confirmation = swing ? index + p.right : index;
    if (
      index < 0 ||
      view.snapshot.bars[e.timeframe]?.[index] !== e.barId ||
      !e.id.startsWith(`${e.timeframe}_`) ||
      rows[confirmation]?.availableAt !== e.availableAt ||
      e.availableAt > asOf ||
      (!swing && index !== rows.length - (e.id === "M15_PRIOR_EMA" ? 2 : 1)) ||
      (e.id === "M15_PULLBACK") !== ["TOUCH", "MISS"].includes(e.value)
    )
      throw Error("Unknown or unavailable evidence");
  }
  const c = candidates[0];
  if (c) {
    const tick = new Decimal(view.spec.tickSize);
    const trigger = view.series.M5.at(-1);
    const swing = c.side === "BUY" ? "M5_SWING_LOW" : "M5_SWING_HIGH";
    const key = digest([
      snapshotId,
      report.strategyId,
      report.strategyVersion,
      p,
      evidence,
      spec,
      [c.side, c.entryMin, c.entryMax, c.stopLoss, c.takeProfit, c.expiresAt],
    ]);
    if (
      !trigger ||
      c.candidateId !== key ||
      c.strategyId !== report.strategyId ||
      c.strategyVersion !== report.strategyVersion ||
      c.snapshotId !== snapshotId ||
      c.regime !== "TREND" ||
      c.invalidationCode !== "SWING_BREAK" ||
      !ids.includes(swing) ||
      evidence.find((e) => e.id === "M15_PULLBACK")?.value !== "TOUCH" ||
      !new Decimal(c.entryMin).plus(tick.mul(p.entryTicks)).eq(trigger.close) ||
      !new Decimal(c.entryMax)
        .minus(tick.mul(p.entryTicks))
        .eq(trigger.close) ||
      digest(c.evidenceIds) !== digest(ids) ||
      c.expiresAt <= asOf ||
      Date.parse(c.expiresAt) !==
        Date.parse(trigger.closeAt) + p.ttlSeconds * 1000 ||
      [c.entryMin, c.entryMax, c.stopLoss, c.takeProfit].some(
        (v) => !new Decimal(v).mod(tick).isZero(),
      )
    )
      throw Error("Unbound or expired candidate");
  }
  return report;
}
