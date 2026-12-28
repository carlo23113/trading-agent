import { z } from "zod";
import { Decision } from "./index";
const count = z.int().nonnegative();
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const tool = z.strictObject({
  toolName: z.enum([
    "get_market_snapshot",
    "get_strategy_candidates",
    "get_macro_context",
    "get_exposure_summary",
    "get_strategy_stats",
    "submit_decision",
  ]),
  argsHash: hash,
  resultHash: hash,
  latencyMs: count,
});
export const Proposal = z.strictObject({
  runId: hash,
  modelId: z.enum(["mock-selector-v1", "gpt-5.4-mini-2026-03-17", "none"]),
  schemaVersion: z.literal("1.0.0"),
  promptVersion: z.literal("1.0.0"),
  decision: Decision,
  errorCode: z
    .enum([
      "INVALID_LIMITS",
      "INELIGIBLE",
      "EXPIRED",
      "TIMEOUT",
      "INVALID_USAGE",
      "TOKEN_LIMIT",
      "REFUSAL",
      "FORBIDDEN_TOOL",
      "REPEATED_TOOL",
      "RESPONSE_LIMIT",
      "TOOL_LIMIT",
      "INVALID_RESPONSE",
      "PROVIDER_FAILURE",
      "SERVICE_UNAVAILABLE",
      "VALIDATION_FAILED",
    ])
    .nullable(),
  calls: z.array(tool).max(5),
  modelCalls: count.max(5),
  inputTokens: count,
  outputTokens: count,
  costEstimateUsd: z
    .string()
    .regex(/^\d{1,3}(\.\d{1,10})?$/)
    .nullable(),
});
export const JournalEntry = Proposal.extend({
  id: z.uuid(),
  status: z.enum(["VALIDATED", "SKIPPED", "FALLBACK"]),
  createdAt: z.iso.datetime(),
  asOf: z.iso.datetime(),
  latencyMs: count,
  source: z.literal("SIMULATED"),
  mode: z.literal("PAPER"),
});
export const DecisionPage = z.strictObject({
  items: z.array(JournalEntry).max(25),
  nextCursor: z.uuid().nullable(),
});
export type Outcome = z.infer<typeof Proposal>;
export type Entry = z.infer<typeof JournalEntry>;
