import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { startup } from "../packages/config";
import { scenario, nextTick } from "../packages/test-fixtures/risk";
import { connection, transact } from "../packages/storage/risk";
import { key } from "../packages/trading-domain/execution";

for (const drill of ["halt", "unknown", "pause", "restart", "flatten"]) {
  test(`serialized paper approval and ${drill}`, async () => {
    startup();
    const a = await connection(),
      b = await connection();
    const schema = `risk_test_${randomUUID().replaceAll("-", "")}`;
    try {
      await a.query(`CREATE SCHEMA ${schema}`);
      for (const db of [a, b])
        await db.query(`SET search_path TO ${schema},public`);
      await a.query(
        readFileSync(
          "apps/api/prisma/migrations/0006_risk/migration.sql",
          "utf8",
        ),
      );
      const { f, p, l } = scenario();
      const seed = { account: f.account, policy: p, replayUntil: l.leaseUntil };
      const request = { kind: "APPROVE" as const, frame: f };
      const other = structuredClone(request);
      other.frame.decision.candidateId = other.frame.candidate.candidateId =
        "second";
      if (drill !== "halt") {
        const outcomes = await Promise.all([
          transact(a, request, seed),
          transact(b, other, seed),
        ]);
        expect(outcomes.slice().sort()).toEqual(["APPROVED", "REJECTED"]);
        const winner = outcomes[0] === "APPROVED" ? f : other.frame;
        const id = key(winner),
          frame = nextTick(winner);
        if (drill === "pause" || drill === "restart") {
          await transact(b, {
            kind: drill === "pause" ? "PAUSE_ENTRIES" : "RESTART",
          });
          expect(
            (await a.query("SELECT payload FROM risk_ledgers")).rows[0].payload,
          ).toMatchObject({ reserved: "0", state: "PAUSED" });
          expect(
            (await a.query("SELECT state FROM order_intents")).rows[0].state,
          ).toBe("EXPIRED");
          return;
        }
        const send = {
          kind: "DISPATCH" as const,
          id,
          version: 0,
          frame,
          outcome:
            drill === "unknown" ? ("UNKNOWN" as const) : ("FILLED" as const),
        };
        expect(await transact(a, send)).toBe(send.outcome);
        await expect(transact(b, send)).rejects.toThrow("conflict");
        if (drill === "unknown") {
          await transact(b, { kind: "RESTART" });
          expect(
            (await a.query("SELECT state FROM risk_reservations")).rows[0]
              .state,
          ).toBe("HELD");
          await transact(b, {
            kind: "RECONCILE",
            id,
            version: 1,
            outcome: "PARTIAL",
          });
          expect(
            (await a.query("SELECT payload FROM risk_ledgers")).rows[0].payload,
          ).toMatchObject({
            reserved: "0",
            state: "HALTED",
            positions: 1,
            unknown: false,
          });
        } else {
          const flatten = {
            kind: "FLATTEN" as const,
            id,
            version: 1,
            quote: nextTick(frame).quote,
          };
          await expect(transact(b, flatten)).rejects.toThrow("Confirmation");
          await transact(a, {
            ...flatten,
            confirmation: `FLATTEN paper-1 ${id}`,
          });
          expect(
            (await b.query("SELECT payload FROM risk_ledgers")).rows[0].payload,
          ).toMatchObject({ state: "PAUSED", positions: 0, openRisk: "0" });
          expect(
            (await b.query("SELECT payload FROM order_intents")).rows[0].payload
              .position.state,
          ).toBe("CLOSED");
        }
        return;
      }
      await a.query(
        "ALTER TABLE risk_outbox ADD CONSTRAINT test_crash CHECK (NOT pending)",
      );
      await expect(transact(a, request, seed)).rejects.toThrow("test_crash");
      for (const table of [
        "risk_checks",
        "risk_ledgers",
        "risk_reservations",
        "order_intents",
        "risk_outbox",
      ])
        expect((await a.query(`SELECT * FROM ${table}`)).rowCount).toBe(0);
      await a.query("ALTER TABLE risk_outbox DROP CONSTRAINT test_crash");
      expect(
        await Promise.all([
          transact(a, request, seed),
          transact(b, request, seed),
        ]),
      ).toEqual(["APPROVED", "APPROVED"]);
      expect((await a.query("SELECT * FROM risk_outbox")).rowCount).toBe(1);
      const changedPolicy = { ...seed, policy: { ...p, perTradeBps: 10 } };
      await expect(transact(b, request, changedPolicy)).rejects.toThrow(
        "Policy mismatch",
      );
      const tampered = structuredClone(request);
      tampered.frame.candidate.stopLoss = "3991";
      await expect(transact(b, tampered)).rejects.toThrow(
        "Idempotency conflict",
      );
      const foreign = structuredClone(request);
      foreign.frame.account.accountId = "paper-2";
      await expect(transact(b, foreign)).rejects.toThrow("Account mismatch");
      expect(await transact(b, other)).toBe("REJECTED");
      const send = {
        kind: "DISPATCH" as const,
        id: key(f),
        version: 0,
        frame: nextTick(f),
        outcome: "FILLED" as const,
      };
      await expect(transact(a, { ...send, version: 1 })).rejects.toThrow(
        "conflict",
      );
      await transact(b, { kind: "HALT" });
      await expect(transact(a, send)).rejects.toThrow("conflict");
      await transact(a, { kind: "RESTART" });
      expect(
        (await b.query("SELECT payload FROM risk_ledgers")).rows[0].payload,
      ).toMatchObject({ state: "HALTED", reserved: "0", alert: "HALT" });
      expect(
        (await b.query("SELECT state FROM risk_reservations")).rows[0].state,
      ).toBe("RELEASED");
      expect(
        (await b.query("SELECT pending FROM risk_outbox")).rows[0].pending,
      ).toBe(false);
      await expect(a.query("DELETE FROM risk_events")).rejects.toThrow(
        "Immutable",
      );
    } finally {
      await a.query("ROLLBACK");
      await a.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await Promise.all([a.end(), b.end()]);
    }
  });
}
