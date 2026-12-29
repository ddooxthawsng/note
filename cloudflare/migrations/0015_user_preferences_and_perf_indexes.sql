-- Account-synced user preferences & D1 composite performance indexes (2026-12-29)
ALTER TABLE users ADD COLUMN preferences_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE users ADD COLUMN preferences_updated_at INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_tasks_user_created
  ON tasks(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_users_status_created
  ON users(status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_build_shell_scope_user_pinned
  ON build_shell_commands(scope, user_id, is_pinned DESC, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_storage_files_user_deleted_at
  ON storage_files(user_id, is_deleted, deleted_at DESC);
