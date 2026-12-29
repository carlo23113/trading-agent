import { createHash, randomBytes } from "node:crypto";
import type { Client } from "pg";
import { z } from "zod";

const ceremony = z.enum(["REGISTER", "AUTHENTICATE"]);
const token = z.string().regex(/^[a-f0-9]{64}$/);
const hash = (value: string) =>
  createHash("sha256").update(value, "ascii").digest("hex");

// Supply a dedicated auto-commit connection. Consumption must commit before
// WebAuthn verification so failed authentication cannot replay the challenge.
export async function issueOwnerChallenge(
  db: Client,
  kind: unknown,
  browserToken: unknown,
) {
  const purpose = ceremony.parse(kind),
    binding = hash(token.parse(browserToken));
  const id = randomBytes(32).toString("hex"),
    challenge = randomBytes(32).toString("base64url");
  await db.query(
    "INSERT INTO owner_challenges(id,ceremony,challenge,binding) VALUES($1,$2,$3,$4)",
    [id, purpose, challenge, binding],
  );
  return { id, challenge };
}

export async function consumeOwnerChallenge(
  db: Client,
  id: unknown,
  kind: unknown,
  browserToken: unknown,
) {
  const result = await db.query<{ challenge: string }>(
    `UPDATE owner_challenges SET consumed_at=clock_timestamp()
     WHERE id=$1 AND ceremony=$2 AND binding=$3 AND consumed_at IS NULL
     AND expires_at>clock_timestamp() RETURNING challenge`,
    [token.parse(id), ceremony.parse(kind), hash(token.parse(browserToken))],
  );
  if (result.rowCount !== 1) throw Error("Owner challenge unavailable");
  return result.rows[0].challenge;
}
