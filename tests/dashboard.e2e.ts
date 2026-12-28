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
  await expect(page.getByText("PAPER · SIMULATED")).toBeVisible();
  await expect(page.getByRole("heading")).toHaveText("Entries paused");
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
