import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { digest } from "../trading-domain/market";
import {
  verifyReport,
  type Report,
  type View,
} from "../trading-domain/research";

const codeHash = digest(
  ["models", "features", "strategies"].map((file) =>
    readFileSync(`services/analysis/app/${file}.py`, "utf8").replaceAll(
      "\r\n",
      "\n",
    ),
  ),
);
function connect() {
  return new Client({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 1500,
    query_timeout: 3000,
  });
}

export async function persist(view: View, raw: unknown) {
  const result = verifyReport(view, raw);
  const db = connect();
  await db.connect();
  try {
    await db.query("BEGIN");
    const {
      strategyId: key,
      strategyVersion: version,
      parameters,
      snapshotId,
      featureVersion,
    } = result;
    await db.query(
      `INSERT INTO strategies(id,key,version,enabled,parameters,"codeHash") VALUES($1,$2,$3,true,$4,$5) ON CONFLICT(key,version) DO NOTHING`,
      [randomUUID(), key, version, parameters, codeHash],
    );
    const {
      rows: [strategy],
    } = await db.query(
      `SELECT id FROM strategies WHERE key=$1 AND version=$2 AND enabled AND parameters=$3 AND "codeHash"=$4`,
      [key, version, parameters, codeHash],
    );
    if (!strategy) throw Error("Strategy version mismatch");
    const id = randomUUID();
    const inserted = await db.query(
      `INSERT INTO strategy_evaluations(id,"snapshotHash","strategyId","featureVersion",result,"resultHash") VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT ("snapshotHash","strategyId","featureVersion") DO NOTHING`,
      [id, snapshotId, strategy.id, featureVersion, result, digest(result)],
    );
    if (!inserted.rowCount) {
      const { rowCount } = await db.query(
        `SELECT 1 FROM strategy_evaluations WHERE "snapshotHash"=$1 AND "strategyId"=$2 AND "featureVersion"=$3 AND "resultHash"=$4 AND result=$5`,
        [snapshotId, strategy.id, featureVersion, digest(result), result],
      );
      if (!rowCount) throw Error("Replay mismatch");
    } else {
      for (const c of result.candidates)
        await db.query(
          `INSERT INTO strategy_candidates(id,"evaluationId",fingerprint,side,"entryMin","entryMax","stopLoss","takeProfit","expiresAt",evidence,status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'RESEARCH_ONLY')`,
          [
            randomUUID(),
            id,
            c.candidateId,
            c.side,
            c.entryMin,
            c.entryMax,
            c.stopLoss,
            c.takeProfit,
            c.expiresAt,
            JSON.stringify(c.evidenceIds),
          ],
        );
    }
    await db.query("COMMIT");
    return result;
  } finally {
    await db.end();
  }
}

export async function research(view: View): Promise<Report | null> {
  const db = connect();
  await db.connect();
  try {
    const {
      rows: [row],
    } = await db.query(
      `SELECT e.result,e."resultHash" FROM strategy_evaluations e JOIN strategies s ON s.id=e."strategyId" WHERE e."snapshotHash"=$1 AND s.key='trend_pullback_v1' AND s.version='1.0.0' AND s.enabled AND s."codeHash"=$2 AND e."featureVersion"='1.0.0' AND s.parameters=e.result->'parameters'`,
      [view.snapshot.id, codeHash],
    );
    if (!row || row.resultHash !== digest(row.result)) return null;
    return verifyReport(view, row.result);
  } finally {
    await db.end();
  }
}
