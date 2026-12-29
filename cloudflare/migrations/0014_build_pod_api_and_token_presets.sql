-- Build Tool: K8s Pod API Metadata on Shell Commands & Reusable App Token Presets

ALTER TABLE build_shell_commands ADD COLUMN meta_json TEXT NOT NULL DEFAULT '{}';

CREATE TABLE IF NOT EXISTS build_api_token_presets (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('personal', 'shared')),
  user_id TEXT NOT NULL,
  owner_name TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,
  sender_app TEXT NOT NULL DEFAULT '',
  receiver_app TEXT NOT NULL DEFAULT '',
  -- Format: "v1:<iv_b64>:<ct_b64>" (AES-256-GCM / Encrypt-then-MAC)
  secret_enc TEXT NOT NULL DEFAULT '',
  -- JSON config: method, url, placement, headers, bodyTemplate, tokenJsonPath, injectHeaderName, injectPrefix, executeTarget, insecure
  config_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_build_token_presets_scope_user
  ON build_api_token_presets(scope, user_id, updated_at DESC);
