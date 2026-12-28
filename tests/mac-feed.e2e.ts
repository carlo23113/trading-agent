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
  await page.route("**/api/demo-chart", (route) => {
    const now = Date.now();
    const series = Object.fromEntries(
      Object.entries({ M5: 300, M15: 900, H1: 3600, H4: 14400 }).map(
        ([key, sec]) => {
          const last = Math.floor(now / 1000 / sec) * sec;
          return [
            key,
            [last - sec, last].map((at) => ({
              openAt: new Date(at * 1000).toISOString(),
              closeAt: new Date((at + sec) * 1000).toISOString(),
              open: "100.00",
              high: "100.20",
              low: "99.90",
              close: "100.02",
              tickVolume: 32,
            })),
          ];
        },
      ),
    );
    return route.fulfill({
      json: {
        feed: online
          ? {
              mode: "DEMO",
              source: "DEMO_BROKER",
              symbol: "XAUUSDm",
              digits: 2,
              bid: "100.02",
              ask: "100.05",
              timeMs: now,
              series,
            }
          : null,
      },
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
  await page.getByRole("button", { name: "H1", exact: true }).click();
  online = false;
  await expect(page.getByText(/Demo feed stale/)).toBeVisible();
  await expect(
    page.getByRole("img", { name: "MT5 demo XAUUSD H1 candles" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "View paper replay" }).click();
  await expect(page.getByText("PAPER · SIMULATED")).toBeVisible();
});
