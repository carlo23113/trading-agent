import { Bea } from "../packages/contracts/bea";
import {
  Control,
  HistoryPage,
  timeframes,
  AutoJournal,
  DemoChart,
  DemoAccount,
  DemoPreview,
  DemoResearch,
} from "../packages/contracts/mac-feed";
import { Summary, Trades } from "../packages/contracts/backtests";
import { RiskStatus } from "../packages/contracts/risk";
import { DecisionPage } from "../packages/contracts/decisions";
import { CalendarReport } from "../packages/contracts/calendar";
import { writeFileSync } from "node:fs";
import { z } from "zod";
import { contracts, DashboardView, Bar } from "../packages/contracts";
const save = (name: string, value: unknown) =>
  writeFileSync(
    `packages/contracts/${name}.json`,
    `${JSON.stringify(value, null, 2)}\n`,
  );
save("v1.schema", {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $defs: Object.fromEntries(
    Object.entries(contracts).map(([k, v]) => [k, z.toJSONSchema(v)]),
  ),
});
const response = (schema: object) => ({
  description: "Process status",
  content: { "application/json": { schema } },
});
const health = z.strictObject({
  mode: z.literal("PAPER"),
  state: z.literal("PAUSED"),
  source: z.literal("SIMULATED"),
  entriesEnabled: z.literal(false),
});
save("openapi", {
  openapi: "3.1.0",
  info: { title: "PAPER research", version: "1.6.0" },
  components: {
    securitySchemes: {
      reviewOwner: { type: "http", scheme: "bearer" },
      reader: { type: "http", scheme: "bearer" },
    },
  },
  paths: {
    "/api/v1/market/auto-review/{action}": {
      post: {
        security: [{ reviewOwner: [] }],
        parameters: [
          {
            in: "path",
            name: "action",
            required: true,
            schema: { type: "string", enum: ["on", "off"] },
          },
          {
            in: "header",
            name: "Idempotency-Key",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
        ],
        responses: { 200: response(z.toJSONSchema(Control)) },
      },
    },
    "/api/v1/market/demo-history": {
      get: {
        security: [{ reader: [] }],
        parameters: [
          {
            in: "query",
            name: "tf",
            required: true,
            schema: { type: "string", enum: timeframes },
          },
          {
            in: "query",
            name: "before",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: { 200: response(z.toJSONSchema(HistoryPage)) },
      },
    },
    "/api/v1/market/demo-chart": {
      get: {
        security: [{ reader: [] }],
        responses: {
          200: response(
            z.toJSONSchema(
              z.strictObject({
                feed: DemoChart.nullable(),
                account: DemoAccount.optional(),
                preview: DemoPreview.nullable().optional(),
                control: Control.optional(),
                auto: AutoJournal.nullable().optional(),
                bea: Bea.nullable().optional(),
                research: DemoResearch.nullable().optional(),
              }),
            ),
          ),
        },
      },
    },
    ...Object.fromEntries(
      [
        ["", Summary],
        ["/trades", Trades],
      ].map(([suffix, schema]) => [
        `/api/v1/backtests/{id}${suffix}`,
        {
          get: {
            security: [{ reader: [] }],
            parameters: [
              {
                name: "id",
                in: "path",
                required: true,
                schema: { type: "string", pattern: "^(latest|[0-9a-f]{64})$" },
              },
            ],
            responses: { 200: response(z.toJSONSchema(schema as z.ZodType)) },
          },
        },
      ]),
    ),
    "/api/v1/accounts/{id}/risk": {
      get: {
        security: [{ reader: [] }],
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            schema: { type: "string", enum: ["paper-1"] },
          },
        ],
        responses: { 200: response(z.toJSONSchema(RiskStatus)) },
      },
    },
    "/api/v1/accounts/{id}/decisions": {
      get: {
        security: [{ reader: [] }],
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            schema: { type: "string", enum: ["paper-1"] },
          },
          {
            name: "limit",
            in: "query",
            schema: { type: "integer", minimum: 1, maximum: 25 },
          },
          {
            name: "cursor",
            in: "query",
            schema: { type: "string", format: "uuid" },
          },
        ],
        responses: { 200: response(z.toJSONSchema(DecisionPage)) },
      },
    },
    "/api/v1/calendar": {
      get: {
        security: [{ reader: [] }],
        description:
          "Synthetic replay calendar. Event filter is half-open UTC. Risk covers the complete snapshot.",
        parameters: ["from", "to"].map((name) => ({
          name,
          in: "query",
          required: true,
          schema: { type: "string", format: "date-time" },
        })),
        responses: { 200: response(z.toJSONSchema(CalendarReport)) },
      },
    },
    "/api/v1/market/snapshot/latest": {
      get: {
        security: [{ reader: [] }],
        parameters: [
          {
            name: "accountId",
            in: "query",
            required: true,
            schema: { type: "string", enum: ["paper-1"] },
          },
        ],
        responses: { 200: response(z.toJSONSchema(DashboardView)) },
      },
    },
    "/api/v1/market/bars": {
      get: {
        security: [{ reader: [] }],
        parameters: ["symbol", "tf", "from", "to"].map((name) => ({
          name,
          in: "query",
          required: true,
          schema: { type: "string" },
        })),
        responses: { 200: response(z.toJSONSchema(z.array(Bar))) },
      },
    },
    "/api/v1/health": {
      get: { responses: { 200: response(z.toJSONSchema(health)) } },
    },
    "/api/v1/ready": {
      get: {
        responses: {
          200: response({
            type: "object",
            properties: { ready: { const: true } },
            required: ["ready"],
          }),
          503: response(
            z.toJSONSchema(
              z.strictObject({
                code: z.string(),
                message: z.string(),
                details: z.array(z.string()),
                correlationId: z.string(),
              }),
            ),
          ),
        },
      },
    },
  },
});
