CREATE TABLE demo_review_attempt (
 snapshot_id text PRIMARY KEY REFERENCES demo_research(snapshot_id),
 candle timestamptz(3) NOT NULL,
 trigger_kind text NOT NULL CHECK(trigger_kind IN ('M5','SETUP')),
 reserved_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 reserved_micro integer NOT NULL CHECK(reserved_micro=13440),
 UNIQUE(candle,trigger_kind)
);
CREATE INDEX demo_review_time ON demo_review_attempt(reserved_at DESC);
CREATE TABLE demo_review_result (
 snapshot_id text PRIMARY KEY REFERENCES demo_review_attempt(snapshot_id),
 summary jsonb NOT NULL,
 charged_micro integer NOT NULL CHECK(charged_micro BETWEEN 0 AND 13440),
 finished_at timestamptz(3) NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON demo_review_attempt FOR EACH ROW EXECUTE FUNCTION reject_market_edit();
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON demo_review_result FOR EACH ROW EXECUTE FUNCTION reject_market_edit();
