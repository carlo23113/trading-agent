import { wait } from "../trading-domain/decisions";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { DecisionPage, Proposal, type Outcome } from "../contracts/decisions";
import { digest } from "../trading-domain/market";
import type { Report, View } from "../trading-domain/research";

function connection() {
  return new Client({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 1500,
    query_timeout: 15000,
  });
}
const feed = "PAPER/paper-1/XAUUSD/v1";
export async function recordDecision(
  view: View,
  report: Report,
  model: string,
  run: () => Promise<Outcome>,
) {
  const db = connection();
  await db.connect();
  const key = digest([view.snapshot.id, report, model, "1.0.0", "1.0.0"]);
  try {
    await db.query("BEGIN");
    // Serialize this one replay evaluation before a possible billable request.
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
      key,
    ]);
    if (
      (await db.query('SELECT 1 FROM analysis_runs WHERE "runKey"=$1', [key]))
        .rowCount
    ) {
      await db.query("COMMIT");
      return;
    }
    const started = new Date();
    const start = performance.now();
    const result = Proposal.parse(await run());
    const latency = Math.round(performance.now() - start);
    let d = result.decision;
    if (d.snapshotId !== view.snapshot.id)
      throw Error("Wrong decision snapshot");
    let status = result.errorCode
      ? "FALLBACK"
      : result.modelId === "none"
        ? "SKIPPED"
        : "VALIDATED";
    let candidateId = null;
    if (d.action === "SELECT") {
      const {
        rows: [candidate],
      } = await db.query(
        `SELECT c.id FROM strategy_candidates c JOIN strategy_evaluations e ON c."evaluationId"=e.id JOIN strategies s ON s.id=e."strategyId"
 WHERE c.fingerprint=$1 AND e."snapshotHash"=$2 AND s.enabled AND s.key=$3 AND s.version=$4 AND e."resultHash"=$5 AND c."expiresAt">$6`,
        [
          d.candidateId,
          d.snapshotId,
          report.strategyId,
          report.strategyVersion,
          digest(report),
          new Date(Date.parse(view.snapshot.asOf) + latency),
        ],
      );
      if (!candidate || status !== "VALIDATED") {
        status = "FALLBACK";
        result.errorCode = "VALIDATION_FAILED";
        d = wait(view.snapshot.id, "DATA_UNAVAILABLE").decision;
      } else candidateId = candidate.id;
    }
    const id = randomUUID();
    await db.query(
      `INSERT INTO analysis_runs(id,"runKey","snapshotHash","promptVersion","schemaVersion","modelId",status,"errorCode","modelCalls","inputTokens","outputTokens","costEstimateUsd","startedAt","finishedAt","latencyMs")
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [
        id,
        key,
        d.snapshotId,
        result.promptVersion,
        result.schemaVersion,
        result.modelId,
        status,
        result.errorCode,
        result.modelCalls,
        result.inputTokens,
        result.outputTokens,
        result.costEstimateUsd,
        started,
        new Date(started.getTime() + latency),
        latency,
      ],
    );
    for (const [index, call] of result.calls.entries()) {
      await db.query(
        `INSERT INTO llm_tool_calls(id,"runId",ordinal,"toolName","argsHash","resultHash","latencyMs") VALUES($1,$2,$3,$4,$5,$6,$7)`,
        [
          randomUUID(),
          id,
          index + 1,
          call.toolName,
          call.argsHash,
          call.resultHash,
          call.latencyMs,
        ],
      );
    }
    await db.query(
      `INSERT INTO trade_decisions(id,"runId","candidateId",action,"reasonCode",summary,evidence,"validationStatus") VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        randomUUID(),
        id,
        candidateId,
        d.action,
        d.reasonCode,
        d.summary,
        JSON.stringify(d.evidenceIds),
        status,
      ],
    );
    await db.query("COMMIT");
    console.info(
      JSON.stringify({
        service: "worker",
        runId: id,
        snapshotId: d.snapshotId,
        action: d.action,
        reason: d.reasonCode,
        status,
        modelCalls: result.modelCalls,
      }),
    );
  } finally {
    await db.end();
  }
}

export async function journal(limit: number, cursor?: string) {
  const db = connection();
  await db.connect();
  try {
    const { rows } = await db.query(
      `SELECT d.id,d."createdAt",d."validationStatus" AS status,m."asOf",r."runKey" AS "runId",r."modelId",r."promptVersion",r."schemaVersion",r."errorCode",r."modelCalls",r."inputTokens",r."outputTokens",r."costEstimateUsd",r."latencyMs",
jsonb_build_object('snapshotId',m.hash,'candidateId',c.fingerprint,'action',d.action,'reasonCode',d."reasonCode",'summary',d.summary,'evidenceIds',d.evidence) AS decision,
COALESCE((SELECT jsonb_agg(jsonb_build_object('toolName',t."toolName",'argsHash',t."argsHash",'resultHash',t."resultHash",'latencyMs',t."latencyMs") ORDER BY t.ordinal) FROM llm_tool_calls t WHERE t."runId"=r.id),'[]'::jsonb) AS calls
FROM trade_decisions d JOIN analysis_runs r ON d."runId"=r.id JOIN market_snapshots m ON r."snapshotHash"=m.hash LEFT JOIN strategy_candidates c ON c.id=d."candidateId"
WHERE m.feed=$1 AND ($2::uuid IS NULL OR (d."createdAt",d.id)<(SELECT p."createdAt",p.id FROM trade_decisions p JOIN analysis_runs a ON p."runId"=a.id JOIN market_snapshots s ON s.hash=a."snapshotHash" WHERE p.id=$2 AND s.feed=$1))
ORDER BY d."createdAt" DESC,d.id DESC LIMIT $3`,
      [feed, cursor ?? null, limit + 1],
    );
    return DecisionPage.parse({
      items: rows.slice(0, limit).map((row) => ({
        ...row,
        createdAt: row.createdAt.toISOString(),
        asOf: row.asOf.toISOString(),
        mode: "PAPER",
        source: "SIMULATED",
      })),
      nextCursor: rows.length > limit ? rows[limit - 1].id : null,
    });
  } finally {
    await db.end();
  }
}
