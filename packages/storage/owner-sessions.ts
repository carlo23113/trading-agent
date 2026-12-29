import { createHash, randomBytes } from "node:crypto";
import type { Client } from "pg";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { z } from "zod";
import { verifyAuthentication } from "../trading-domain/owner-passkey";
import { consumeOwnerChallenge } from "./owner-challenges";

const secret = z.string().regex(/^[a-f0-9]{64}$/);
const digest = (token: unknown) =>
  createHash("sha256").update(secret.parse(token), "ascii").digest("hex");

export async function ownerLogin(
  db: Client,
  challengeId: unknown,
  browserToken: unknown,
  response: AuthenticationResponseJSON,
) {
  // This auto-commit deliberately precedes the credential transaction.
  const challenge = await consumeOwnerChallenge(
    db,
    challengeId,
    "AUTHENTICATE",
    browserToken,
  );
  await db.query("BEGIN");
  try {
    const result = await db.query<{
      credential_id: string;
      public_key: Buffer;
      counter: string;
    }>(
      "SELECT credential_id,public_key,counter FROM owner_credentials WHERE owner='owner' AND NOT revoked FOR UPDATE",
    );
    const row = result.rows[0];
    if (!row) throw Error("Owner unavailable");
    const counter = Number(row.counter);
    if (!Number.isSafeInteger(counter))
      throw Error("Invalid credential counter");
    const verified = await verifyAuthentication(response, challenge, {
      id: row.credential_id,
      publicKey: new Uint8Array(row.public_key),
      counter,
    });
    if (!verified.verified || !verified.authenticationInfo.userVerified)
      throw Error("Owner verification failed");
    await db.query(
      "UPDATE owner_credentials SET counter=$1 WHERE owner='owner'",
      [verified.authenticationInfo.newCounter],
    );
    const token = randomBytes(32).toString("hex");
    await db.query(
      "INSERT INTO owner_sessions(token_hash,owner) VALUES($1,'owner')",
      [digest(token)],
    );
    await db.query("INSERT INTO owner_auth_events(event) VALUES('LOGIN')");
    await db.query("COMMIT");
    return token;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
}

export async function ownerSession(db: Client, token: unknown, recent = false) {
  const row = await db.query(
    `SELECT s.owner FROM owner_sessions s JOIN owner_credentials c ON c.owner=s.owner
    WHERE s.token_hash=$1 AND NOT s.revoked AND NOT c.revoked
    AND s.expires_at>clock_timestamp()
    AND (NOT $2::boolean OR s.authenticated_at>clock_timestamp()-interval '60 seconds')`,
    [digest(token), recent],
  );
  if (row.rowCount !== 1) throw Error("Owner session unavailable");
  return { role: "OWNER" as const };
}

export async function ownerLogout(db: Client, token: unknown) {
  await db.query(
    `WITH ended AS (
    UPDATE owner_sessions SET revoked=true WHERE token_hash=$1 AND NOT revoked RETURNING owner
  ) INSERT INTO owner_auth_events(event) SELECT 'LOGOUT' FROM ended`,
    [digest(token)],
  );
}

export async function revokeOwner(db: Client) {
  await db.query(`WITH disabled AS (
    UPDATE owner_credentials SET revoked=true WHERE owner='owner' AND NOT revoked RETURNING owner
  ) INSERT INTO owner_auth_events(event) SELECT 'REVOKE' FROM disabled`);
}
