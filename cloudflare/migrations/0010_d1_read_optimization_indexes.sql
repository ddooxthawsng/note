-- Tool-Note D1 Migration (0010_d1_read_optimization_indexes.sql)
-- Composite and lookup indexes to eliminate full-table scans and reduce D1 rows read.

CREATE INDEX IF NOT EXISTS idx_storage_files_user_deleted_created
  ON storage_files(user_id, is_deleted, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_storage_folders_user_name
  ON storage_folders(user_id, name);

CREATE INDEX IF NOT EXISTS idx_chat_attachments_r2_key
  ON chat_attachments(r2_key);

CREATE INDEX IF NOT EXISTS idx_file_blobs_created
  ON file_blobs(created_at DESC);
