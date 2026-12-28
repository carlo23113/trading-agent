import { Client } from "pg";
import type { z } from "zod";
import { AutoJournal, DemoResearch, type Feed } from "../contracts/mac-feed";
import { demoInput, demoResearch, validateDemo } from "./demo";
import { localFeed } from "./mac-feed";

const limit = 500000;
// Micro-USD. Reserve 16,384 input and 256 output tokens at pinned rates.
export const reserve = 13440;
const summarySchema = DemoResearch.shape.summary.unwrap();
type Summary = z.infer<typeof summarySchema>;
export function charge(summary: Summary) {
  if (summary.status === "INSUFFICIENT") return 0;
  if (
    summary.status !== "COMPLETED" ||
    !summary.inputTokens ||
    !summary.outputTokens
  )
    return reserve;
  return Math.ceil((3 * summary.inputTokens + 18 * summary.outputTokens) / 4);
}
const usage = `SELECT coalesce(sum(coalesce(r.charged_micro,a.reserved_micro)),0)::int AS used
FROM demo_review_attempt a LEFT JOIN demo_review_result r USING(snapshot_id)
WHERE a.reserved_at >= (date_trunc('day',now() AT TIME ZONE 'Asia/Manila') AT TIME ZONE 'Asia/Manila')`;

async function session<T>(fn: (db: Client) => Promise<T>) {
  const db = new Client({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 400,
    query_timeout: 1200,
  });
  await db.connect();
  try {
    return await fn(db);
  } finally {
    await db.end();
  }
}

export async function journal() {
  return session(async (db) => {
    const usedMicro = (await db.query(usage)).rows[0].used;
    const { rows } =
      await db.query(`SELECT candle,trigger_kind,summary,coalesce(charged_micro,reserved_micro) AS cost,d.result->'analysis'->>'reason' AS reason
FROM demo_review_attempt a JOIN demo_research d USING(snapshot_id) LEFT JOIN demo_review_result r USING(snapshot_id)
ORDER BY reserved_at DESC LIMIT 10`);
    return AutoJournal.parse({
      limitMicro: limit,
      usedMicro,
      entries: rows.map((row) => ({
        candle: row.candle.toISOString(),
        trigger: row.trigger_kind,
        status: row.summary?.status ?? "PENDING",
        focus: row.summary?.highlight?.focus ?? null,
        costMicro: row.cost,
        reason: row.reason,
      })),
    });
  });
}

export function eligible(feed: Feed, now: number) {
  const last = feed.series.M5.at(-2);
  if (!last) return false;
  const age = now - Date.parse(last.closeAt);
  return (
    age >= 0 &&
    age < 60000 &&
    now - feed.timeMs < 3000 &&
    feed.timeMs <= now + 1000
  );
}

export async function claim(
  db: Client,
  id: string,
  candle: string,
  trigger: "M5" | "SETUP",
) {
  await db.query("BEGIN");
  try {
    await db.query("SELECT pg_advisory_xact_lock(81234901)");
    const used = (await db.query(usage)).rows[0].used;
    if (used + reserve > limit) {
      await db.query("ROLLBACK");
      return "LIMIT";
    }
    const inserted = await db.query(
      "INSERT INTO demo_review_attempt(snapshot_id,candle,trigger_kind,reserved_micro) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
      [id, candle, trigger, reserve],
    );
    await db.query("COMMIT");
    return inserted.rowCount ? "READY" : "DUPLICATE";
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
}

export async function autoReview(
  call: (input: ReturnType<typeof demoInput>) => Promise<unknown>,
) {
  const feed = await localFeed();
  if (!feed || !eligible(feed, Date.now())) return "WAIT";
  const report = await demoResearch(feed);
  if (
    !report ||
    report.analysis.reason === "WARMUP" ||
    report.analysis.reason === "EXPIRED"
  )
    return "WAIT";
  const candle = feed.series.M5.at(-2)?.closeAt;
  if (!candle) return "WAIT";
  const input = demoInput(feed, report.analysis.asOf);
  const id = input.snapshotId;
  const trigger = report.analysis.reason === "SETUP" ? "SETUP" : "M5";
  const state = await session((db) => claim(db, id, candle, trigger));
  if (state !== "READY") return state;
  if (!eligible(feed, Date.now())) return "STALE";
  const summary = summarySchema.parse(await call(input));
  validateDemo(input, { ...report, summary });
  if (!["COMPLETED", "FAILED", "INSUFFICIENT"].includes(summary.status))
    throw Error("Unexpected review");
  await session((db) =>
    db.query(
      "INSERT INTO demo_review_result(snapshot_id,summary,charged_micro) VALUES($1,$2,$3)",
      [id, summary, charge(summary)],
    ),
  );
  return summary.status;
}
