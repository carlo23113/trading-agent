import { replay } from "../scripts/replay";
import { digest } from "../packages/trading-domain/market";
import { startup } from "../packages/config/index";
import { Client } from "pg";
import { test, expect } from "@playwright/test";
test("paused read-only stack", async ({ page, request }) => {
  const api = "http://127.0.0.1:3310/api/v1";
  await expect
    .poll(
      async () =>
        (
          await request
            .get(`${api}/ready`, { failOnStatusCode: false })
            .catch(() => null)
        )?.status(),
      { timeout: 33000 },
    )
    .toBe(200);
  expect((await request.get(`${api}/health?mode=LIVE`)).status()).toBe(422);
  expect((await request.post(`${api}/execute`)).status()).toBe(404);
  await page.goto("http://127.0.0.1:3300");
  await expect(async () => {
    await page.reload();
    await expect(page.getByText("No setup", { exact: true })).toBeVisible({
      timeout: 1000,
    });
  }).toPass({ timeout: 30000 });
  const panel = page.getByRole("article", { name: "Strategy evidence" });
  await expect(panel.getByText("+0.0946")).toBeVisible();
  await expect(panel.getByText("-0.0689")).toBeVisible();
  await panel.getByText("Source bars and confirmation times").click();
  await expect(panel.locator("tbody tr")).toHaveCount(8);
  await expect(panel.getByText(/BIAS_CONFLICT/)).toBeVisible();
  await expect(page.getByText("PAPER · SIMULATED")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Entries paused",
  );
  await expect(page.getByText("Ready", { exact: true })).toBeVisible();
  expect(
    (
      await request.get(`${api}/market/snapshot/latest?accountId=paper-1`)
    ).status(),
  ).toBe(401);
  await expect(page.locator(".plot canvas").first()).toBeVisible();
  await expect(page.getByText(/Historical simulation/)).toBeVisible();
  await page.getByRole("combobox").selectOption("UTC");
  for (const tf of ["M15", "H1", "H4", "M5"]) {
    await page.getByRole("button", { name: tf, exact: true }).click();
    await expect(page.locator("button[aria-pressed=true]")).toHaveText(tf);
  }
  await expect(page.getByText(/14:05 UTC/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: /live|execute|start/i }),
  ).toHaveCount(0);
});

test("snapshot links are complete and immutable", async () => {
  startup();
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    await db.query("BEGIN");
    const { rows } = await db.query(
      `SELECT hash,payload FROM market_snapshots ORDER BY "asOf" DESC LIMIT 1`,
    );
    const refs = Object.values(rows[0].payload.snapshot.bars).flat();
    expect(refs.length).toBe(191);
    expect(
      (
        await db.query("SELECT hash FROM bars WHERE hash=ANY($1::text[])", [
          refs,
        ])
      ).rowCount,
    ).toBe(refs.length);
    await expect(
      db.query("UPDATE market_snapshots SET payload=payload WHERE hash=$1", [
        rows[0].hash,
      ]),
    ).rejects.toThrow("Immutable market data");
  } finally {
    await db.query("ROLLBACK");
    await db.end();
  }
});

test("one immutable worker report equals offline replay", async () => {
  startup();
  const report = replay();
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    const query = `SELECT e.id,e.result,e."resultHash",s.enabled FROM strategy_evaluations e INNER JOIN strategies s ON s.id=e."strategyId" WHERE e."snapshotHash"=$1 AND s.key=$2 AND s.version=$3 AND e."featureVersion"=$4`;
    const args = [
      report.snapshotId,
      report.strategyId,
      report.strategyVersion,
      report.featureVersion,
    ];
    await expect
      .poll(async () => (await db.query(query, args)).rowCount, {
        timeout: 15000,
      })
      .toBe(1);
    const {
      rows: [row],
    } = await db.query(query, args);
    expect(row.enabled).toBe(true);
    expect(row.result).toEqual(report);
    expect(row.resultHash).toBe(digest(report));
    expect(
      (
        await db.query(
          'SELECT 1 FROM strategy_candidates WHERE "evaluationId"=$1',
          [row.id],
        )
      ).rowCount,
    ).toBe(0);
    await db.query("BEGIN");
    await expect(
      db.query("UPDATE strategy_evaluations SET result=result WHERE id=$1", [
        row.id,
      ]),
    ).rejects.toThrow("Immutable market data");
  } finally {
    await db.query("ROLLBACK");
    await db.end();
  }
});
