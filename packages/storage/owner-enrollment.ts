import { createHash, randomBytes } from "node:crypto";
import type { Client } from "pg";
import type { RegistrationResponseJSON } from "@simplewebauthn/server";
import { z } from "zod";
import { verifyRegistration } from "../trading-domain/owner-passkey";
import { consumeOwnerChallenge } from "./owner-challenges";

const hash = (raw: unknown) =>
  createHash("sha256")
    .update(
      z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .parse(raw),
    )
    .digest("hex");

// Local setup only. Never expose provisioning as a public HTTP route.
export async function provisionOwnerEnrollment(db: Client) {
  const token = randomBytes(32).toString("hex");
  const result = await db.query(
    `INSERT INTO owner_enrollment(singleton,token_hash)
    SELECT true,$1 WHERE NOT EXISTS(SELECT 1 FROM owner_credentials)
    ON CONFLICT(singleton) DO UPDATE SET token_hash=EXCLUDED.token_hash, expires_at=clock_timestamp()+interval '5 minutes'
    WHERE NOT owner_enrollment.consumed AND owner_enrollment.expires_at<=clock_timestamp()
    AND NOT EXISTS(SELECT 1 FROM owner_credentials)
    RETURNING singleton`,
    [hash(token)],
  );
  if (result.rowCount !== 1) throw Error("Enrollment already provisioned");
  return token;
}

export async function enrollOwner(
  db: Client,
  setupToken: unknown,
  challengeId: unknown,
  browserToken: unknown,
  response: RegistrationResponseJSON,
) {
  const tokenHash = hash(setupToken);
  const available = await db.query(
    "SELECT 1 FROM owner_enrollment WHERE token_hash=$1 AND NOT consumed AND expires_at>clock_timestamp()",
    [tokenHash],
  );
  if (available.rowCount !== 1) throw Error("Enrollment unavailable");
  const challenge = await consumeOwnerChallenge(
    db,
    challengeId,
    "REGISTER",
    browserToken,
  );
  const result = await verifyRegistration(response, challenge);
  if (!result.verified || !result.registrationInfo?.userVerified)
    throw Error("Owner verification failed");
  const credential = result.registrationInfo.credential;
  await db.query("BEGIN");
  try {
    const consume = await db.query(
      "UPDATE owner_enrollment SET consumed=true WHERE token_hash=$1 AND NOT consumed AND expires_at>clock_timestamp() RETURNING singleton",
      [tokenHash],
    );
    if (consume.rowCount !== 1) throw Error("Enrollment unavailable");
    await db.query(
      "INSERT INTO owner_credentials(owner,credential_id,public_key,counter) VALUES('owner',$1,$2,$3)",
      [credential.id, Buffer.from(credential.publicKey), credential.counter],
    );
    await db.query("INSERT INTO owner_auth_events(event) VALUES('ENROLL')");
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
}
