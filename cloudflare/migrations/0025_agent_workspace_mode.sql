-- Milestone M5.2: Workspace Mode (direct | worktree | isolated-clone) & Git Branch Metadata
-- Fully idempotent: safe to re-run on local or remote D1.

CREATE TABLE IF NOT EXISTS aw_binding_prefs (
  binding_id TEXT PRIMARY KEY REFERENCES aw_bindings(id) ON DELETE CASCADE,
  owner TEXT NOT NULL,
  workspace_mode TEXT NOT NULL DEFAULT 'isolated-clone',
  branch TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_aw_binding_prefs_owner
  ON aw_binding_prefs(owner);
