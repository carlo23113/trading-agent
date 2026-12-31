import { test, expect } from "@playwright/test";
test("owner routes reject cross-origin and missing CSRF request metadata", async ({
  request,
}) => {
  for (const headers of [
    {},
    {
      host: "localhost:3000",
      origin: "https://untrusted.example",
      "sec-fetch-site": "same-origin",
      "x-owner-request": "1",
    },
  ]) {
    const response = await request.post(
      "http://127.0.0.1:3300/api/owner/action",
      {
        headers: headers as Record<string, string>,
        data: { action: "status" },
      },
    );
    expect(response.status()).toBe(403);
  }
});
