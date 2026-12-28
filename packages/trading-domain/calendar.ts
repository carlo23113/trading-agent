import Decimal from "decimal.js";
import {
  CalendarInput,
  type Calendar,
  type Version,
  type Observation,
} from "../contracts/calendar";
import { digest, iso } from "./market";

const minutes = 60000;
const radius = 30 * minutes;
const maxAge = 900000;
const key = (v: Version) => JSON.stringify([v.provider, v.providerEventId]);
const canonical = (v: Version) =>
  JSON.stringify([v.currency, v.eventType, v.period]);
const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
function groups(input: Observation) {
  const map = new Map<string, Version[]>();
  for (const version of input.versions) {
    const { payloadHash, ...body } = version;
    const released =
      version.status === "RELEASED" || version.status === "REVISED";
    if (
      digest(body) !== payloadHash ||
      version.firstObservedAt > version.ingestedAt ||
      version.ingestedAt > input.asOf ||
      released !== !!version.releasedAt ||
      (version.releasedAt && version.releasedAt > version.firstObservedAt) ||
      (!released && version.actual !== null)
    )
      throw Error("Invalid or unavailable event revision");
    new Intl.DateTimeFormat("en", { timeZone: version.timezone });
    const id = key(version);
    const rows = map.get(id) ?? [];
    rows.push(version);
    map.set(id, rows);
  }
  return Array.from(map.values(), (history) => {
    history.sort((a, b) => a.revision - b.revision);
    const first = history[0];
    if (
      history.some(
        (v, i) =>
          v.revision !== i ||
          canonical(v) !== canonical(first) ||
          (i > 0 &&
            (v.ingestedAt < history[i - 1].ingestedAt ||
              v.firstObservedAt < history[i - 1].firstObservedAt)),
      )
    )
      throw Error("Incomplete or conflicting history");
    return history;
  });
}

function surprise(history: Version[]) {
  const latest = history[history.length - 1];
  const forecast = history
    .filter(
      (v) =>
        v.status === "SCHEDULED" && v.ingestedAt < (latest.releasedAt ?? ""),
    )
    .at(-1);
  if (
    !forecast ||
    forecast.forecast === null ||
    latest.actual === null ||
    latest.actualUnits !== forecast.units ||
    latest.units !== forecast.units ||
    latest.actualPeriod !== forecast.period
  )
    return null;
  return new Decimal(latest.actual).minus(forecast.forecast).toFixed();
}

function standardize(
  event: Calendar["events"][number],
  events: Calendar["events"],
) {
  const v = event.current;
  if (event.surprise === null || !v.releasedAt || event.conflict) return null;
  const cutoff = v.releasedAt;
  // Freeze the comparison sample just before publication. A later revision
  // cannot rewrite the trailing distribution used by this observation.
  const prior = events
    .flatMap(({ history }) => {
      const vintage = history.filter((r) => r.ingestedAt < cutoff);
      const row = vintage.at(-1);
      if (
        !row ||
        row.provider !== v.provider ||
        row.currency !== v.currency ||
        row.eventType !== v.eventType ||
        row.units !== v.units ||
        row.period === v.period ||
        !row.releasedAt
      )
        return [];
      const value = surprise(vintage);
      return value === null
        ? []
        : [{ value, at: row.releasedAt, period: row.period }];
    })
    .sort((a, b) => order(a.at, b.at) || order(a.period, b.period))
    .slice(-60);
  if (
    prior.length < 20 ||
    new Set(prior.map((e) => e.period)).size !== prior.length
  )
    return null;
  const samples = prior.map((e) => new Decimal(e.value));
  const mean = Decimal.sum(...samples).div(samples.length);
  const sd = Decimal.sum(...samples.map((n) => n.minus(mean).pow(2)))
    .div(samples.length - 1)
    .sqrt();
  return sd.isZero()
    ? null
    : new Decimal(event.surprise).minus(mean).div(sd).toFixed(6);
}

