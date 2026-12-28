import { ingestReplay } from "../../../packages/storage/market";
import { createHash, randomUUID } from "node:crypto";
import { Client } from "pg";
import { startup } from "../../../packages/config";
import { contracts } from "../../../packages/contracts";
import fixture from "../../../packages/test-fixtures/paper.json";
async function seed() {
  startup();
  for (const k of Object.keys(contracts) as (keyof typeof contracts)[])
    contracts[k].parse(fixture[k]);
  const manifest = JSON.stringify({ version: 1, fixture });
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    await db.query("BEGIN");
    const snapshot = await ingestReplay(db);
    const result = await db.query(
      "INSERT INTO datasets(id,manifest,checksum,source) VALUES ($1,$2,$3,'SIMULATED') ON CONFLICT(checksum) DO NOTHING",
      [
        randomUUID(),
        manifest,
        createHash("sha256").update(manifest).digest("hex"),
      ],
    );
    await db.query("COMMIT");
    console.log({ inserted: result.rowCount, snapshot });
  } finally {
    await db.end();
  }
}
seed().catch(() => {
  console.error("Local fixture seed failed");
  process.exitCode = 1;
});
