import { z } from "zod";
import { config } from "dotenv";
const schema = z.object({
  APP_ENV: z.literal("local"),
  TRADING_MODE: z.enum(["DEMO", "PAPER"]),
  START_PAUSED: z.literal("true"),
  ALLOW_LIVE_TRADING: z.literal("false"),
  LIVE_EXECUTION_COMPILED: z.literal("false"),
  DEFAULT_SYMBOL: z.literal("XAUUSD"),
  DISPLAY_TIMEZONE: z.literal("Asia/Manila"),
  RISK_DAY_TIMEZONE: z.literal("UTC"),
  EXECUTION_ADAPTER: z.literal("SIMULATOR"),
  MARKET_DATA_ADAPTER: z.literal("FIXTURE"),
  CALENDAR_PROVIDER: z.literal("FIXTURE"),
  LLM_PROVIDER: z.literal("MOCK"),
  NOTIFICATIONS_ENABLED: z.literal("false"),
  POSTGRES_PASSWORD: z.string().regex(/^[a-f0-9]{64}$/),
  DATABASE_URL: z.string(),
  REDIS_URL: z.literal("redis://127.0.0.1:6379"),
});
export function validate(env: NodeJS.ProcessEnv) {
  const result = schema.safeParse(env);
  if (!result.success)
    throw Error(
      "Invalid configuration: " +
        result.error.issues.map((i) => i.path.join(".")).join(", "),
    );
  const e = result.data;
  if (
    e.DATABASE_URL !==
      "postgresql://trader:" +
        e.POSTGRES_PASSWORD +
        "@127.0.0.1:55432/xauusd" ||
    Object.keys(env).some(
      (k) =>
        /^(MT5_|NUXT_PUBLIC_.*(SECRET|KEY|PASSWORD|TOKEN))/.test(k) && env[k],
    )
  )
    throw Error("Only local fixture configuration permitted");
  return Object.freeze({
    mode: "PAPER",
    state: "PAUSED",
    source: "SIMULATED",
    entriesEnabled: false,
  } as const);
}
export function startup() {
  config({ quiet: true });
  return validate(process.env);
}
