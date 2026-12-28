import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { AccountSnapshot, MarketView, intervals } from "../contracts";
import { digest } from "../trading-domain/market";
import { calendarReplay } from "../test-fixtures/calendar";
import { storeCalendar } from "./calendar";
import { feed } from "../test-fixtures/feed";
const scope = "PAPER/paper-1/XAUUSD/v1";
async function checkLinks(db: Client, bars: Partial<Record<string, string[]>>) {
  const refs = Object.values(bars).flat();
  const linked = await db.query(
    "SELECT hash FROM bars WHERE feed=$1 AND hash=ANY($2::text[])",
    [scope, refs],
  );
  if (linked.rowCount !== refs.length) throw Error("Unresolved bar reference");
}
export async function ingestReplay(db: Client) {
  const input = feed();
  const { account, view, calendar } = calendarReplay();
  await storeCalendar(db, calendar);
  const { spec, quote, snapshot, series } = view;
  // Publish one second after the last bar arrives. Refuse dangling references.
  const records = [...input.bars, ...series.M15, ...series.H1, ...series.H4];
  await db.query(
    `INSERT INTO bars(id,feed,tf,"openAt","closeAt","availableAt",open,high,low,close,revision,payload,hash)
SELECT gen_random_uuid(),$1,b->>'timeframe',(b->>'openAt')::timestamptz,(b->>'closeAt')::timestamptz,(b->>'availableAt')::timestamptz,
(b->>'open')::numeric,(b->>'high')::numeric,(b->>'low')::numeric,(b->>'close')::numeric,(b->>'revision')::int,b,h
FROM jsonb_to_recordset($2::jsonb) AS t(b jsonb,h text) ON CONFLICT(hash) DO NOTHING`,
    [scope, JSON.stringify(records.map((b) => ({ b, h: digest(b) })))],
  );
  await checkLinks(db, snapshot.bars);
  await db.query(
    `INSERT INTO quotes(id,feed,bid,ask,"brokerAt","receivedAt",sequence,payload,hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(hash) DO NOTHING`,
    [
      randomUUID(),
      scope,
      quote.bid,
      quote.ask,
      quote.brokerAt,
      quote.receivedAt,
      quote.sequence,
      quote,
      snapshot.quoteId,
    ],
  );
  await db.query(
    `INSERT INTO instrument_specs(id,feed,version,"capturedAt",payload,hash) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(hash) DO NOTHING`,
    [randomUUID(), scope, spec.version, spec.capturedAt, spec, snapshot.specId],
  );
  await db.query(
    `INSERT INTO account_snapshots(id,feed,"brokerAt",payload,hash) VALUES($1,$2,$3,$4,$5) ON CONFLICT(hash) DO NOTHING`,
    [randomUUID(), scope, account.brokerAt, account, digest(account)],
  );
  await db.query(
    `INSERT INTO market_snapshots(id,feed,"asOf",hash,"quoteHash","specHash","accountHash",payload,revision,"macroHash") VALUES($1,$2,$3,$4,$5,$6,$7,$8,2,$9) ON CONFLICT(hash) DO NOTHING`,
    [
      randomUUID(),
      scope,
      snapshot.asOf,
      snapshot.id,
      snapshot.quoteId,
      snapshot.specId,
      digest(account),
      view,
      calendar.id,
    ],
  );
  return snapshot.id;
}
export async function latest() {
  const db = new Client({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 1500,
    query_timeout: 2000,
  });
  await db.connect();
  try {
    const {
      rows: [row],
    } = await db.query(
      `SELECT m.hash,m.payload,a.payload AS account FROM market_snapshots m JOIN account_snapshots a ON a.hash=m."accountHash" WHERE m.feed=$1 AND m.revision=2 ORDER BY m."asOf" DESC LIMIT 1`,
      [scope],
    );
    const view = MarketView.parse(row.payload);
    const { id, ...metadata } = view.snapshot;
    const account = AccountSnapshot.parse(row.account);
    if (
      id !== row.hash ||
      id !== digest({ metadata, account }) ||
      account.accountId !== "paper-1" ||
      account.mode !== "PAPER" ||
      metadata.source !== "SIMULATED" ||
      view.quote.source !== "SIMULATED" ||
      digest(view.quote) !== metadata.quoteId ||
      digest(view.spec) !== metadata.specId ||
      intervals.options.some(
        (tf) =>
          JSON.stringify(view.series[tf].map(digest)) !==
          JSON.stringify(metadata.bars[tf]),
      )
    )
      throw Error("Market integrity failure");
    await checkLinks(db, metadata.bars);
    return view;
  } finally {
    await db.end();
  }
}
