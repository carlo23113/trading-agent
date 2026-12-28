import { Client } from "pg";
import { Bea, beaUrl } from "../contracts/bea";
import { digest, iso } from "../trading-domain/market";

export function parseBea(raw: string, now: number) {
  const text = raw
    .replace(/\r?\n[ \t]/g, "")
    .replaceAll("\r", "")
    .trim();
  if (
    !text.startsWith("BEGIN:VCALENDAR\n") ||
    !text.endsWith("\nEND:VCALENDAR") ||
    !text.includes("PRODID://BEA-Release-Calendar-Subscription//")
  )
    throw Error("Invalid BEA calendar");
  const events = [];
  const seen = new Set<string>();
  for (const block of text.split("BEGIN:VEVENT\n").slice(1)) {
    const lines = block.split("\n");
    if (!lines.includes("END:VEVENT")) throw Error("Incomplete event");
    function field(name: string) {
      const values = lines.filter(
        (l) =>
          l.startsWith(name + ":") || l.startsWith(name + ";VALUE=DATE-TIME:"),
      );
      if (values.length !== 1) throw Error("Missing or duplicate field");
      return values[0].slice(values[0].indexOf(":") + 1);
    }
    const title = field("SUMMARY");
    const event = /^(GDP \(|Gross Domestic Product[,\\])/.test(title)
      ? "GDP"
      : title.startsWith("Personal Income and Outlays")
        ? "PERSONAL_INCOME"
        : null;
    if (!event || lines.some((l) => l.startsWith("STATUS:CANCELLED"))) continue;
    const scheduledAt = field("DTSTART").replace(
      /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/,
      "$1-$2-$3T$4:$5:$6Z",
    );
    const ms = Date.parse(scheduledAt);
    if (iso(ms) !== scheduledAt) throw Error("Invalid BEA timestamp");
    if (ms + 1800000 <= now || ms > now + 90 * 86400000) continue;
    const id = field("UID");
    if (seen.has(id)) throw Error("Duplicate BEA event");
    seen.add(id);
    events.push({
      id,
      revision: Number(field("SEQUENCE")),
      event,
      scheduledAt,
      start: iso(ms - 1800000),
      end: iso(ms + 1800000),
    });
  }
  return Bea.parse({
    provider: "BEA",
    coverage: "PARTIAL",
    sourceUrl: beaUrl,
    observedAt: iso(now),
    payloadHash: digest(raw),
    events: events.sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt)),
  });
}

async function storeBea(now: number, raw?: string) {
  const db = new Client({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 400,
    query_timeout: 600,
  });
  await db.connect();
  try {
    if (raw !== undefined) {
      const report = parseBea(raw, now);
      await db.query("INSERT INTO demo_bea VALUES($1,$2,$3)", [
        report.observedAt,
        report,
        digest(report),
      ]);
      return report;
    }
    const { rows } = await db.query(
      "SELECT * FROM demo_bea WHERE observed_at <= $1 ORDER BY observed_at DESC LIMIT 1",
      [new Date(now)],
    );
    if (!rows.length) return null;
    const report = Bea.parse(rows[0].payload);
    if (
      digest(report) !== rows[0].checksum ||
      Date.parse(report.observedAt) !== rows[0].observed_at.getTime() ||
      now - Date.parse(report.observedAt) > 900000
    )
      return null;
    return report;
  } finally {
    await db.end();
  }
}

export async function latestBea(now: number) {
  if (process.env.FIXTURE_E2E === "1" || process.env.CI === "true") return null;
  return storeBea(now);
}

export async function refreshBea() {
  if (process.env.FIXTURE_E2E === "1" || process.env.CI === "true") return null;
  const response = await fetch(beaUrl, {
    signal: AbortSignal.timeout(8000),
    redirect: "error",
  });
  if (!response.ok || !response.body) throw Error("BEA unavailable");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 262144) throw Error("BEA response too large");
    chunks.push(Buffer.from(chunk));
  }
  return storeBea(Date.now(), Buffer.concat(chunks).toString("utf8"));
}
