import { z } from "zod";
const text = z.string().min(1).max(96);
const utc = z.iso.datetime({ precision: 0 });
const amount = z
  .string()
  .regex(/^-?(0|[1-9]\d{0,11})(\.\d{1,8})?$/)
  .nullable();
const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const EventVersion = z.strictObject({
  provider: text,
  providerEventId: text,
  eventType: z.enum([
    "CPI",
    "PPI",
    "EMPLOYMENT",
    "GDP",
    "PCE",
    "FOMC_DECISION",
    "FOMC_PRESS",
  ]),
  period: text,
  currency: z.string().regex(/^[A-Z]{3}$/),
  impact: z.enum(["HIGH", "MEDIUM", "LOW", "UNKNOWN"]),
  timezone: text,
  sourceUrl: z.url({ protocol: /^https$/ }),
  scheduledAt: utc,
  forecast: amount,
  previous: amount,
  actual: amount,
  units: text,
  actualUnits: text.nullable(),
  actualPeriod: text.nullable(),
  releasedAt: utc.nullable(),
  firstObservedAt: utc,
  ingestedAt: utc,
  revision: z.int().nonnegative(),
  status: z.enum([
    "SCHEDULED",
    "RELEASED",
    "REVISED",
    "DELAYED",
    "CANCELLED",
    "UNKNOWN",
  ]),
  payloadHash: hash,
});
const Health = z.strictObject({
  provider: text,
  checkedAt: utc,
  coverageFrom: utc,
  coverageTo: utc,
  healthy: z.boolean(),
  spreadStable: z.boolean().nullable(),
  volatilityStable: z.boolean().nullable(),
});
export const CalendarInput = z.strictObject({
  source: z.literal("SIMULATED"),
  asOf: utc,
  health: z.array(Health).max(8),
  versions: z.array(EventVersion).max(512),
});
export const CalendarReport = z.strictObject({
  id: hash,
  asOf: utc,
  source: z.literal("SIMULATED"),
  health: z.array(Health),
  policyVersion: z.literal("1.0.0"),
  riskFlag: z.enum(["BLOCK", "CLEAR"]),
  reasons: z.array(text),
  blackoutUntil: utc.nullable(),
  windows: z.array(
    z.strictObject({ from: utc, to: utc, events: z.array(hash) }),
  ),
  events: z.array(
    z.strictObject({
      current: EventVersion,
      history: z.array(EventVersion),
      surprise: z.string().nullable(),
      standardized: z.string().nullable(),
      conflict: z.boolean(),
    }),
  ),
});
export type Version = z.infer<typeof EventVersion>;
export type Calendar = z.infer<typeof CalendarReport>;
export type Observation = z.infer<typeof CalendarInput>;
