import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { startup } from "../packages/config";
import { autoReview } from "../packages/storage/auto-reviews";

async function main() {
  startup();
  if (
    process.env.CI ||
    process.env.FIXTURE_E2E ||
    process.env.LLM_PROVIDER !== "MOCK" ||
    process.env.DEMO_OPENAI_REVIEW === "once" ||
    process.stdin.isTTY
  )
    throw Error("Invalid mode");
  const lines = createInterface({ input: process.stdin })[
    Symbol.asyncIterator
  ]();
  if ((await lines.next()).value !== "READY") return;
  let previous = "";
  while (!process.stdin.destroyed) {
    const status = await autoReview(async (input) => {
      console.log(JSON.stringify(input));
      const reply = await lines.next();
      if (reply.done) throw Error("Review disconnected");
      return JSON.parse(reply.value);
    });
    if (status !== previous && !["WAIT", "DUPLICATE"].includes(status))
      console.error("Automatic review", status);
    previous = status;
    if (status === "FAILED" || status === "STALE") return;
    await sleep(status === "LIMIT" ? 30000 : 3000);
  }
}
void main()
  .then(() => process.exit(0))
  .catch(() => {
    console.error(
      "Review monitor stopped. Check the local database and demo configuration.",
    );
    process.exit(1);
  });
