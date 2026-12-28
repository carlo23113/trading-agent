import { execFileSync } from "node:child_process";
import { DemoChart } from "../packages/contracts/mac-feed";
import { demoInput, validateDemo } from "../packages/storage/demo";
import { test, expect } from "@playwright/test";
test("moves from historical replay to read-only demo data and labels feed loss", async ({
  request,
  page,
}) => {
  const api = "http://127.0.0.1:3310/api/v1/market/demo-chart";
  const web = "http://127.0.0.1:3300/api/demo-chart";
  expect((await request.get(api)).status()).toBe(401);
  expect((await request.get(web)).status()).toBe(403);
  const res = await request.get(web, {
    headers: { "X-Chart-Reader": "dashboard" },
  });
  expect(res.status()).toBe(200);
  expect(await res.json()).toEqual({ feed: null });
  let online = true;
  const now = Date.now();
  await page.route("**/api/demo-chart", (route) => {
    const series = Object.fromEntries(
      Object.entries({ M5: 300, M15: 900, H1: 3600, H4: 14400 }).map(
        ([key, sec]) => {
          const last = Math.floor(now / 1000 / sec) * sec;
          return [
            key,
            Array.from({ length: 49 }, (_, i) => last - (48 - i) * sec).map(
              (at) => ({
                openAt: new Date(at * 1000).toISOString(),
                closeAt: new Date((at + sec) * 1000).toISOString(),
                open: "100.00",
                high: "100.20",
                low: "99.90",
                close: "100.02",
                tickVolume: 32,
              }),
            ),
          ];
        },
      ),
    );
    const feed = DemoChart.parse({
      version: 1,
      offset: 0,
      mode: "DEMO",
      source: "DEMO_BROKER",
      symbol: "XAUUSDm",
      digits: 2,
      bid: "100.02",
      ask: "100.05",
      timeMs: now,
      series,
    });
    const input = demoInput(feed);
    const research = validateDemo(
      input,
      JSON.parse(
        execFileSync(
          "sh",
          [
            "scripts/python-service.sh",
            "analysis",
            "python",
            "-c",
            "import sys; from app.demo import DemoSnapshot,research; print(research(DemoSnapshot.model_validate_json(sys.stdin.read())).model_dump_json())",
          ],
          { input: JSON.stringify(input), encoding: "utf8" },
        ),
      ),
    );
    return route.fulfill({
      json: online
        ? {
            feed: { ...feed, timeMs: Date.now() },
            research,
            auto: {
              limitMicro: 500000,
              usedMicro: 492,
              entries: [
                {
                  candle: new Date(now).toISOString(),
                  trigger: "M5",
                  status: "COMPLETED",
                  focus: "TREND_ALIGNMENT",
                  costMicro: 492,
                  reason: "NO_PULLBACK",
                },
              ],
            },
            bea: {
              sourceUrl:
                "https://www.bea.gov/news/schedule/ics/online-calendar-subscription.ics",
              observedAt: new Date(now).toISOString(),
              events: [
                {
                  id: "synthetic",
                  event: "GDP",
                  scheduledAt: new Date(now).toISOString(),
                  start: new Date(now - 1800000).toISOString(),
                  end: new Date(now + 1800000).toISOString(),
                },
              ],
            },
          }
        : { feed: null },
    });
  });
  await page.goto("http://127.0.0.1:3300");
  await expect(page.getByText("MT5 DEMO · READ ONLY")).toBeVisible();
  await expect(
    page
      .getByRole("img", { name: "MT5 demo XAUUSD M5 candles" })
      .locator("canvas")
      .first(),
  ).toBeVisible();
  await expect(
    page.getByText("Forming candle opened", { exact: false }),
  ).toBeVisible();
  await expect(
    page.getByRole("article", { name: "Decision journal" }),
  ).toHaveCount(0);
  await expect(page.getByText("Mock AI review · WAIT")).toBeVisible();
  const history = page.getByRole("region", {
    name: "Automatic review history",
  });
  await expect(history).toContainText("H1 and H4 trends agree.");
  await expect(history).toContainText("0.000492 / 0.50");
  await expect(
    page.getByRole("region", { name: "BEA calendar" }),
  ).toContainText("Active");
  await expect(
    page.getByRole("region", { name: "Local market model" }),
  ).toBeVisible();
  await expect(page.getByRole("list").getByText("M5 · ATR 14")).toBeVisible();
  await page.getByRole("button", { name: "H1", exact: true }).click();
  online = false;
  await expect(page.getByText(/Demo feed stale/)).toBeVisible();
  await expect(page.getByText("Mock AI review · WAIT")).toHaveCount(0);
  await expect(
    page.getByRole("img", { name: "MT5 demo XAUUSD H1 candles" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "View paper replay" }).click();
  await expect(page.getByText("PAPER · SIMULATED")).toBeVisible();
});
