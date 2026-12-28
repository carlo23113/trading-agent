import type Decimal from "decimal.js";
import type { z } from "zod";
import type { Decision, Quote } from "../contracts";
import type {
  Calendar,
  Observation as CalendarInput,
} from "../contracts/calendar";
import { validateDecision } from "./index";
import { digest, iso } from "./market";
import {
  type Account,
  D,
  initial,
  type Limits,
  type Frame,
  Policy,
} from "./risk";
import { propose, dispatch, expire, watch } from "./execution";
import type { Report, View } from "./research";
import { assess } from "./calendar";

export type Sample = {
  account: Account;
  view: View;
  report: Report;
  calendar: Calendar;
  input: CalendarInput;
};
export const trials = [
  "NO_TRADE",
  "BASELINE",
  "MOCK",
  "LOW_COST",
  "LOW_COST_MOCK",
  "WIDE_SPREAD",
  "HIGH_SLIPPAGE",
  "LATENCY",
  "GAP",
  "OUTAGE",
  "NO_CALENDAR",
  "NO_MODEL",
] as const;
export type Trial = (typeof trials)[number];
export function assumptions(base: Limits, trial: Trial) {
  const low = !["NO_TRADE", "BASELINE", "MOCK"].includes(trial);
  return Policy.parse(
    low
      ? {
          ...base,
          slipTicks: trial === "HIGH_SLIPPAGE" ? 5 : 1,
          commissionPerLot: "0.05",
          feesPerLot: "0.01",
          financingPerLot: "0.01",
          minCommission: "0.01",
        }
      : base,
  );
}
type Tick = z.infer<typeof Quote>;
const money = (x: string | Decimal) => new D(x).toFixed(2);
export function replayWindow(
  row: Sample,
  ticks: Tick[],
  policy: Limits,
  trial: Trial,
  advice?: z.infer<typeof Decision>,
  calendarAt?: (now: number) => CalendarInput,
) {
  const { view, account, report, calendar, input } = row;
  const start = Date.parse(view.snapshot.asOf);
  if (
    digest(ticks[0]) !== view.snapshot.quoteId ||
    digest(view.quote) !== view.snapshot.quoteId ||
    digest(view.spec) !== view.snapshot.specId ||
    account.brokerAt !== view.quote.brokerAt ||
    report.snapshotId !== view.snapshot.id ||
    report.asOf !== view.snapshot.asOf ||
    calendar.id !== view.snapshot.macroSnapshotId ||
    assess(input).id !== calendar.id
  )
    throw Error("Unbound replay");
  const l = initial(account);
  l.leaseUntil = start + 60000;
  l.state = "RUNNING";
  const p = assumptions(policy, trial);
  const candidate = report.candidates[0];
  const curve = [{ at: iso(start), equity: l.equity }];
  const base = {
    snapshot: report.snapshotId,
    at: iso(start),
    candidate: candidate?.candidateId ?? null,
    regime: candidate ? `TREND_${candidate.side}` : report.reason,
    strategy: report.strategyId,
    session: "London/New York",
    news: calendar.riskFlag,
    curve,
  };
  const skip = (reason: string) => ({ ...base, reason, trade: null });
  if (trial === "NO_TRADE") return skip("CONTROL");
  if (!candidate) return skip(report.reason);
  if (calendar.riskFlag !== "CLEAR") return skip("BLACKOUT");
  const decision: z.infer<typeof Decision> =
    trial.includes("MOCK") || trial === "NO_MODEL"
      ? (advice ?? {
          action: "WAIT",
          candidateId: null,
          snapshotId: report.snapshotId,
          evidenceIds: [],
          summary: "Unavailable",
          reasonCode: "DATA_UNAVAILABLE",
        })
      : {
          action: "SELECT",
          candidateId: candidate.candidateId,
          evidenceIds: candidate.evidenceIds,
          snapshotId: report.snapshotId,
          reasonCode: "SETUP_ELIGIBLE",
          summary: "Deterministic baseline",
        };
  validateDecision(
    decision,
    view.snapshot,
    report.candidates,
    new Date(start),
    input,
  );
  if (decision.action === "WAIT") return skip(decision.reasonCode);
  const atr = report.evidence.find((e) => e.id === "M5_ATR");
  if (!atr) throw Error("Missing ATR");
  const buy = candidate.side === "BUY";
  const frame: Frame = {
    account,
    quote: view.quote,
    spec: view.spec,
    candidate,
    decision,
    now: start,
    epoch: l.epoch,
    policyHash: digest(p),
    decisionAt: start,
    barAt: Date.parse(atr.availableAt),
    calendarAt: Date.parse(input.asOf),
    atr: new D(atr.value).toDecimalPlaces(2, D.ROUND_FLOOR).toFixed(2),
    reference: buy ? view.quote.ask : view.quote.bid,
    calendarClear: trial !== "NO_CALENDAR",
    calendar: input,
    macroHash: calendar.id,
    finalized: view.snapshot.status === "READY",
    strategyEnabled: report.parameters.enabled,
    marketOpen: true,
    reconciled: true,
    protection: true,
  };
  const { check, order } = propose(frame, l, p);
  if (!check.approved || !order)
    return skip(check.approved ? "NO_ORDER" : check.reason);
  let cursor = start,
    sequence = ticks[0].sequence;
  let fill: Tick | undefined;
  for (const source of ticks.slice(1)) {
    if (trial === "OUTAGE") break;
    const q = { ...source };
    const now = Date.parse(q.receivedAt);
    if (now <= cursor || q.sequence <= sequence || q.brokerAt !== q.receivedAt)
      throw Error("Out-of-order or delayed simulation tick");
    cursor = now;
    sequence = q.sequence;
    if (!fill) {
      if (trial === "LATENCY" && now - start < 31000) continue;
      if (calendarAt) {
        const current = calendarAt(now);
        const { asOf: _, ...facts } = current;
        const { asOf: _start, ...original } = input;
        if (
          current.asOf !== iso(now) ||
          assess(current).riskFlag !== "CLEAR" ||
          digest(facts) !== digest(original)
        ) {
          expire(order, l);
          return skip("CALENDAR_CHANGED");
        }
      }
      if (trial === "WIDE_SPREAD") q.ask = money(new D(q.bid).plus("0.40"));
      dispatch(
        order,
        l,
        p,
        {
          ...frame,
          now,
          quote: q,
          account: { ...account, brokerAt: q.brokerAt },
        },
        "FILLED",
      );
      if (!order.position) return skip("DISPATCH_REJECTED");
      fill = q;
    } else {
      if (trial === "GAP") {
        q.bid = buy ? "98.00" : "102.00";
        q.ask = money(new D(q.bid).plus("0.01"));
      }
      watch(order, l, p, q);
    }
    curve.push({ at: q.receivedAt, equity: l.equity });
    const pos = order.position;
    if (pos?.state === "CLOSED" && pos.net && pos.exit) {
      const units = new D(pos.lots).mul(view.spec.contractSize);
      const spread = new D(fill.ask)
        .minus(fill.bid)
        .plus(new D(q.ask).minus(q.bid))
        .div(2)
        .mul(units);
      const slip = new D(view.spec.tickSize).mul(p.slipTicks * 2).mul(units);
      const commission = D.max(
        p.minCommission,
        new D(pos.lots).mul(p.commissionPerLot),
      );
      const fees = new D(p.feesPerLot).mul(pos.lots);
      const financing = new D(p.financingPerLot).mul(pos.lots);
      return {
        ...base,
        reason: "CLOSED",
        trade: {
          ticket: pos.id,
          side: candidate.side,
          lots: pos.lots,
          entryAt: iso(pos.at),
          exitAt: q.brokerAt,
          latencyMs: pos.at - start,
          holdingMs: now - pos.at,
          entry: pos.price,
          exit: pos.exit,
          exitReason: new D(buy ? q.bid : q.ask)
            .minus(candidate.stopLoss)
            .mul(buy ? 1 : -1)
            .lte(0)
            ? "SL"
            : "TP",
          initialRisk: check.loss,
          net: pos.net,
          r: new D(pos.net).div(check.loss).toFixed(8),
          turnover: money(units.mul(new D(pos.exit).plus(pos.price))),
          fees: fees.toFixed(),
          commission: commission.toFixed(),
          financing: financing.toFixed(),
          rounding: new D(pos.cost)
            .minus(commission)
            .minus(fees)
            .minus(financing)
            .toFixed(),
          charged: pos.cost,
          spread: spread.toFixed(),
          slippage: slip.toFixed(),
          slipTicks: p.slipTicks,
        },
      };
    }
  }
  if (fill) throw Error("Unresolved position at window end");
  expire(order, l);
  return skip(trial === "OUTAGE" ? "FEED_OUTAGE" : "LATENCY_EXPIRED");
}
export type Result = ReturnType<typeof replayWindow>;
