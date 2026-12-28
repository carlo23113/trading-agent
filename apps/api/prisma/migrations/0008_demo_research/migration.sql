CREATE TABLE demo_research (
  series_key text PRIMARY KEY,
  snapshot_id text UNIQUE NOT NULL,
  request jsonb NOT NULL CHECK (request @> '{"mode":"DEMO","source":"DEMO_BROKER"}'),
  result jsonb NOT NULL CHECK (result @> '{"review":{"provider":"MOCK","action":"WAIT"}}'),
  result_hash text NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now()
);
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON demo_research
FOR EACH ROW EXECUTE FUNCTION reject_market_edit();
