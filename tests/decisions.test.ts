import { execFileSync } from "node:child_process";
import { expect, it, vi } from "vitest";
import { DecisionsController } from "../apps/api/src/decisions";
import { modelSettings } from "../packages/config";
import { CalendarInput } from "../packages/contracts/calendar";
import { Proposal } from "../packages/contracts/decisions";
import fixture from "../packages/test-fixtures/calendar.json";
import { feed, clock } from "../packages/test-fixtures/feed";
import vectors from "../packages/test-fixtures/strategy.json";
import { assess } from "../packages/trading-domain/calendar";
import { select, decisionContext } from "../packages/trading-domain/decisions";
import { ingest, digest } from "../packages/trading-domain/market";
import type { Report } from "../packages/trading-domain/research";
const limits = modelSettings({ LLM_PROVIDER: "MOCK" });
it.each([
  { LLM_MAX_TOOL_CALLS: "6" },
  { LLM_TIMEOUT_MS: "10001" },
  { LLM_ALLOW_PAID: "true" },
  { LLM_PROVIDER: "OPENAI" },
  {
    LLM_PROVIDER: "OPENAI",
    LLM_MODEL: "gpt-5.4-mini-2026-03-17",
    LLM_ALLOW_PAID: "true",
    CI: "true",
  },
])("rejects unsafe model settings %o", (env) => {
  expect(() => modelSettings({ LLM_PROVIDER: "MOCK", ...env })).toThrow();
});
it("checks journal scope and pagination before querying", async () => {
  const api = new DecisionsController();
  await expect(api.history("paper-2", {})).rejects.toMatchObject({
    status: 403,
  });
  for (const query of [
    { limit: "26" },
    { cursor: "invalid" },
    { accountId: "paper-1" },
  ])
    await expect(api.history("paper-1", query)).rejects.toMatchObject({
      status: 422,
    });
});
it("checks Python mock evidence and traces independently and skips stale quotes", async () => {
  const report = vectors[0] as Report;
  const { view } = ingest(feed(), clock + 1000);
  const input = CalendarInput.parse(fixture);
  input.versions = input.versions.filter((v) => v.eventType.startsWith("FOMC"));
  const cal = assess(input);
  Object.assign(view.snapshot, {
    id: report.snapshotId,
    macroSnapshotId: cal.id,
    status: "READY",
    freshness: "FRESH",
    missing: [],
  });
  Object.assign(view.quote, {
    bid: "99.99",
    ask: "100.01",
    brokerAt: "2026-12-01T14:05:01Z",
  });
  const ctx = decisionContext(view, report, cal);
  const result = Proposal.parse(
    JSON.parse(
      execFileSync(
        "sh",
        [
          "scripts/python-service.sh",
          "analysis",
          "python",
          "-m",
          "app.llm.replay",
          "--stdin",
        ],
        { encoding: "utf8", input: JSON.stringify(ctx) },
      ),
    ),
  );
  const request = vi.fn(async () => result);
  const run = () => select(view, report, cal, request, limits);
  expect(await run()).toMatchObject({
    decision: { action: "SELECT" },
    errorCode: null,
  });
  const original = result.calls[0].argsHash;
  result.calls[0].argsHash = "0".repeat(64);
  expect((await run()).errorCode).toBe("VALIDATION_FAILED");
  result.calls[0].argsHash = original;
  result.decision.evidenceIds = ["FORGED"];
  result.calls[3].argsHash = digest(result.decision);
  expect((await run()).decision.action).toBe("WAIT");
  view.quote.brokerAt = "2026-12-01T14:04:00Z";
  expect((await run()).modelCalls).toBe(0);
  expect(request).toHaveBeenCalledTimes(3);
});
