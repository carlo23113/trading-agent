import { refreshBea } from "../../../packages/storage/bea";
import { localFeed } from "../../../packages/storage/mac-feed";
import { demoKey, demoResearch } from "../../../packages/storage/demo";

export function watchDemo() {
  const token = process.env.ANALYSIS_READ_TOKEN;
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return;
  const port = process.env.FIXTURE_E2E === "1" ? 8300 : 8000;
  let nextCalendar = 0;
  let last = "",
    failed = false;
  async function poll() {
    try {
      const feed = await localFeed();
      if (!feed) return;
      if (Date.now() >= nextCalendar) {
        nextCalendar = Date.now() + 600000;
        void refreshBea().catch(() => {
          console.warn(
            JSON.stringify({
              service: "worker",
              code: "BEA_UNAVAILABLE",
              entriesEnabled: false,
            }),
          );
        });
      }
      if (demoKey(feed) === last) return;
      const report = await demoResearch(feed, async (input) => {
        const response = await fetch(
          `http://127.0.0.1:${port}/internal/v1/demo-research`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(input),
            signal: AbortSignal.timeout(2000),
            redirect: "error",
          },
        );
        if (!response.ok) throw Error("Demo research unavailable");
        return response.json();
      });
      if (report) last = demoKey(feed);
      failed = false;
    } catch {
      if (!failed)
        console.warn(
          JSON.stringify({
            service: "worker",
            code: "DEMO_RESEARCH_UNAVAILABLE",
            entriesEnabled: false,
          }),
        );
      failed = true;
    } finally {
      setTimeout(poll, failed ? 5000 : 1000).unref();
    }
  }
  void poll();
}
