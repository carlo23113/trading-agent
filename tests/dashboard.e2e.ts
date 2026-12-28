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
    await expect(
      page.getByRole("article", { name: "Risk ledger" }),
    ).toContainText("25.00", { timeout: 1000 });
    await expect(
      page
        .getByText("Model skipped · Deterministic check", { exact: true })
        .first(),
    ).toBeVisible({ timeout: 1000 });
    await expect(page.getByText("No setup", { exact: true })).toBeVisible({
      timeout: 1000,
    });
  }).toPass({ timeout: 30000 });
  expect((await request.get(`${api}/accounts/paper-1/risk`)).status()).toBe(
    401,
  );
  const journal = page.getByRole("article", { name: "Decision journal" });
  await expect(
    journal.getByText("WAIT", { exact: true }).first(),
  ).toBeVisible();
  await expect(
    journal.getByText("NEWS RISK", { exact: true }).first(),
  ).toBeVisible();
  await expect(
    journal.getByText("Model calls 0", { exact: true }).first(),
  ).toBeVisible();
  expect(
    (await request.get(`${api}/accounts/paper-1/decisions`)).status(),
  ).toBe(401);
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
  const calendar = page.getByRole("article", { name: "Economic calendar" });
  await expect(calendar.getByText(/39m 58s remaining/)).toContainText(
    "22:45:00",
  );
  await expect(calendar.locator("tbody tr")).toHaveCount(4);
  await expect(calendar.getByText("+0.1 pp")).toBeVisible();
  await calendar.getByRole("button", { name: "UTC" }).click();
  await expect(calendar.getByText(/39m 58s remaining/)).toContainText(
    "14:45:00",
  );
  await calendar
    .getByText("Source health, revisions and blackout windows")
    .click();
  await expect(calendar.getByText(/Revision 2/)).toContainText("13:58:00");
  await expect(calendar.getByText(/Revision 3/)).toHaveCount(0);
  expect(
    (
      await request.get(
        `${api}/calendar?from=2026-12-01T00:00:00Z&to=2026-12-02T00:00:00Z`,
      )
    ).status(),
  ).toBe(401);
  await expect(page.getByTestId("release-markers")).toHaveText(
    "Synthetic releases on chart · CPI",
  );
  await page.getByRole("combobox", { name: "Time zone" }).selectOption("UTC");
  for (const tf of ["M15", "H1", "H4", "M5"]) {
    await page.getByRole("button", { name: tf, exact: true }).click();
    if (tf === "H4")
      await expect(page.getByTestId("release-markers")).toHaveCount(0);
    await expect(page.locator(".tools button[aria-pressed=true]")).toHaveText(
      tf,
    );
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
      `SELECT hash,payload FROM market_snapshots ORDER BY "asOf" DESC,revision DESC LIMIT 1`,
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

test("snapshot links exactly the observed releases and protects revision history", async () => {
  startup();
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    const { rows } = await db.query(
      `SELECT v.id,v."ingestedAt",m."asOf",s.context,v.payload FROM market_snapshots m JOIN macro_snapshots s ON s.hash=m."macroHash" JOIN macro_event_versions l ON l."macroId"=s.id JOIN economic_event_versions v ON v.id=l."versionId" WHERE m.revision=2 ORDER BY v."ingestedAt"`,
    );
    expect(rows).toHaveLength(6);
    expect(rows.every((row) => row.ingestedAt <= row.asOf)).toBe(true);
    expect(rows[0].context.reasons).toEqual(["NEWS_BLACKOUT"]);
    expect(rows.map((r) => r.payload.actual).filter(Boolean)).toEqual([
      "0.4",
      "0.3",
    ]);
    await db.query("BEGIN");
    await expect(
      db.query("UPDATE economic_event_versions SET actual=actual WHERE id=$1", [
        rows[0].id,
      ]),
    ).rejects.toThrow("Immutable market data");
  } finally {
    await db.query("ROLLBACK");
    await db.end();
  }
});

test("blackout records an immutable WAIT without provider or tool activity", async () => {
  startup();
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    const snapshot = replay().snapshotId;
    const query = `SELECT d.id,d.action,d."candidateId",d."reasonCode",r.status,r."modelCalls",(SELECT count(*)::int FROM llm_tool_calls WHERE "runId"=r.id) AS tools FROM trade_decisions d JOIN analysis_runs r ON r.id=d."runId" WHERE r."snapshotHash"=$1`;
    await expect
      .poll(async () => (await db.query(query, [snapshot])).rowCount, {
        timeout: 15000,
      })
      .toBe(1);
    const {
      rows: [entry],
    } = await db.query(query, [snapshot]);
    expect(entry).toMatchObject({
      action: "WAIT",
      candidateId: null,
      reasonCode: "NEWS_RISK",
      status: "SKIPPED",
      modelCalls: 0,
      tools: 0,
    });
    await db.query("BEGIN");
    await expect(
      db.query("UPDATE trade_decisions SET summary=summary WHERE id=$1", [
        entry.id,
      ]),
    ).rejects.toThrow("Immutable market data");
  } finally {
    await db.query("ROLLBACK");
    await db.end();
  }
});
