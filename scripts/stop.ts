import { startup } from "../packages/config";
import { connection, transact } from "../packages/storage/risk";
async function main() {
  startup();
  const kind = process.argv[2];
  if (kind !== "HALT" && kind !== "PAUSE_ENTRIES")
    throw Error("Expected PAUSE_ENTRIES or HALT");
  const db = await connection();
  try {
    await transact(db, { kind });
    console.log("paper-1", kind, "recorded");
  } finally {
    await db.end();
  }
}
void main().catch(() => {
  console.error("Control unconfirmed. Check ledger and worker.");
  process.exitCode = 1;
});
