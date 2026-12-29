import { test, expect } from "@playwright/test";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { startup } from "../packages/config";
import { connection } from "../packages/storage/risk";
import {
  ownerSession,
  ownerLogout,
  revokeOwner,
  ownerLogin,
} from "../packages/storage/owner-sessions";
import {
  issueOwnerChallenge,
  consumeOwnerChallenge,
} from "../packages/storage/owner-challenges";

test("synthetic owner session expiry, logout, revocation and failed login", async () => {
  startup();
  const db = await connection();
  const schema = "session_test_" + randomUUID().replaceAll("-", "");
  try {
    await db.query("CREATE SCHEMA " + schema);
    await db.query("SET search_path TO " + schema + ",public");
    for (const migration of ["0012_owner_challenges", "0013_owner_sessions"])
      await db.query(
        readFileSync(
          "apps/api/prisma/migrations/" + migration + "/migration.sql",
          "utf8",
        ),
      );
    await db.query(
      "INSERT INTO owner_credentials(owner,credential_id,public_key,counter) VALUES('owner','AQ',$1,0)",
      [Buffer.from([1])],
    );
    const token = "a".repeat(64),
      hash = createHash("sha256").update(token).digest("hex");
    await db.query(
      "INSERT INTO owner_sessions(token_hash,owner) VALUES($1,'owner')",
      [hash],
    );
    expect(await ownerSession(db, token, true)).toEqual({ role: "OWNER" });
    await expect(ownerSession(db, "b".repeat(64))).rejects.toThrow();
    await db.query(
      "UPDATE owner_sessions SET authenticated_at=clock_timestamp()-interval '61 seconds'",
    );
    await expect(ownerSession(db, token, true)).rejects.toThrow();
    expect(await ownerSession(db, token)).toEqual({ role: "OWNER" });
    await db.query(
      "UPDATE owner_sessions SET expires_at=clock_timestamp()-interval '1 second'",
    );
    await expect(ownerSession(db, token)).rejects.toThrow();
    await db.query(
      "UPDATE owner_sessions SET expires_at=clock_timestamp()+interval '1 minute'",
    );
    await ownerLogout(db, token);
    await ownerLogout(db, token);
    await expect(ownerSession(db, token)).rejects.toThrow();
    expect(
      (await db.query("SELECT count(*) FROM owner_auth_events")).rows[0].count,
    ).toBe("1");
    const challenge = await issueOwnerChallenge(db, "AUTHENTICATE", token);
    await expect(
      ownerLogin(db, challenge.id, token, {
        id: "AQ",
        rawId: "AQ",
        type: "public-key",
        clientExtensionResults: {},
        response: {
          authenticatorData: "AQ",
          signature: "AQ",
          clientDataJSON: "AQ",
        },
      }),
    ).rejects.toThrow();
    await expect(
      consumeOwnerChallenge(db, challenge.id, "AUTHENTICATE", token),
    ).rejects.toThrow();
    expect(
      (await db.query("SELECT count(*) FROM owner_sessions")).rows[0].count,
    ).toBe("1");
    await db.query("UPDATE owner_sessions SET revoked=false");
    await revokeOwner(db);
    await expect(ownerSession(db, token)).rejects.toThrow();
    await expect(db.query("DELETE FROM owner_auth_events")).rejects.toThrow();
  } finally {
    await db.query("ROLLBACK");
    await db.query("DROP SCHEMA IF EXISTS " + schema + " CASCADE");
    await db.end();
  }
});
