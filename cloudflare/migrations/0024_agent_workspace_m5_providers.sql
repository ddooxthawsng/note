-- Milestone M5: Multi-CLI Provider Capabilities & Daily Workspace Telemetry
-- Fully idempotent: safe to re-run on local or remote D1.

CREATE TABLE IF NOT EXISTS aw_machine_capabilities (
  machine_id TEXT PRIMARY KEY REFERENCES aw_machines(id) ON DELETE CASCADE,
  owner TEXT NOT NULL,
  agent_version TEXT NOT NULL DEFAULT 'm5',
  providers_json TEXT NOT NULL DEFAULT '[]',
  presets_json TEXT NOT NULL DEFAULT '["unit"]',
  write_enabled_bindings_json TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_aw_caps_owner
  ON aw_machine_capabilities(owner);

CREATE TABLE IF NOT EXISTS aw_metrics_daily (
  owner TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  day TEXT NOT NULL,
  runs_created INTEGER NOT NULL DEFAULT 0,
  runs_succeeded INTEGER NOT NULL DEFAULT 0,
  runs_failed INTEGER NOT NULL DEFAULT 0,
  runs_blocked INTEGER NOT NULL DEFAULT 0,
  approvals_decided INTEGER NOT NULL DEFAULT 0,
  events_processed INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (owner, day)
);
