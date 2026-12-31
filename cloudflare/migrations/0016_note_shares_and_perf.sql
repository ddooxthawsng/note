-- Normalized sharing tables for indexed collaborator queries (replacing LOWER(shared_with_json) LIKE '%email%')
-- Safe, idempotent DDL + backfill from legacy JSON columns.

CREATE TABLE IF NOT EXISTS note_shares (
  note_id TEXT NOT NULL,
  email TEXT NOT NULL,
  permission TEXT NOT NULL DEFAULT 'view',
  created_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (note_id, email)
);

CREATE INDEX IF NOT EXISTS idx_note_shares_email_note
  ON note_shares (email, note_id);

CREATE TABLE IF NOT EXISTS folder_shares (
  folder_id TEXT NOT NULL,
  email TEXT NOT NULL,
  permission TEXT NOT NULL DEFAULT 'view',
  created_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (folder_id, email)
);

CREATE INDEX IF NOT EXISTS idx_folder_shares_email_folder
  ON folder_shares (email, folder_id);

-- Idempotent backfill from existing JSON arrays (handles empty/null gracefully)
INSERT OR IGNORE INTO note_shares (note_id, email, permission, created_at)
SELECT
  n.id,
  LOWER(TRIM(j.value)),
  COALESCE(NULLIF(LOWER(TRIM(json_extract(n.shared_permissions_json, '$."' || LOWER(TRIM(j.value)) || '"'))), ''), 'view'),
  COALESCE(n.updated_at, n.created_at, 0)
FROM notes n, json_each(n.shared_with_json) j
WHERE n.shared_with_json IS NOT NULL
  AND json_valid(n.shared_with_json)
  AND TRIM(COALESCE(j.value, '')) != '';

INSERT OR IGNORE INTO folder_shares (folder_id, email, permission, created_at)
SELECT
  f.id,
  LOWER(TRIM(j.value)),
  COALESCE(NULLIF(LOWER(TRIM(json_extract(f.shared_permissions_json, '$."' || LOWER(TRIM(j.value)) || '"'))), ''), 'view'),
  COALESCE(f.created_at, 0)
FROM folders f, json_each(f.shared_with_json) j
WHERE f.shared_with_json IS NOT NULL
  AND json_valid(f.shared_with_json)
  AND TRIM(COALESCE(j.value, '')) != '';
