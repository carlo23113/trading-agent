import { test, expect } from "@playwright/test";
import { startup } from "../packages/config";
import { experiment } from "../scripts/backtest";
import { dataset } from "../packages/test-fixtures/history";
import { publish, readBacktest } from "../packages/storage/backtests";
import { connection } from "../packages/storage/risk";
test("backtest reports remain separate, reproducible, immutable and reader scoped", async ({
  page,
  request,
}) => {
  startup();
  const { report } = await experiment(dataset());
  await Promise.all([publish(report), publish(report)]);
  const summary = await readBacktest(report.id, false);
  expect(summary).toMatchObject({ mode: "BACKTEST", id: report.id });
  const trades = await readBacktest(report.id, true);
  expect(trades).toHaveLength(
    report.results.reduce((s, r) => s + r.metrics.count, 0),
  );
  expect(
    (
      await request.get("http://127.0.0.1:3310/api/v1/backtests/latest")
    ).status(),
  ).toBe(401);
  await page.goto("http://127.0.0.1:3300");
  const panel = page.getByRole("article", { name: "Historical replay" });
  await expect(
    panel.getByRole("rowheader", { name: "BASELINE", exact: true }),
  ).toBeVisible();
  await expect(panel).toContainText("SYNTHETIC DATA");
  await expect(panel).toContainText("RISK CONSTRAINT 7");
  await panel.getByRole("combobox", { name: "Trial" }).selectOption("GAP");
  await panel
    .getByRole("combobox", { name: "Measure" })
    .selectOption("drawdown");
  await expect(
    panel.getByRole("img", { name: "GAP drawdown by observation" }),
  ).toBeVisible();
  await expect(panel).toContainText("CLOSED 7");
  const db = await connection();
  try {
    const matches = await db.query(
      "SELECT id FROM backtest_runs WHERE digest=$1",
      [report.id],
    );
    expect(matches.rowCount).toBe(1);
    await db.query("BEGIN");
    await expect(
      db.query("UPDATE backtest_runs SET state=state WHERE digest=$1", [
        report.id,
      ]),
    ).rejects.toThrow("Immutable");
  } finally {
    await db.query("ROLLBACK");
    await db.end();
  }
});
