-- CreateTable
CREATE TABLE "strategies" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "parameters" JSONB NOT NULL,
    "codeHash" TEXT NOT NULL,

    CONSTRAINT "strategies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "strategy_evaluations" (
    "id" UUID NOT NULL,
    "snapshotHash" TEXT NOT NULL,
    "strategyId" UUID NOT NULL,
    "featureVersion" TEXT NOT NULL,
    "result" JSONB NOT NULL,
    "resultHash" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "strategy_evaluations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "strategy_candidates" (
    "id" UUID NOT NULL,
    "evaluationId" UUID NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "side" TEXT NOT NULL,
    "entryMin" DECIMAL(24,10) NOT NULL,
    "entryMax" DECIMAL(24,10) NOT NULL,
    "stopLoss" DECIMAL(24,10) NOT NULL,
    "takeProfit" DECIMAL(24,10) NOT NULL,
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "evidence" JSONB NOT NULL,
    "status" TEXT NOT NULL,

    CONSTRAINT "strategy_candidates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "strategies_key_version_key" ON "strategies"("key", "version");

-- CreateIndex
CREATE UNIQUE INDEX "strategy_evaluations_snapshotHash_strategyId_featureVersion_key" ON "strategy_evaluations"("snapshotHash", "strategyId", "featureVersion");

-- CreateIndex
CREATE UNIQUE INDEX "strategy_candidates_fingerprint_key" ON "strategy_candidates"("fingerprint");

-- AddForeignKey
ALTER TABLE "strategy_evaluations" ADD CONSTRAINT "strategy_evaluations_snapshotHash_fkey" FOREIGN KEY ("snapshotHash") REFERENCES "market_snapshots"("hash") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "strategy_evaluations" ADD CONSTRAINT "strategy_evaluations_strategyId_fkey" FOREIGN KEY ("strategyId") REFERENCES "strategies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "strategy_candidates" ADD CONSTRAINT "strategy_candidates_evaluationId_fkey" FOREIGN KEY ("evaluationId") REFERENCES "strategy_evaluations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE strategy_candidates ADD CHECK (
  status='RESEARCH_ONLY' AND "entryMin" > 0 AND "entryMax">="entryMin" AND "stopLoss">0 AND "takeProfit">0 AND
  ((side='BUY' AND "stopLoss"<"entryMin" AND "takeProfit">"entryMax") OR
   (side='SELL' AND "stopLoss">"entryMax" AND "takeProfit"<"entryMin"))
);
ALTER TABLE strategy_evaluations ADD CHECK (
  (result->>'snapshotId'="snapshotHash" AND result->>'featureVersion'="featureVersion" AND result->'entryEligible'='false'::jsonb) IS TRUE
);
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON strategies FOR EACH ROW EXECUTE FUNCTION reject_market_edit();
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON strategy_evaluations FOR EACH ROW EXECUTE FUNCTION reject_market_edit();
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON strategy_candidates FOR EACH ROW EXECUTE FUNCTION reject_market_edit();
