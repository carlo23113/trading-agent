BEGIN;
-- CreateTable
CREATE TABLE "backtest_runs" (
    "id" UUID NOT NULL,
    "digest" TEXT NOT NULL,
    "datasetId" UUID NOT NULL,
    "mode" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "configHash" TEXT NOT NULL,
    "gitSha" TEXT NOT NULL,
    "seed" INTEGER NOT NULL,
    "start" TIMESTAMPTZ(6) NOT NULL,
    "end" TIMESTAMPTZ(6) NOT NULL,
    "report" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "backtest_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "backtest_trades" (
    "id" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "trial" TEXT NOT NULL,
    "ticket" TEXT NOT NULL,
    "snapshot" TEXT NOT NULL,
    "entryAt" TIMESTAMPTZ(6) NOT NULL,
    "exitAt" TIMESTAMPTZ(6) NOT NULL,
    "net" DECIMAL(24,10) NOT NULL,
    "initialRisk" DECIMAL(24,10) NOT NULL,
    "payload" JSONB NOT NULL,

    CONSTRAINT "backtest_trades_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "backtest_runs_digest_key" ON "backtest_runs"("digest");

-- CreateIndex
CREATE INDEX "backtest_runs_createdAt_idx" ON "backtest_runs"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "backtest_trades_runId_trial_ticket_key" ON "backtest_trades"("runId", "trial", "ticket");

-- AddForeignKey
ALTER TABLE "backtest_runs" ADD CONSTRAINT "backtest_runs_datasetId_fkey" FOREIGN KEY ("datasetId") REFERENCES "datasets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backtest_trades" ADD CONSTRAINT "backtest_trades_runId_fkey" FOREIGN KEY ("runId") REFERENCES "backtest_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE backtest_runs ADD CHECK(mode='BACKTEST' AND state='COMPLETE' AND "start"<"end" AND report->>'source'='SIMULATED' AND report->>'id'=digest);
ALTER TABLE backtest_trades ADD CHECK("entryAt"<"exitAt" AND "initialRisk">0);
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON backtest_runs FOR EACH ROW EXECUTE FUNCTION reject_market_edit();
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON backtest_trades FOR EACH ROW EXECUTE FUNCTION reject_market_edit();
COMMIT;
