import { writeFileSync } from "node:fs";
import { z } from "zod";
import { contracts } from "../packages/contracts";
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
  info: { title: "Foundation", version: "1.0.0" },
  paths: {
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
