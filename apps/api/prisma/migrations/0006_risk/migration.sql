BEGIN;
-- CreateTable
CREATE TABLE "risk_policies" (
    "hash" TEXT NOT NULL,
    "account" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "limits" JSONB NOT NULL,
    "approvedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "risk_policies_pkey" PRIMARY KEY ("hash")
);

-- CreateTable
CREATE TABLE "risk_ledgers" (
    "account" TEXT NOT NULL,
    "policyHash" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "risk_ledgers_pkey" PRIMARY KEY ("account")
);

-- CreateTable
CREATE TABLE "risk_checks" (
    "id" TEXT NOT NULL,
    "account" TEXT NOT NULL,
    "policyHash" TEXT NOT NULL,
    "decisionId" UUID,
    "verdict" TEXT NOT NULL,
    "evidence" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "risk_checks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_intents" (
    "id" TEXT NOT NULL,
    "checkId" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "payload" JSONB NOT NULL,

    CONSTRAINT "order_intents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "risk_reservations" (
    "intentId" TEXT NOT NULL,
    "amount" DECIMAL(24,2) NOT NULL,
    "state" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "risk_reservations_pkey" PRIMARY KEY ("intentId")
);

-- CreateTable
CREATE TABLE "risk_outbox" (
    "intentId" TEXT NOT NULL,
    "pending" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "risk_outbox_pkey" PRIMARY KEY ("intentId")
);

-- CreateTable
CREATE TABLE "risk_events" (
    "id" UUID NOT NULL,
    "account" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "risk_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "risk_policies_account_version_key" ON "risk_policies"("account", "version");

-- CreateIndex
CREATE INDEX "risk_checks_account_createdAt_idx" ON "risk_checks"("account", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "order_intents_checkId_key" ON "order_intents"("checkId");

-- CreateIndex
CREATE INDEX "order_intents_state_idx" ON "order_intents"("state");

-- CreateIndex
CREATE INDEX "risk_outbox_pending_idx" ON "risk_outbox"("pending");

-- CreateIndex
CREATE UNIQUE INDEX "risk_events_account_version_key" ON "risk_events"("account", "version");

-- AddForeignKey
ALTER TABLE "risk_ledgers" ADD CONSTRAINT "risk_ledgers_policyHash_fkey" FOREIGN KEY ("policyHash") REFERENCES "risk_policies"("hash") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_checks" ADD CONSTRAINT "risk_checks_account_fkey" FOREIGN KEY ("account") REFERENCES "risk_ledgers"("account") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_checks" ADD CONSTRAINT "risk_checks_policyHash_fkey" FOREIGN KEY ("policyHash") REFERENCES "risk_policies"("hash") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_intents" ADD CONSTRAINT "order_intents_checkId_fkey" FOREIGN KEY ("checkId") REFERENCES "risk_checks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_reservations" ADD CONSTRAINT "risk_reservations_intentId_fkey" FOREIGN KEY ("intentId") REFERENCES "order_intents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_outbox" ADD CONSTRAINT "risk_outbox_intentId_fkey" FOREIGN KEY ("intentId") REFERENCES "order_intents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_events" ADD CONSTRAINT "risk_events_account_fkey" FOREIGN KEY ("account") REFERENCES "risk_ledgers"("account") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE risk_policies ADD CHECK (account='paper-1' AND version>0 AND limits->>'mode'='PAPER' AND limits->>'allowLive'='false');
ALTER TABLE risk_ledgers ADD CHECK (account='paper-1' AND version>=0 AND payload->>'state' IN ('PAUSED','RUNNING','HALTED') AND (payload->>'reserved')::numeric>=0 AND (payload->>'openRisk')::numeric>=0);
ALTER TABLE risk_checks ADD CHECK (verdict IN ('APPROVED','REJECTED'));
ALTER TABLE risk_checks ADD CONSTRAINT "risk_checks_decisionId_fkey" FOREIGN KEY ("decisionId") REFERENCES trade_decisions(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE order_intents ADD CHECK (state IN ('APPROVED','EXPIRED','DISPATCHING','UNKNOWN','REJECTED','ACKNOWLEDGED','PARTIAL','FILLED','CANCELLED') AND version>=0 AND payload->'intent'->>'mode'='PAPER');
ALTER TABLE risk_reservations ADD CHECK (amount>0 AND state IN ('HELD','RELEASED','CONVERTED'));
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON risk_policies FOR EACH ROW EXECUTE FUNCTION reject_market_edit();
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON risk_checks FOR EACH ROW EXECUTE FUNCTION reject_market_edit();
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON risk_events FOR EACH ROW EXECUTE FUNCTION reject_market_edit();
COMMIT;
