import { calendarClear } from "./calendar";
import type { z } from "zod";
import { Decision, MarketSnapshot, Candidate } from "../contracts";
export function validateDecision(
  input: unknown,
  snapshot: z.infer<typeof MarketSnapshot>,
  eligible: readonly z.infer<typeof Candidate>[],
  now: Date,
  calendar?: unknown,
) {
  const d = Decision.parse(input),
    s = MarketSnapshot.parse(snapshot);
  if (d.snapshotId !== s.id) throw Error("Unknown snapshot");
  if (d.action === "SELECT") {
    const matches = eligible.filter((c) => c.candidateId === d.candidateId);
    const c = Candidate.parse(matches[0]);
    if (
      !calendarClear(calendar, s.macroSnapshotId, s.asOf, now) ||
      matches.length !== 1 ||
      c.snapshotId !== s.id ||
      s.status !== "READY" ||
      s.freshness !== "FRESH" ||
      s.missing.length ||
      !(
        Date.parse(s.asOf) <= now.getTime() &&
        now.getTime() < Date.parse(c.expiresAt)
      ) ||
      !d.evidenceIds.every((e) => c.evidenceIds.includes(e))
    )
      throw Error("Ineligible candidate");
  }
  return d;
}
