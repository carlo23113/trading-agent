import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { startup } from "../packages/config";
import { connection } from "../packages/storage/risk";
import {
  issueOwnerChallenge,
  consumeOwnerChallenge,
} from "../packages/storage/owner-challenges";

test("owner challenge is bound, expires and has one concurrent consumer", async () => {
  startup();
  const a = await connection(),
    b = await connection();
  const schema = "owner_test_" + randomUUID().replaceAll("-", "");
  try {
    await a.query("CREATE SCHEMA " + schema);
    for (const db of [a, b])
      await db.query("SET search_path TO " + schema + ",public");
    await a.query(
      readFileSync(
        "apps/api/prisma/migrations/0012_owner_challenges/migration.sql",
        "utf8",
      ),
    );
    const browser = "a".repeat(64);
    const row = await issueOwnerChallenge(a, "REGISTER", browser);
    await expect(
      consumeOwnerChallenge(b, row.id, "AUTHENTICATE", browser),
    ).rejects.toThrow();
    await expect(
      consumeOwnerChallenge(b, row.id, "REGISTER", "b".repeat(64)),
    ).rejects.toThrow();
    const results = await Promise.allSettled(
      [a, b].map((db) =>
        consumeOwnerChallenge(db, row.id, "REGISTER", browser),
      ),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    await expect(
      consumeOwnerChallenge(a, row.id, "REGISTER", browser),
    ).rejects.toThrow();
    const expired = await issueOwnerChallenge(a, "AUTHENTICATE", browser);
    await a.query(
      "UPDATE owner_challenges SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1",
      [expired.id],
    );
    await expect(
      consumeOwnerChallenge(b, expired.id, "AUTHENTICATE", browser),
    ).rejects.toThrow();
  } finally {
    await a.query("DROP SCHEMA IF EXISTS " + schema + " CASCADE");
    await Promise.all([a.end(), b.end()]);
  }
});
