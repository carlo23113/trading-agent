CREATE TABLE owner_enrollment (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  token_hash text NOT NULL CHECK(token_hash ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz NOT NULL DEFAULT clock_timestamp()+interval '5 minutes',
  consumed boolean NOT NULL DEFAULT false
);
ALTER TABLE owner_auth_events DROP CONSTRAINT owner_auth_events_event_check;
ALTER TABLE owner_auth_events ADD CHECK(event IN ('LOGIN','LOGOUT','REVOKE','ENROLL'));
