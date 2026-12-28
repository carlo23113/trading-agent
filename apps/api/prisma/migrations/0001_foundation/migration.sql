CREATE TABLE datasets (
  id uuid PRIMARY KEY,
  manifest jsonb NOT NULL,
  checksum text NOT NULL UNIQUE,
  source text NOT NULL CHECK (source = 'SIMULATED'),
  created_at timestamptz(6) NOT NULL DEFAULT now()
);
