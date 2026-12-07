-- Tool-Note D1 Migration (0008_notebooklm_kb.sql)

CREATE TABLE IF NOT EXISTS kb_sources (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  storage_file_id TEXT,
  machine_id TEXT,
  rel_path TEXT NOT NULL,
  folder_path TEXT NOT NULL DEFAULT '',
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  size_bytes INTEGER NOT NULL DEFAULT 0,
  content_hash TEXT NOT NULL DEFAULT '',
  source_modified_at INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'synced',
  engine_used TEXT NOT NULL DEFAULT '',
  chunk_count INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_kb_sources_user ON kb_sources(user_id, folder_path, file_name);
CREATE UNIQUE INDEX IF NOT EXISTS idx_kb_sources_user_rel ON kb_sources(user_id, rel_path);

CREATE TABLE IF NOT EXISTS kb_chunks (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  heading TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL,
  search_text TEXT NOT NULL,
  char_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_kb_chunks_source ON kb_chunks(source_id, chunk_index);
CREATE INDEX IF NOT EXISTS idx_kb_chunks_user ON kb_chunks(user_id, source_id);
