import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { startup } from "../packages/config";
import { connection } from "../packages/storage/risk";
import {
  provisionOwnerEnrollment,
  enrollOwner,
} from "../packages/storage/owner-enrollment";
import {
  issueOwnerChallenge,
  consumeOwnerChallenge,
} from "../packages/storage/owner-challenges";

test("local owner enrollment is exclusive and rejects unverified registration", async () => {
  startup();
  const a = await connection(),
    b = await connection();
  const schema = "enrollment_test_" + randomUUID().replaceAll("-", "");
  try {
    await a.query("CREATE SCHEMA " + schema);
    for (const db of [a, b])
      await db.query("SET search_path TO " + schema + ",public");
    for (const m of [
      "0012_owner_challenges",
      "0013_owner_sessions",
      "0014_owner_enrollment",
    ])
      await a.query(
        readFileSync(
          "apps/api/prisma/migrations/" + m + "/migration.sql",
          "utf8",
        ),
      );
    const results = await Promise.allSettled(
      [a, b].map(provisionOwnerEnrollment),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const success = results.find((r) => r.status === "fulfilled");
    if (!success || success.status !== "fulfilled")
      throw Error("Missing token");
    const browser = "a".repeat(64);
    const response = {
      id: "AQ",
      rawId: "AQ",
      type: "public-key" as const,
      clientExtensionResults: {},
      response: { clientDataJSON: "AQ", attestationObject: "AQ" },
    };
    const challenge = await issueOwnerChallenge(a, "REGISTER", browser);
    await expect(
      enrollOwner(a, "b".repeat(64), challenge.id, browser, response),
    ).rejects.toThrow("Enrollment unavailable");
    expect(
      await consumeOwnerChallenge(a, challenge.id, "REGISTER", browser),
    ).toBe(challenge.challenge);
    const fresh = await issueOwnerChallenge(a, "REGISTER", browser);
    await expect(
      enrollOwner(a, success.value, fresh.id, browser, response),
    ).rejects.toThrow();
    await expect(
      consumeOwnerChallenge(a, fresh.id, "REGISTER", browser),
    ).rejects.toThrow();
    expect(
      (await a.query("SELECT count(*) FROM owner_credentials")).rows[0].count,
    ).toBe("0");
    await a.query(
      "UPDATE owner_enrollment SET expires_at=clock_timestamp()-interval '1 second'",
    );
    await expect(
      enrollOwner(a, success.value, fresh.id, browser, response),
    ).rejects.toThrow("Enrollment unavailable");
    const renewals = await Promise.allSettled(
      [a, b].map(provisionOwnerEnrollment),
    );
    expect(renewals.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(renewals.filter((r) => r.status === "rejected")).toHaveLength(1);
    const renewed = renewals.find((r) => r.status === "fulfilled");
    if (renewed?.status !== "fulfilled") throw Error("Renewal missing");
    expect(renewed.value).not.toBe(success.value);
    await expect(provisionOwnerEnrollment(a)).rejects.toThrow();
    await expect(
      enrollOwner(a, success.value, fresh.id, browser, response),
    ).rejects.toThrow("Enrollment unavailable");
    await a.query(
      "UPDATE owner_enrollment SET consumed=true,expires_at=clock_timestamp()-interval '1 second'",
    );
    await expect(provisionOwnerEnrollment(a)).rejects.toThrow();
    await a.query("UPDATE owner_enrollment SET consumed=false");
    await a.query(
      "INSERT INTO owner_credentials(owner,credential_id,public_key,counter) VALUES('owner','AQ',$1,0)",
      [Buffer.from([1])],
    );
    await expect(provisionOwnerEnrollment(a)).rejects.toThrow();
  } finally {
    await a.query("ROLLBACK");
    await a.query("DROP SCHEMA IF EXISTS " + schema + " CASCADE");
    await Promise.all([a.end(), b.end()]);
  }
});
