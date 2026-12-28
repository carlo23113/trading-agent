import { test, expect } from "@playwright/test";
test("paused read-only stack", async ({ page, request }) => {
  const api = "http://127.0.0.1:3100/api/v1";
  await expect
    .poll(
      async () =>
        (
          await request
            .get(`${api}/ready`, { failOnStatusCode: false })
            .catch(() => null)
        )?.status(),
      { timeout: 30000 },
    )
    .toBe(200);
  expect((await request.get(`${api}/health?mode=LIVE`)).status()).toBe(422);
  expect((await request.post(`${api}/execute`)).status()).toBe(404);
  await page.goto("http://127.0.0.1:3000");
  await expect(page.getByText("PAPER · SIMULATED")).toBeVisible();
  await expect(page.getByRole("heading")).toHaveText("Entries paused");
  await expect(page.getByText("Ready", { exact: true })).toBeVisible();
  await expect(page.getByRole("button")).toHaveCount(0);
});
