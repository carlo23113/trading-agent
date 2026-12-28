import { z } from "zod";
const amount = z.string().regex(/^-?\d+(\.\d+)?$/);
export const RiskStatus = z.strictObject({
  account: z.literal("paper-1"),
  mode: z.literal("PAPER"),
  source: z.literal("SIMULATED"),
  state: z.enum(["PAUSED", "HALTED"]),
  policyHash: z.string().regex(/^[a-f0-9]{64}$/),
  epoch: z.int().nonnegative(),
  day: z.iso.date(),
  equity: amount,
  baseline: amount,
  peak: amount,
  reserved: amount,
  openRisk: amount,
  budget: amount,
  entries: z.int().nonnegative(),
  alert: z.string().max(64).nullable(),
  reason: z.enum(["PAUSED", "HALTED", "WAIT"]),
});
