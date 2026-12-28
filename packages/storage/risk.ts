import { feed } from "../test-fixtures/feed";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { AccountSnapshot } from "../contracts";
import { RiskStatus } from "../contracts/risk";
import { fixturePolicy } from "../test-fixtures/risk";
import { digest } from "../trading-domain/market";
import {
  LedgerSchema,
  type Account,
  type Ledger,
  type Limits,
  Frame,
  Policy,
  initial,
  mark,
  capacities,
  stop,
  D,
} from "../trading-domain/risk";
import {
  type Order,
  type Outcome,
  dispatch,
  expire,
  key,
  propose,
  reconcile,
  watch,
} from "../trading-domain/execution";

const account = "paper-1";
export async function connection() {
  const db = new Client({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 2000,
    query_timeout: 5000,
  });
  await db.connect();
  return db;
}
type Action =
  | { kind: "RESTART" | "HALT" | "PAUSE_ENTRIES" }
  | { kind: "APPROVE"; frame: Frame }
  | {
      kind: "DISPATCH";
      id: string;
      version: number;
      frame: Frame;
      outcome: Outcome;
    }
  | {
      kind: "RECONCILE";
      id: string;
      version: number;
      outcome: Exclude<Outcome, "UNKNOWN">;
    }
  | {
      kind: "WATCH" | "FLATTEN";
      id: string;
      version: number;
      quote: Frame["quote"];
      confirmation?: string;
    }
  | {
      kind: "OBSERVE";
      snapshot: string;
      decisionId: string;
      account: Account;
      wait: boolean;
    };