export function assess(raw: unknown): Calendar {
  const input = CalendarInput.parse(raw);
  const now = Date.parse(input.asOf);
  const health = input.health.sort((a, b) => order(a.provider, b.provider));
  const reasons = new Set<string>();
  const sources = new Set(health.map((h) => h.provider));
  if (!sources.size || sources.size !== health.length || !input.versions.length)
    reasons.add("MISSING_COVERAGE");
  for (const h of health) {
    const age = now - Date.parse(h.checkedAt);
    if (!h.healthy || age < 0) reasons.add("FEED_UNAVAILABLE");
    if (age > maxAge) reasons.add("STALE_FEED");
    if (
      Date.parse(h.coverageFrom) > now - radius ||
      Date.parse(h.coverageTo) < now + radius
    )
      reasons.add("MISSING_COVERAGE");
    if (h.spreadStable !== true || h.volatilityStable !== true)
      reasons.add("UNSTABLE_MARKET");
  }
  const events: Calendar["events"] = groups(input).map((history) => ({
    history,
    current: history[history.length - 1],
    conflict: false,
    surprise: surprise(history),
    standardized: null,
  }));
  events.sort(
    (a, b) =>
      order(a.current.scheduledAt, b.current.scheduledAt) ||
      order(key(a.current), key(b.current)),
  );
  const windows: Calendar["windows"] = [];
  for (const event of events) {
    const { current: v, history } = event;
    if (!sources.has(v.provider)) reasons.add("MISSING_COVERAGE");
    const related = events.filter(
      ({ current: r }) =>
        canonical(r) === canonical(v) ||
        (r.currency === v.currency &&
          r.eventType === v.eventType &&
          r.scheduledAt === v.scheduledAt),
    );
    const facts = (r: Version) =>
      digest([
        r.period,
        r.scheduledAt,
        r.impact,
        r.units,
        r.forecast,
        r.previous,
        r.status,
        r.actual,
        r.actualUnits,
        r.actualPeriod,
        r.releasedAt,
      ]);
    if (
      related.some(
        (e) =>
          e !== event &&
          (facts(e.current) !== facts(v) || e.current.provider === v.provider),
      )
    ) {
      event.conflict = true;
      event.surprise = null;
      reasons.add("SOURCE_CONFLICT");
    }
    if (v.status === "UNKNOWN" || v.impact === "UNKNOWN")
      reasons.add("UNKNOWN_EVENT");
    if (v.currency !== "USD" || v.impact !== "HIGH" || v.status === "CANCELLED")
      continue;
    const scheduled = Date.parse(v.scheduledAt);
    if (v.status === "DELAYED" || (!v.releasedAt && scheduled <= now))
      reasons.add("DELAYED_RELEASE");
    if (
      history[0].status !== "SCHEDULED" ||
      history[0].ingestedAt >= history[0].scheduledAt ||
      (v.releasedAt !== null && v.releasedAt < v.scheduledAt) ||
      history.some((r) => r.scheduledAt !== v.scheduledAt)
    )
      reasons.add("SCHEDULE_CHANGE");
    if (
      v.releasedAt &&
      v.actual !== null &&
      (v.actualUnits !== v.units ||
        v.actualPeriod !== v.period ||
        history.some((r) => r.status === "SCHEDULED" && r.units !== v.units))
    )
      reasons.add("INCOMPARABLE_RELEASE");
    if (v.releasedAt && v.actual === null && v.units !== "statement")
      reasons.add("MISSING_ACTUAL");
    const release = v.releasedAt ? Date.parse(v.releasedAt) : scheduled;
    windows.push({
      from: iso(Math.min(scheduled, release) - radius),
      to: iso(Math.max(scheduled, release) + radius),
      events: [v.payloadHash],
    });
  }
  for (const event of events) event.standardized = standardize(event, events);
  const merged: Calendar["windows"] = [];
  for (const window of windows.sort((a, b) => order(a.from, b.from))) {
    const prev = merged.at(-1);
    if (prev && window.from <= prev.to) {
      prev.events.push(...window.events);
      if (window.to > prev.to) prev.to = window.to;
    } else merged.push(window);
  }
  const active = merged.find((w) => w.from <= input.asOf && input.asOf < w.to);
  if (active) reasons.add("NEWS_BLACKOUT");
  const report: Omit<Calendar, "id"> = {
    source: input.source,
    asOf: input.asOf,
    health,
    events,
    windows: merged,
    blackoutUntil: active?.to ?? null,
    policyVersion: "1.0.0",
    riskFlag: reasons.size ? "BLOCK" : "CLEAR",
    reasons: [...reasons].sort(),
  };
  return { ...report, id: digest(report) };
}

export function calendarClear(
  raw: unknown,
  id: string,
  asOf: string,
  now: Date,
) {
  try {
    const observations = CalendarInput.parse(raw);
    if (observations.asOf !== asOf || now.getTime() < Date.parse(asOf))
      return false;
    const report = assess(observations);
    return (
      report.id === id &&
      report.riskFlag === "CLEAR" &&
      assess({
        ...observations,
        asOf: iso(Math.floor(now.getTime() / 1000) * 1000),
      }).riskFlag === "CLEAR"
    );
  } catch {
    return false;
  }
}
