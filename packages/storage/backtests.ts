import { randomUUID } from "node:crypto";
import type { Report } from "../../scripts/backtest";
import { Summary, Trades } from "../contracts/backtests";
import { digest } from "../trading-domain/market";
import { connection } from "./risk";

function verified(report: Report) {
  const { id, ...body } = report;
  if (
    digest(body) !== id ||
    digest(report.manifest) !== report.checksum ||
    digest(report.config) !== report.configHash
  )
    throw Error("Backtest integrity failure");
  return Summary.parse(report);
}
export async function publish(report: Report) {
  const summary = verified(report);
  const db = await connection();
  try {
    await db.query("BEGIN");
    await db.query(
      "INSERT INTO datasets(id,manifest,checksum,source) VALUES($1,$2,$3,'SIMULATED') ON CONFLICT(checksum) DO NOTHING",
      [randomUUID(), report.manifest, report.checksum],
    );
    const {
      rows: [data],
    } = await db.query(
      "SELECT id,manifest FROM datasets WHERE checksum=$1 AND source='SIMULATED'",
      [report.checksum],
    );
    if (digest(data.manifest) !== report.checksum)
      throw Error("Dataset mismatch");
    const id = randomUUID();
    const insert = await db.query(
      `INSERT INTO backtest_runs(id,digest,"datasetId",mode,state,"configHash","gitSha",seed,start,"end",report) VALUES($1,$2,$3,'BACKTEST','COMPLETE',$4,$5,$6,$7,$8,$9) ON CONFLICT(digest) DO NOTHING`,
      [
        id,
        report.id,
        data.id,
        report.configHash,
        report.config.gitSha,
        report.config.seed,
        summary.manifest.from,
        summary.manifest.to,
        report,
      ],
    );
    if (insert.rowCount)
      for (const trial of report.results)
        for (const row of trial.rows) {
          const t = row.trade;
          if (t)
            await db.query(
              `INSERT INTO backtest_trades(id,"runId",trial,ticket,snapshot,"entryAt","exitAt",net,"initialRisk",payload) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
              [
                randomUUID(),
                id,
                trial.trial,
                t.ticket,
                row.snapshot,
                t.entryAt,
                t.exitAt,
                t.net,
                t.initialRisk,
                t,
              ],
            );
        }
    await db.query("COMMIT");
  } catch (e) {
    await db.query("ROLLBACK");
    throw e;
  } finally {
    await db.end();
  }
}
export async function readBacktest(id: string, trades: boolean) {
  const db = await connection();
  try {
    const {
      rows: [r],
    } = await db.query(
      `SELECT b.id,b.digest,b.report,d.checksum,d.manifest FROM backtest_runs b JOIN datasets d ON d.id=b."datasetId" WHERE b.mode='BACKTEST' AND d.source='SIMULATED' AND ($1='latest' OR b.digest=$1) ORDER BY b."createdAt" DESC LIMIT 1`,
      [id],
    );
    if (!r) return null;
    const summary = verified(r.report);
    if (
      summary.id !== r.digest ||
      summary.checksum !== r.checksum ||
      digest(r.manifest) !== r.checksum
    )
      throw Error("Backtest mismatch");
    if (!trades) return summary;
    const { rows } = await db.query(
      'SELECT snapshot,trial,payload FROM backtest_trades WHERE "runId"=$1 ORDER BY trial,"entryAt"',
      [r.id],
    );
    return Trades.parse(
      rows.map(({ snapshot, trial, payload }) => ({
        ...payload,
        snapshot,
        trial,
      })),
    );
  } finally {
    await db.end();
  }
}
