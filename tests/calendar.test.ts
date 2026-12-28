import { expect, it } from "vitest";
import fixture from "../packages/test-fixtures/calendar.json";
import { CalendarInput, type Version } from "../packages/contracts/calendar";
import { assess, calendarClear } from "../packages/trading-domain/calendar";
import { digest } from "../packages/trading-domain/market";
function sample() {
  return CalendarInput.parse(fixture);
}
function change(v: Version, update: Partial<Version>) {
  const { payloadHash: _, ...row } = { ...v, ...update };
  return { ...row, payloadHash: digest(row) };
}
function quiet() {
  const input = sample();
  input.versions = input.versions.filter((v) => v.eventType.startsWith("FOMC"));
  return input;
}
it("keeps the prior values and computes only observed surprises", () => {
  const input = sample();
  const report = assess(input);
  expect(report.events[0].history.map((v) => v.actual)).toEqual([
    null,
    "0.4",
    "0.3",
  ]);
  expect(report.events[0].surprise).toBe("0.1");
  expect(report.events[1].surprise).toBeNull();
  expect(report.events[0].standardized).toBeNull();
  expect(assess({ ...input, versions: input.versions.reverse() })).toEqual(
    report,
  );
  expect(report.blackoutUntil).toBe("2026-12-01T14:45:00Z");
  expect(report.windows).toHaveLength(2);
  expect(report.windows[1].events).toHaveLength(2);
  expect(report.riskFlag).toBe("BLOCK");
});
it.each(["actualUnits", "actualPeriod"] as const)(
  "refuses mismatched %s",
  (field) => {
    const input = sample();
    input.versions = input.versions.map((v) =>
      v.revision === 2 ? change(v, { [field]: "other" }) : v,
    );
    const report = assess(input);
    expect(report.events[0].surprise).toBeNull();
    expect(report.reasons).toContain("INCOMPARABLE_RELEASE");
  },
);
it("does not accept a revised consensus after publication", () => {
  const input = sample();
  input.versions = input.versions.map((v) =>
    v.revision === 2 ? change(v, { forecast: "99" }) : v,
  );
  expect(assess(input).events[0].surprise).toBe("0.1");
});
it("handles exact boundaries and extends after late publication", () => {
  const input = sample();
  input.versions = input.versions
    .filter((v) => v.eventType === "CPI")
    .map((v) =>
      v.revision
        ? change(v, {
            releasedAt: "2026-12-01T13:36:00Z",
            firstObservedAt: "2026-12-01T13:36:01Z",
            ingestedAt: "2026-12-01T13:36:02Z",
          })
        : v,
    );
  expect(assess(input).blackoutUntil).toBe("2026-12-01T14:06:00Z");
  input.asOf = "2026-12-01T14:06:00Z";
  expect(assess(input).riskFlag).toBe("CLEAR");
  input.health[0].volatilityStable = false;
  expect(assess(input).riskFlag).toBe("BLOCK");
});
it.each([
  "offline",
  "missing",
  "stale",
  "spread",
  "disagreement",
  "delayed",
  "unknown",
  "coverage",
  "changed",
  "overdue",
  "unexpected",
])("blocks %s outside normal windows", (issue) => {
  const input = quiet();
  const v = input.versions[0];
  const h = input.health[0];
  switch (issue) {
    case "offline":
      h.healthy = false;
      break;
    case "stale":
      h.checkedAt = "2026-12-01T13:50:01Z";
      break;
    case "missing":
      input.health = [];
      break;
    case "coverage":
      h.coverageTo = input.asOf;
      break;
    case "spread":
      h.spreadStable = null;
      break;
    case "unknown":
      input.versions[0] = change(v, { status: "UNKNOWN" });
      break;
    case "delayed":
      input.versions.push(change(v, { revision: 1, status: "DELAYED" }));
      break;
    case "changed":
      input.versions.push(
        change(v, { revision: 1, scheduledAt: "2026-12-01T20:00:00Z" }),
      );
      break;
    case "overdue":
      input.versions[0] = change(v, { scheduledAt: "2026-12-01T10:00:00Z" });
      break;
    case "unexpected":
      input.versions[0] = change(v, {
        status: "RELEASED",
        releasedAt: "2026-11-30T09:00:00Z",
        scheduledAt: "2026-11-30T09:00:00Z",
        actual: "1",
        actualUnits: v.units,
        actualPeriod: v.period,
      });
      break;
    case "disagreement":
      input.health.push({ ...h, provider: "fixture-b" });
      input.versions.push(change(v, { provider: "fixture-b", forecast: "8" }));
      break;
  }
  const result = assess(input);
  expect(result.blackoutUntil).toBeNull();
  expect(result.riskFlag).toBe("BLOCK");
  expect(
    calendarClear(input, result.id, input.asOf, new Date(input.asOf)),
  ).toBe(false);
  if (issue === "disagreement")
    expect(result.reasons).toContain("SOURCE_CONFLICT");
});
it("rechecks freshness and snapshot binding before selection", () => {
  const input = quiet();
  const { id } = assess(input);
  expect(
    calendarClear(input, id, input.asOf, new Date("2026-12-01T14:20:00Z")),
  ).toBe(true);
  expect(
    calendarClear(input, id, input.asOf, new Date("2026-12-01T14:20:01Z")),
  ).toBe(false);
  expect(calendarClear(input, "other", input.asOf, new Date(input.asOf))).toBe(
    false,
  );
  expect(calendarClear(undefined, id, input.asOf, new Date(input.asOf))).toBe(
    false,
  );
});
it("fails closed for tampered, duplicate and future observations", () => {
  const input = sample();
  const v = input.versions[0];
  for (const invalid of [
    v,
    { ...v, forecast: "12" },
    change(v, { ingestedAt: "2027-01-01T00:00:00Z", revision: 3 }),
  ]) {
    expect(() =>
      assess({ ...input, versions: [...input.versions, invalid] }),
    ).toThrow();
  }
});

