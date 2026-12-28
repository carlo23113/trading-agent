# Phase 4 decision journal

Follow the [local checkout](foundation.md) for a new installation. On a running Phase 3 checkout, stop the dev process, keep the local database running, apply `pnpm db:migrate:dev` and restart `npm run dev`. The analysis launcher synchronizes the locked Python environment. Refresh the dashboard after worker startup.

The fixed simulated snapshot is inside a news blackout. Expect **WAIT · NEWS RISK**, status **SKIPPED**, zero model calls and execution disabled. The worker checks the calendar before candidate availability. It evaluates once on startup. Refresh reads the existing journal. Repeated evaluations of the same snapshot, report, model and prompt/schema versions reuse the committed result.

Run `pnpm decision:replay` to inspect a separate eligible synthetic case. The offline mock reads the market, candidates and macro context and proposes SELECT. This command writes nothing to the journal. Exposure and performance tools explicitly report unavailable until those datasets exist.

The authenticated fixture reader can request `GET /api/v1/accounts/paper-1/decisions` with a limit of 1–25 and an optional cursor from the previous response. The dashboard shows the latest ten. VALIDATED means the proposal passed business checks. FALLBACK means the worker recorded WAIT after a failure. Inspect errorCode, snapshot, version, usage and latency. If the journal is empty, check the migration, worker and analysis readiness and restart the stack. Never loosen freshness, evidence or calendar checks to force a proposal.

## Provider controls

Defaults are `LLM_PROVIDER=MOCK`, `LLM_MODEL=mock-selector-v1`, `LLM_ALLOW_PAID=false`. Keep these for development. The optional adapter requires OPENAI, the exact model pin `gpt-5.4-mini-2026-03-17`, explicit paid opt-in and an operator-injected OPENAI_API_KEY outside the project .env. A paid request sends projected simulated facts to the provider. Tests use local mocks. No external integration has been exercised with a real key.

LLM_TIMEOUT_MS defaults to 10000 and LLM_MAX_TOOL_CALLS to 5. Both can be reduced. The deadline also respects simulated candidate expiry. Each request allows 16 KiB of serialized input and 512 output tokens. The adapter reserves up to 16,384 input and 512 output tokens per call against a USD 0.06 estimated run budget using [model rates](https://developers.openai.com/api/docs/models/gpt-5.4-mini). Verify rates and set provider limits before paid use. Unknown cost after failure can include billable work. A process crash before database commit can cause a repeated request on restart.
