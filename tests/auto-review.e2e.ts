import { test, expect } from "@playwright/test";
import { Client } from "pg";
import { startup } from "../packages/config";
import { claim, reserve, charge } from "../packages/storage/auto-reviews";

test("automatic review reservations survive unknown outcomes and reset at Manila midnight", async () => {
  startup();
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    await db.query(`CREATE TEMP TABLE demo_review_attempt (snapshot_id text PRIMARY KEY,candle timestamptz,trigger_kind text,reserved_at timestamptz DEFAULT now(),reserved_micro int,UNIQUE(candle,trigger_kind));
CREATE TEMP TABLE demo_review_result(snapshot_id text PRIMARY KEY,charged_micro int);
INSERT INTO demo_review_attempt VALUES('yesterday',now(),'M5', (date_trunc('day',now() AT TIME ZONE 'Asia/Manila') AT TIME ZONE 'Asia/Manila') - interval '1 second',500000)`);
    const candle = "2026-12-28T00:00:00Z";
    expect(await claim(db, "a", candle, "M5")).toBe("READY");
    expect(await claim(db, "b", candle, "M5")).toBe("DUPLICATE");
    expect(await claim(db, "c", candle, "SETUP")).toBe("READY");
    await db.query(
      "INSERT INTO demo_review_attempt VALUES('other',now(),'SETUP',now(),$1)",
      [500000 - 2 * reserve],
    );
    expect(await claim(db, "d", "2026-12-28T00:05:00Z", "M5")).toBe("LIMIT");
    await db.query("INSERT INTO demo_review_result VALUES('a',0)");
    expect(await claim(db, "d", "2026-12-28T00:05:00Z", "M5")).toBe("READY");
    const summary = {
      model: "gpt-5.4-mini-2026-03-17",
      version: "focus-v1",
      status: "COMPLETED",
      highlight: null,
      inputTokens: 289,
      outputTokens: 61,
    } as const;
    expect(charge(summary)).toBe(492);
    expect(charge({ ...summary, status: "FAILED" })).toBe(reserve);
  } finally {
    await db.end();
  }
});
