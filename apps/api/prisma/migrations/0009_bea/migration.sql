CREATE TABLE demo_bea (
  observed_at timestamptz(3) PRIMARY KEY,
  payload jsonb NOT NULL CHECK(payload @> '{"provider":"BEA","coverage":"PARTIAL"}'),
  checksum text NOT NULL
);
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON demo_bea
FOR EACH ROW EXECUTE FUNCTION reject_market_edit();
