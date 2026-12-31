import { z } from "zod";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { config, populate } from "dotenv";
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
  LLM_PROVIDER: z.enum(["MOCK", "OPENAI"]),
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
  modelSettings(env);
  if (
    e.DATABASE_URL !==
      "postgresql://trader:" +
        e.POSTGRES_PASSWORD +
        "@127.0.0.1:55432/xauusd" ||
    Object.keys(env).some(
      (k) =>
        /^(MT5_|BRIDGE_|NUXT_PUBLIC_.*(SECRET|KEY|PASSWORD|TOKEN))/.test(k) &&
        env[k],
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
export function applicationSettings(file: Record<string, string>) {
  if (file.OPENAI_API_KEY && process.platform !== "win32")
    throw Error(
      "Keep provider credentials outside the Linux or macOS root .env",
    );
  const settings = { ...file };
  delete settings.OPENAI_API_KEY;
  delete settings.MT5_EXPECTED_DEMO_ACCOUNT;
  delete settings.MT5_EXPECTED_DEMO_SERVER;
  return settings;
}
export function workspaceEnv(start = process.cwd()) {
  let directory = resolve(start);
  while (true) {
    if (existsSync(join(directory, "pnpm-workspace.yaml")))
      return join(directory, ".env");
    const parent = dirname(directory);
    if (parent === directory)
      throw Error("Run inside the application workspace");
    directory = parent;
  }
}
export function startup() {
  const file =
    config({ path: workspaceEnv(), quiet: true, processEnv: {} }).parsed ?? {};
  populate(process.env, applicationSettings(file));
  return validate(process.env);
}

export function modelSettings(env: NodeJS.ProcessEnv = process.env) {
  const parsed = z
    .object({
      LLM_PROVIDER: z.enum(["MOCK", "OPENAI"]),
      LLM_MODEL: z.string().default("mock-selector-v1"),
      LLM_ALLOW_PAID: z.enum(["true", "false"]).default("false"),
      LLM_TIMEOUT_MS: z
        .string()
        .regex(/^[1-9]\d{0,4}$/)
        .transform(Number)
        .pipe(z.number().max(10000))
        .default(10000),
      LLM_MAX_TOOL_CALLS: z
        .string()
        .regex(/^[1-5]$/)
        .transform(Number)
        .default(5),
    })
    .safeParse(env);
  if (!parsed.success) throw Error("Invalid model settings");
  const e = parsed.data;
  const paid = e.LLM_PROVIDER === "OPENAI";
  if (
    paid
      ? e.LLM_MODEL !== "gpt-5.4-mini-2026-03-17" ||
        e.LLM_ALLOW_PAID !== "true" ||
        env.FIXTURE_E2E === "1" ||
        env.CI === "true"
      : e.LLM_ALLOW_PAID !== "false" ||
        !["", "mock-selector-v1"].includes(e.LLM_MODEL)
  )
    throw Error("Invalid model opt-in or pin");
  return { ...e, LLM_MODEL: e.LLM_MODEL || "mock-selector-v1" };
}
