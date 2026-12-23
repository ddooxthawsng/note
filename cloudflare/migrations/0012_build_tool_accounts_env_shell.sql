-- Build Tool v2: Multi-Account Profiles, Shared Env, Cloud K8s Configs & Saved Shell/API Commands

CREATE TABLE IF NOT EXISTS build_profiles (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  agent_url TEXT NOT NULL DEFAULT 'http://127.0.0.1:17420',
  shell TEXT NOT NULL DEFAULT 'auto',
  buildkit_plain INTEGER NOT NULL DEFAULT 1,
  max_concurrent_runs INTEGER NOT NULL DEFAULT 2,
  auto_deploy_k8s INTEGER NOT NULL DEFAULT 0,
  default_template_id TEXT,
  hostname TEXT,
  platform TEXT,
  machine_token_hash TEXT,
  -- Only Path & local K8s overrides per configId:
  -- { [configId]: { workspaceRoot: string, pathOverrides: Record<string, string>, localK8sOverrides?: Record<string, { path?: string, sourceType?: string, namespace?: string, context?: string, token?: string }> } }
  config_bindings_json TEXT NOT NULL DEFAULT '{}',
  -- UI prefs per account/profile: { layoutMode: 'vertical' | 'horizontal', cardDensity: 'compact' | 'full', activeNoteId?: string }
  ui_prefs_json TEXT NOT NULL DEFAULT '{}',
  is_default INTEGER NOT NULL DEFAULT 0,
  last_seen_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_build_profiles_user
  ON build_profiles(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_build_profiles_token_hash
  ON build_profiles(machine_token_hash);

CREATE TABLE IF NOT EXISTS build_shared_env (
  env_key TEXT PRIMARY KEY,
  env_value TEXT NOT NULL DEFAULT '',
  is_secret INTEGER NOT NULL DEFAULT 0,
  description TEXT NOT NULL DEFAULT '',
  updated_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS build_k8s_configs (
  config_id TEXT NOT NULL,
  env_id TEXT NOT NULL,
  source_type TEXT NOT NULL DEFAULT 'kubeconfig',
  file_name TEXT,
  -- Format: "v1:<iv_b64>:<ct_b64>" (AES-256-GCM).
  -- kubeconfig/manifest: encrypted file content. web-api: encrypted Bearer token.
  file_content_enc TEXT,
  -- kubeconfig/manifest: optional path hint. web-api: K8s API URL (https://...)
  file_path_hint TEXT,
  namespace TEXT,
  context TEXT,
  updated_by TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (config_id, env_id)
);

CREATE TABLE IF NOT EXISTS build_shell_commands (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('personal', 'shared')),
  user_id TEXT NOT NULL,
  owner_name TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,
  group_tag TEXT NOT NULL DEFAULT 'GENERAL',
  kind TEXT NOT NULL CHECK (kind IN ('curl', 'shell')),
  command TEXT NOT NULL,
  cwd_override TEXT,
  is_pinned INTEGER NOT NULL DEFAULT 0,
  last_status TEXT,
  last_duration_ms INTEGER,
  last_run_at INTEGER,
  -- Max 10 recent runs; masked response/output snippets <= 4 KB each
  history_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_build_shell_scope_user
  ON build_shell_commands(scope, user_id, updated_at DESC);
