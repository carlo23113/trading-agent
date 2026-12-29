import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { startup } from "../packages/config";
import { connection } from "../packages/storage/risk";
import { demoReservation } from "../packages/storage/demo-reservations";
import { syntheticApproval } from "./demo-approval.fixture";

for (const drill of ["race", "stop", "expiry", "auth expiry"]) {
  test("synthetic demo reservation " + drill, async () => {
    startup();
    const a = await connection(),
      b = await connection();
    const schema = "demo_test_" + randomUUID().replaceAll("-", "");
    try {
      await a.query("CREATE SCHEMA " + schema);
      for (const db of [a, b])
        await db.query("SET search_path TO " + schema + ",public");
      await a.query(
        readFileSync(
          "apps/api/prisma/migrations/0011_demo_reservations/migration.sql",
          "utf8",
        ),
      );
      await expect(demoReservation(a, { type: "STOP" })).rejects.toThrow(
        "authority unavailable",
      );
      const now = Number(
        (
          await a.query(
            "SELECT floor(extract(epoch FROM clock_timestamp())*1000) as ms",
          )
        ).rows[0].ms,
      );
      const { pins, approve } = syntheticApproval(now, "XAUUSDm");
      await a.query("INSERT INTO demo_authorities VALUES ('demo-1',$1)", [
        pins,
      ]);
      if (drill === "auth expiry") {
        const approval = approve({}, {}, { expiresAt: now + 700 });
        expect(await demoReservation(a, { type: "HOLD", approval })).toBe(
          "HELD",
        );
        await b.query("SELECT pg_sleep(0.75)");
        await expect(
          demoReservation(b, { type: "CONSUME", approval }),
        ).rejects.toThrow("Invalid owner authentication");
        await expect(demoReservation(b, { type: "EXPIRE" })).rejects.toThrow(
          "No expired",
        );
        expect(await demoReservation(a, { type: "STOP" })).toBe("STOPPED");
        return;
      }
      const first = approve(drill === "expiry" ? { expiresAt: now + 600 } : {});
      const hold = { type: "HOLD", approval: first };
      const consume = { ...hold, type: "CONSUME" };
      await expect(
        demoReservation(a, {
          ...hold,
          approval: { ...first, issuerSignature: first.ownerSignature },
        }),
      ).rejects.toThrow("Invalid demo authorization");
      await expect(demoReservation(a, consume)).rejects.toThrow("No matching");
      if (drill === "race") {
        const other = approve({
          intentId: "5".repeat(64),
          riskCheckId: "6".repeat(64),
          candidateId: "7".repeat(64),
        });
        const results = await Promise.allSettled([
          demoReservation(a, hold),
          demoReservation(b, { ...hold, approval: other }),
        ]);
        expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
        const approval = results[0]?.status === "fulfilled" ? first : other;
        expect(await demoReservation(a, { ...hold, approval })).toBe("HELD");
        const attempts = await Promise.allSettled(
          [a, b].map((db) => demoReservation(db, { ...consume, approval })),
        );
        expect(attempts.filter((r) => r.status === "fulfilled")).toHaveLength(
          1,
        );
        expect(await demoReservation(b, { type: "STOP" })).toBe("LOCKED");
        await expect(demoReservation(a, { type: "EXPIRE" })).rejects.toThrow();
        expect(
          (
            await a.query(
              "SELECT state,loss::float8,margin::float8 FROM demo_reservation_events ORDER BY seq",
            )
          ).rows,
        ).toEqual(
          ["HELD", "LOCKED"].map((state) => ({ state, loss: 12, margin: 120 })),
        );
        await expect(
          a.query("DELETE FROM demo_reservation_events"),
        ).rejects.toThrow();
        await expect(
          a.query("UPDATE demo_authorities SET pins='{}'"),
        ).rejects.toThrow();
      } else {
        expect(await demoReservation(a, hold)).toBe("HELD");
        if (drill === "stop") {
          expect(await demoReservation(b, { type: "STOP" })).toBe("STOPPED");
          await expect(demoReservation(a, consume)).rejects.toThrow("blocked");
          await expect(demoReservation(a, hold)).rejects.toThrow("blocked");
        } else {
          await expect(
            demoReservation(a, { type: "EXPIRE" }),
          ).rejects.toThrow();
          await b.query("SELECT pg_sleep(0.65)");
          await expect(demoReservation(a, consume)).rejects.toThrow("Expired");
          expect(await demoReservation(b, { type: "EXPIRE" })).toBe("EXPIRED");
          await expect(demoReservation(a, hold)).rejects.toThrow("scope");
          await expect(
            demoReservation(a, {
              ...hold,
              approval: approve({ stopEpoch: 2 }),
            }),
          ).rejects.toThrow(/unique/);
        }
        expect(
          (
            await a.query(
              "SELECT epoch,loss=0 AND margin=0 AS released FROM demo_reservation_events ORDER BY seq DESC LIMIT 1",
            )
          ).rows[0],
        ).toEqual({ epoch: 2, released: true });
      }
    } finally {
      await a.query("ROLLBACK");
      await a.query("DROP SCHEMA IF EXISTS " + schema + " CASCADE");
      await Promise.all([a.end(), b.end()]);
    }
  });
}
