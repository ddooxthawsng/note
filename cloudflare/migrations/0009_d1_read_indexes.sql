-- Indexes to eliminate full-table scans on D1 quota checks and shared notes/folders queries
CREATE INDEX IF NOT EXISTS idx_storage_files_file_key ON storage_files(file_key);
CREATE INDEX IF NOT EXISTS idx_storage_files_provider_size ON storage_files(storage_provider, size_bytes);
CREATE INDEX IF NOT EXISTS idx_file_blobs_uploaded_by ON file_blobs(uploaded_by);
CREATE INDEX IF NOT EXISTS idx_notes_shared_nonempty ON notes(is_deleted, updated_at DESC) WHERE shared_with_json IS NOT NULL AND shared_with_json != '[]';
CREATE INDEX IF NOT EXISTS idx_folders_shared_nonempty ON folders(user_id) WHERE shared_with_json IS NOT NULL AND shared_with_json != '[]';
