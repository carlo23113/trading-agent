import type { paths } from "../../../../packages/contracts/client";
type Payload =
  paths["/api/v1/market/demo-chart"]["get"]["responses"][200]["content"]["application/json"];
export default defineEventHandler(async (event) => {
  setResponseHeader(event, "Cache-Control", "no-store");
  const host = getHeader(event, "host") ?? "";
  const token = process.env.MARKET_READ_TOKEN;
  if (
    !token ||
    !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host) ||
    getHeader(event, "x-chart-reader") !== "dashboard" ||
    !["same-origin", undefined].includes(getHeader(event, "sec-fetch-site"))
  )
    throw createError({ statusCode: 403 });
  const port = process.env.FIXTURE_E2E === "1" ? 3310 : 3100;
  try {
    return await $fetch<Payload>(
      `http://127.0.0.1:${port}/api/v1/market/demo-chart`,
      {
        headers: { Authorization: `Bearer ${token}` },
        redirect: "error",
        timeout: 1400,
        retry: 0,
      },
    );
  } catch {
    return { feed: null };
  }
});
