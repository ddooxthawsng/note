export const AGENT_VERSION = 'm6.2'
export const MAX_LIVE_RUN_STREAMS = 8
export const MAX_LIVE_CHUNKS = 400
export const MAX_LIVE_BYTES = 128 * 1024
export const MAX_DIFF_FILES = 40
export const MAX_DIFF_TOTAL_BYTES = 256 * 1024
export const MAX_LCS_LINES = 2500
export const liveRunStreams = new Map()
export const VALID_WORKSPACE_MODES = new Set(['direct', 'worktree', 'isolated-clone'])
export const DEFAULT_LOCAL_PORT = 17421
export const LOCAL_HOST = '127.0.0.1'
export const MAX_LOCAL_BODY_BYTES = 512 * 1024
export const ALLOWED_WEB_ORIGINS = new Set([
  'https://thangdo-note.pages.dev',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
  'tauri://localhost',
  'http://tauri.localhost',
  'https://tauri.localhost',
])
export const MAX_CHECKPOINT_BYTES = 10 * 1024 * 1024
// 10 MiB per checkpoint
export const MAX_PROJECT_BYTES = 1024 * 1024 * 1024
// 1 GiB per project
export const MAX_OUTPUT_BYTES = 1024 * 1024
// 1 MiB local CLI output cap
export const RESERVED_WIN_NAMES = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/i
export const EXCLUDED_DIRS = new Set(['.git', '.git-no-hooks', 'node_modules', 'target', 'dist', '.faro'])
export const SECRET_FILE_RE = /^(?:\.env(?:\..+)?|\.npmrc|id_rsa.*|.*\.(?:pem|key)|.*secret.*)$/i
export const VALID_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export const VALID_PROVIDER_KINDS = new Set(['codex-stdio', 'claude-cli', 'gemini-cli', 'generic-cli', 'sim'])
export const SAFE_ENV_KEYS = [
  'PATH', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'PATHEXT',
  'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA',
  'LANG', 'LC_ALL', 'TERM', 'COMSPEC',
]
export const BLOCKED_ENV_RE = /^(?:FARO_|NODE_OPTIONS|LD_PRELOAD|LD_LIBRARY_PATH|DYLD_|BASH_ENV|GIT_SSH_COMMAND|GIT_ASKPASS|SSH_ASKPASS|SSL_CERT_FILE|SSL_CERT_DIR|NODE_EXTRA_CA_CERTS|HTTP_PROXY|HTTPS_PROXY|ALL_PROXY|NO_PROXY|KUBECONFIG|AWS_SECRET_ACCESS_KEY|GITHUB_TOKEN|NPM_TOKEN)/i
export const BUILTIN_PROVIDERS = {
  sim: { id: 'sim', kind: 'sim', cmd: '', args: [], readArgs: [], writeArgs: [], timeoutSec: 60, stdin: false, supportsWrite: true, builtin: true },
  codex: { id: 'codex', kind: 'codex-stdio', cmd: 'codex', args: ['app-server'], readArgs: [], writeArgs: [], timeoutSec: 240, stdin: false, supportsWrite: true, builtin: true },
  claude: { id: 'claude', kind: 'claude-cli', cmd: 'claude', args: [], readArgs: [], writeArgs: [], timeoutSec: 240, stdin: false, supportsWrite: true, builtin: true },
  gemini: { id: 'gemini', kind: 'gemini-cli', cmd: 'gemini', args: [], readArgs: [], writeArgs: [], timeoutSec: 240, stdin: false, supportsWrite: true, builtin: true },
}
export const RENAME_WAIT = new Int32Array(new SharedArrayBuffer(4))
