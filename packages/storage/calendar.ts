import { randomUUID } from "node:crypto";
import { Client } from "pg";
import type { Calendar } from "../contracts/calendar";
import { assess } from "../trading-domain/calendar";
import { digest } from "../trading-domain/market";

export async function storeCalendar(db: Client, report: Calendar) {
  await db.query(
    `INSERT INTO macro_snapshots(id,hash,"asOf","sourceHealth","blackoutUntil",context) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT(hash) DO NOTHING`,
    [
      randomUUID(),
      report.id,
      report.asOf,
      JSON.stringify(report.health),
      report.blackoutUntil,
      report,
    ],
  );
  for (const { history } of report.events) {
    const v = history[0];
    await db.query(
      `INSERT INTO economic_events(id,provider,"externalId","eventType",currency,period,"sourceUrl") VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(provider,"externalId") DO NOTHING`,
      [
        randomUUID(),
        v.provider,
        v.providerEventId,
        v.eventType,
        v.currency,
        v.period,
        v.sourceUrl,
      ],
    );
    for (const r of history) {
      await db.query(
        `INSERT INTO economic_event_versions(id,"eventId",revision,"scheduledAt","releasedAt","observedAt","ingestedAt",forecast,previous,actual,units,impact,status,payload,hash)
SELECT $1,id,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14 FROM economic_events WHERE provider=$15 AND "externalId"=$16 AND "eventType"=$17 AND period=$18 AND currency=$19 ON CONFLICT(hash) DO NOTHING`,
        [
          randomUUID(),
          r.revision,
          r.scheduledAt,
          r.releasedAt,
          r.firstObservedAt,
          r.ingestedAt,
          r.forecast,
          r.previous,
          r.actual,
          r.units,
          r.impact,
          r.status,
          r,
          r.payloadHash,
          r.provider,
          r.providerEventId,
          r.eventType,
          r.period,
          r.currency,
        ],
      );
      await db.query(
        `INSERT INTO macro_event_versions("macroId","versionId") SELECT m.id,v.id FROM macro_snapshots m CROSS JOIN economic_event_versions v WHERE m.hash=$1 AND v.hash=$2 ON CONFLICT DO NOTHING`,
        [report.id, r.payloadHash],
      );
    }
  }
  await load(db, report.id, report.asOf);
}
async function load(db: Client, id: string, asOf: string) {
  const {
    rows: [stored],
  } = await db.query(
    `SELECT m.context,m."sourceHealth",jsonb_agg(v.payload) AS versions FROM macro_snapshots m JOIN macro_event_versions l ON l."macroId"=m.id JOIN economic_event_versions v ON v.id=l."versionId" WHERE m.hash=$1 AND m."asOf"=$2 GROUP BY m.id`,
    [id, asOf],
  );
  if (!stored) throw Error("Missing macro evidence");
  const observations = {
    source: "SIMULATED",
    asOf,
    health: stored.sourceHealth,
    versions: stored.versions,
  };
  const report = assess(observations);
  if (report.id !== id || digest(report) !== digest(stored.context))
    throw Error("Macro integrity failure");
  return report;
}
export async function readCalendar(snapshot: {
  macroSnapshotId: string;
  asOf: string;
}) {
  const db = new Client({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 1500,
    query_timeout: 2000,
  });
  await db.connect();
  try {
    return await load(db, snapshot.macroSnapshotId, snapshot.asOf);
  } finally {
    await db.end();
  }
}
