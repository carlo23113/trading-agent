import { z } from "zod";
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const amount = z.string().regex(/^-?\d+\.\d{2}$/);
const metrics = z.object({
  count: z.int().nonnegative(),
  net: amount,
  maxDrawdown: amount,
  observations: z.int().nonnegative(),
  equity: z
    .array(z.object({ at: z.iso.datetime(), equity: amount, drawdown: amount }))
    .min(1)
    .max(128),
  splits: z.object({
    reason: z.record(
      z.string(),
      z.object({ observations: z.int().nonnegative() }),
    ),
  }),
});
export const Summary = z.object({
  id: hash,
  mode: z.literal("BACKTEST"),
  source: z.literal("SIMULATED"),
  checksum: hash,
  configHash: hash,
  manifest: z.object({ from: z.iso.datetime(), to: z.iso.datetime() }),
  results: z
    .array(
      z.object({
        trial: z.string().regex(/^[A-Z_]{1,32}$/),
        metrics,
        holdout: metrics,
      }),
    )
    .max(32),
});
export const Trades = z
  .array(
    z.object({
      trial: z.string().regex(/^[A-Z_]{1,32}$/),
      snapshot: hash,
      ticket: hash,
      side: z.enum(["BUY", "SELL"]),
      lots: z.string().regex(/^\d+(\.\d+)?$/),
      entryAt: z.iso.datetime(),
      exitAt: z.iso.datetime(),
      entry: z.string().regex(/^\d+(\.\d+)?$/),
      exit: z.string().regex(/^\d+(\.\d+)?$/),
      net: amount,
      initialRisk: amount,
      exitReason: z.enum(["SL", "TP"]),
    }),
  )
  .max(512);
