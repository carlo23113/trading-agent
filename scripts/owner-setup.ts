import { startup } from "../packages/config";
import { connection } from "../packages/storage/risk";
import { provisionOwnerEnrollment } from "../packages/storage/owner-enrollment";

async function main() {
  if (
    !process.stdin.isTTY ||
    !process.stdout.isTTY ||
    process.argv.length !== 2
  )
    throw Error("Interactive local setup required");
  startup();
  const db = await connection();
  try {
    const token = await provisionOwnerEnrollment(db);
    console.log(
      "Private owner enrollment token, valid for five minutes. Do not paste into chat or logs.",
    );
    console.log(token);
  } finally {
    await db.end();
  }
}
void main().catch(() => {
  console.error(
    "Owner setup failed. Check local configuration, migrations and whether enrollment already exists.",
  );
  process.exitCode = 1;
});
