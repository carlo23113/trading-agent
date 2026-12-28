BEGIN;
-- CreateTable
CREATE TABLE "analysis_runs" (
    "id" UUID NOT NULL,
    "runKey" TEXT NOT NULL,
    "snapshotHash" TEXT NOT NULL,
    "promptVersion" TEXT NOT NULL,
    "schemaVersion" TEXT NOT NULL,
    "modelId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "errorCode" TEXT,
    "modelCalls" INTEGER NOT NULL,
    "inputTokens" INTEGER NOT NULL,
    "outputTokens" INTEGER NOT NULL,
    "costEstimateUsd" DECIMAL(24,10),
    "startedAt" TIMESTAMPTZ(6) NOT NULL,
    "finishedAt" TIMESTAMPTZ(6) NOT NULL,
    "latencyMs" INTEGER NOT NULL,

    CONSTRAINT "analysis_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "llm_tool_calls" (
    "id" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "toolName" TEXT NOT NULL,
    "argsHash" TEXT NOT NULL,
    "resultHash" TEXT NOT NULL,
    "latencyMs" INTEGER NOT NULL,

    CONSTRAINT "llm_tool_calls_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trade_decisions" (
    "id" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "candidateId" UUID,
    "action" TEXT NOT NULL,
    "reasonCode" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "evidence" JSONB NOT NULL,
    "validationStatus" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trade_decisions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "analysis_runs_runKey_key" ON "analysis_runs"("runKey");

-- CreateIndex
CREATE UNIQUE INDEX "llm_tool_calls_runId_ordinal_key" ON "llm_tool_calls"("runId", "ordinal");

-- CreateIndex
CREATE UNIQUE INDEX "trade_decisions_runId_key" ON "trade_decisions"("runId");

-- CreateIndex
CREATE INDEX "trade_decisions_createdAt_id_idx" ON "trade_decisions"("createdAt" DESC, "id" DESC);

-- AddForeignKey
ALTER TABLE "analysis_runs" ADD CONSTRAINT "analysis_runs_snapshotHash_fkey" FOREIGN KEY ("snapshotHash") REFERENCES "market_snapshots"("hash") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "llm_tool_calls" ADD CONSTRAINT "llm_tool_calls_runId_fkey" FOREIGN KEY ("runId") REFERENCES "analysis_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trade_decisions" ADD CONSTRAINT "trade_decisions_runId_fkey" FOREIGN KEY ("runId") REFERENCES "analysis_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trade_decisions" ADD CONSTRAINT "trade_decisions_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "strategy_candidates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE analysis_runs ADD CHECK (
  status IN ('SKIPPED','VALIDATED','FALLBACK') AND "modelCalls" BETWEEN 0 AND 5 AND
  "inputTokens">=0 AND "outputTokens">=0 AND "latencyMs">=0 AND
  ("costEstimateUsd" IS NULL OR "costEstimateUsd">=0) AND "finishedAt">="startedAt"
);
ALTER TABLE llm_tool_calls ADD CHECK (
  ordinal BETWEEN 1 AND 5 AND "latencyMs">=0 AND
  "toolName" IN ('get_market_snapshot','get_strategy_candidates','get_macro_context','get_exposure_summary','get_strategy_stats','submit_decision')
);
ALTER TABLE trade_decisions ADD CHECK (
  length(summary) BETWEEN 1 AND 500 AND jsonb_typeof(evidence)='array' AND
  ((action='WAIT' AND "candidateId" IS NULL AND "reasonCode" IN ('NO_SETUP','CONFLICT','DATA_UNAVAILABLE','NEWS_RISK'))
  OR (action='SELECT' AND "candidateId" IS NOT NULL AND "reasonCode"='SETUP_ELIGIBLE' AND jsonb_array_length(evidence)>0 AND "validationStatus"='VALIDATED'))
);
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON analysis_runs FOR EACH ROW EXECUTE FUNCTION reject_market_edit();
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON llm_tool_calls FOR EACH ROW EXECUTE FUNCTION reject_market_edit();
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON trade_decisions FOR EACH ROW EXECUTE FUNCTION reject_market_edit();
COMMIT;
