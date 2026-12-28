export default defineEventHandler(async (event) => {
  const host = getHeader(event, "host") ?? "";
  const token = process.env.REVIEW_CONTROL_TOKEN;
  const key = getHeader(event, "idempotency-key") ?? "";
  const action = getHeader(event, "x-review-action") ?? "";
  const port = process.env.FIXTURE_E2E === "1" ? 3310 : 3100;
  if (
    !token ||
    !/^(localhost|127\.0\.0\.1):\d+$/.test(host) ||
    getHeader(event, "origin") !== `http://${host}` ||
    getHeader(event, "sec-fetch-site") !== "same-origin" ||
    !["on", "off"].includes(action) ||
    !/^[a-f0-9-]{36}$/.test(key) ||
    getHeader(event, "transfer-encoding") ||
    Number(getHeader(event, "content-length") ?? 0) !== 0
  )
    throw createError({ statusCode: 403 });
  try {
    return await $fetch(
      `http://127.0.0.1:${port}/api/v1/market/auto-review/${action}`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Idempotency-Key": key },
        redirect: "error",
        retry: 0,
        timeout: 5000,
      },
    );
  } catch {
    throw createError({ statusCode: 409 });
  }
});
