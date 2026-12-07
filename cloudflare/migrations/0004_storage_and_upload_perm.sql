ALTER TABLE users ADD COLUMN can_upload INTEGER NOT NULL DEFAULT 0;
UPDATE users SET can_upload = 1 WHERE role = 'admin' OR LOWER(email) = 'ddooxthawsng@gmail.com';
CREATE TABLE IF NOT EXISTS storage_folders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  parent_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS storage_files (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  folder_id TEXT,
  file_key TEXT NOT NULL UNIQUE,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  source_type TEXT NOT NULL DEFAULT 'storage',
  note_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_storage_files_user ON storage_files(user_id, folder_id);
CREATE INDEX IF NOT EXISTS idx_storage_folders_user ON storage_folders(user_id, parent_id);
