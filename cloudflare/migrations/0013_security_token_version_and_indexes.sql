-- Security Hardening (2026-12-26): JWT token_version revocation & lookup indexes
ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1;
CREATE INDEX IF NOT EXISTS idx_storage_files_file_key ON storage_files(file_key);
CREATE INDEX IF NOT EXISTS idx_chat_attachments_r2_key ON chat_attachments(r2_key);
CREATE INDEX IF NOT EXISTS idx_file_chunks_key_idx ON file_chunks(file_key, chunk_index);
