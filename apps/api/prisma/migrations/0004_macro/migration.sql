BEGIN;
-- DropIndex
DROP INDEX "market_snapshots_feed_asOf_key";

-- AlterTable
ALTER TABLE "market_snapshots" ADD COLUMN     "macroHash" TEXT,
ADD COLUMN     "revision" INTEGER NOT NULL DEFAULT 1;

-- CreateTable
CREATE TABLE "economic_events" (
    "id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "sourceUrl" TEXT NOT NULL,

    CONSTRAINT "economic_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "economic_event_versions" (
    "id" UUID NOT NULL,
    "eventId" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "scheduledAt" TIMESTAMPTZ(6) NOT NULL,
    "releasedAt" TIMESTAMPTZ(6),
    "observedAt" TIMESTAMPTZ(6) NOT NULL,
    "ingestedAt" TIMESTAMPTZ(6) NOT NULL,
    "forecast" DECIMAL(24,10),
    "previous" DECIMAL(24,10),
    "actual" DECIMAL(24,10),
    "units" TEXT NOT NULL,
    "impact" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "hash" TEXT NOT NULL,

    CONSTRAINT "economic_event_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "macro_snapshots" (
    "id" UUID NOT NULL,
    "hash" TEXT NOT NULL,
    "asOf" TIMESTAMPTZ(6) NOT NULL,
    "sourceHealth" JSONB NOT NULL,
    "blackoutUntil" TIMESTAMPTZ(6),
    "context" JSONB NOT NULL,

    CONSTRAINT "macro_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "macro_event_versions" (
    "macroId" UUID NOT NULL,
    "versionId" UUID NOT NULL,

    CONSTRAINT "macro_event_versions_pkey" PRIMARY KEY ("macroId","versionId")
);

-- CreateIndex
CREATE UNIQUE INDEX "economic_events_provider_externalId_key" ON "economic_events"("provider", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "economic_event_versions_hash_key" ON "economic_event_versions"("hash");

-- CreateIndex
CREATE INDEX "economic_event_versions_scheduledAt_idx" ON "economic_event_versions"("scheduledAt");

-- CreateIndex
CREATE UNIQUE INDEX "economic_event_versions_eventId_revision_key" ON "economic_event_versions"("eventId", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "macro_snapshots_hash_key" ON "macro_snapshots"("hash");

-- CreateIndex
CREATE UNIQUE INDEX "market_snapshots_feed_asOf_revision_key" ON "market_snapshots"("feed", "asOf", "revision");

-- AddForeignKey
ALTER TABLE "market_snapshots" ADD CONSTRAINT "market_snapshots_macroHash_fkey" FOREIGN KEY ("macroHash") REFERENCES "macro_snapshots"("hash") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "economic_event_versions" ADD CONSTRAINT "economic_event_versions_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "economic_events"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "macro_event_versions" ADD CONSTRAINT "macro_event_versions_macroId_fkey" FOREIGN KEY ("macroId") REFERENCES "macro_snapshots"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "macro_event_versions" ADD CONSTRAINT "macro_event_versions_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "economic_event_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE economic_event_versions ADD CHECK (
    revision>=0 AND "observedAt"<="ingestedAt" AND ("releasedAt" IS NULL OR "releasedAt"<="observedAt")
    AND status IN ('SCHEDULED','RELEASED','REVISED','DELAYED','CANCELLED','UNKNOWN')
    AND (actual IS NULL OR "releasedAt" IS NOT NULL)
    AND (status IN ('RELEASED','REVISED'))=("releasedAt" IS NOT NULL)
);
ALTER TABLE market_snapshots ADD CHECK (
  revision=1 OR (revision>1 AND "macroHash" IS NOT NULL AND (payload->'snapshot'->>'macroSnapshotId'="macroHash") IS TRUE)
);
DO $$
DECLARE relation_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY['economic_events','economic_event_versions','macro_snapshots','macro_event_versions'] LOOP
    EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION reject_market_edit()',relation_name);
  END LOOP;
END $$;
COMMIT;
