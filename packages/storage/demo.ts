import { Client } from "pg";
import { intervals } from "../contracts";
import { DemoResearch, type Feed } from "../contracts/mac-feed";
import { digest, iso, type Interval } from "../trading-domain/market";
import { verifyEvidence } from "../trading-domain/research";

function frames<T>(make: (tf: Interval) => T) {
  return { M5: make("M5"), M15: make("M15"), H1: make("H1"), H4: make("H4") };
}

export function demoInput(
  feed: Feed,
  asOf = iso(Math.floor(feed.timeMs / 1000) * 1000),
) {
  const series = frames((timeframe) =>
    feed.series[timeframe].slice(0, -1).map((b) => ({
      ...b,
      timeframe,
      openAt: iso(Date.parse(b.openAt)),
      closeAt: iso(Date.parse(b.closeAt)),
      availableAt: asOf,
    })),
  );
  const spec = {
    brokerSymbol: feed.symbol,
    tickSize: feed.digits ? "0." + "0".repeat(feed.digits - 1) + "1" : "1",
    basis: "DISPLAY_PRECISION",
    contextVersion: 2,
  };
  const body = {
    mode: feed.mode,
    source: feed.source,
    offset: feed.offset,
    asOf,
    series,
    spec,
  };
  return { ...body, snapshotId: digest(body) };
}

export function demoKey(feed: Feed) {
  const bars = frames((tf) => feed.series[tf].slice(0, -1));
  const last = bars.M5.at(-1);
  if (!last) throw Error("Missing closed M5 bar");
  const expired = feed.timeMs >= Date.parse(last.closeAt) + 60000;
  return digest([
    "demo-v2",
    feed.mode,
    feed.source,
    feed.symbol,
    feed.offset,
    feed.digits,
    bars,
    frames((tf) => feed.series[tf].at(-1)?.openAt),
    expired,
  ]);
}

export function validateDemo(
  input: ReturnType<typeof demoInput>,
  raw: unknown,
) {
  const result = DemoResearch.parse(raw);
  const { series, spec, snapshotId: id, asOf } = input;
  const summary = result.summary;
  if (summary) {
    const { h1, h4 } = result.review;
    const allowed: string[] = [];
    if (["UP", "DOWN"].includes(h1) && ["UP", "DOWN"].includes(h4))
      allowed.push(h1 === h4 ? "TREND_ALIGNMENT" : "TREND_CONFLICT");
    if (result.regime.state !== "UNAVAILABLE")
      allowed.push(
        result.regime.state === "HIGHER" ? "WIDER_RANGE" : "NARROWER_RANGE",
      );
    const h = summary.highlight;
    if (
      (summary.status === "COMPLETED") !== !!h ||
      (h && (h.snapshotId !== id || !allowed.includes(h.focus)))
    )
      throw Error("Unsupported highlight");
  }
  const calendar = result.schedule;
  if (
    calendar &&
    (Date.parse(calendar.observedAt) > Date.parse(asOf) ||
      digest(calendar.events) !== calendar.payloadHash ||
      calendar.events.some(
        (e) =>
          Date.parse(e.scheduledAt) - Date.parse(e.start) !== 1800000 ||
          Date.parse(e.end) - Date.parse(e.scheduledAt) !== 1800000,
      ))
  )
    throw Error("Invalid schedule evidence");
  const bars = frames((tf) => series[tf].map(digest));
  verifyEvidence(
    { series, spec, snapshot: { id, asOf, bars } },
    result.analysis,
    spec,
  );
  const gaps = intervals.options.reduce(
    (n, tf) =>
      n +
      series[tf].filter((b, i, a) => i > 0 && a[i - 1].closeAt !== b.openAt)
        .length,
    0,
  );
  if (gaps !== result.gaps) throw Error("History mismatch");
  return result;
}

export async function demoResearch(
  feed: Feed,
  compute?: (input: ReturnType<typeof demoInput>) => Promise<unknown>,
) {
  const key = demoKey(feed);
  const db = new Client({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 400,
    query_timeout: 600,
  });
  await db.connect();
  try {
    const { rows } = await db.query(
      "SELECT snapshot_id, result, result_hash FROM demo_research WHERE series_key=$1",
      [key],
    );
    const row = rows[0];
    if (row) {
      const result = DemoResearch.parse(row.result);
      const input = demoInput(feed, result.analysis.asOf);
      if (
        input.snapshotId !== row.snapshot_id ||
        digest(result) !== row.result_hash ||
        Date.parse(input.asOf) > feed.timeMs
      )
        throw Error("Invalid demo evidence");
      return validateDemo(input, result);
    }
    if (!compute) return null;
    const input = demoInput(feed);
    const result = validateDemo(input, await compute(input));
    if (Date.now() - feed.timeMs >= 3000) return null;
    await db.query(
      "INSERT INTO demo_research(series_key,snapshot_id,request,result,result_hash) VALUES($1,$2,$3,$4,$5) ON CONFLICT(series_key) DO NOTHING",
      [key, input.snapshotId, input, result, digest(result)],
    );
    return result;
  } finally {
    await db.end();
  }
}
