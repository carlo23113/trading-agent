CREATE TABLE owner_credentials (
  owner text PRIMARY KEY CHECK(owner='owner'),
  credential_id text NOT NULL UNIQUE,
  public_key bytea NOT NULL,
  counter bigint NOT NULL CHECK(counter>=0),
  revoked boolean NOT NULL DEFAULT false
);
CREATE TABLE owner_sessions (
  token_hash text PRIMARY KEY CHECK(token_hash ~ '^[a-f0-9]{64}$'),
  owner text NOT NULL REFERENCES owner_credentials(owner),
  authenticated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL DEFAULT clock_timestamp()+interval '15 minutes',
  revoked boolean NOT NULL DEFAULT false
);
CREATE TABLE owner_auth_events (
  seq bigserial PRIMARY KEY,
  event text NOT NULL CHECK(event IN ('LOGIN','LOGOUT','REVOKE')),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON owner_auth_events
FOR EACH ROW EXECUTE FUNCTION reject_market_edit();
