-- Tool-Note D1 Migration (0007_telegram_ai_sync_rbac_quota.sql)

-- 1. Storage provider + per-machine & upload scope metadata
ALTER TABLE storage_files ADD COLUMN storage_provider TEXT NOT NULL DEFAULT 'd1';
ALTER TABLE storage_files ADD COLUMN machine_id TEXT;
ALTER TABLE storage_files ADD COLUMN machine_name TEXT;
ALTER TABLE storage_files ADD COLUMN upload_scope TEXT NOT NULL DEFAULT 'manual';

ALTER TABLE storage_folders ADD COLUMN machine_id TEXT;
ALTER TABLE storage_folders ADD COLUMN machine_name TEXT;
ALTER TABLE storage_folders ADD COLUMN scope TEXT NOT NULL DEFAULT 'manual';

CREATE INDEX IF NOT EXISTS idx_storage_files_machine ON storage_files(user_id, upload_scope, machine_id, is_deleted);
CREATE INDEX IF NOT EXISTS idx_storage_folders_machine ON storage_folders(user_id, scope, machine_id);

-- 2. Telegram chunked storage fallback (> threshold MB)
CREATE TABLE IF NOT EXISTS file_chunks (
  id TEXT PRIMARY KEY,
  file_id TEXT NOT NULL,
  file_key TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  telegram_file_id TEXT NOT NULL,
  telegram_message_id INTEGER NOT NULL,
  chunk_size INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_file_chunks_key ON file_chunks(file_key, chunk_index);
CREATE INDEX IF NOT EXISTS idx_file_chunks_file ON file_chunks(file_id, chunk_index);

CREATE TABLE IF NOT EXISTS telegram_upload_sessions (
  upload_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  file_key TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  total_size INTEGER NOT NULL,
  total_chunks INTEGER NOT NULL,
  folder_id TEXT,
  source_type TEXT NOT NULL DEFAULT 'storage',
  note_id TEXT,
  machine_id TEXT,
  machine_name TEXT,
  upload_scope TEXT NOT NULL DEFAULT 'manual',
  created_at INTEGER NOT NULL
);

-- 3. AI Chat persistence, admin retention & text-only trash (with optional Telegram archive)
CREATE TABLE IF NOT EXISTS ai_chat_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  model TEXT NOT NULL DEFAULT '',
  is_trashed INTEGER NOT NULL DEFAULT 0,
  trashed_at INTEGER,
  telegram_archive_message_id INTEGER,
  telegram_archive_file_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ai_chat_sessions_user ON ai_chat_sessions(user_id, is_trashed, updated_at DESC);

CREATE TABLE IF NOT EXISTS ai_chat_messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  model TEXT,
  sources_json TEXT,
  has_images INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ai_chat_messages_session ON ai_chat_messages(session_id, created_at ASC);

-- 4. Daily Free-tier AI usage counter
CREATE TABLE IF NOT EXISTS daily_quota_usage (
  day_key TEXT PRIMARY KEY,
  ai_neurons INTEGER NOT NULL DEFAULT 0,
  ai_requests INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

-- 5. Default AI retention policy & update storage threshold default cleanly
INSERT OR IGNORE INTO app_config (doc_id, data_json, updated_by, updated_at)
VALUES (
  'ai_retention',
  '{"autoDeleteHours":0,"trashRetentionDays":7,"archiveToTelegram":true}',
  'system',
  strftime('%s','now') * 1000
);