it("rejects invalid calendar intervals and extraneous controls", async () => {
  const { CalendarController } = await import("../apps/api/src/calendar");
  const controller = new CalendarController();
  const from = "2026-12-01T00:00:00Z";
  for (const request of [
    { from, to: from },
    { from, to: "2026-12-09T00:00:00Z" },
    { from, to: "2026-12-02T00:00:00Z", allow: true },
  ])
    await expect(controller.calendar(request)).rejects.toMatchObject({
      status: 422,
    });
});

it("blocks selection despite otherwise ready inputs", async () => {
  const { validateDecision } = await import("../packages/trading-domain");
  const { MarketSnapshot, Candidate } = await import("../packages/contracts");
  const { default: data } =
    await import("../packages/test-fixtures/paper.json");
  const c = Candidate.parse(data.Candidate);
  const input = sample();
  const s = MarketSnapshot.parse({
    ...data.MarketSnapshot,
    asOf: input.asOf,
    freshness: "FRESH",
    status: "READY",
    missing: [],
    macroSnapshotId: assess(input).id,
  });
  const d = {
    ...data.Decision,
    action: "SELECT",
    candidateId: c.candidateId,
    evidenceIds: c.evidenceIds,
    reasonCode: "SETUP_ELIGIBLE",
  };
  expect(() => validateDecision(d, s, [c], new Date(s.asOf), input)).toThrow(
    "Ineligible",
  );
  expect(() => validateDecision(d, s, [c], new Date(s.asOf))).toThrow(
    "Ineligible",
  );
  expect(validateDecision(data.Decision, s, [], new Date(s.asOf)).action).toBe(
    "WAIT",
  );
});

it("includes the first second of blackout and ignores cancelled releases", () => {
  const input = quiet();
  input.versions = [
    change(input.versions[0], { scheduledAt: "2026-12-01T14:35:02Z" }),
  ];
  expect(assess(input).riskFlag).toBe("BLOCK");
  input.versions.push(
    change(input.versions[0], { status: "CANCELLED", revision: 1 }),
  );
  expect(assess(input).riskFlag).toBe("CLEAR");
});

it("freezes trailing surprise history at publication and requires twenty samples", () => {
  const input = sample();
  const scheduled = input.versions[0];
  const current = () =>
    assess(input).events.find((e) => e.current.providerEventId === "sim-1")
      ?.standardized;
  for (let i = 1; i <= 20; i++) {
    const date = `2026-11-${String(i).padStart(2, "0")}`;
    const period = `period-${i}`;
    const initial = change(scheduled, {
      providerEventId: `prior-${i}`,
      period,
      scheduledAt: `${date}T13:30:00Z`,
      firstObservedAt: `${date}T10:00:00Z`,
      ingestedAt: `${date}T10:00:01Z`,
    });
    const released = change(initial, {
      revision: 1,
      actual: i % 2 ? "0.1" : "0.3",
      actualUnits: "pct",
      actualPeriod: period,
      releasedAt: initial.scheduledAt,
      firstObservedAt: `${date}T13:30:01Z`,
      ingestedAt: `${date}T13:30:02Z`,
      status: "RELEASED",
    });
    input.versions.push(initial, released);
    if (i === 19) expect(current()).toBeNull();
    if (i === 20) {
      expect(current()).toBe("0.974679");
      input.versions.push(
        change(released, {
          revision: 2,
          status: "REVISED",
          actual: "90",
          firstObservedAt: "2026-12-01T13:45:00Z",
          ingestedAt: "2026-12-01T13:45:01Z",
        }),
      );
      expect(current()).toBe("0.974679");
    }
  }
});
