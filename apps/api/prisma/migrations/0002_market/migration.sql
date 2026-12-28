-- CreateTable
CREATE TABLE "bars" (
    "id" UUID NOT NULL,
    "feed" TEXT NOT NULL,
    "tf" TEXT NOT NULL,
    "openAt" TIMESTAMPTZ(6) NOT NULL,
    "closeAt" TIMESTAMPTZ(6) NOT NULL,
    "availableAt" TIMESTAMPTZ(6) NOT NULL,
    "open" DECIMAL(24,10) NOT NULL,
    "high" DECIMAL(24,10) NOT NULL,
    "low" DECIMAL(24,10) NOT NULL,
    "close" DECIMAL(24,10) NOT NULL,
    "revision" INTEGER NOT NULL,
    "payload" JSONB NOT NULL,
    "hash" TEXT NOT NULL,

    CONSTRAINT "bars_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quotes" (
    "id" UUID NOT NULL,
    "feed" TEXT NOT NULL,
    "bid" DECIMAL(24,10) NOT NULL,
    "ask" DECIMAL(24,10) NOT NULL,
    "brokerAt" TIMESTAMPTZ(6) NOT NULL,
    "receivedAt" TIMESTAMPTZ(6) NOT NULL,
    "sequence" BIGINT NOT NULL,
    "payload" JSONB NOT NULL,
    "hash" TEXT NOT NULL,

    CONSTRAINT "quotes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "instrument_specs" (
    "id" UUID NOT NULL,
    "feed" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "capturedAt" TIMESTAMPTZ(6) NOT NULL,
    "payload" JSONB NOT NULL,
    "hash" TEXT NOT NULL,

    CONSTRAINT "instrument_specs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "account_snapshots" (
    "id" UUID NOT NULL,
    "feed" TEXT NOT NULL,
    "brokerAt" TIMESTAMPTZ(6) NOT NULL,
    "payload" JSONB NOT NULL,
    "hash" TEXT NOT NULL,

    CONSTRAINT "account_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "market_snapshots" (
    "id" UUID NOT NULL,
    "feed" TEXT NOT NULL,
    "asOf" TIMESTAMPTZ(6) NOT NULL,
    "hash" TEXT NOT NULL,
    "quoteHash" TEXT NOT NULL,
    "specHash" TEXT NOT NULL,
    "accountHash" TEXT NOT NULL,
    "payload" JSONB NOT NULL,

    CONSTRAINT "market_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "bars_hash_key" ON "bars"("hash");

-- CreateIndex
CREATE UNIQUE INDEX "bars_feed_tf_openAt_revision_key" ON "bars"("feed", "tf", "openAt", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "quotes_hash_key" ON "quotes"("hash");

-- CreateIndex
CREATE UNIQUE INDEX "quotes_feed_brokerAt_sequence_key" ON "quotes"("feed", "brokerAt", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "instrument_specs_hash_key" ON "instrument_specs"("hash");

-- CreateIndex
CREATE UNIQUE INDEX "instrument_specs_feed_version_key" ON "instrument_specs"("feed", "version");

-- CreateIndex
CREATE UNIQUE INDEX "account_snapshots_hash_key" ON "account_snapshots"("hash");

-- CreateIndex
CREATE UNIQUE INDEX "market_snapshots_hash_key" ON "market_snapshots"("hash");

-- CreateIndex
CREATE UNIQUE INDEX "market_snapshots_feed_asOf_key" ON "market_snapshots"("feed", "asOf");

-- AddForeignKey
ALTER TABLE "market_snapshots" ADD CONSTRAINT "market_snapshots_quoteHash_fkey" FOREIGN KEY ("quoteHash") REFERENCES "quotes"("hash") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "market_snapshots" ADD CONSTRAINT "market_snapshots_specHash_fkey" FOREIGN KEY ("specHash") REFERENCES "instrument_specs"("hash") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "market_snapshots" ADD CONSTRAINT "market_snapshots_accountHash_fkey" FOREIGN KEY ("accountHash") REFERENCES "account_snapshots"("hash") ON DELETE RESTRICT ON UPDATE CASCADE;


ALTER TABLE bars ADD CHECK ("openAt"<"closeAt" AND "closeAt"<="availableAt" AND low>0 AND low<=least(open,close) AND high>=greatest(open,close) AND revision>=0 AND payload->>'closed'='true');
ALTER TABLE quotes ADD CHECK (ask>=bid AND bid>0 AND "receivedAt">="brokerAt" AND sequence>=0);
CREATE FUNCTION reject_market_edit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Immutable market data';
END $$;
DO $$
DECLARE relation_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY['bars','quotes','instrument_specs','account_snapshots','market_snapshots'] LOOP
    EXECUTE format('ALTER TABLE %I ADD CHECK (feed=%L)', relation_name, 'PAPER/paper-1/XAUUSD/v1');
    EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION reject_market_edit()',relation_name);
  END LOOP;
END $$;
