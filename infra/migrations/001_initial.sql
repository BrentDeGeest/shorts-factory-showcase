CREATE TABLE tenants (
  id uuid PRIMARY KEY,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- No enqueue/lease endpoint exists until tenant authentication and rights gates land in M1.
CREATE TABLE jobs (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  kind text NOT NULL CHECK (kind IN ('render')),
  schema_version integer NOT NULL CHECK (schema_version = 1),
  dedupe_key text NOT NULL CHECK (length(dedupe_key) BETWEEN 1 AND 256),
  input jsonb NOT NULL CHECK (jsonb_typeof(input) = 'object'),
  rights_version integer NOT NULL CHECK (rights_version > 0),
  placement text NOT NULL CHECK (placement IN ('local_only', 'cloud_allowed')),
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'leased', 'succeeded', 'retry_wait', 'failed', 'cancelled', 'blocked_rights')),
  attempt integer NOT NULL DEFAULT 0 CHECK (attempt >= 0),
  fence bigint NOT NULL DEFAULT 0 CHECK (fence >= 0),
  worker_id text,
  lease_until timestamptz,
  available_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, kind, dedupe_key),
  UNIQUE (tenant_id, id),
  CHECK ((state = 'leased' AND worker_id IS NOT NULL AND lease_until IS NOT NULL)
    OR (state <> 'leased' AND worker_id IS NULL AND lease_until IS NULL))
);
CREATE INDEX jobs_ready_idx ON jobs(state, available_at);
CREATE INDEX jobs_lease_idx ON jobs(lease_until) WHERE state = 'leased';
