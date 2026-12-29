import { ExecutionContextHost } from "@nestjs/core/helpers/execution-context-host";
import { AuthGuard } from "../apps/api/src/auth";
import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { parse } from "dotenv";
import { applicationSettings, validate } from "../packages/config";
import { contracts } from "../packages/contracts";
import { fakeBroker, fillObservation } from "../packages/test-fixtures";
import data from "../packages/test-fixtures/paper.json";
import { validateDecision } from "../packages/trading-domain";
const env = applicationSettings(parse(readFileSync(".env")));
it("keeps the Windows file key out of application settings", () => {
  const file = { OPENAI_API_KEY: "synthetic" };
  if (process.platform === "win32")
    expect(applicationSettings(file)).toEqual({});
  else expect(() => applicationSettings(file)).toThrow();
});
it("isolates the two demo identity fields from the app environment", () => {
  const fields = {
    MT5_EXPECTED_DEMO_ACCOUNT: "123",
    MT5_EXPECTED_DEMO_SERVER: "Synthetic",
  };
  expect(applicationSettings(fields)).toEqual({});
  expect(() => validate({ ...env, ...fields })).toThrow();
  expect(() =>
    validate(applicationSettings({ ...env, ...fields, MT5_PASSWORD: "x" })),
  ).toThrow();
});
it("starts paused without execution", () =>
  expect(validate(env)).toEqual({
    mode: "PAPER",
    state: "PAUSED",
    entriesEnabled: false,
    source: "SIMULATED",
  }));
it.each([
  { TRADING_MODE: "LIVE" },
  { ALLOW_LIVE_TRADING: "true" },
  { LIVE_EXECUTION_COMPILED: "true" },
  { START_PAUSED: "false" },
  { START_PAUSED: undefined },
  { EXECUTION_ADAPTER: "MT5" },
  { MT5_PASSWORD: "forbidden" },
  { BRIDGE_EXECUTOR_TOKEN: "forbidden" },
  { BRIDGE_READER_TOKEN: "forbidden" },
  { APP_ENV: "production" },
])("refuses %o", (change) =>
  expect(() => validate({ ...env, ...change })).toThrow(),
);
it("validates every synthetic contract", () => {
  for (const k of Object.keys(contracts) as (keyof typeof contracts)[])
    contracts[k].parse(data[k]);
});
it.each([{ tradeMode: "REAL" }, { mode: "DEMO" }, { accountId: "other" }])(
  "rejects unsafe identity %o",
  (change) =>
    expect(() => fakeBroker({ ...data.Account, ...change })).toThrow(),
);
it("always refuses writes", async () => {
  await expect(
    fakeBroker().execute(contracts.ApprovedIntent.parse(data.ApprovedIntent)),
  ).rejects.toThrow("PAUSED");
});
it("rejects unknown snapshots", () =>
  expect(() =>
    validateDecision(
      { ...data.Decision, snapshotId: "other" },
      contracts.MarketSnapshot.parse(data.MarketSnapshot),
      [],
      new Date(0),
    ),
  ).toThrow("Unknown snapshot"));
it.each(["4001", "0", -1, "NaN", "3999.90000000001"])(
  "rejects invalid bid %s",
  (bid) =>
    expect(contracts.Quote.safeParse({ ...data.Quote, bid }).success).toBe(
      false,
    ),
);

it("keeps partial and uncertain responses distinct from actual fills", () => {
  expect(fillObservation("PARTIAL")).toMatchObject({
    acknowledgement: "PARTIAL",
    reconciledQuantity: "0.01",
  });
  expect(fillObservation("TIMEOUT_AFTER_FILL")).toMatchObject({
    acknowledgement: "UNKNOWN",
    reconciledQuantity: "0.02",
  });
});
it("rejects protected routes without an identity", () => {
  const context = new ExecutionContextHost([]);
  context.getHandler = () => function protectedRoute() {};
  expect(() => new AuthGuard().canActivate(context)).toThrow("Unauthorized");
});
it("rejects a stale or unavailable selection even with known evidence", () => {
  const snapshot = contracts.MarketSnapshot.parse(data.MarketSnapshot);
  const candidate = contracts.Candidate.parse(data.Candidate);
  const decision = {
    ...data.Decision,
    action: "SELECT",
    reasonCode: "SETUP_ELIGIBLE",
    candidateId: candidate.candidateId,
    evidenceIds: candidate.evidenceIds,
  };
  expect(() =>
    validateDecision(decision, snapshot, [candidate], new Date(snapshot.asOf)),
  ).toThrow();
  expect(() =>
    validateDecision(
      decision,
      { ...snapshot, status: "READY", freshness: "FRESH", missing: [] },
      [candidate],
      new Date(candidate.expiresAt),
    ),
  ).toThrow();
});
