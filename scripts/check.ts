import { startup, modelSettings } from "../packages/config";
startup();
const cfg = modelSettings();
if (cfg.LLM_PROVIDER === "OPENAI" && !process.env.OPENAI_API_KEY?.trim())
  throw Error("Analysis credential missing");
console.log(
  [
    cfg.LLM_PROVIDER,
    cfg.LLM_MODEL,
    cfg.LLM_ALLOW_PAID,
    cfg.LLM_TIMEOUT_MS,
    cfg.LLM_MAX_TOOL_CALLS,
  ].join(" "),
);
