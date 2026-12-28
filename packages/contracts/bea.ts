import { z } from "zod";
export const beaUrl =
  "https://www.bea.gov/news/schedule/ics/online-calendar-subscription.ics";
export const Bea = z.strictObject({
  provider: z.literal("BEA"),
  coverage: z.literal("PARTIAL"),
  sourceUrl: z.literal(beaUrl),
  observedAt: z.iso.datetime(),
  payloadHash: z.string().regex(/^[a-f0-9]{64}$/),
  events: z
    .array(
      z.strictObject({
        id: z.uuid(),
        revision: z.int().nonnegative(),
        event: z.enum(["GDP", "PERSONAL_INCOME"]),
        scheduledAt: z.iso.datetime(),
        start: z.iso.datetime(),
        end: z.iso.datetime(),
      }),
    )
    .min(1)
    .max(64),
});
