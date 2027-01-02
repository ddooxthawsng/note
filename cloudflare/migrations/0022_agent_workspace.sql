-- Workspace M1. Machine credentials cannot be used for Build.
CREATE TABLE IF NOT EXISTS aw_machines (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  alias TEXT NOT NULL,
  pair_hash TEXT UNIQUE,
  pair_until INTEGER NOT NULL,
  token_hash TEXT UNIQUE,
  generation INTEGER NOT NULL DEFAULT 1,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (owner, id)
);
CREATE INDEX IF NOT EXISTS aw_machines_owner ON aw_machines(owner, created_at);

-- In M1 each local registration is a project on one machine.
CREATE TABLE IF NOT EXISTS aw_bindings (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  machine_id TEXT NOT NULL,
  alias TEXT NOT NULL,
  revision_id TEXT NOT NULL,
  UNIQUE (machine_id, alias),
  UNIQUE (owner, machine_id, id),
  FOREIGN KEY (owner, machine_id) REFERENCES aw_machines(owner, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS aw_runs (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  machine_id TEXT NOT NULL,
  binding_id TEXT NOT NULL,
  revision_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  goal TEXT NOT NULL,
  schema_version INTEGER NOT NULL DEFAULT 1,
  generation INTEGER NOT NULL DEFAULT 1,
  workflow TEXT NOT NULL DEFAULT 'mock-review-v1',
  claim_hash TEXT,
  phase TEXT NOT NULL CHECK(phase IN ('queued','preflight','planning','reviewing',
    'running','waiting_approval','blocked','stopping','succeeded','failed','cancelled','expired')),
  seq INTEGER NOT NULL DEFAULT 0,
  stop INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (owner, machine_id, binding_id) REFERENCES aw_bindings(owner, machine_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS aw_idempotency ON aw_runs(owner, request_id);
CREATE UNIQUE INDEX IF NOT EXISTS aw_one_active ON aw_runs(machine_id)
  WHERE phase IN ('queued','preflight','planning','reviewing','running','waiting_approval','blocked','stopping');
CREATE INDEX IF NOT EXISTS aw_runs_recent ON aw_runs(owner,updated_at DESC);
CREATE INDEX IF NOT EXISTS aw_queued ON aw_runs(owner,created_at) WHERE phase='queued';
