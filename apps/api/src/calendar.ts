import {
  Controller,
  Get,
  Query,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { z } from "zod";
import { FixtureReader } from "./auth";
import { latest } from "../../../packages/storage/market";
import { readCalendar } from "../../../packages/storage/calendar";

const range = z
  .strictObject({
    from: z.iso.datetime({ precision: 0 }),
    to: z.iso.datetime({ precision: 0 }),
  })
  .refine(
    (q) =>
      q.from < q.to && Date.parse(q.to) - Date.parse(q.from) <= 7 * 86400000,
  );

@Controller("calendar")
export class CalendarController {
  @Get()
  @FixtureReader(true)
  async calendar(@Query() query: unknown) {
    const parsed = range.safeParse(query);
    if (!parsed.success) throw new UnprocessableEntityException();
    const { from, to } = parsed.data;
    try {
      const { snapshot } = await latest();
      const report = await readCalendar(snapshot);
      // Filtering is presentation-only. Never recalculate risk on the requested subset.
      return {
        ...report,
        events: report.events.filter(
          ({ current }) =>
            current.scheduledAt >= from && current.scheduledAt < to,
        ),
      };
    } catch {
      throw new ServiceUnavailableException();
    }
  }
}
