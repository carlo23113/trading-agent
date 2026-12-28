import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { MarketView } from "../packages/contracts";
import type { Window } from "../packages/test-fixtures/history";
import { scenario } from "../packages/test-fixtures/risk";
import { assess } from "../packages/trading-domain/calendar";
import { decisionContext, select } from "../packages/trading-domain/decisions";
import { digest, ingest, iso } from "../packages/trading-domain/market";
import { projection, verifyReport } from "../packages/trading-domain/research";
import { Proposal } from "../packages/contracts/decisions";

export function batch(rows: unknown[], mock = false): unknown[] {
  if (!rows.length) return [];
  const output = execFileSync(
    "sh",
    [
      "scripts/python-service.sh",
      "analysis",
      "python",
      "-m",
      "app.batch",
      ...(mock ? ["mock"] : []),
    ],
    {
      input: `${rows.map((r) => JSON.stringify(r)).join("\n")}\n`,
      encoding: "utf8",
      timeout: 30000,
      maxBuffer: 8000000,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        UV_OFFLINE: "1",
        UV_CACHE_DIR: process.env.UV_CACHE_DIR,
      },
    },
  );
  const replies = output
    .trim()
    .split("\n")
    .map((row) => JSON.parse(row));
  if (replies.length !== rows.length) throw Error("Incomplete replay");
  return replies;
}
export function asObserved(w: Window, now: number) {
  const asOf = iso(now);
  return {
    ...w.calendar,
    asOf,
    health: w.calendar.health.filter((h) => h.checkedAt <= asOf),
    versions: w.calendar.versions.filter((v) => v.ingestedAt <= asOf),
  };
}
export function observe(w: Window) {
  const input = asObserved(w, w.now),
    calendar = assess(input);
  const quote = w.ticks[0];
  const account = { ...scenario().f.account, brokerAt: quote.brokerAt };
  const { view } = ingest(
    {
      bars: w.bars.filter((b) => b.availableAt <= input.asOf),
      quote,
      spec: w.spec,
      account,
    },
    w.now,
    calendar,
  );
  return { account, view, calendar, input };
}
export function prepare(windows: Window[]) {
  const observed = windows.map(observe);
  const first = batch(observed.map((x) => projection(x.view)));
  const snapshots = observed.map(({ view, calendar, input, account }, i) => {
    const report = verifyReport(view, first[i]);
    const { id: _, ...base } = view.snapshot;
    const features = Object.fromEntries(
      report.evidence
        .filter((e) => Number.isFinite(Number(e.value)))
        .map((e) => [
          e.id,
          {
            value: Number(e.value),
            version: e.version,
            availableAt: e.availableAt,
          },
        ]),
    );
    const metadata = {
      ...base,
      features,
      regime: report.candidates[0]?.regime ?? "UNKNOWN",
      featureVersion: report.featureVersion,
      missing: report.reason === "WARMUP" ? ["features"] : [],
      status: report.reason === "WARMUP" ? "UNAVAILABLE" : "READY",
    };
    const snapshot = {
      ...metadata,
      id: digest({ metadata, account, evidence: report.evidence }),
    };
    return {
      calendar,
      input,
      account,
      view: MarketView.parse({ ...view, snapshot }),
    };
  });
  const results = batch(snapshots.map((x) => projection(x.view)));
  return snapshots.map((x, i) => {
    const report = verifyReport(x.view, results[i]);
    if (
      digest(report.evidence) !==
      digest(verifyReport(observed[i].view, first[i]).evidence)
    )
      throw Error("Feature drift");
    return { ...x, report };
  });
}
export type Observation = ReturnType<typeof prepare>[number];
export const model = {
  model: "mock-selector-v1",
  promptVersion: "1.0.0",
  schemaVersion: "1.0.0",
  promptHash: digest(
    readFileSync("services/analysis/app/llm/prompts.py", "utf8"),
  ),
};
type Context = ReturnType<typeof decisionContext>;
export type Cache = Record<string, { ctx: Context; reply: unknown }>;
export const cacheKey = (ctx: Context) => digest({ ctx, model });
export function freezeMock(rows: Observation[]): Cache {
  const contexts = rows
    .filter(
      (r) => r.calendar.riskFlag === "CLEAR" && r.report.candidates.length,
    )
    .map((r) => decisionContext(r.view, r.report, r.calendar));
  try {
    const replies = batch(contexts, true);
    return Object.fromEntries(
      contexts.map((ctx, i) => [
        cacheKey(ctx),
        { ctx, reply: Proposal.parse(replies[i]) },
      ]),
    );
  } catch {
    return {};
  }
}
export function cached(row: Observation, cache: Cache) {
  return select(
    row.view,
    row.report,
    row.calendar,
    async (ctx) => {
      const hit = cache[cacheKey(ctx)];
      if (!hit || digest(hit.ctx) !== digest(ctx)) throw Error("Unavailable");
      return hit.reply;
    },
    { LLM_TIMEOUT_MS: 10000, LLM_MAX_TOOL_CALLS: 5, LLM_MODEL: model.model },
  );
}
