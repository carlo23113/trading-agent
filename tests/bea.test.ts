import { expect, it } from "vitest";
import { parseBea } from "../packages/storage/bea";
const now = Date.parse("2027-01-01T00:00:00Z");
const block = `BEGIN:VEVENT
SUMMARY:Personal Income and Out
 lays
UID:6c4e2eb6-96ac-464c-b525-f74503f2d66d
SEQUENCE:1
DTSTART;VALUE=DATE-TIME:20270128T133000Z
END:VEVENT`;
const raw = `BEGIN:VCALENDAR
PRODID://BEA-Release-Calendar-Subscription//
${block}
END:VCALENDAR`;
it("normalizes folded official UTC events and bounds the news window", () => {
  const report = parseBea(raw, now);
  expect(report.coverage).toBe("PARTIAL");
  expect(report.events[0]).toMatchObject({
    event: "PERSONAL_INCOME",
    revision: 1,
    start: "2027-01-28T13:00:00Z",
    end: "2027-01-28T14:00:00Z",
  });
  expect(
    parseBea(
      raw.replace("Personal Income and Out\n lays", "GDP (Advance Estimate)"),
      now,
    ).events[0].event,
  ).toBe("GDP");
});
it.each([
  raw.replace("END:VCALENDAR", ""),
  raw.replace("20270128", "20270231"),
  raw.replace("SEQUENCE:1", "STATUS:CANCELLED"),
  raw.replace(block, block + "\n" + block),
  raw.replace("20270128", "20270728"),
  raw.replace("DTSTART", "DTSTART:invalid\nDTSTART"),
])("rejects malformed, cancelled, duplicate or out of horizon input", (value) =>
  expect(() => parseBea(value, now)).toThrow(),
);
