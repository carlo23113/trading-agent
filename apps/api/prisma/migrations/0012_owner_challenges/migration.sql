CREATE TABLE owner_challenges (
  id text PRIMARY KEY CHECK (id ~ '^[a-f0-9]{64}$'),
  ceremony text NOT NULL CHECK (ceremony IN ('REGISTER','AUTHENTICATE')),
  challenge text NOT NULL UNIQUE CHECK (challenge ~ '^[A-Za-z0-9_-]{43}$'),
  binding text NOT NULL CHECK (binding ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz NOT NULL DEFAULT (clock_timestamp() + interval '60 seconds'),
  consumed_at timestamptz
);