type Seed = { account: Account; policy: Limits; replayUntil?: number };
export async function transact(db: Client, action: Action, seed?: Seed) {
  await db.query("BEGIN");
  try {
    await db.query("SET LOCAL lock_timeout='3s'");
    if (seed) {
      const policy = Policy.parse(seed.policy),
        hash = digest(policy);
      const l = initial(seed.account);
      if (seed.replayUntil) {
        const {
          rows: [scope],
        } = await db.query("SELECT current_schema() AS name");
        if (
          !/^risk_test_[a-f0-9]{32}$/.test(scope.name) ||
          seed.replayUntil <= l.asOf ||
          seed.replayUntil > l.asOf + 600000
        )
          throw Error("Isolated replay only");
        l.state = "RUNNING";
        l.leaseUntil = seed.replayUntil;
      }
      await db.query(
        'INSERT INTO risk_policies(hash,account,version,limits,"approvedBy") VALUES($1,$2,1,$3,$4) ON CONFLICT DO NOTHING',
        [hash, account, policy, "fixture-v1"],
      );
      // Both the hash and the account/version pair are unique. Verify the
      // winning row before using it, including on concurrent first start.
      const registered = await db.query(
        "SELECT limits FROM risk_policies WHERE account=$1 AND version=$2 AND hash=$3",
        [account, policy.version, hash],
      );
      if (
        registered.rowCount !== 1 ||
        digest(registered.rows[0].limits) !== hash
      )
        throw Error("Policy mismatch");
      await db.query(
        'INSERT INTO risk_ledgers(account,"policyHash",payload) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
        [account, hash, l],
      );
    }
    const {
      rows: [row],
    } = await db.query(
      'SELECT l.*,p.limits FROM risk_ledgers l JOIN risk_policies p ON p.hash=l."policyHash" WHERE l.account=$1 FOR UPDATE OF l',
      [account],
    );
    const l: Ledger = LedgerSchema.parse(row.payload),
      p = Policy.parse(row.limits);
    if (
      digest(p) !== row.policyHash ||
      (seed && digest(seed.policy) !== row.policyHash)
    )
      throw Error("Policy mismatch");
    let result = "OK";
    let evidence: Order | null = null;
    async function save(o: Order, version: number) {
      evidence = o;
      const id = o.intent.intentId;
      const updated = await db.query(
        "UPDATE order_intents SET state=$1,payload=$2,version=version+1 WHERE id=$3 AND version=$4",
        [o.state, o, id, version],
      );
      if (updated.rowCount !== 1) throw Error("Intent conflict");
      await db.query(
        'UPDATE risk_reservations SET state=$1 WHERE "intentId"=$2',
        [o.reservation, id],
      );
      await db.query(
        'UPDATE risk_outbox SET pending=false WHERE "intentId"=$1',
        [id],
      );
    }
    if (
      action.kind === "RESTART" ||
      action.kind === "HALT" ||
      action.kind === "PAUSE_ENTRIES"
    ) {
      stop(l, action.kind, action.kind === "HALT");
      const { rows } = await db.query(
        `SELECT i.* FROM order_intents i JOIN risk_checks c ON i."checkId"=c.id WHERE c.account=$1 AND i.state='APPROVED' FOR UPDATE OF i`,
        [account],
      );
      for (const r of rows) {
        expire(r.payload, l);
        await save(r.payload, r.version);
      }
      if (l.unknown || l.positions || !new D(l.reserved).isZero())
        stop(l, "RECONCILIATION_REQUIRED");
    } else if (action.kind === "OBSERVE") {
      mark(l, action.account, p);
      result =
        l.state === "HALTED" ? "HALTED" : action.wait ? "WAIT" : "PAUSED";
      await db.query(
        `INSERT INTO risk_checks(id,account,"policyHash","decisionId",verdict,evidence) VALUES($1,$2,$3,$4,'REJECTED',$5) ON CONFLICT DO NOTHING`,
        [
          digest([account, action.decisionId, row.policyHash, l.epoch]),
          account,
          row.policyHash,
          action.decisionId,
          {
            reason: result,
            snapshot: action.snapshot,
            accountHash: digest(action.account),
            epoch: l.epoch,
          },
        ],
      );
    } else if (action.kind === "APPROVE") {
      const frame = Frame.parse(action.frame);
      if (frame.account.accountId !== account || frame.account.mode !== p.mode)
        throw Error("Account mismatch");
      const id = key(frame);
      const prior = await db.query(
        "SELECT verdict,evidence FROM risk_checks WHERE id=$1 AND account=$2",
        [id, account],
      );
      if (prior.rowCount) {
        if (digest(prior.rows[0].evidence.frame) !== digest(frame))
          throw Error("Idempotency conflict");
        await db.query("COMMIT");
        return prior.rows[0].verdict as string;
      }
      mark(l, frame.account, p);
      const { check, order } = propose(action.frame, l, p);
      result = order ? "APPROVED" : "REJECTED";
      await db.query(
        'INSERT INTO risk_checks(id,account,"policyHash",verdict,evidence) VALUES($1,$2,$3,$4,$5)',
        [id, account, row.policyHash, result, { check, frame: action.frame }],
      );
      if (order) {
        await db.query(
          'INSERT INTO order_intents(id,"checkId",state,payload) VALUES($1,$1,$2,$3)',
          [id, order.state, order],
        );
        await db.query(
          `INSERT INTO risk_reservations("intentId",amount,state,"expiresAt") VALUES($1,$2,'HELD',$3)`,
          [id, order.loss, order.intent.expiresAt],
        );
        await db.query('INSERT INTO risk_outbox("intentId") VALUES($1)', [id]);
      }
    } else if ("id" in action) {
      const {
        rows: [r],
      } = await db.query(
        `SELECT i.*,b.pending,a.amount,a.state AS reservation FROM order_intents i JOIN risk_checks c ON i."checkId"=c.id JOIN risk_outbox b ON b."intentId"=i.id JOIN risk_reservations a ON a."intentId"=i.id WHERE i.id=$1 AND c.account=$2 FOR UPDATE OF i`,
        [action.id, account],
      );
      if (!r || r.version !== action.version) throw Error("Intent conflict");
      const o: Order = r.payload;
      if (
        o.intent.intentId !== action.id ||
        r.state !== o.state ||
        r.reservation !== o.reservation ||
        !new D(r.amount).eq(o.loss)
      )
        throw Error("Intent mismatch");
      if (action.kind === "DISPATCH") {
        if (!r.pending || o.state !== "APPROVED")
          throw Error("Outbox already consumed");
        dispatch(o, l, p, action.frame, action.outcome);
      } else if (action.kind === "RECONCILE")
        reconcile(o, l, p, { intentId: action.id, outcome: action.outcome });
      else {
        if (action.kind === "FLATTEN") {
          if (action.confirmation !== `FLATTEN paper-1 ${action.id}`)
            throw Error("Confirmation required");
          stop(l, "FLATTEN", false);
        }
        watch(
          o,
          l,
          p,
          action.quote,
          action.kind === "FLATTEN" ? action.id : undefined,
        );
      }
      result = o.state;
      await save(o, r.version);
    }
    LedgerSchema.parse(l);
    const updated = await db.query(
      'UPDATE risk_ledgers SET payload=$1,version=version+1,"updatedAt"=now() WHERE account=$2 AND version=$3',
      [l, account, row.version],
    );
    if (updated.rowCount !== 1) throw Error("Ledger conflict");
    await db.query(
      "INSERT INTO risk_events(id,account,version,payload) VALUES($1,$2,$3,$4)",
      [
        randomUUID(),
        account,
        row.version + 1,
        {
          kind: action.kind,
          result,
          ledger: l,
          evidence,
          intentId:
            "id" in action
              ? action.id
              : action.kind === "APPROVE"
                ? key(action.frame)
                : null,
        },
      ],
    );
    await db.query("COMMIT");
    return result;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
}

export async function observe(snapshot: string, specHash: string) {
  if (specHash !== digest(feed().spec)) throw Error("Unreviewed instrument");
  const db = await connection();
  try {
    const {
      rows: [r],
    } = await db.query(
      `SELECT a.payload,d.id,d.action FROM market_snapshots m JOIN account_snapshots a ON a.hash=m."accountHash" JOIN analysis_runs r ON r."snapshotHash"=m.hash JOIN trade_decisions d ON d."runId"=r.id WHERE m.hash=$1 AND m."specHash"=$2 AND m.feed='PAPER/paper-1/XAUUSD/v1' ORDER BY d."createdAt" DESC LIMIT 1`,
      [snapshot, specHash],
    );
    const a = AccountSnapshot.parse(r.payload);
    await transact(
      db,
      { kind: "RESTART" },
      { account: a, policy: fixturePolicy(specHash) },
    );
    const verdict = await transact(db, {
      kind: "OBSERVE",
      account: a,
      snapshot,
      decisionId: r.id,
      wait: r.action === "WAIT",
    });
    console.info(
      JSON.stringify({
        service: "worker",
        snapshot,
        decisionId: r.id,
        risk: verdict,
        entriesEnabled: false,
      }),
    );
  } finally {
    await db.end();
  }
}
export async function riskStatus() {
  const db = await connection();
  try {
    const {
      rows: [row],
    } = await db.query(
      `SELECT l.*,p.limits FROM risk_ledgers l JOIN risk_policies p ON p.hash=l."policyHash" WHERE l.account=$1`,
      [account],
    );
    const l: Ledger = LedgerSchema.parse(row.payload),
      p = Policy.parse(row.limits);
    if (digest(p) !== row.policyHash) throw Error("Policy mismatch");
    const {
      state,
      epoch,
      day,
      equity,
      baseline,
      peak,
      reserved,
      openRisk,
      entries,
      alert,
    } = l;
    const {
      rows: [last],
    } = await db.query(
      'SELECT evidence FROM risk_checks WHERE account=$1 ORDER BY "createdAt" DESC LIMIT 1',
      [account],
    );
    return RiskStatus.parse({
      account,
      mode: p.mode,
      source: "SIMULATED",
      state,
      policyHash: row.policyHash,
      epoch,
      day,
      equity,
      baseline,
      peak,
      reserved,
      openRisk,
      budget: capacities(l, p).budget.toFixed(2),
      entries,
      alert,
      reason:
        state === "HALTED" ? "HALTED" : (last?.evidence.reason ?? "PAUSED"),
    });
  } finally {
    await db.end();
  }
}
