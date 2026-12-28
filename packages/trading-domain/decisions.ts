import { Proposal, type Outcome } from "../contracts/decisions";
import type { Calendar } from "../contracts/calendar";
import { calendarClear } from "./calendar";
import { digest } from "./market";
import { validateDecision } from "./index";
import type { Report, View } from "./research";

const summaries = {
  SETUP_ELIGIBLE: "The trend and pullback evidence support the proposed setup.",
  NO_SETUP: "No eligible setup was found.",
  DATA_UNAVAILABLE: "The evidence is insufficient.",
  CONFLICT: "The evidence conflicts.",
  NEWS_RISK: "Calendar risk blocks selection.",
};
type WaitReason = Exclude<keyof typeof summaries, "SETUP_ELIGIBLE">;
export function wait(
  snapshotId: string,
  reason: WaitReason,
  errorCode: Outcome["errorCode"] = null,
): Outcome {
  return {
    runId: digest([snapshotId, "guard-v1", reason, errorCode]),
    schemaVersion: "1.0.0",
    promptVersion: "1.0.0",
    modelId: "none",
    modelCalls: 0,
    calls: [],
    decision: {
      action: "WAIT",
      reasonCode: reason,
      snapshotId,
      candidateId: null,
      evidenceIds: [],
      summary: summaries[reason],
    },
    inputTokens: 0,
    outputTokens: 0,
    costEstimateUsd: "0",
    errorCode,
  };
}
function raw(calendar: Calendar) {
  return {
    asOf: calendar.asOf,
    source: calendar.source,
    versions: calendar.events.flatMap((e) => e.history),
    health: calendar.health,
  };
}
export function decisionContext(
  view: View,
  report: Report,
  calendar: Calendar,
) {
  const s = view.snapshot;
  const body = {
    mode: "PAPER",
    source: s.source,
    snapshotId: s.id,
    macroSnapshotId: s.macroSnapshotId,
    asOf: s.asOf,
    quoteAt: view.quote.brokerAt,
    bid: view.quote.bid,
    ask: view.quote.ask,
    riskFlag: calendar.riskFlag,
    fresh: s.freshness === "FRESH",
    strategyEnabled: report.parameters.enabled,
    events: calendar.events.slice(0, 16).map(({ current: v, surprise }) => ({
      eventType: v.eventType,
      scheduledAt: v.scheduledAt,
      observedAt: v.firstObservedAt,
      status: v.status,
      surprise,
    })),
    evidence: report.evidence.map(({ id, value, availableAt }) => ({
      id,
      value,
      availableAt,
    })),
    candidates: report.candidates,
  };
  return { ...body, runId: digest(body) };
}
export type RequestAdvice = (
  ctx: ReturnType<typeof decisionContext>,
  timeoutMs: number,
) => Promise<unknown>;
export async function select(
  view: View,
  report: Report,
  calendar: Calendar,
  request: RequestAdvice,
  limits: {
    LLM_TIMEOUT_MS: number;
    LLM_MAX_TOOL_CALLS: number;
    LLM_MODEL: string;
  },
): Promise<Outcome> {
  const s = view.snapshot;
  const now = Date.parse(s.asOf);
  if (
    calendar.id !== s.macroSnapshotId ||
    calendar.riskFlag !== "CLEAR" ||
    !calendarClear(raw(calendar), s.macroSnapshotId, s.asOf, new Date(now))
  )
    return wait(s.id, "NEWS_RISK");
  if (!report.candidates.length) return wait(s.id, "NO_SETUP");
  const ttl = Math.min(
    ...report.candidates.map((c) => Date.parse(c.expiresAt) - now),
  );
  const age = now - Date.parse(view.quote.brokerAt);
  if (
    !(age >= 0 && age <= 3000) ||
    s.source !== "SIMULATED" ||
    s.status !== "READY" ||
    s.freshness !== "FRESH" ||
    s.missing.length ||
    report.snapshotId !== s.id ||
    report.asOf !== s.asOf ||
    !report.parameters.enabled ||
    report.reason !== "SETUP" ||
    report.candidates.length !== 1 ||
    !Number.isFinite(ttl) ||
    ttl <= 0 ||
    calendar.events.length > 16 ||
    report.candidates.some(
      (c) =>
        c.snapshotId !== s.id ||
        c.strategyId !== report.strategyId ||
        c.strategyVersion !== report.strategyVersion,
    )
  )
    return wait(s.id, "DATA_UNAVAILABLE");
  const ctx = decisionContext(view, report, calendar);
  const budget = Math.min(ttl, limits.LLM_TIMEOUT_MS);
  const start = performance.now();
  let response: unknown;
  try {
    response = await request(ctx, budget);
  } catch {
    return {
      ...wait(s.id, "DATA_UNAVAILABLE", "SERVICE_UNAVAILABLE"),
      costEstimateUsd: null,
    };
  }
  const result = Proposal.safeParse(response);
  const fallback = wait(s.id, "DATA_UNAVAILABLE", "VALIDATION_FAILED");
  if (
    !result.success ||
    result.data.runId !== ctx.runId ||
    result.data.modelId !== limits.LLM_MODEL
  )
    return fallback;
  const r = result.data;
  const elapsed = performance.now() - start;
  const names = r.calls.map((c) => c.toolName);
  try {
    if (
      elapsed >= budget ||
      r.errorCode ||
      r.modelCalls !== names.length ||
      names.length > limits.LLM_MAX_TOOL_CALLS ||
      new Set(names).size !== names.length ||
      names.at(-1) !== "submit_decision" ||
      r.decision.summary !== summaries[r.decision.reasonCode] ||
      (r.decision.action === "WAIT" && r.decision.evidenceIds.length) ||
      (r.decision.action === "SELECT" &&
        (!names.includes("get_market_snapshot") ||
          !names.includes("get_strategy_candidates") ||
          !names.includes("get_macro_context")))
    )
      throw Error("Decision validation failed");
    const {
      snapshotId,
      macroSnapshotId,
      events,
      riskFlag,
      asOf,
      source,
      bid,
      ask,
      quoteAt,
      evidence,
      candidates,
    } = ctx;
    const audit = {
      get_market_snapshot: [
        { snapshotId },
        { snapshotId, asOf, source, bid, ask, quoteAt, evidence },
      ],
      get_strategy_candidates: [{ snapshotId }, candidates],
      get_macro_context: [
        { macroSnapshotId },
        { macroSnapshotId, events, riskFlag },
      ],
      get_exposure_summary: [
        { snapshotId },
        { status: "UNAVAILABLE", entriesEnabled: false },
      ],
      get_strategy_stats: [
        {
          strategyId: report.strategyId,
          version: report.strategyVersion,
          asOf,
        },
        { status: "UNAVAILABLE", sampleSize: 0 },
      ],
      submit_decision: [r.decision, { validated: true }],
    };
    for (const call of r.calls) {
      const [args, result] = audit[call.toolName];
      if (digest(args) !== call.argsHash || digest(result) !== call.resultHash)
        throw Error("Unbound trace");
    }
    validateDecision(
      r.decision,
      s,
      report.candidates,
      new Date(now + elapsed),
      raw(calendar),
    );
    return r;
  } catch {
    return {
      ...r,
      decision: fallback.decision,
      errorCode:
        elapsed >= budget ? "TIMEOUT" : (r.errorCode ?? "VALIDATION_FAILED"),
    };
  }
}
