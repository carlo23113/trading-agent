BEGIN;
-- No default identity or trusted keys. Provisioning is separate from startup.
CREATE TABLE demo_authorities (
  account text PRIMARY KEY CHECK (account = 'demo-1'),
  pins jsonb NOT NULL CHECK (jsonb_typeof(pins) = 'object')
);
CREATE TABLE demo_reservation_events (
  seq bigserial PRIMARY KEY,
  account text NOT NULL REFERENCES demo_authorities(account),
  epoch integer NOT NULL CHECK (epoch > 0),
  state text NOT NULL CHECK (state IN ('HELD','LOCKED','STOPPED','EXPIRED')),
  intent text CHECK (intent ~ '^[a-f0-9]{64}$'),
  risk_check text CHECK (risk_check ~ '^[a-f0-9]{64}$'),
  signal text CHECK (signal ~ '^[a-f0-9]{64}$'),
  loss numeric(24,10) NOT NULL CHECK (loss >= 0),
  margin numeric(24,10) NOT NULL CHECK (margin >= 0),
  evidence jsonb NOT NULL,
  recorded_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
  CHECK ((state IN ('HELD','LOCKED') AND loss > 0 AND margin > 0)
      OR (state IN ('STOPPED','EXPIRED') AND loss = 0 AND margin = 0)),
  CHECK (state <> 'HELD' OR (intent IS NOT NULL AND risk_check IS NOT NULL AND signal IS NOT NULL))
);
CREATE INDEX demo_latest_reservation ON demo_reservation_events(account,seq DESC);
CREATE UNIQUE INDEX demo_held_intent ON demo_reservation_events(intent) WHERE state='HELD';
CREATE UNIQUE INDEX demo_held_risk ON demo_reservation_events(risk_check) WHERE state='HELD';
CREATE UNIQUE INDEX demo_held_signal ON demo_reservation_events(signal) WHERE state='HELD';
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON demo_authorities FOR EACH ROW EXECUTE FUNCTION reject_market_edit();
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON demo_reservation_events FOR EACH ROW EXECUTE FUNCTION reject_market_edit();
COMMIT;
