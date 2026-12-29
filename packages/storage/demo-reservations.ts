import type { Client } from "pg";
import { z } from "zod";
import { Approval, verifyApproval } from "../trading-domain/demo-approval";
import { digest } from "../trading-domain/market";

// Offline control-plane boundary. No command signing, transport or broker calls.
const action = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("HOLD"), approval: Approval }),
  z.strictObject({ type: z.literal("CONSUME"), approval: Approval }),
  z.strictObject({ type: z.literal("STOP") }),
  z.strictObject({ type: z.literal("EXPIRE") }),
]);
type State = "HELD" | "LOCKED" | "STOPPED" | "EXPIRED";
type Row = { state: State; epoch: number; evidence: unknown };

export async function demoReservation(db: Client, request: unknown) {
  const cmd = action.parse(request);
  await db.query("BEGIN ISOLATION LEVEL READ COMMITTED");
  try {
    const authority = await db.query(
      "SELECT pins FROM demo_authorities WHERE account='demo-1' FOR UPDATE",
    );
    if (authority.rowCount !== 1) throw Error("Demo authority unavailable");
    const last = (
      await db.query<Row>(
        "SELECT state,epoch,evidence FROM demo_reservation_events WHERE account='demo-1' ORDER BY seq DESC LIMIT 1",
      )
    ).rows[0];
    const epoch = last?.epoch ?? 1;
    const now = Number(
      (
        await db.query(
          "SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS ms",
        )
      ).rows[0].ms,
    );
    if (!Number.isSafeInteger(now)) throw Error("Clock unavailable");
    const prior =
      last?.state === "HELD" || last?.state === "LOCKED"
        ? Approval.parse(last.evidence)
        : null;
    let state: State;
    let approval = prior;
    let nextEpoch = epoch;
    if (cmd.type === "STOP") {
      if (last?.state === "STOPPED" || last?.state === "LOCKED") {
        await db.query("COMMIT");
        return last.state;
      }
      state = "STOPPED";
      nextEpoch++;
    } else if (cmd.type === "EXPIRE") {
      if (last?.state !== "HELD" || !prior || now < prior.intent.expiresAt)
        throw Error("No expired unsent reservation");
      state = "EXPIRED";
      nextEpoch++;
    } else {
      if (last?.state === "STOPPED" || last?.state === "LOCKED")
        throw Error("Demo blocked");
      approval = verifyApproval(
        cmd.approval,
        authority.rows[0].pins,
        epoch,
        now,
      );
      if (prior && digest(approval) !== digest(prior))
        throw Error("Outstanding reservation");
      if (cmd.type === "CONSUME") {
        if (!prior) throw Error("No matching reservation");
        state = "LOCKED";
      } else {
        if (prior) {
          await db.query("COMMIT");
          return "HELD" as const;
        }
        state = "HELD";
      }
    }
    const i = approval?.intent;
    const reserve = state === "HELD" || state === "LOCKED";
    const cutoff =
      reserve && approval
        ? Math.min(
            approval.intent.expiresAt,
            approval.authentication.expiresAt,
            approval.assessment.quotedAt + 3001,
            approval.assessment.accountAt + 3001,
          )
        : null;
    const inserted = await db.query(
      `
      INSERT INTO demo_reservation_events(account,epoch,state,intent,risk_check,signal,loss,margin,evidence)
      SELECT 'demo-1',$1,$2,$3,$4,$5,$6,$7,$8
      WHERE $9::bigint IS NULL OR extract(epoch FROM clock_timestamp())*1000 < $9`,
      [
        nextEpoch,
        state,
        i?.intentId,
        i?.riskCheckId,
        i ? digest([i.snapshotId, i.candidateId, i.operation]) : null,
        reserve ? i?.reservedLoss : "0",
        reserve ? i?.marginLimit : "0",
        approval ?? {},
        cutoff,
      ],
    );
    if (inserted.rowCount !== 1)
      throw Error("Approval expired before persistence");
    await db.query("COMMIT");
    return state;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
}
