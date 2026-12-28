import { startup } from "../packages/config";
import { localFeed } from "../packages/storage/mac-feed";
import { demoInput } from "../packages/storage/demo";

async function snapshot() {
  startup();
  const feed = await localFeed();
  if (!feed) throw Error("Fresh demo export required");
  process.stdout.write(JSON.stringify(demoInput(feed)));
}
void snapshot().catch(() => {
  process.exitCode = 1;
});
