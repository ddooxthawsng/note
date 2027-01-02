-- Agent Workspace M2-M4 schema (idempotent).
-- Safe to run repeatedly alongside 0022_agent_workspace.sql.

CREATE TABLE IF NOT EXISTS aw_binding_meta (
  binding_id TEXT PRIMARY KEY REFERENCES aw_bindings(id) ON DELETE CASCADE,
  owner TEXT NOT NULL,
  dirty_count INTEGER NOT NULL DEFAULT 0,
  cli_ready INTEGER NOT NULL DEFAULT 1,
  presets_json TEXT NOT NULL DEFAULT '["unit"]',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS aw_definitions (
  owner TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('agent','team','workflow')),
  def_id TEXT NOT NULL,
  version INTEGER NOT NULL CHECK(version >= 1),
  name TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('draft','published','archived')),
  spec_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (owner, kind, def_id, version)
);
CREATE INDEX IF NOT EXISTS idx_aw_defs_owner ON aw_definitions(owner, kind, updated_at DESC);

CREATE TABLE IF NOT EXISTS aw_run_specs (
  run_id TEXT PRIMARY KEY REFERENCES aw_runs(id) ON DELETE CASCADE,
  owner TEXT NOT NULL,
  parent_run_id TEXT,
  source_checkpoint_id TEXT,
  source_task_id TEXT,
  team_id TEXT NOT NULL,
  team_version INTEGER NOT NULL,
  workflow_id TEXT NOT NULL,
  workflow_version INTEGER NOT NULL,
  step_id TEXT NOT NULL DEFAULT 'preflight',
  attempt INTEGER NOT NULL DEFAULT 1,
  max_reworks INTEGER NOT NULL DEFAULT 2,
  checkpoint_req_id TEXT,
  manifest_json TEXT NOT NULL,
  timeline_json TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS idx_aw_run_specs_owner ON aw_run_specs(owner, parent_run_id);

CREATE TABLE IF NOT EXISTS aw_checkpoints (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  run_id TEXT NOT NULL REFERENCES aw_runs(id) ON DELETE CASCADE,
  machine_id TEXT NOT NULL,
  binding_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('C0','C1','C2','manual')),
  label TEXT NOT NULL DEFAULT '',
  step_id TEXT NOT NULL,
  attempt INTEGER NOT NULL DEFAULT 1,
  changed_files INTEGER NOT NULL DEFAULT 0,
  additions INTEGER NOT NULL DEFAULT 0,
  deletions INTEGER NOT NULL DEFAULT 0,
  tests_passed INTEGER,
  tests_total INTEGER,
  review_verdict TEXT CHECK(review_verdict IS NULL OR review_verdict IN ('pass','changes_requested')),
  digest TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  availability TEXT NOT NULL DEFAULT 'ready' CHECK(availability IN ('ready','unavailable')),
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_aw_checkpoints_run ON aw_checkpoints(owner, run_id, created_at ASC);

CREATE TABLE IF NOT EXISTS aw_approvals (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  run_id TEXT NOT NULL REFERENCES aw_runs(id) ON DELETE CASCADE,
  machine_id TEXT NOT NULL,
  machine_generation INTEGER NOT NULL,
  binding_id TEXT NOT NULL,
  step_id TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  action_kind TEXT NOT NULL CHECK(action_kind IN ('edit_workspace','export_patch')),
  action_id TEXT NOT NULL,
  checkpoint_id TEXT NOT NULL,
  checkpoint_digest TEXT NOT NULL,
  scope_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','approved','changes_requested','rejected','claimed','completed','expired','superseded','cancelled')),
  reason_code TEXT,
  decision_request_id TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  expires_at INTEGER NOT NULL,
  decided_at INTEGER,
  claimed_at INTEGER,
  completed_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (owner, action_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_aw_approvals_active_gate
  ON aw_approvals(run_id, step_id, attempt)
  WHERE status IN ('pending','approved','claimed');
CREATE INDEX IF NOT EXISTS idx_aw_approvals_inbox ON aw_approvals(owner, status, expires_at);

CREATE TABLE IF NOT EXISTS aw_audit (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  run_id TEXT NOT NULL,
  approval_id TEXT,
  actor_kind TEXT NOT NULL CHECK(actor_kind IN ('owner','machine','system')),
  actor_id TEXT NOT NULL,
  event_kind TEXT NOT NULL,
  request_id TEXT NOT NULL,
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_aw_audit_req ON aw_audit(owner, event_kind, request_id);
CREATE INDEX IF NOT EXISTS idx_aw_audit_run ON aw_audit(owner, run_id, created_at ASC);
