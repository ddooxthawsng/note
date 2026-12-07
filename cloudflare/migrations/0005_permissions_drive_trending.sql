-- Tool-Note D1 Migration (0005_permissions_drive_trending.sql)

-- 1. Granular feature permissions on users
ALTER TABLE users ADD COLUMN permissions_json TEXT;

UPDATE users
SET permissions_json = '{"notes":true,"chat":true,"skills":true,"storage":true,"storageUpload":true,"windowsSync":true,"githubTrending":true,"ai":true}'
WHERE role = 'admin' OR LOWER(email) = 'ddooxthawsng@gmail.com';

UPDATE users
SET permissions_json = CASE
  WHEN COALESCE(can_upload, 0) != 0 THEN '{"notes":true,"chat":true,"skills":true,"storage":true,"storageUpload":true,"windowsSync":true,"githubTrending":true,"ai":true}'
  ELSE '{"notes":true,"chat":true,"skills":true,"storage":true,"storageUpload":false,"windowsSync":false,"githubTrending":true,"ai":true}'
END
WHERE role != 'admin' AND LOWER(email) != 'ddooxthawsng@gmail.com';

-- 2. Drive-grade columns and indexes on storage_files
ALTER TABLE storage_files ADD COLUMN is_starred INTEGER NOT NULL DEFAULT 0;
ALTER TABLE storage_files ADD COLUMN is_deleted INTEGER NOT NULL DEFAULT 0;
ALTER TABLE storage_files ADD COLUMN deleted_at INTEGER;
ALTER TABLE storage_files ADD COLUMN compressed_from_bytes INTEGER;

CREATE INDEX IF NOT EXISTS idx_storage_files_user_deleted ON storage_files(user_id, is_deleted, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_storage_files_user_starred ON storage_files(user_id, is_starred, is_deleted);

-- 3. GitHub Trending pinned repositories
CREATE TABLE IF NOT EXISTS trending_pins (
  repo_full_name TEXT PRIMARY KEY,
  custom_note TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at INTEGER NOT NULL
);

INSERT OR IGNORE INTO trending_pins (repo_full_name, custom_note, sort_order, created_by, created_at)
VALUES (
  'h4ckf0r0day/obscura',
  'Featured #1 — The headless browser for AI agents and web scraping (Rust)',
  0,
  'system',
  strftime('%s','now') * 1000
);

-- 4. Default AI & Storage configuration
INSERT OR IGNORE INTO app_config (doc_id, data_json, updated_by, updated_at)
VALUES (
  'ai',
  '{"provider":"cloudflare","model":"@cf/meta/llama-3.1-8b-instruct-fast","apiKey":""}',
  'system',
  strftime('%s','now') * 1000
);

INSERT OR IGNORE INTO app_config (doc_id, data_json, updated_by, updated_at)
VALUES (
  'storage',
  '{"autoCompress":true,"quality":80,"maxDimension":1920,"format":"auto"}',
  'system',
  strftime('%s','now') * 1000
);
