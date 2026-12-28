import fixture from "./calendar.json";
import { assess } from "../trading-domain/calendar";
import { ingest } from "../trading-domain/market";
import { feed, clock } from "./feed";

export function calendarReplay() {
  const calendar = assess(fixture);
  const replay = ingest(feed(), clock + 1000, calendar);
  return { ...replay, calendar };
}
