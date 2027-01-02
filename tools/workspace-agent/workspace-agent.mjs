#!/usr/bin/env node
// FARO Workspace Agent. Generated from src/ by npm run agent:build.
import { readFileSync, statSync, unlinkSync, existsSync, rmSync, mkdirSync, openSync, writeFileSync, fsyncSync, closeSync, renameSync, realpathSync, lstatSync, readdirSync, copyFileSync } from 'node:fs';
import { join, dirname, resolve, delimiter, basename } from 'node:path';
import { randomUUID, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { isUtf8 } from 'node:buffer';
import { homedir, hostname } from 'node:os';
import { request as request$1, createServer } from 'node:http';
import { EventEmitter } from 'node:events';
import { request } from 'node:https';
import { createInterface } from 'node:readline/promises';
import { pathToFileURL } from 'node:url';

const AGENT_VERSION = 'm6.2';
const MAX_LIVE_RUN_STREAMS = 8;
const MAX_LIVE_CHUNKS = 400;
const MAX_LIVE_BYTES = 128 * 1024;
const MAX_DIFF_FILES = 40;
const MAX_DIFF_TOTAL_BYTES = 256 * 1024;
const MAX_LCS_LINES = 2500;
const liveRunStreams = new Map();
const VALID_WORKSPACE_MODES = new Set(['direct', 'worktree', 'isolated-clone']);
const DEFAULT_LOCAL_PORT = 17421;
const LOCAL_HOST = '127.0.0.1';
const MAX_LOCAL_BODY_BYTES = 512 * 1024;
const ALLOWED_WEB_ORIGINS = new Set([
  'https://thangdo-note.pages.dev',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
  'tauri://localhost',
  'http://tauri.localhost',
  'https://tauri.localhost',
]);
const MAX_CHECKPOINT_BYTES = 10 * 1024 * 1024;
// 10 MiB per checkpoint
const MAX_PROJECT_BYTES = 1024 * 1024 * 1024;
// 1 GiB per project
const MAX_OUTPUT_BYTES = 1024 * 1024;
// 1 MiB local CLI output cap
const RESERVED_WIN_NAMES = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/i;
const EXCLUDED_DIRS = new Set(['.git', '.git-no-hooks', 'node_modules', 'target', 'dist', '.faro']);
const SECRET_FILE_RE = /^(?:\.env(?:\..+)?|\.npmrc|id_rsa.*|.*\.(?:pem|key)|.*secret.*)$/i;
const VALID_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const VALID_PROVIDER_KINDS = new Set(['codex-stdio', 'claude-cli', 'gemini-cli', 'generic-cli', 'sim']);
const SAFE_ENV_KEYS = [
  'PATH', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'PATHEXT',
  'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA',
  'LANG', 'LC_ALL', 'TERM', 'COMSPEC',
];
const BLOCKED_ENV_RE = /^(?:FARO_|NODE_OPTIONS|LD_PRELOAD|LD_LIBRARY_PATH|DYLD_|BASH_ENV|GIT_SSH_COMMAND|GIT_ASKPASS|SSH_ASKPASS|SSL_CERT_FILE|SSL_CERT_DIR|NODE_EXTRA_CA_CERTS|HTTP_PROXY|HTTPS_PROXY|ALL_PROXY|NO_PROXY|KUBECONFIG|AWS_SECRET_ACCESS_KEY|GITHUB_TOKEN|NPM_TOKEN)/i;
const BUILTIN_PROVIDERS = {
  sim: { id: 'sim', kind: 'sim', cmd: '', args: [], readArgs: [], writeArgs: [], timeoutSec: 60, stdin: false, supportsWrite: true, builtin: true },
  codex: { id: 'codex', kind: 'codex-stdio', cmd: 'codex', args: ['app-server'], readArgs: [], writeArgs: [], timeoutSec: 240, stdin: false, supportsWrite: true, builtin: true },
  claude: { id: 'claude', kind: 'claude-cli', cmd: 'claude', args: [], readArgs: [], writeArgs: [], timeoutSec: 240, stdin: false, supportsWrite: true, builtin: true },
  gemini: { id: 'gemini', kind: 'gemini-cli', cmd: 'gemini', args: [], readArgs: [], writeArgs: [], timeoutSec: 240, stdin: false, supportsWrite: true, builtin: true },
};
const RENAME_WAIT = new Int32Array(new SharedArrayBuffer(4));

function apiOrigin(input) {
  const u = new URL(input);
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
  if ((u.protocol !== 'https:' && !(u.protocol === 'http:' && loopback))
      || u.username || u.password || u.pathname !== '/' || u.search || u.hash) {
    throw new Error('Chỉ dùng HTTPS hoặc HTTP loopback, không kèm đường dẫn và token.')
  }
  return u.origin
}

function nextEvent(run) {
  const next = new Map([['preflight', 'planning'], ['planning', 'reviewing'], ['reviewing', 'succeeded']]);
  if (!next.has(run.phase)) return null
  return run.stop ? 'cancelled' : next.get(run.phase)
}

function renameWithRetry(tmp, target, renameFn = renameSync) {
  for (let attempt = 0; ; attempt++) {
    try {
      renameFn(tmp, target);
      return
    } catch (error) {
      if (!['EPERM', 'EACCES', 'EBUSY'].includes(error?.code) || attempt >= 4) throw error
      Atomics.wait(RENAME_WAIT, 0, 0, 15 * (attempt + 1));
    }
  }
}

function readState(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return null
  }
}

function writeRawAtomic(path, data) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = path + '.' + randomUUID() + '.tmp';
  const fd = openSync(tmp, 'wx', 0o600);
  try {
    try {
      writeFileSync(fd, data);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameWithRetry(tmp, path);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error
  }
}

function writeState(path, value) {
  writeRawAtomic(path, JSON.stringify(value));
}

function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex')
}

function codedError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err
}

// Serialize stale-lock recovery too: two simultaneous restarts must not unlink the winner.
function lockRunner(dir, name = 'runner.lock') {
  const path = join(dir, name);
  const busy = () => new Error('Workspace Agent đã chạy. Dừng bằng Ctrl+C trước khi ghép lại.');
  const acquire = () => writeFileSync(path, String(process.pid), { flag: 'wx', mode: 0o600 });
  try {
    acquire();
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    const pid = Number(readFileSync(path, 'utf8'));
    if (Number.isInteger(pid) && pid > 0) {
      try {
        process.kill(pid, 0);
        throw busy()
      } catch (probe) {
        if (probe.code !== 'ESRCH') throw busy()
      }
    } else if (Date.now() - statSync(path).mtimeMs < 30000) {
      throw busy()
    }
    const release = lockRunner(dir, name + '.recovery');
    try {
      if (Number(readFileSync(path, 'utf8')) !== pid) throw busy()
      unlinkSync(path);
      acquire();
    } finally {
      release();
    }
  }
  let held = true;
  return () => {
    if (!held) return
    held = false;
    if (existsSync(path) && readFileSync(path, 'utf8') === String(process.pid)) unlinkSync(path);
  }
}

function localPath(dir, kind, id) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9-]{1,100}$/.test(id)) throw new Error('ID không hợp lệ.')
  return join(dir, kind + '-' + id + '.json')
}

function openJournal(dir) {
  const path = id => localPath(dir, 'run', id);
  const stopPath = id => localPath(dir, 'stop', id);
  function claim(id) {
    const saved = readState(path(id));
    if (saved) return saved.claimId
    const claimId = randomUUID();
    writeState(path(id), { claimId, seq: 0, pending: null });
    return claimId
  }
  function get(id) {
    return readState(path(id))
  }
  function save(id, data) {
    writeState(path(id), data);
  }
  function pending(run, phase) {
    const claimId = claim(run.id);
    const seq = run.seq + 1;
    const saved = readState(path(run.id));
    if (saved.seq > seq || (saved.seq === seq && !saved.pending)) throw new Error('Run chưa đồng bộ.')
    if (run.stop || existsSync(stopPath(run.id))) phase = 'cancelled';
    else if (phase !== 'failed' && saved.seq === seq) phase = saved.pending;
    writeState(path(run.id), { ...saved, claimId, seq, pending: phase });
    return { seq, phase, claimId }
  }
  function ack(id, seq) {
    const saved = readState(path(id));
    if (saved?.seq !== seq) throw new Error('Phản hồi không khớp.')
    writeState(path(id), { ...saved, pending: null });
    if (saved.pending === 'cancelled') rmSync(stopPath(id), { force: true });
  }
  return {
    claim, get, save, pending, ack,
    isStopped: id => existsSync(stopPath(id)),
    stop: id => writeState(stopPath(id), true),
    clearStop: id => rmSync(stopPath(id), { force: true }),
  }
}

function gitEnv() {
  const env = {
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_NO_LAZY_FETCH: '1',
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'core.autocrlf',
    GIT_CONFIG_VALUE_0: 'false',
  };
  for (const name of ['PATH', 'SystemRoot', 'WINDIR', 'HOME', 'USERPROFILE', 'PATHEXT']) {
    if (process.env[name]) env[name] = process.env[name];
  }
  return env
}

function runGit(args, opts = {}) {
  return execFileSync('git', args, {
    env: gitEnv(),
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: opts.timeout ?? 15000,
    maxBuffer: opts.maxBuffer ?? 16 * 1024 * 1024,
    ...(opts.cwd ? { cwd: opts.cwd } : {}),
  })
}

function listCommitTreeEntries(workingDir, commit) {
  const buf = runGit(['--no-optional-locks', '-C', workingDir, 'ls-tree', '-r', '-z', commit]);
  const files = new Set();
  const submodules = new Map();
  for (const record of buf.toString('utf8').split('\0')) {
    if (!record) continue
    const tabIdx = record.indexOf('\t');
    if (tabIdx <= 0) continue
    const meta = record.slice(0, tabIdx);
    const relPath = record.slice(tabIdx + 1);
    if (!relPath) continue
    const parts = meta.split(' ');
    const mode = parts[0];
    const type = parts[1];
    const sha = parts[2] || '';
    if (mode === '160000' || type === 'commit') {
      submodules.set(relPath, sha);
    } else {
      files.add(relPath);
    }
  }
  return { files, submodules }
}

function validateSubmoduleRelPath(relPath) {
  if (typeof relPath !== 'string' || !relPath || relPath.length > 260) {
    throw codedError('INVALID_PATH', 'Đường dẫn submodule không hợp lệ.')
  }
  if (relPath.startsWith('/') || relPath.includes('\\') || relPath.includes(':') || /[\x00-\x1f]/.test(relPath)) {
    throw codedError('INVALID_PATH', 'Đường dẫn submodule chứa ký tự không hợp lệ.')
  }
  for (const part of relPath.split('/')) {
    if (!part || part === '.' || part === '..' || RESERVED_WIN_NAMES.test(part) || EXCLUDED_DIRS.has(part)) {
      throw codedError('INVALID_PATH', 'Đường dẫn submodule vi phạm quy tắc an toàn Windows/POSIX.')
    }
  }
  return relPath
}

function assertNoSymlinkAncestors(destRoot, relPath) {
  const parts = relPath.split('/');
  let cur = destRoot;
  for (let i = 0; i < parts.length; i++) {
    cur = join(cur, parts[i]);
    if (!existsSync(cur)) break
    if (lstatSync(cur).isSymbolicLink()) {
      throw codedError('UNSAFE_LINK', 'Phát hiện symlink/junction trên đường dẫn submodule: ' + relPath)
    }
  }
}

function hydrateLocalSubmodules(sourceRoot, commit, destDir, depth = 0) {
  if (depth >= 4) return
  const { submodules } = listCommitTreeEntries(sourceRoot, commit);
  if (submodules.size === 0) return

  let sourceGitDir = '';
  try {
    const rawGitDir = runGit(['--no-optional-locks', '-C', sourceRoot, 'rev-parse', '--git-dir'], { maxBuffer: 4096 }).toString('utf8').trim();
    sourceGitDir = resolve(sourceRoot, rawGitDir);
  } catch {
    sourceGitDir = '';
  }

  for (const [subRelPath, subCommit] of submodules) {
    validateSubmoduleRelPath(subRelPath);
    assertNoSymlinkAncestors(destDir, subRelPath);
    const segs = subRelPath.split('/');
    const srcCheckout = join(sourceRoot, ...segs);
    const hasSrcCheckout = existsSync(join(srcCheckout, '.git'));
    const modCandidate = sourceGitDir ? join(sourceGitDir, 'modules', ...segs) : '';
    const hasModDir = Boolean(modCandidate && existsSync(join(modCandidate, 'HEAD')));
    const localSource = hasSrcCheckout ? srcCheckout : (hasModDir ? modCandidate : '');
    if (!localSource) continue
    try {
      runGit(['--no-optional-locks', '-C', localSource, 'cat-file', '-e', subCommit + '^{commit}'], { maxBuffer: 256 });
    } catch {
      continue
    }
    const destSubDir = join(destDir, ...segs);
    rmSync(destSubDir, { recursive: true, force: true });
    mkdirSync(dirname(destSubDir), { recursive: true, mode: 0o700 });
    runGit(['clone', '--local', '--no-hardlinks', '--no-checkout', localSource, destSubDir]);
    const noHooks = join(destSubDir, '.git', 'no-hooks');
    mkdirSync(noHooks, { recursive: true, mode: 0o700 });
    runGit(['-C', destSubDir, 'config', 'core.hooksPath', noHooks]);
    runGit(['-C', destSubDir, 'config', 'core.autocrlf', 'false']);
    try { runGit(['-C', destSubDir, 'remote', 'remove', 'origin']); } catch { /* origin may not exist */ }
    runGit(['-C', destSubDir, 'checkout', '--force', '--detach', subCommit]);
    hydrateLocalSubmodules(hasSrcCheckout ? srcCheckout : localSource, subCommit, destSubDir, depth + 1);
  }
}

function inspectRepoState(root) {
  if (realpathSync(root) !== root || !existsSync(join(root, '.git'))) {
    throw codedError('BAD_REPO', 'Hãy chọn thư mục gốc repo Git.')
  }
  const gitDirRaw = runGit(['--no-optional-locks', '-C', root, 'rev-parse', '--git-dir'], { maxBuffer: 4096 }).toString('utf8').trim();
  const gitDir = resolve(root, gitDirRaw);
  for (const marker of ['MERGE_HEAD', 'rebase-merge', 'rebase-apply', 'CHERRY_PICK_HEAD', 'BISECT_LOG']) {
    if (existsSync(join(gitDir, marker))) {
      throw codedError('REPO_BUSY', 'Repo đang trong quá trình merge/rebase/bisect.')
    }
  }
  const commit = runGit(['--no-optional-locks', '-C', root, 'rev-parse', '--verify', 'HEAD^{commit}'], { maxBuffer: 256 }).toString('utf8').trim();
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit)) {
    throw codedError('NO_COMMIT', 'Cần repo Git đã có commit.')
  }
  let isSubmodule = false;
  try {
    const superRoot = runGit(['--no-optional-locks', '-C', root, 'rev-parse', '--show-superproject-working-tree'], { maxBuffer: 4096 }).toString('utf8').trim();
    isSubmodule = Boolean(superRoot);
  } catch {
    isSubmodule = false;
  }
  if (!isSubmodule) {
    try {
      const normalizedGitDir = gitDir.replace(/\\/g, '/').toLowerCase();
      if (lstatSync(join(root, '.git')).isFile() && normalizedGitDir.includes('/modules/')) {
        isSubmodule = true;
      }
    } catch {
      isSubmodule = false;
    }
  }
  const { submodules } = listCommitTreeEntries(root, commit);
  const submoduleCount = submodules.size;
  const hasSubmodules = submoduleCount > 0 || existsSync(join(root, '.gitmodules'));
  const statusOut = runGit(['--no-optional-locks', '-C', root, 'status', '--porcelain=v1', '-uall']).toString('utf8');
  const dirtyCount = statusOut.split(/\r?\n/).filter(line => line.length > 0).length;
  let branch = 'HEAD (detached)';
  try {
    const sym = runGit(['--no-optional-locks', '-C', root, 'symbolic-ref', '--short', 'HEAD'], { maxBuffer: 256 }).toString('utf8').trim();
    if (sym) branch = sym.slice(0, 80);
  } catch {
    branch = 'HEAD (detached)';
  }
  return { commit, dirtyCount, branch, isSubmodule, hasSubmodules, submoduleCount }
}

function normalizeWorkspaceMode(mode) {
  return VALID_WORKSPACE_MODES.has(mode) ? mode : 'isolated-clone'
}

function createGitWorktree(root, commit, destDir, branchName, { hydrateSubmodules = true } = {}) {
  runGit(['--no-optional-locks', '-C', root, 'cat-file', '-e', commit + '^{commit}'], { maxBuffer: 256 });
  if (existsSync(destDir)) {
    try {
      runGit(['-C', root, 'worktree', 'remove', '--force', '--force', destDir]);
    } catch {
      rmSync(destDir, { recursive: true, force: true, maxRetries: 5 });
    }
  }
  try { runGit(['-C', root, 'worktree', 'prune']); } catch { /* ignore prune warning */ }
  mkdirSync(dirname(destDir), { recursive: true, mode: 0o700 });
  const safeBase = String(branchName || 'faro/run').replace(/[^a-zA-Z0-9/_-]/g, '-');
  let finalBranch = safeBase.startsWith('faro/') ? safeBase : 'faro/' + safeBase;
  try {
    runGit(['-C', root, 'worktree', 'add', '-b', finalBranch, destDir, commit]);
  } catch {
    finalBranch = finalBranch + '-' + randomBytes(2).toString('hex');
    runGit(['-C', root, 'worktree', 'add', '-b', finalBranch, destDir, commit]);
  }
  if (hydrateSubmodules !== false) {
    hydrateLocalSubmodules(root, commit, destDir);
  }
  return { workDir: destDir, branch: finalBranch }
}

function removeGitWorktree(root, workDir, branchName, { deleteBranch = false } = {}) {
  if (workDir && existsSync(root)) {
    try {
      runGit(['-C', root, 'worktree', 'remove', '--force', '--force', workDir]);
    } catch {
      rmSync(workDir, { recursive: true, force: true, maxRetries: 5 });
    }
    try { runGit(['-C', root, 'worktree', 'prune']); } catch { /* ignore prune warning */ }
  } else if (workDir && existsSync(workDir)) {
    rmSync(workDir, { recursive: true, force: true, maxRetries: 5 });
  }
  if (deleteBranch && typeof branchName === 'string' && branchName.startsWith('faro/') && existsSync(root)) {
    try { runGit(['-C', root, 'branch', '-D', branchName]); } catch { /* branch may already be deleted */ }
  }
}

function listLocalWorktrees(dir) {
  const runsRoot = join(dir, 'runs');
  if (!existsSync(runsRoot)) return []
  const out = [];
  for (const rId of readdirSync(runsRoot)) {
    const meta = readState(join(runsRoot, rId, 'worktree-meta.json'));
    if (!meta || !meta.workDir || !meta.branch) continue
    out.push({
      runId: rId,
      alias: meta.alias || rId.slice(0, 8),
      root: meta.root || '',
      workDir: meta.workDir,
      branch: meta.branch,
      exists: existsSync(meta.workDir),
      createdAt: meta.createdAt || 0,
    });
  }
  return out.sort((a, b) => b.createdAt - a.createdAt)
}

function head(root) {
  return inspectRepoState(root).commit
}

function validateWorkspaceRelPath(relPath) {
  if (typeof relPath !== 'string' || !relPath || relPath.length > 260) {
    throw codedError('INVALID_PATH', 'Đường dẫn tương đối không hợp lệ.')
  }
  if (relPath.startsWith('/') || relPath.includes('\\') || relPath.includes(':') || /[\x00-\x1f]/.test(relPath)) {
    throw codedError('INVALID_PATH', 'Đường dẫn chứa ký tự không hợp lệ.')
  }
  const parts = relPath.split('/');
  for (const part of parts) {
    if (!part || part === '.' || part === '..' || RESERVED_WIN_NAMES.test(part)) {
      throw codedError('INVALID_PATH', 'Đường dẫn vi phạm quy tắc an toàn Windows/POSIX.')
    }
    if (EXCLUDED_DIRS.has(part)) {
      throw codedError('EXCLUDED_PATH', 'Không lưu thư mục hệ thống hoặc dependency trong checkpoint.')
    }
  }
  const base = parts[parts.length - 1];
  if (SECRET_FILE_RE.test(base)) {
    throw codedError('SECRET_PATH', 'Từ chối lưu tệp bí mật trong checkpoint.')
  }
  return relPath
}

function createIsolatedClone(root, commit, destDir, { hydrateSubmodules = true } = {}) {
  runGit(['--no-optional-locks', '-C', root, 'cat-file', '-e', commit + '^{commit}'], { maxBuffer: 256 });
  rmSync(destDir, { recursive: true, force: true });
  mkdirSync(dirname(destDir), { recursive: true, mode: 0o700 });
  runGit(['clone', '--local', '--no-hardlinks', '--no-checkout', root, destDir]);
  const emptyHooks = join(destDir, '.git', 'no-hooks');
  mkdirSync(emptyHooks, { recursive: true, mode: 0o700 });
  runGit(['-C', destDir, 'config', 'core.hooksPath', emptyHooks]);
  runGit(['-C', destDir, 'config', 'core.autocrlf', 'false']);
  try { runGit(['-C', destDir, 'remote', 'remove', 'origin']); } catch { /* origin may not exist */ }
  runGit(['-C', destDir, 'checkout', '--force', '--detach', commit]);
  if (hydrateSubmodules !== false) {
    hydrateLocalSubmodules(root, commit, destDir);
  }
}

function readCommitFile(workingDir, commit, rel) {
  try {
    return runGit(['--no-optional-locks', '-C', workingDir, 'show', commit + ':' + rel])
  } catch {
    return null
  }
}

function walkWorkingFiles(rootDir, prefix = '', out = [], submoduleSet = new Set()) {
  for (const name of readdirSync(rootDir)) {
    if (EXCLUDED_DIRS.has(name)) continue
    const full = join(rootDir, name);
    const rel = prefix ? prefix + '/' + name : name;
    const st = lstatSync(full);
    if (st.isSymbolicLink()) throw codedError('UNSAFE_LINK', 'Phát hiện symlink/junction không được phép: ' + rel)
    if (st.isDirectory()) {
      if (submoduleSet.has(rel) || (prefix !== '' && existsSync(join(full, '.git')))) continue
      walkWorkingFiles(full, rel, out, submoduleSet);
    } else if (st.isFile()) {
      out.push(rel);
    } else {
      throw codedError('UNSUPPORTED_FILE', 'Loại tệp không được hỗ trợ: ' + rel)
    }
  }
  return out
}

function countLineDelta(prevBuf, nextBuf) {
  if (!prevBuf) return { additions: nextBuf.toString('utf8').split(/\r?\n/).length, deletions: 0 }
  if (!nextBuf) return { additions: 0, deletions: prevBuf.toString('utf8').split(/\r?\n/).length }
  const prevLines = prevBuf.toString('utf8').split(/\r?\n/);
  const nextLines = nextBuf.toString('utf8').split(/\r?\n/);
  let prefix = 0;
  while (prefix < prevLines.length && prefix < nextLines.length && prevLines[prefix] === nextLines[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < prevLines.length - prefix &&
    suffix < nextLines.length - prefix &&
    prevLines[prevLines.length - 1 - suffix] === nextLines[nextLines.length - 1 - suffix]
  ) suffix++;
  return {
    additions: nextLines.length - prefix - suffix,
    deletions: prevLines.length - prefix - suffix,
  }
}

function isAreaAllowed(rel, allowedAreas) {
  if (!allowedAreas || allowedAreas.length === 0) return true
  return allowedAreas.some(area => rel === area || rel.startsWith(area.replace(/\/+$/, '') + '/'))
}

function listDirectChangedPaths(workingDir) {
  const out = runGit(['--no-optional-locks', '-C', workingDir, 'status', '--porcelain=v1', '-uall', '-z']);
  const tokens = out.toString('utf8').split('\0');
  const paths = new Set();
  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i];
    if (entry.length < 4) continue
    const xy = entry.slice(0, 2);
    const filePath = entry.slice(3);
    if (filePath) paths.add(filePath);
    if (xy.includes('R') || xy.includes('C')) i++;
  }
  return Array.from(paths).sort()
}

function scanWorkingTree(
  workingDir,
  baseCommit,
  { allowedAreas = [], maxCheckpointBytes = MAX_CHECKPOINT_BYTES, directMode = false, preExistingPaths = [] } = {},
) {
  const { files: baseFiles, submodules } = listCommitTreeEntries(workingDir, baseCommit);
  const submoduleSet = new Set(submodules.keys());
  const preExistingSet = new Set(preExistingPaths || []);
  let allPaths;
  if (directMode) {
    allPaths = listDirectChangedPaths(workingDir);
  } else {
    for (const [subRelPath, expectedSubCommit] of submodules) {
      const subDir = join(workingDir, ...subRelPath.split('/'));
      if (!existsSync(join(subDir, '.git'))) continue
      const subHead = runGit(['--no-optional-locks', '-C', subDir, 'rev-parse', '--verify', 'HEAD^{commit}'], { maxBuffer: 256 }).toString('utf8').trim();
      const subStatus = runGit(['--no-optional-locks', '-C', subDir, 'status', '--porcelain=v1', '-uall']).toString('utf8').trim();
      if (subHead !== expectedSubCommit || subStatus.length > 0) {
        throw codedError(
          'SUBMODULE_MODIFIED',
          "Phát hiện thay đổi bên trong submodule '" + subRelPath + "'. Hãy đăng ký trực tiếp thư mục submodule này làm dự án nếu cần sửa code bên trong.",
        )
      }
    }
    const curFiles = new Set(walkWorkingFiles(workingDir, '', [], submoduleSet));
    allPaths = Array.from(new Set([...baseFiles, ...curFiles])).sort();
  }
  const entries = [];
  let additions = 0;
  let deletions = 0;
  let totalBytes = 0;

  for (const rel of allPaths) {
    const fullPath = join(workingDir, ...rel.split('/'));
    const isSubPath = submoduleSet.has(rel) || (existsSync(fullPath) && existsSync(join(fullPath, '.git')));
    if (isSubPath) {
      if (directMode && !preExistingSet.has(rel)) {
        throw codedError(
          'SUBMODULE_MODIFIED',
          "Phát hiện thay đổi bên trong submodule '" + rel + "'. Hãy đăng ký trực tiếp thư mục submodule này làm dự án nếu cần sửa code bên trong.",
        )
      }
      continue
    }
    const inBase = baseFiles.has(rel);
    const inCur = existsSync(fullPath);
    if (directMode) {
      if (inCur) {
        try {
          if (lstatSync(fullPath).isSymbolicLink() || !lstatSync(fullPath).isFile()) continue
        } catch {
          continue
        }
      }
      try {
        validateWorkspaceRelPath(rel);
      } catch {
        // Direct mode safely skips .env, secrets, node_modules, etc. instead of aborting.
        continue
      }
    }
    const skipScopeCheck = directMode && preExistingSet.has(rel);
    if (inBase && inCur) {
      const baseBuf = readCommitFile(workingDir, baseCommit, rel);
      const curBuf = readFileSync(fullPath);
      if (baseBuf && curBuf.equals(baseBuf)) continue
      if (!directMode) validateWorkspaceRelPath(rel);
      if (!skipScopeCheck && !isAreaAllowed(rel, allowedAreas)) throw codedError('OUT_OF_SCOPE', 'Sửa tệp ngoài phạm vi đã duyệt.')
      if (!isUtf8(curBuf) || curBuf.includes(0)) {
        if (directMode) continue
        throw codedError('UNSUPPORTED_BINARY', 'Tệp nhị phân không được hỗ trợ.')
      }
      const delta = countLineDelta(baseBuf, curBuf);
      additions += delta.additions;
      deletions += delta.deletions;
      totalBytes += curBuf.length;
      entries.push({ path: rel, op: 'modify', size: curBuf.length, sha256: sha256Hex(curBuf) });
    } else if (inCur && !inBase) {
      if (!directMode) {
        if (SECRET_FILE_RE.test(rel.split('/').pop())) {
          throw codedError('SECRET_PATH', 'Từ chối lưu tệp bí mật trong checkpoint.')
        }
        validateWorkspaceRelPath(rel);
      }
      if (!skipScopeCheck && !isAreaAllowed(rel, allowedAreas)) throw codedError('OUT_OF_SCOPE', 'Tạo tệp ngoài phạm vi đã duyệt.')
      const curBuf = readFileSync(fullPath);
      if (!isUtf8(curBuf) || curBuf.includes(0)) {
        if (directMode) continue
        throw codedError('UNSUPPORTED_BINARY', 'Tệp nhị phân không được hỗ trợ.')
      }
      const delta = countLineDelta(null, curBuf);
      additions += delta.additions;
      deletions += delta.deletions;
      totalBytes += curBuf.length;
      entries.push({ path: rel, op: 'add', size: curBuf.length, sha256: sha256Hex(curBuf) });
    } else if (inBase && !inCur) {
      if (!directMode) validateWorkspaceRelPath(rel);
      if (!skipScopeCheck && !isAreaAllowed(rel, allowedAreas)) throw codedError('OUT_OF_SCOPE', 'Xóa tệp ngoài phạm vi đã duyệt.')
      const baseBuf = readCommitFile(workingDir, baseCommit, rel);
      const delta = countLineDelta(baseBuf, null);
      deletions += delta.deletions;
      entries.push({ path: rel, op: 'delete', size: 0, sha256: '' });
    }
    if (totalBytes > maxCheckpointBytes) {
      throw codedError('QUOTA_EXCEEDED', 'Dung lượng thay đổi vượt giới hạn 10 MiB/mốc.')
    }
  }

  const canonical = entries.map(e => `${e.path}\0${e.op}\0${e.sha256}`).join('\n');
  const treeDigest = sha256Hex(baseCommit + '\n' + canonical);
  return { entries, changedFiles: entries.length, additions, deletions, totalBytes, treeDigest }
}

function snapshotOriginRepo(root) {
  const commit = runGit(['--no-optional-locks', '-C', root, 'rev-parse', '--verify', 'HEAD^{commit}'], { maxBuffer: 256 }).toString('utf8').trim();
  const statusOut = runGit(['--no-optional-locks', '-C', root, 'status', '--porcelain=v1', '-uall']).toString('utf8');
  return { commit, statusHash: sha256Hex(statusOut) }
}

function verifyOriginUntouched(root, snap) {
  const after = snapshotOriginRepo(root);
  if (after.commit !== snap.commit || after.statusHash !== snap.statusHash) {
    throw codedError('ORIGIN_MUTATED', 'Repo gốc đã bị thay đổi trong khi agent chạy.')
  }
}

function validSlug(s) {
  return typeof s === 'string' && s.length > 0 && s.length <= 64 && VALID_SLUG_RE.test(s)
}

function isFileSafe(p) {
  try {
    return existsSync(p) && statSync(p).isFile()
  } catch {
    return false
  }
}

function resolveExecutablePath(cmd) {
  if (typeof cmd !== 'string' || !cmd.trim()) return null
  const bin = cmd.trim();
  if (bin.includes('/') || bin.includes('\\')) return isFileSafe(bin) ? bin : null
  const pathVal = process.env.PATH || process.env.Path || '';
  const dirs = pathVal.split(delimiter).filter(Boolean);
  const exts = process.platform === 'win32'
    ? ['', '.exe', '.com', '.cmd', '.bat', '.mjs', '.js', '.ps1', ...((process.env.PATHEXT || '').split(';').filter(Boolean))]
    : [''];
  const seen = new Set();
  for (const d of dirs) {
    for (const ext of exts) {
      const candidate = join(d, bin + ext);
      if (seen.has(candidate)) continue
      seen.add(candidate);
      if (isFileSafe(candidate)) return candidate
    }
  }
  return null
}

function probeBinaryReady(cmd) {
  return Boolean(resolveExecutablePath(cmd))
}

function resolveSpawnCommand(cmd, args = [], opts = {}) {
  const platform = opts.platform || process.platform;
  const list = Array.isArray(args) ? args : [];
  if (platform !== 'win32') return { cmd, args: list }
  const found = opts.resolvedPath !== undefined ? opts.resolvedPath : resolveExecutablePath(cmd);
  if (!found) return { cmd, args: list }
  const lower = found.toLowerCase();
  if (lower.endsWith('.mjs') || lower.endsWith('.js') || lower.endsWith('.cjs')) {
    return { cmd: process.execPath, args: [found, ...list] }
  }
  if (lower.endsWith('.ps1')) {
    return { cmd: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-File', found, ...list] }
  }
  if (lower.endsWith('.cmd') || lower.endsWith('.bat')) {
    try {
      const snippet = readFileSync(found).subarray(0, 4096).toString('utf8');
      // Match common npm .cmd shim patterns: "%dp0%\node_modules\pkg\bin.js" or "%~dp0\...\cli.mjs"
      const re = /["']?%~?dp0%\\([^"'\r\n]+?\.(?:mjs|cjs|js))["']?/gi;
      let match;
      while ((match = re.exec(snippet)) !== null) {
        const rel = match[1].replace(/\\/g, '/');
        const target = resolve(dirname(found), rel);
        if (isFileSafe(target)) {
          return { cmd: process.execPath, args: [target, ...list] }
        }
      }
    } catch {
      /* fall back to cmd.exe wrapper below */
    }
    return {
      cmd: process.env.COMSPEC || 'cmd.exe',
      args: ['/d', '/s', '/c', found, ...list],
    }
  }
  return { cmd: found, args: list }
}

function providersPath(dir) {
  return join(dir, 'providers.json')
}

function presetsPath(dir) {
  return join(dir, 'presets.json')
}

function loadProviders(dir) {
  const custom = readState(providersPath(dir)) || {};
  const merged = {};
  for (const [id, def] of Object.entries(BUILTIN_PROVIDERS)) {
    merged[id] = { ...def };
  }
  for (const [id, cfg] of Object.entries(custom)) {
    if (!validSlug(id) || !cfg || typeof cfg !== 'object') continue
    merged[id] = { ...cfg, id, builtin: Boolean(BUILTIN_PROVIDERS[id]) };
  }
  return merged
}

function registerProvider(dir, cfg) {
  if (!cfg || !validSlug(cfg.id)) {
    throw codedError('INVALID_PROVIDER', 'Provider ID phải là kebab-case slug hợp lệ.')
  }
  const kind = cfg.kind || 'generic-cli';
  if (!VALID_PROVIDER_KINDS.has(kind)) {
    throw codedError('INVALID_PROVIDER', 'Kind provider không được hỗ trợ: ' + kind)
  }
  const cmd = String(cfg.cmd || '').trim();
  if (kind !== 'sim' && !cmd) {
    throw codedError('INVALID_PROVIDER', 'Thiếu đường dẫn hoặc lệnh CLI (--cmd).')
  }
  const normArgs = val => {
    if (val === undefined || val === null) return []
    if (!Array.isArray(val) || !val.every(x => typeof x === 'string')) {
      throw codedError('INVALID_PROVIDER', 'Tham số args phải là mảng JSON chuỗi.')
    }
    return val
  };
  const timeoutSec = Math.max(5, Math.min(900, Number(cfg.timeoutSec ?? 180) || 180));
  const entry = {
    id: cfg.id,
    kind,
    cmd,
    args: normArgs(cfg.args),
    readArgs: normArgs(cfg.readArgs),
    writeArgs: normArgs(cfg.writeArgs),
    timeoutSec,
    stdin: Boolean(cfg.stdin),
    supportsWrite: cfg.supportsWrite !== false,
  };
  const saved = readState(providersPath(dir)) || {};
  saved[cfg.id] = entry;
  writeState(providersPath(dir), saved);
  return entry
}

function removeProvider(dir, id) {
  if (!validSlug(id) || id === 'sim') {
    throw codedError('INVALID_PROVIDER', 'Không thể xóa provider sim mặc định.')
  }
  const saved = readState(providersPath(dir)) || {};
  if (!(id in saved)) return false
  delete saved[id];
  writeState(providersPath(dir), saved);
  return true
}

function loadPresets(dir) {
  const saved = readState(presetsPath(dir)) || {};
  const out = {};
  for (const [id, cfg] of Object.entries(saved)) {
    if (!validSlug(id) || !cfg || typeof cfg !== 'object') continue
    out[id] = { ...cfg, id };
  }
  return out
}

function registerPreset(dir, cfg) {
  if (!cfg || !validSlug(cfg.id)) {
    throw codedError('INVALID_PRESET', 'Preset ID phải là kebab-case slug hợp lệ.')
  }
  const cmd = String(cfg.cmd || '').trim();
  if (!cmd) throw codedError('INVALID_PRESET', 'Thiếu lệnh kiểm thử (--cmd).')
  if (!Array.isArray(cfg.args) || !cfg.args.every(x => typeof x === 'string')) {
    throw codedError('INVALID_PRESET', 'Tham số --args phải là mảng JSON chuỗi.')
  }
  const timeoutSec = Math.max(5, Math.min(600, Number(cfg.timeoutSec ?? 120) || 120));
  const entry = { id: cfg.id, cmd, args: cfg.args, timeoutSec };
  const saved = readState(presetsPath(dir)) || {};
  saved[cfg.id] = entry;
  writeState(presetsPath(dir), saved);
  return entry
}

function removePreset(dir, id) {
  if (!validSlug(id)) return false
  const saved = readState(presetsPath(dir)) || {};
  if (!(id in saved)) return false
  delete saved[id];
  writeState(presetsPath(dir), saved);
  return true
}

function probeMachineCapabilities(dir) {
  const allProviders = loadProviders(dir);
  const providers = Object.values(allProviders).slice(0, 32).map(p => ({
    id: p.id,
    kind: VALID_PROVIDER_KINDS.has(p.kind) ? p.kind : 'generic-cli',
    ready: p.kind === 'sim' ? true : probeBinaryReady(p.cmd),
    supportsWrite: p.supportsWrite !== false,
  }));
  const presetSet = new Set(['unit']);
  for (const id of Object.keys(loadPresets(dir))) {
    if (presetSet.size >= 16) break
    presetSet.add(id);
  }
  const writeEnabledBindings = [];
  if (existsSync(dir)) {
    for (const name of readdirSync(dir)) {
      if (!name.startsWith('binding-') || !name.endsWith('.json')) continue
      const bindingId = name.slice('binding-'.length, -'.json'.length);
      const data = readState(join(dir, name));
      if (data?.allowWrite === true && writeEnabledBindings.length < 64) {
        writeEnabledBindings.push(bindingId);
      }
    }
  }
  return {
    agentVersion: AGENT_VERSION,
    providers,
    presets: Array.from(presetSet),
    writeEnabledBindings,
  }
}

function sanitizeCliEnv(baseEnv = process.env) {
  const env = {};
  for (const key of SAFE_ENV_KEYS) {
    if (BLOCKED_ENV_RE.test(key)) continue
    if (typeof baseEnv[key] === 'string' && baseEnv[key].length > 0) {
      env[key] = baseEnv[key];
    }
  }
  env.GIT_CONFIG_NOSYSTEM = '1';
  env.GIT_TERMINAL_PROMPT = '0';
  env.GIT_NO_LAZY_FETCH = '1';
  env.GIT_CONFIG_COUNT = '1';
  env.GIT_CONFIG_KEY_0 = 'core.autocrlf';
  env.GIT_CONFIG_VALUE_0 = 'false';
  env.CI = '1';
  return env
}

function killProcessTree(child) {
  if (!child || child.exitCode !== null || !child.pid) return
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        stdio: 'ignore', windowsHide: true, timeout: 5000,
      });
    } else {
      process.kill(-child.pid, 'SIGKILL');
    }
  } catch {
    try { child.kill('SIGKILL'); } catch { /* process may have already exited */ }
  }
}

function unwrapCliOutputText(raw) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return ''
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      if (typeof parsed.result === 'string') return parsed.result.trim()
      if (typeof parsed.response === 'string') return parsed.response.trim()
      if (typeof parsed.output === 'string') return parsed.output.trim()
      if (typeof parsed.raw === 'string') return unwrapCliOutputText(parsed.raw)
      if (typeof parsed.summary === 'string' && parsed.verdict) {
        return `[${parsed.verdict}] ${parsed.summary}`
      }
      if (parsed.ok !== undefined && (parsed.stdout || parsed.stderr)) {
        const parts = [`exit=${parsed.code ?? (parsed.ok ? 0 : 1)} passed=${parsed.passed ?? 0}/${parsed.total ?? 0}`];
        if (parsed.stdout) parts.push(`STDOUT:\n${String(parsed.stdout).trim()}`);
        if (parsed.stderr) parts.push(`STDERR:\n${String(parsed.stderr).trim()}`);
        return parts.join('\n')
      }
    }
  } catch {
    /* keep raw text */
  }
  return text
}

function readArtifactExcerpt(rDir, fileName, maxChars = 4000) {
  if (!rDir || !fileName || typeof fileName !== 'string') return ''
  if (fileName.includes('/') || fileName.includes('\\') || fileName.includes('..')) return ''
  try {
    const full = join(rDir, 'artifacts', fileName);
    if (!existsSync(full)) return ''
    const data = readFileSync(full, 'utf8');
    const unwrapped = unwrapCliOutputText(data);
    if (unwrapped.length <= maxChars) return unwrapped
    return unwrapped.slice(0, maxChars) + '\n...(truncated)'
  } catch {
    return ''
  }
}

function collectGitDiffExcerpt(workingDir, baseCommit, { isAudit = false, maxChars = 10000 } = {}) {
  if (!workingDir || !existsSync(join(workingDir, '.git'))) return ''
  const sections = [];
  try {
    if (isAudit) {
      const logOut = runGit(['--no-optional-locks', '-C', workingDir, 'log', '-n', '5', '--oneline'], { maxBuffer: 8192 }).toString('utf8').trim();
      if (logOut) sections.push('### Recent Commits\n' + logOut);
      const statusOut = runGit(['--no-optional-locks', '-C', workingDir, 'status', '--short'], { maxBuffer: 16384 }).toString('utf8').trim();
      if (statusOut) sections.push('### Working Tree Status\n' + statusOut);
      const diffOut = runGit(['--no-optional-locks', '-C', workingDir, 'diff', '--no-color'], { maxBuffer: 256 * 1024 }).toString('utf8').trim();
      if (diffOut) sections.push('### Working Diff\n' + diffOut.slice(0, 8000));
    } else if (baseCommit) {
      const statOut = runGit(['--no-optional-locks', '-C', workingDir, 'diff', '--stat', baseCommit], { maxBuffer: 16384 }).toString('utf8').trim();
      if (statOut) sections.push('### Diff Stat\n' + statOut);
      const diffOut = runGit(['--no-optional-locks', '-C', workingDir, 'diff', '--no-color', baseCommit], { maxBuffer: 256 * 1024 }).toString('utf8').trim();
      if (diffOut) sections.push('### Unified Diff\n' + diffOut.slice(0, maxChars));
      const untrackedRaw = runGit(['--no-optional-locks', '-C', workingDir, 'ls-files', '--others', '--exclude-standard'], { maxBuffer: 16384 }).toString('utf8');
      const safeUntracked = untrackedRaw.split(/\r?\n/).filter(Boolean).filter(p => {
        try { validateWorkspaceRelPath(p); return true } catch { return false }
      }).slice(0, 30);
      if (safeUntracked.length) {
        const addedSnippets = [];
        let remaining = Math.max(0, maxChars - diffOut.length);
        for (const rel of safeUntracked) {
          addedSnippets.push(rel);
          if (remaining > 80) {
            try {
              const full = join(workingDir, ...rel.split('/'));
              const buf = readFileSync(full);
              if (buf.length > 0 && buf.length <= 64 * 1024 && isUtf8(buf) && !buf.includes(0)) {
                const body = buf.toString('utf8').trimEnd().slice(0, Math.min(remaining, 2000));
                if (body) {
                  addedSnippets.push('```text\n' + body + '\n```');
                  remaining -= body.length;
                }
              }
            } catch {
              /* skip unreadable untracked file */
            }
          }
        }
        sections.push('### Untracked Files\n' + addedSnippets.join('\n'));
      }
    }
  } catch {
    return ''
  }
  const combined = sections.join('\n\n');
  return combined.length > maxChars + 2000 ? combined.slice(0, maxChars + 2000) + '\n...(truncated)' : combined
}

const MAX_SKILL_CHARS = 3500;

const MAX_TOTAL_SKILLS_CHARS = 10000;

const MAX_SKILL_FILE_BYTES = 64 * 1024;

function stripYamlFrontmatter(md) {
  const text = String(md || '');
  if (!text.startsWith('---')) return text.trim()
  const match = text.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
  return (match ? text.slice(match[0].length) : text).trim()
}

function loadCachedSkillsIndex(dir) {
  if (!dir) return {}
  const idx = readState(join(dir, 'skills-cache', 'index.json'));
  if (!idx || typeof idx !== 'object' || Array.isArray(idx)) return {}
  const out = {};
  for (const [slug, hash] of Object.entries(idx)) {
    if (validSlug(slug) && typeof hash === 'string' && hash.length <= 128) {
      out[slug] = hash;
    }
  }
  return out
}

function syncLocalSkillsCache(dir, skills) {
  if (!Array.isArray(skills)) {
    throw codedError('INVALID_SKILLS', 'Danh sách skills phải là mảng.')
  }
  if (skills.length > 32) {
    throw codedError('INVALID_SKILLS', 'Tối đa 32 skill mỗi lần đồng bộ.')
  }
  const cacheRoot = join(dir, 'skills-cache');
  mkdirSync(cacheRoot, { recursive: true, mode: 0o700 });
  const index = loadCachedSkillsIndex(dir);
  const synced = [];
  for (const item of skills) {
    if (!item || typeof item !== 'object') continue
    const slug = typeof item.slug === 'string' ? item.slug.trim() : '';
    const content = typeof item.content === 'string' ? item.content : '';
    const expectedHash = typeof item.sha256 === 'string' ? item.sha256.trim().toLowerCase() : '';
    if (!validSlug(slug)) {
      throw codedError('INVALID_SKILL_SLUG', `Slug skill không hợp lệ: ${slug}`)
    }
    const buf = Buffer.from(content, 'utf8');
    if (buf.length === 0 || buf.length > MAX_SKILL_FILE_BYTES) {
      throw codedError('INVALID_SKILL_SIZE', `Dung lượng skill '${slug}' vượt giới hạn 64 KiB hoặc rỗng.`)
    }
    const actualHash = sha256Hex(buf);
    if (expectedHash && actualHash !== expectedHash) {
      throw codedError('SKILL_HASH_MISMATCH', `SHA-256 của skill '${slug}' không khớp manifest.`)
    }
    writeRawAtomic(join(cacheRoot, slug, 'SKILL.md'), buf);
    index[slug] = actualHash;
    synced.push(slug);
  }
  writeState(join(cacheRoot, 'index.json'), index);
  return { ok: true, synced, cachedSkills: index }
}

function resolveSkillContent(dir, workingDir, slug) {
  if (!validSlug(slug)) return null
  const candidates = [];
  if (workingDir) {
    candidates.push({ source: 'repo', path: join(workingDir, '.agents', 'skills', slug, 'SKILL.md') });
    candidates.push({ source: 'repo', path: join(workingDir, 'public', 'skills', slug, 'SKILL.md') });
  }
  if (dir) {
    candidates.push({ source: 'cache', path: join(dir, 'skills-cache', slug, 'SKILL.md') });
  }
  for (const c of candidates) {
    if (!isFileSafe(c.path)) continue
    try {
      const buf = readFileSync(c.path);
      if (buf.length === 0 || buf.length > MAX_SKILL_FILE_BYTES || !isUtf8(buf)) continue
      const body = stripYamlFrontmatter(buf.toString('utf8'));
      if (!body) continue
      const clipped = body.length > MAX_SKILL_CHARS
        ? body.slice(0, MAX_SKILL_CHARS) + '\n...(truncated)'
        : body;
      return { source: c.source, body: clipped }
    } catch {
      continue
    }
  }
  return null
}

function formatRunSpecContext(run) {
  const ctx = run?.context;
  if (!ctx || typeof ctx !== 'object') return ''
  const parts = [];
  if (ctx.task && typeof ctx.task === 'object') {
    const t = ctx.task;
    const lines = [`### Task: ${String(t.title || '').trim()}`];
    if (t.description) lines.push(String(t.description).trim());
    if (Array.isArray(t.subtasks) && t.subtasks.length > 0) {
      lines.push('Checklist:');
      for (const st of t.subtasks.slice(0, 30)) {
        const mark = st?.done ? '[x]' : '[ ]';
        lines.push(`- ${mark} ${String(st?.title || '').trim()}`);
      }
    }
    parts.push(lines.join('\n'));
  }
  if (ctx.note && typeof ctx.note === 'object') {
    const n = ctx.note;
    const excerpt = String(n.excerpt || '').trim().slice(0, 6000);
    parts.push(`### Note: ${String(n.title || '').trim() || '(Untitled)'}\n${excerpt}`);
  }
  return parts.join('\n\n')
}

function buildRolePrompt({ dir, roleMeta, step, run, state, manifest, workingDir, runDir: rDir }) {
  const isWriter = roleMeta?.effectiveAccess === 'workspace-write';
  const lines = [
    `# FARO Workspace Task`,
    `- Role: ${step.role} (${roleMeta?.agentId || 'agent'} v${roleMeta?.agentVersion || 1})`,
    `- Mode: ${isWriter ? 'write' : 'read'}`,
    `- Attempt: ${state.attempt}`,
    `- Workspace mode: ${manifest.workspaceMode || 'isolated-clone'}${state.worktreeBranch || state.branch ? ` (branch: ${state.worktreeBranch || state.branch})` : ''}`,
    `- Allowed areas: ${(roleMeta?.allowedAreas || []).join(', ') || '(none)'}`,
    `- Workflow: ${manifest.workflowId} v${manifest.workflowVersion}`,
  ];
  if (manifest.description) lines.push(`- Workflow summary: ${manifest.description}`);
  if (run?.goal) lines.push(`- Goal: ${run.goal}`);
  if (roleMeta?.promptSummary) {
    lines.push('', '## Role Instructions', roleMeta.promptSummary);
  }
  const specCtx = formatRunSpecContext(run);
  if (specCtx) {
    lines.push('', '## Linked Specification & Checklist', specCtx);
  }
  if (Array.isArray(roleMeta?.skills) && roleMeta.skills.length > 0) {
    const loadedSections = [];
    const uncachedSlugs = [];
    let usedChars = 0;
    for (const slug of roleMeta.skills) {
      const resolved = resolveSkillContent(dir, workingDir, slug);
      if (resolved && usedChars + resolved.body.length <= MAX_TOTAL_SKILLS_CHARS) {
        loadedSections.push(`### Skill: ${slug} (${resolved.source})\n${resolved.body}`);
        usedChars += resolved.body.length;
      } else {
        uncachedSlugs.push(slug);
      }
    }
    if (loadedSections.length > 0) {
      lines.push('', '## Loaded Skills', ...loadedSections);
    }
    if (uncachedSlugs.length > 0) {
      lines.push('', `## Skills (slugs only / uncached)`, uncachedSlugs.join(', '));
    }
  }
  lines.push('', `## Step Objective (${step.id})`);
  if (step.instruction) lines.push(step.instruction);
  else lines.push(`Execute workflow step '${step.id}' cleanly within the assigned role scope.`);

  if (!isWriter && step.out !== 'verdict') {
    if (state.ownerFeedback) {
      lines.push('', '## Owner Feedback (Request Changes)', state.ownerFeedback);
    }
  } else if (isWriter) {
    const planExcerpt = state.lastPlanFile ? readArtifactExcerpt(rDir, state.lastPlanFile, 6000) : '';
    if (planExcerpt) {
      lines.push('', '## Approved Plan', planExcerpt);
    }
    if ((state.attempt || 1) > 1) {
      const reworkParts = [];
      if (state.lastTestFailure) reworkParts.push(`### Last Test Failure\n${state.lastTestFailure.slice(0, 4000)}`);
      if (state.lastReviewFeedback) reworkParts.push(`### Last Reviewer Feedback\n${state.lastReviewFeedback.slice(0, 2500)}`);
      if (state.ownerFeedback) reworkParts.push(`### Owner Feedback\n${state.ownerFeedback.slice(0, 1000)}`);
      if (reworkParts.length) {
        lines.push('', '## Rework Diagnostics', ...reworkParts);
      }
    }
  } else if (step.out === 'verdict') {
    const planExcerpt = state.lastPlanFile ? readArtifactExcerpt(rDir, state.lastPlanFile, 4000) : '';
    if (planExcerpt) {
      lines.push('', '## Plan / Scope Context', planExcerpt);
    }
    const diffExcerpt = collectGitDiffExcerpt(workingDir, state.baseCommit, { isAudit: !state.c1Id });
    if (diffExcerpt) {
      lines.push('', '## Repository & Diff Context', diffExcerpt);
    }
    const testExcerpt = state.lastTestOutputFile ? readArtifactExcerpt(rDir, state.lastTestOutputFile, 2500) : '';
    if (testExcerpt) {
      lines.push('', '## Test Evidence', testExcerpt);
    }
    lines.push(
      '',
      'Respond strictly with JSON (no prose outside JSON or inside the last ```json fence):',
      '{"verdict":"pass"|"changes_requested","summary":"concise Vietnamese summary"}',
    );
  }
  return lines.join('\n')
}

function dirSizeBytes(target) {
  if (!existsSync(target)) return 0
  let total = 0;
  for (const name of readdirSync(target)) {
    const full = join(target, name);
    const st = lstatSync(full);
    if (st.isDirectory()) total += dirSizeBytes(full);
    else if (st.isFile()) total += st.size;
  }
  return total
}

function runDir(stateHome, runId) {
  if (!/^[a-zA-Z0-9-]{1,100}$/.test(runId)) throw new Error('Run ID không hợp lệ.')
  return join(stateHome, 'runs', runId)
}

function checkpointDir(stateHome, runId, cpId) {
  if (!/^[a-zA-Z0-9-]{1,100}$/.test(cpId)) throw new Error('Checkpoint ID không hợp lệ.')
  return join(runDir(stateHome, runId), 'checkpoints', cpId)
}

function reconcileOrphanCheckpoints(stateHome, runId) {
  const root = join(runDir(stateHome, runId), 'checkpoints');
  if (!existsSync(root)) return 0
  let removed = 0;
  for (const name of readdirSync(root)) {
    const full = join(root, name);
    if (name.startsWith('.tmp-')) {
      rmSync(full, { recursive: true, force: true });
      removed++;
      continue
    }
    const manifest = readState(join(full, 'manifest.json'));
    if (manifest?.status !== 'ready') {
      rmSync(full, { recursive: true, force: true });
      removed++;
    }
  }
  return removed
}

function captureCheckpoint(stateHome, runCtx, opts) {
  const { runId, workingDir, baseCommit } = runCtx;
  const {
    checkpointId = 'cp-' + randomUUID(),
    kind,
    label = '',
    stepId = kind.toLowerCase(),
    attempt = 1,
    allowedAreas = [],
    maxCheckpointBytes = MAX_CHECKPOINT_BYTES,
    maxProjectBytes = MAX_PROJECT_BYTES,
    sourceC1Id = null,
    testEvidence = null,
    reviewEvidence = null,
    directMode = false,
    preExistingPaths = [],
  } = opts;
  const scan1 = scanWorkingTree(workingDir, baseCommit, { allowedAreas, maxCheckpointBytes, directMode, preExistingPaths });
  const scan2 = scanWorkingTree(workingDir, baseCommit, { allowedAreas, maxCheckpointBytes, directMode, preExistingPaths });
  if (scan1.treeDigest !== scan2.treeDigest) {
    throw codedError('UNSTABLE_TREE', 'Thư mục làm việc đang thay đổi trong khi chụp mốc.')
  }
  const projectUsed = dirSizeBytes(join(stateHome, 'runs'));
  if (projectUsed + scan1.totalBytes > maxProjectBytes) {
    throw codedError('QUOTA_EXCEEDED', 'Kho checkpoint vượt hạn mức 1 GiB.')
  }

  const cpRoot = join(runDir(stateHome, runId), 'checkpoints');
  const tmpDir = join(cpRoot, '.tmp-' + randomUUID());
  const finalDir = checkpointDir(stateHome, runId, checkpointId);
  mkdirSync(tmpDir, { recursive: true, mode: 0o700 });
  try {
    let manifest;
    if (kind === 'C2') {
      const c1Manifest = readState(join(checkpointDir(stateHome, runId, sourceC1Id), 'manifest.json'));
      if (!c1Manifest || c1Manifest.status !== 'ready' || c1Manifest.treeDigest !== scan1.treeDigest) {
        throw codedError('TAMPERED_C1', 'Bản C1 đã bị thay đổi sau kiểm thử.')
      }
      manifest = {
        id: checkpointId, runId, kind, label, stepId, attempt, baseCommit,
        status: 'ready', pinned: false, availability: 'ready',
        sourceC1Id, testEvidence, reviewEvidence,
        changedFiles: scan1.changedFiles, additions: scan1.additions, deletions: scan1.deletions,
        entries: scan1.entries, treeDigest: scan1.treeDigest, createdAt: Date.now(),
      };
    } else {
      const changesDir = join(tmpDir, 'changes');
      mkdirSync(changesDir, { recursive: true, mode: 0o700 });
      for (const entry of scan1.entries) {
        if (entry.op === 'delete') continue
        const src = join(workingDir, ...entry.path.split('/'));
        const dst = join(changesDir, ...entry.path.split('/'));
        mkdirSync(dirname(dst), { recursive: true, mode: 0o700 });
        copyFileSync(src, dst);
        if (sha256Hex(readFileSync(dst)) !== entry.sha256) {
          throw codedError('VERIFY_FAILED', 'Nội dung sao chép không khớp SHA-256.')
        }
      }
      manifest = {
        id: checkpointId, runId, kind, label, stepId, attempt, baseCommit,
        status: 'ready', pinned: false, availability: 'ready',
        changedFiles: scan1.changedFiles, additions: scan1.additions, deletions: scan1.deletions,
        entries: scan1.entries, treeDigest: scan1.treeDigest, createdAt: Date.now(),
      };
    }
    writeRawAtomic(join(tmpDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
    renameWithRetry(tmpDir, finalDir);
    return {
      id: checkpointId, kind, label, stepId, attempt,
      changedFiles: manifest.changedFiles, additions: manifest.additions, deletions: manifest.deletions,
      testsPassed: testEvidence?.passed ?? null, testsTotal: testEvidence?.total ?? null,
      reviewVerdict: reviewEvidence?.verdict ?? null, digest: manifest.treeDigest,
    }
  } catch (error) {
    rmSync(tmpDir, { recursive: true, force: true });
    throw error
  }
}

function loadCheckpointManifest(stateHome, runId, checkpointId) {
  const manifest = readState(join(checkpointDir(stateHome, runId, checkpointId), 'manifest.json'));
  if (!manifest || manifest.status !== 'ready') {
    throw codedError('CHECKPOINT_MISSING', 'Không tìm thấy checkpoint hợp lệ.')
  }
  const sourceId = manifest.kind === 'C2' && manifest.sourceC1Id ? manifest.sourceC1Id : checkpointId;
  const changesDir = join(checkpointDir(stateHome, runId, sourceId), 'changes');
  return { manifest, changesDir }
}

function restoreCheckpointToWorkspace(stateHome, root, runId, checkpointId, destWorkingDir, { hydrateSubmodules = true } = {}) {
  const { manifest, changesDir } = loadCheckpointManifest(stateHome, runId, checkpointId);
  createIsolatedClone(root, manifest.baseCommit, destWorkingDir, { hydrateSubmodules });
  for (const entry of manifest.entries) {
    validateWorkspaceRelPath(entry.path);
    const dst = join(destWorkingDir, ...entry.path.split('/'));
    if (entry.op === 'delete') {
      rmSync(dst, { force: true });
    } else {
      const src = join(changesDir, ...entry.path.split('/'));
      const data = readFileSync(src);
      if (sha256Hex(data) !== entry.sha256) {
        throw codedError('TAMPERED_CHECKPOINT', 'Tệp checkpoint bị hỏng hoặc đã thay đổi.')
      }
      mkdirSync(dirname(dst), { recursive: true, mode: 0o700 });
      writeFileSync(dst, data);
    }
  }
  const verify = scanWorkingTree(destWorkingDir, manifest.baseCommit, { maxCheckpointBytes: MAX_CHECKPOINT_BYTES });
  if (verify.treeDigest !== manifest.treeDigest) {
    throw codedError('VERIFY_FAILED', 'Digest sau khôi phục không khớp manifest.')
  }
  return manifest
}

function exportVerifiedPatch(stateHome, root, runId, c2Id, actionId) {
  if (!/^[a-zA-Z0-9-]{1,100}$/.test(actionId)) throw codedError('INVALID_PATH', 'actionId không hợp lệ.')
  const { manifest } = loadCheckpointManifest(stateHome, runId, c2Id);
  const exportsDir = join(runDir(stateHome, runId), 'exports');
  const patchPath = join(exportsDir, actionId + '.patch');
  const scratchA = join(runDir(stateHome, runId), '.patch-gen-' + randomUUID());
  const scratchB = join(runDir(stateHome, runId), '.patch-verify-' + randomUUID());
  try {
    if (!existsSync(patchPath)) {
      try {
        restoreCheckpointToWorkspace(stateHome, root, runId, c2Id, scratchA, { hydrateSubmodules: false });
      } catch (err) {
        if (err.code === 'TAMPERED_CHECKPOINT' || err.code === 'CHECKPOINT_MISSING') {
          return { superseded: true, error: err.message }
        }
        throw err
      }
      runGit(['-C', scratchA, 'add', '-A']);
      const diffBuf = runGit(['-C', scratchA, 'diff', '--cached', '--no-color', manifest.baseCommit]);
      writeRawAtomic(patchPath, diffBuf);
    }
    createIsolatedClone(root, manifest.baseCommit, scratchB, { hydrateSubmodules: false });
    const patchBytes = statSync(patchPath).size;
    if (patchBytes > 0) {
      runGit(['-C', scratchB, 'apply', '--check', patchPath]);
      runGit(['-C', scratchB, 'apply', '--whitespace=nowarn', patchPath]);
    }
    const verify = scanWorkingTree(scratchB, manifest.baseCommit, { maxCheckpointBytes: MAX_CHECKPOINT_BYTES });
    if (verify.treeDigest !== manifest.treeDigest) {
      return { superseded: true, error: 'Patch không khớp C2.' }
    }
    return {
      superseded: false,
      patchPath,
      bytes: patchBytes,
      digest: manifest.treeDigest,
    }
  } finally {
    rmSync(scratchA, { recursive: true, force: true });
    rmSync(scratchB, { recursive: true, force: true });
  }
}

function cleanWorkspaceStorage(stateHome, opts = {}) {
  const retentionMs = (opts.retentionDays ?? 14) * 24 * 60 * 60 * 1000;
  const now = opts.now ?? Date.now();
  const protectedRuns = opts.protectedRunIds ?? new Set();
  const protectedCps = new Set(opts.protectedCheckpointIds ?? []);
  const runsRoot = join(stateHome, 'runs');
  if (!existsSync(runsRoot)) return []

  const removed = [];
  for (const rId of readdirSync(runsRoot)) {
    if (protectedRuns.has(rId)) continue
    const cpRoot = join(runsRoot, rId, 'checkpoints');
    if (!existsSync(cpRoot)) continue
    const manifests = [];
    for (const cpId of readdirSync(cpRoot)) {
      const m = readState(join(cpRoot, cpId, 'manifest.json'));
      if (m) manifests.push({ cpId, m });
    }
    // Keep any C1 referenced by a kept C2 or pinned checkpoint.
    const keepIds = new Set();
    for (const { cpId, m } of manifests) {
      const age = now - (m.createdAt ?? now);
      if (m.pinned || protectedCps.has(cpId) || age < retentionMs) {
        keepIds.add(cpId);
        if (m.sourceC1Id) keepIds.add(m.sourceC1Id);
      }
    }
    for (const { cpId } of manifests) {
      if (keepIds.has(cpId)) continue
      rmSync(join(cpRoot, cpId), { recursive: true, force: true });
      removed.push(cpId);
    }
  }
  return removed
}

function client(origin, token) {
  return async (path, body) => {
    const response = await fetch(origin + '/api/workspace/machine/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error', signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) {
      const error = new Error('Workspace HTTP ' + response.status);
      error.status = response.status;
      throw error
    }
    return response.json()
  }
}

// RFC 6455 client for small text notifications only. HTTP handles TLS and header parsing.
function connectSocket(url, token) {
  const endpoint = new URL(url);
  const origin = apiOrigin(endpoint.origin.replace(/^ws/, 'http'));
  const key = randomBytes(16).toString('base64');
  const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  const ws = new EventEmitter();
  let socket, ended = false, buffer = Buffer.alloc(0), fragments = null;
  const request$2 = (origin.startsWith('https:') ? request : request$1)(origin + endpoint.pathname + endpoint.search, {
    agent: false,
    headers: {
      Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': key,
      ...(token && { Authorization: 'Bearer ' + token }),
    },
  });
  const timeout = setTimeout(() => finish(), 12000);
  function send(opcode, data) {
    if (!socket || ended || data.length > 125) return
    const mask = randomBytes(4);
    const frame = Buffer.concat([Buffer.from([0x80 | opcode, 0x80 | data.length]), mask, data]);
    for (let i = 0; i < data.length; i++) frame[i + 6] ^= mask[i % 4];
    socket.write(frame);
  }
  function finish(code = 1006, reply) {
    if (ended) return
    clearTimeout(timeout);
    if (reply) send(8, reply);
    ended = true;
    if (socket && reply) {
      socket.end();
      socket.setTimeout(1000, () => socket.destroy());
    } else {
      socket?.destroy();
      request$2.destroy();
    }
    ws.emit('close', code);
  }
  function receive(chunk) {
    buffer = Buffer.concat([buffer, chunk]);
    while (!ended && buffer.length >= 2) {
      const fin = buffer[0] & 128;
      const opcode = buffer[0] & 15;
      let length = buffer[1], offset = 2;
      if ((buffer[0] & 112) || length >= 127 || (opcode >= 8 && (!fin || length > 125))) return finish(1002)
      if (length === 126) {
        if (buffer.length < 4) return
        length = buffer.readUInt16BE(2);
        if (length < 126) return finish(1002)
        offset = 4;
      }
      if (buffer.length < offset + length) return
      const data = buffer.subarray(offset, offset + length);
      buffer = buffer.subarray(offset + length);
      if (opcode === 8) {
        if (length === 1) return finish(1002)
        return finish(length ? data.readUInt16BE(0) : 1005, data)
      }
      if (opcode === 9) { send(10, data); continue }
      if (opcode === 10) continue
      if (opcode !== (fragments ? 0 : 1)) return finish(1002)
      if ((fragments?.length ?? 0) + length > 65535) return finish(1009)
      fragments = fragments ? Buffer.concat([fragments, data]) : data;
      if (!fin) continue
      if (!isUtf8(fragments)) return finish(1007)
      const text = fragments.toString();
      fragments = null;
      ws.emit('message', text);
    }
  }
  request$2.on('error', () => finish());
  request$2.on('response', response => {
    response.destroy();
    finish(response.statusCode === 401 || response.statusCode === 403 ? 4001 : 1006);
  });
  request$2.on('upgrade', (response, stream, head) => {
    const headers = response.headers;
    if (ended || response.statusCode !== 101 || headers.upgrade?.toLowerCase() !== 'websocket'
        || !/\bupgrade\b/i.test(headers.connection) || headers['sec-websocket-accept'] !== accept
        || headers['sec-websocket-extensions'] || headers['sec-websocket-protocol']) {
      stream.destroy();
      return finish(1002)
    }
    clearTimeout(timeout);
    socket = stream;
    stream.on('error', () => finish()).on('close', () => finish()).on('data', receive);
    ws.emit('open');
    if (head.length) receive(head);
  });
  ws.send = text => send(1, Buffer.from(text));
  ws.close = () => finish(1000, Buffer.from([3, 232]));
  request$2.end();
  return ws
}

function evictOldestInactiveStream() {
  if (liveRunStreams.size < MAX_LIVE_RUN_STREAMS) return
  for (const [k, s] of liveRunStreams) {
    if (!s.active) {
      if (s.cleanupTimer) clearTimeout(s.cleanupTimer);
      liveRunStreams.delete(k);
      return
    }
  }
  const firstKey = liveRunStreams.keys().next().value;
  if (firstKey) {
    const old = liveRunStreams.get(firstKey);
    if (old?.cleanupTimer) clearTimeout(old.cleanupTimer);
    liveRunStreams.delete(firstKey);
  }
}

function beginLiveStep(runId, meta = {}) {
  if (!runId || typeof runId !== 'string') return
  const existing = liveRunStreams.get(runId);
  if (existing?.cleanupTimer) clearTimeout(existing.cleanupTimer);
  if (!existing) evictOldestInactiveStream();
  liveRunStreams.set(runId, {
    runId,
    active: true,
    stepId: String(meta.stepId || 'step'),
    role: String(meta.role || 'system'),
    mode: String(meta.mode || 'read'),
    provider: String(meta.provider || ''),
    attempt: Number(meta.attempt) || 1,
    startedAt: Date.now(),
    seq: 0,
    totalBytes: 0,
    truncated: false,
    chunks: [],
    cleanupTimer: null,
  });
}

function appendLiveChunk(runId, stream, rawText) {
  const s = liveRunStreams.get(runId);
  if (!s) return
  const text = String(rawText || '');
  if (!text) return
  const normalized = text.length > 16384 ? text.slice(text.length - 16384) : text;
  const bytes = Buffer.byteLength(normalized, 'utf8');
  s.seq += 1;
  s.chunks.push({ seq: s.seq, ts: Date.now(), stream: stream === 'stderr' ? 'stderr' : (stream === 'system' ? 'system' : 'stdout'), text: normalized, bytes });
  s.totalBytes += bytes;
  while (s.chunks.length > MAX_LIVE_CHUNKS || s.totalBytes > MAX_LIVE_BYTES) {
    const dropped = s.chunks.shift();
    if (!dropped) break
    s.totalBytes -= dropped.bytes;
    s.truncated = true;
  }
}

function finishLiveStep(runId, summaryLine = '') {
  const s = liveRunStreams.get(runId);
  if (!s) return
  if (summaryLine) appendLiveChunk(runId, 'system', summaryLine);
  s.active = false;
  if (s.cleanupTimer) clearTimeout(s.cleanupTimer);
  s.cleanupTimer = setTimeout(() => {
    const cur = liveRunStreams.get(runId);
    if (cur && !cur.active && cur.cleanupTimer) {
      liveRunStreams.delete(runId);
    }
  }, 60_000);
  s.cleanupTimer.unref?.();
}

function readLiveRunStream(runId, afterSeq = 0) {
  if (typeof runId !== 'string' || !/^[a-zA-Z0-9-]{1,100}$/.test(runId)) {
    throw codedError('INVALID_PATH', 'runId không hợp lệ.')
  }
  const s = liveRunStreams.get(runId);
  if (!s) {
    return {
      runId,
      active: false,
      stepId: '',
      role: '',
      mode: '',
      provider: '',
      attempt: 1,
      startedAt: 0,
      nextSeq: 0,
      reset: false,
      truncated: false,
      chunks: [],
    }
  }
  const cursor = Math.max(0, Number(afterSeq) || 0);
  const oldestSeq = s.chunks.length ? s.chunks[0].seq : s.seq + 1;
  const reset = cursor > s.seq || (cursor > 0 && cursor < oldestSeq - 1);
  const effectiveCursor = reset ? 0 : cursor;
  const chunks = s.chunks
    .filter(c => c.seq > effectiveCursor)
    .map(({ seq, ts, stream, text }) => ({ seq, ts, stream, text }));
  return {
    runId,
    active: s.active,
    stepId: s.stepId,
    role: s.role,
    mode: s.mode,
    provider: s.provider,
    attempt: s.attempt,
    startedAt: s.startedAt,
    nextSeq: s.seq,
    reset,
    truncated: s.truncated,
    chunks,
  }
}

function buildUnifiedDiff(oldText, newText, relPath, contextLines = 3) {
  const safePath = String(relPath || 'file').replace(/\\/g, '/');
  const oldLines = oldText === null || oldText === undefined ? [] : String(oldText).split(/\r?\n/);
  const newLines = newText === null || newText === undefined ? [] : String(newText).split(/\r?\n/);
  const header = [
    `--- ${oldText === null || oldText === undefined ? '/dev/null' : 'a/' + safePath}`,
    `+++ ${newText === null || newText === undefined ? '/dev/null' : 'b/' + safePath}`,
  ];
  if (oldLines.length === newLines.length && oldLines.every((l, i) => l === newLines[i])) {
    return header.join('\n')
  }
  let prefix = 0;
  while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) suffix++;

  const midOld = oldLines.slice(prefix, oldLines.length - suffix);
  const midNew = newLines.slice(prefix, newLines.length - suffix);

  if (midOld.length * midNew.length > MAX_LCS_LINES * 400 || midOld.length > MAX_LCS_LINES || midNew.length > MAX_LCS_LINES) {
    const startOld = Math.max(1, prefix + 1);
    const startNew = Math.max(1, prefix + 1);
    const body = [
      `@@ -${startOld},${midOld.length} +${startNew},${midNew.length} @@ (compact diff)`,
      ...midOld.slice(0, 120).map(l => '-' + l),
      ...(midOld.length > 120 ? [`-... (${midOld.length - 120} more removed lines)`] : []),
      ...midNew.slice(0, 120).map(l => '+' + l),
      ...(midNew.length > 120 ? [`+... (${midNew.length - 120} more added lines)`] : []),
    ];
    return [...header, ...body].join('\n')
  }

  const m = midOld.length;
  const n = midNew.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (midOld[i] === midNew[j]) dp[i][j] = dp[i + 1][j + 1] + 1;
      else dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
    }
  }
  const ops = [];
  for (let k = Math.max(0, prefix - contextLines); k < prefix; k++) {
    ops.push({ type: ' ', oldNo: k + 1, newNo: k + 1, text: oldLines[k] });
  }
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (midOld[i] === midNew[j]) {
      ops.push({ type: ' ', oldNo: prefix + i + 1, newNo: prefix + j + 1, text: midOld[i] });
      i++; j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: '-', oldNo: prefix + i + 1, newNo: prefix + j + 1, text: midOld[i] });
      i++;
    } else {
      ops.push({ type: '+', oldNo: prefix + i + 1, newNo: prefix + j + 1, text: midNew[j] });
      j++;
    }
  }
  while (i < m) { ops.push({ type: '-', oldNo: prefix + i + 1, newNo: prefix + j + 1, text: midOld[i] }); i++; }
  while (j < n) { ops.push({ type: '+', oldNo: prefix + i + 1, newNo: prefix + j + 1, text: midNew[j] }); j++; }
  for (let k = 0; k < Math.min(contextLines, suffix); k++) {
    const oIdx = oldLines.length - suffix + k;
    const nIdx = newLines.length - suffix + k;
    ops.push({ type: ' ', oldNo: oIdx + 1, newNo: nIdx + 1, text: oldLines[oIdx] });
  }

  const hunks = [];
  let idx = 0;
  while (idx < ops.length) {
    if (ops[idx].type === ' ') { idx++; continue }
    const start = Math.max(0, idx - contextLines);
    let end = idx;
    while (end < ops.length) {
      if (ops[end].type !== ' ') { end++; continue }
      let nextChange = end;
      while (nextChange < ops.length && ops[nextChange].type === ' ') nextChange++;
      if (nextChange < ops.length && nextChange - end <= contextLines * 2) {
        end = nextChange;
      } else {
        end = Math.min(ops.length, end + contextLines);
        break
      }
    }
    const slice = ops.slice(start, end);
    const oldStart = slice.length ? slice[0].oldNo : 1;
    const newStart = slice.length ? slice[0].newNo : 1;
    const oldCount = slice.filter(x => x.type !== '+').length;
    const newCount = slice.filter(x => x.type !== '-').length;
    hunks.push([
      `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`,
      ...slice.map(x => x.type + x.text),
    ].join('\n'));
    idx = end;
  }
  return [...header, ...hunks].join('\n')
}

function readLocalRunDiff(dir, runId, { checkpointId } = {}) {
  if (typeof runId !== 'string' || !/^[a-zA-Z0-9-]{1,100}$/.test(runId)) {
    throw codedError('INVALID_PATH', 'runId không hợp lệ.')
  }
  const saved = openJournal(dir).get(runId)?.v2 || null;
  const targetCpId = checkpointId || saved?.c2Id || saved?.c1Id || null;
  if (!targetCpId) {
    return {
      runId,
      checkpointId: null,
      baseCommit: saved?.baseCommit || '',
      workspaceMode: saved?.workspaceMode || 'isolated-clone',
      stats: { changedFiles: 0, additions: 0, deletions: 0 },
      truncated: false,
      files: [],
    }
  }
  const { manifest, changesDir } = loadCheckpointManifest(dir, runId, targetCpId);
  const binding = saved?.bindingId ? readState(localPath(dir, 'binding', saved.bindingId)) : null;
  const root = binding?.root || saved?.root || '';
  const files = [];
  let totalBytes = 0;
  let truncated = false;

  for (const entry of (manifest.entries || [])) {
    if (files.length >= MAX_DIFF_FILES || totalBytes >= MAX_DIFF_TOTAL_BYTES) {
      truncated = true;
      break
    }
    try {
      validateWorkspaceRelPath(entry.path);
    } catch {
      continue
    }
    const oldBuf = entry.op === 'add' || !root
      ? null
      : readCommitFile(root, manifest.baseCommit, entry.path);
    const newBuf = entry.op === 'delete'
      ? null
      : (existsSync(join(changesDir, ...entry.path.split('/')))
        ? readFileSync(join(changesDir, ...entry.path.split('/')))
        : null);
    const oldText = oldBuf === null ? null : (isUtf8(oldBuf) && !oldBuf.includes(0) ? oldBuf.toString('utf8') : null);
    const newText = newBuf === null ? null : (isUtf8(newBuf) && !newBuf.includes(0) ? newBuf.toString('utf8') : null);
    const delta = countLineDelta(oldBuf, newBuf);
    let diffText = '';
    if ((oldBuf && (!isUtf8(oldBuf) || oldBuf.includes(0))) || (newBuf && (!isUtf8(newBuf) || newBuf.includes(0)))) {
      diffText = `Binary file (${entry.op})`;
    } else {
      diffText = buildUnifiedDiff(oldText, newText, entry.path);
    }
    const remain = MAX_DIFF_TOTAL_BYTES - totalBytes;
    if (Buffer.byteLength(diffText, 'utf8') > remain) {
      diffText = diffText.slice(0, Math.max(0, remain)) + '\n...(truncated)';
      truncated = true;
    }
    totalBytes += Buffer.byteLength(diffText, 'utf8');
    files.push({
      path: entry.path,
      op: entry.op,
      additions: delta.additions,
      deletions: delta.deletions,
      diff: diffText,
    });
  }
  return {
    runId,
    checkpointId: targetCpId,
    baseCommit: manifest.baseCommit,
    workspaceMode: saved?.workspaceMode || 'isolated-clone',
    stats: {
      changedFiles: manifest.changedFiles ?? files.length,
      additions: manifest.additions ?? files.reduce((a, f) => a + f.additions, 0),
      deletions: manifest.deletions ?? files.reduce((a, f) => a + f.deletions, 0),
    },
    truncated,
    files,
  }
}

function tryExtractVerdictObject(val) {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return null
  if (val.verdict === 'pass' || val.verdict === 'changes_requested') {
    return {
      verdict: val.verdict,
      summary: typeof val.summary === 'string' ? val.summary.slice(0, 200) : '',
    }
  }
  return null
}

function parseReviewVerdict(raw) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) throw codedError('SCHEMA_ERROR', 'Reviewer trả về kết quả rỗng.')
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = null;
  }
  if (parsed) {
    const direct = tryExtractVerdictObject(parsed);
    if (direct) return direct
    // Unwrap Claude/Gemini JSON envelope formats.
    const nested = typeof parsed.result === 'string'
      ? parsed.result
      : typeof parsed.response === 'string'
        ? parsed.response
        : typeof parsed.output === 'string'
          ? parsed.output
          : null;
    if (nested) return parseReviewVerdict(nested)
  }
  const fenceRe = /```(?:json)?\s*([\s\S]*?)```/gi;
  let match;
  let lastBlock = null;
  while ((match = fenceRe.exec(text)) !== null) {
    lastBlock = match[1].trim();
  }
  if (lastBlock) {
    try {
      const obj = tryExtractVerdictObject(JSON.parse(lastBlock));
      if (obj) return obj
    } catch {
      /* fall through to SCHEMA_ERROR */
    }
  }
  throw codedError('SCHEMA_ERROR', 'Kết quả review không đúng JSON schema {verdict: pass|changes_requested}.')
}

function expandTemplate(str, vars) {
  return String(str).replace(/\{\{(workingDir|mode|role|promptFile|outputFile|model)\}\}/g, (_, key) => vars[key] ?? '')
}

function spawnCliProcess({ cmd, args, cwd, env, stdinText, timeoutMs = 180_000, signal, onOutput }) {
  return new Promise((resolvePromise, rejectPromise) => {
    let settled = false;
    const done = (err, res) => {
      if (settled) return
      settled = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      if (err) rejectPromise(err);
      else resolvePromise(res);
    };
    const resolved = resolveSpawnCommand(cmd, args);
    const child = spawn(resolved.cmd, resolved.args, {
      cwd,
      env,
      shell: false,
      windowsHide: true,
      windowsVerbatimArguments: false,
      detached: process.platform !== 'win32',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const stdoutChunks = [];
    const stderrChunks = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let truncated = false;
    child.stdout.on('data', chunk => {
      if (onOutput) onOutput('stdout', chunk.toString('utf8'));
      if (stdoutBytes >= MAX_OUTPUT_BYTES) { truncated = true; return }
      const slice = chunk.subarray(0, MAX_OUTPUT_BYTES - stdoutBytes);
      stdoutChunks.push(slice);
      stdoutBytes += slice.length;
    });
    child.stderr.on('data', chunk => {
      if (onOutput) onOutput('stderr', chunk.toString('utf8'));
      if (stderrBytes >= MAX_OUTPUT_BYTES) { truncated = true; return }
      const slice = chunk.subarray(0, MAX_OUTPUT_BYTES - stderrBytes);
      stderrChunks.push(slice);
      stderrBytes += slice.length;
    });
    const onAbort = () => {
      killProcessTree(child);
      done(codedError('ABORTED', 'Tiến trình CLI đã bị dừng theo yêu cầu.'));
    };
    if (signal) {
      if (signal.aborted) return onAbort()
      signal.addEventListener('abort', onAbort, { once: true });
    }
    const timer = setTimeout(() => {
      killProcessTree(child);
      done(codedError('TIMEOUT', 'Tiến trình CLI vượt quá thời gian chờ.'));
    }, timeoutMs);
    child.on('error', err => done(codedError('SPAWN_ERROR', err.message || 'Không thể chạy lệnh CLI.')));
    child.on('close', code => {
      done(null, {
        code: code ?? -1,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
        truncated,
      });
    });
    if (stdinText !== undefined && stdinText !== null) {
      child.stdin.write(stdinText);
    }
    child.stdin.end();
  })
}

function runCodexStdio({ cmd, args, cwd, env, model, mode, promptText, timeoutMs, signal, onOutput }) {
  return new Promise((resolvePromise, rejectPromise) => {
    let settled = false;
    const finish = (err, val) => {
      if (settled) return
      settled = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      killProcessTree(child);
      if (err) rejectPromise(err);
      else resolvePromise(val);
    };
    const resolved = resolveSpawnCommand(cmd, args.length ? args : ['app-server']);
    const child = spawn(resolved.cmd, resolved.args, {
      cwd,
      env,
      shell: false,
      windowsHide: true,
      windowsVerbatimArguments: false,
      detached: process.platform !== 'win32',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let lineBuf = '';
    let stderrBuf = '';
    let threadId = null;
    let collected = '';
    const send = obj => {
      try {
        child.stdin.write(JSON.stringify(obj) + '\n');
      } catch { /* child closed */ }
    };
    const interruptAndFail = (code, msg) => {
      if (threadId) send({ method: 'turn/interrupt', params: { threadId } });
      finish(codedError(code, msg));
    };
    const onAbort = () => interruptAndFail('ABORTED', 'Codex CLI bị dừng theo yêu cầu.');
    if (signal) {
      if (signal.aborted) return onAbort()
      signal.addEventListener('abort', onAbort, { once: true });
    }
    const timer = setTimeout(() => interruptAndFail('TIMEOUT', 'Codex CLI vượt quá thời gian chờ.'), timeoutMs);

    child.stderr.on('data', chunk => {
      const txt = chunk.toString('utf8');
      if (onOutput) onOutput('stderr', txt);
      if (stderrBuf.length < MAX_OUTPUT_BYTES) stderrBuf += txt.slice(0, MAX_OUTPUT_BYTES - stderrBuf.length);
    });
    child.stdout.on('data', chunk => {
      lineBuf += chunk.toString('utf8');
      let nl;
      while ((nl = lineBuf.indexOf('\n')) !== -1) {
        const line = lineBuf.slice(0, nl).trim();
        lineBuf = lineBuf.slice(nl + 1);
        if (!line) continue
        let msg;
        try { msg = JSON.parse(line); } catch { continue }
        if (msg.id === 1) {
          if (msg.error) return finish(codedError('CLI_FAILED', msg.error.message || 'Codex initialize lỗi.'))
          send({ method: 'initialized', params: {} });
          const startParams = {
            cwd,
            ephemeral: true,
            sandbox: mode === 'write' ? 'workspace-write' : 'read-only',
            approvalPolicy: 'never',
          };
          if (model) startParams.model = model;
          send({ id: 2, method: 'thread/start', params: startParams });
        } else if (msg.id === 2) {
          if (msg.error) return finish(codedError('CLI_FAILED', msg.error.message || 'Codex thread/start lỗi.'))
          threadId = msg.result?.thread?.id || msg.result?.threadId || msg.result?.id;
          if (!threadId) return finish(codedError('CLI_FAILED', 'Codex không trả về threadId.'))
          send({
            id: 3,
            method: 'turn/start',
            params: { threadId, input: [{ type: 'text', text: promptText }] },
          });
        } else if (msg.id === 3 && msg.error) {
          return finish(codedError('CLI_FAILED', msg.error.message || 'Codex turn/start lỗi.'))
        } else if (msg.method === 'item/agentMessage/delta' || msg.method === 'turn/delta') {
          const delta = msg.params?.delta || msg.params?.text || '';
          if (typeof delta === 'string') {
            if (onOutput) onOutput('stdout', delta);
            if (collected.length < MAX_OUTPUT_BYTES) {
              collected += delta.slice(0, MAX_OUTPUT_BYTES - collected.length);
            }
          }
        } else if (msg.method === 'turn/completed') {
          if (msg.params?.error) return finish(codedError('CLI_FAILED', msg.params.error.message || 'Codex turn thất bại.'))
          const finalText = collected || msg.params?.output || msg.params?.lastMessage || '';
          return finish(null, { code: 0, raw: finalText, stdout: finalText, stderr: stderrBuf })
        }
      }
    });
    child.on('error', err => finish(codedError('SPAWN_ERROR', err.message || 'Không chạy được Codex CLI.')));
    child.on('close', code => {
      if (!settled) {
        if (code === 0 && collected) finish(null, { code: 0, raw: collected, stdout: collected, stderr: stderrBuf });
        else finish(codedError('CLI_FAILED', `Codex thoát với mã ${code}`));
      }
    });
    send({
      id: 1,
      method: 'initialize',
      params: { clientInfo: { name: 'faro-workspace-agent', version: AGENT_VERSION } },
    });
  })
}

async function runProviderStep({
  runDir: rDir,
  provider,
  workingDir,
  mode,
  role,
  stepId,
  attempt,
  model,
  promptText,
  signal,
  onOutput,
}) {
  if (!provider || provider.kind === 'sim') {
    return { code: 0, raw: JSON.stringify({ ok: true, simulated: true }), stdout: '', stderr: '' }
  }
  const safeStep = String(stepId || 'step').replace(/[^a-zA-Z0-9_-]/g, '');
  const safeAttempt = Number(attempt) || 1;
  const artifactsDir = join(rDir, 'artifacts');
  mkdirSync(artifactsDir, { recursive: true, mode: 0o700 });
  const promptFile = join(artifactsDir, `.prompt-${safeStep}-${safeAttempt}.md`);
  const outputFile = join(artifactsDir, `.out-${safeStep}-${safeAttempt}.txt`);
  writeRawAtomic(promptFile, promptText);
  rmSync(outputFile, { force: true });

  const env = sanitizeCliEnv();
  const timeoutMs = (provider.timeoutSec || 180) * 1000;
  let res;

  if (provider.kind === 'codex-stdio') {
    res = await runCodexStdio({
      cmd: provider.cmd,
      args: provider.args || [],
      cwd: workingDir,
      env,
      model,
      mode,
      promptText,
      timeoutMs,
      signal,
      onOutput,
    });
  } else if (provider.kind === 'claude-cli') {
    const args = [
      '-p', promptText,
      '--output-format', 'json',
      '--permission-mode', mode === 'write' ? 'acceptEdits' : 'plan',
      ...(model ? ['--model', model] : []),
      ...(provider.args || []),
    ];
    res = await spawnCliProcess({ cmd: provider.cmd, args, cwd: workingDir, env, timeoutMs, signal, onOutput });
    res.raw = res.stdout;
  } else if (provider.kind === 'gemini-cli') {
    const args = [
      '-p', promptText,
      '--output-format', 'json',
      ...(model ? ['-m', model] : []),
      ...(provider.args || []),
    ];
    res = await spawnCliProcess({ cmd: provider.cmd, args, cwd: workingDir, env, timeoutMs, signal, onOutput });
    res.raw = res.stdout;
  } else if (provider.kind === 'generic-cli') {
    const templateArgs = mode === 'write' && provider.writeArgs?.length
      ? provider.writeArgs
      : mode === 'read' && provider.readArgs?.length
        ? provider.readArgs
        : (provider.args || []);
    const vars = { workingDir, mode, role: role || '', promptFile, outputFile, model: model || '' };
    const args = templateArgs.map(a => expandTemplate(a, vars));
    const stdinText = provider.stdin
      ? JSON.stringify({ workingDir, mode, role, promptFile, outputFile, model: model || '', prompt: promptText })
      : null;
    res = await spawnCliProcess({ cmd: provider.cmd, args, cwd: workingDir, env, stdinText, timeoutMs, signal, onOutput });
    res.raw = existsSync(outputFile) && statSync(outputFile).size > 0
      ? readFileSync(outputFile, 'utf8')
      : res.stdout;
  } else {
    throw codedError('INVALID_PROVIDER', 'Loại provider không được hỗ trợ.')
  }

  writeRawAtomic(join(artifactsDir, `${safeStep}-${safeAttempt}.json`), JSON.stringify({
    provider: provider.id,
    kind: provider.kind,
    mode,
    role,
    stepId: safeStep,
    attempt: safeAttempt,
    exitCode: res.code,
    raw: (res.raw || '').slice(0, MAX_OUTPUT_BYTES),
    stderr: (res.stderr || '').slice(0, 64 * 1024),
    finishedAt: Date.now(),
  }));

  if (res.code !== 0) {
    throw codedError('CLI_FAILED', `CLI '${provider.id}' thất bại (exit ${res.code}).`)
  }
  return res
}

async function runTestPreset({ preset, workingDir, signal, onOutput }) {
  if (!preset || !preset.cmd) {
    throw codedError('PRESET_MISSING', 'Thiếu cấu hình test preset cục bộ.')
  }
  const res = await spawnCliProcess({
    cmd: preset.cmd,
    args: preset.args || [],
    cwd: workingDir,
    env: sanitizeCliEnv(),
    timeoutMs: (preset.timeoutSec || 120) * 1000,
    signal,
    onOutput,
  });
  return {
    ok: res.code === 0,
    passed: res.code === 0 ? 1 : 0,
    total: 1,
    code: res.code,
    stdout: res.stdout,
    stderr: res.stderr,
  }
}

const OUTBOX_FILE = 'outbox.json';
const activeFlushes = new Map();

function outboxPath(dir) {
  return join(dir, OUTBOX_FILE)
}

function emptyOutbox() {
  return {
    items: [],
    capabilitiesDirty: false,
    lastSyncedAt: null,
    lastSyncError: null,
  }
}

function loadOutbox(dir) {
  const raw = readState(outboxPath(dir));
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return emptyOutbox()
  return {
    items: Array.isArray(raw.items) ? raw.items : [],
    capabilitiesDirty: Boolean(raw.capabilitiesDirty),
    lastSyncedAt: typeof raw.lastSyncedAt === 'number' ? raw.lastSyncedAt : null,
    lastSyncError: typeof raw.lastSyncError === 'string' ? raw.lastSyncError : null,
  }
}

function saveOutbox(dir, state) {
  writeState(outboxPath(dir), {
    items: Array.isArray(state.items) ? state.items : [],
    capabilitiesDirty: Boolean(state.capabilitiesDirty),
    lastSyncedAt: typeof state.lastSyncedAt === 'number' ? state.lastSyncedAt : null,
    lastSyncError: typeof state.lastSyncError === 'string' ? state.lastSyncError : null,
  });
}

function isTransientCloudError(err) {
  if (!err) return true
  const status = typeof err.status === 'number' ? err.status : 0;
  if (status === 401 || status === 403) return false
  if (status === 408 || status === 429 || status >= 500) return true
  if (status >= 400 && status < 500) return false
  return true
}

function enqueueOutboxBind(dir, { localBindingId, alias }) {
  const state = loadOutbox(dir);
  const normAlias = String(alias || '').trim().toLowerCase();
  const filtered = state.items.filter(item => {
    if (item.kind !== 'bind') return true
    if (item.localBindingId === localBindingId) return false
    if (normAlias && String(item.alias || '').trim().toLowerCase() === normAlias) return false
    return true
  });
  filtered.push({
    kind: 'bind',
    localBindingId,
    alias: String(alias || '').trim(),
    createdAt: Date.now(),
  });
  state.items = filtered;
  state.capabilitiesDirty = true;
  saveOutbox(dir, state);
  return state
}

function removeOutboxBind(dir, bindingIdOrAlias) {
  const state = loadOutbox(dir);
  const needle = String(bindingIdOrAlias || '').trim();
  const needleLower = needle.toLowerCase();
  const next = state.items.filter(item => {
    if (item.kind !== 'bind') return true
    if (item.localBindingId === needle) return false
    if (needleLower && String(item.alias || '').trim().toLowerCase() === needleLower) return false
    return true
  });
  state.items = next;
  state.capabilitiesDirty = true;
  saveOutbox(dir, state);
  return state
}

function enqueueOutboxCheckpointState(dir, checkpointId, body) {
  if (!checkpointId || typeof checkpointId !== 'string') return loadOutbox(dir)
  const state = loadOutbox(dir);
  const idx = state.items.findIndex(item => item.kind === 'checkpoint_state' && item.checkpointId === checkpointId);
  if (idx >= 0) {
    state.items[idx] = {
      ...state.items[idx],
      body: { ...(state.items[idx].body || {}), ...(body || {}) },
      createdAt: Date.now(),
    };
  } else {
    state.items.push({
      kind: 'checkpoint_state',
      checkpointId,
      body: { ...(body || {}) },
      createdAt: Date.now(),
    });
  }
  saveOutbox(dir, state);
  return state
}

function markCapabilitiesDirty(dir) {
  const state = loadOutbox(dir);
  state.capabilitiesDirty = true;
  saveOutbox(dir, state);
  return state
}

function countPendingRunRpcs(dir) {
  if (!existsSync(dir)) return 0
  let total = 0;
  for (const name of readdirSync(dir)) {
    if (!name.startsWith('run-') || !name.endsWith('.json')) continue
    try {
      const saved = readState(join(dir, name));
      if (!saved || typeof saved !== 'object') continue
      if (Array.isArray(saved.v2RpcQueue) && saved.v2RpcQueue.length > 0) {
        total += saved.v2RpcQueue.length;
      } else if (saved.pending) {
        total += 1;
      }
    } catch {
      /* ignore corrupt or racing temp read */
    }
  }
  return total
}

function getLocalOfflineQueueStatus(dir) {
  const state = loadOutbox(dir);
  const pendingOutbox = state.items.length + (state.capabilitiesDirty ? 1 : 0);
  const pendingRunRpcs = countPendingRunRpcs(dir);
  return {
    pendingOutbox,
    pendingRunRpcs,
    pendingCount: pendingOutbox + pendingRunRpcs,
    capabilitiesDirty: state.capabilitiesDirty,
    lastSyncedAt: state.lastSyncedAt,
    lastSyncError: state.lastSyncError,
  }
}

function flushLocalOutbox(dir, api) {
  if (!api) return Promise.resolve({ ok: false, synced: 0 })
  const existing = activeFlushes.get(dir);
  if (existing) return existing

  const promise = (async () => {
    const state = loadOutbox(dir);
    if (state.items.length === 0 && !state.capabilitiesDirty) {
      return { ok: true, synced: 0 }
    }
    let synced = 0;
    let syncedAnyBind = false;
    const remaining = [];
    let failedTransient = false;

    for (let i = 0; i < state.items.length; i++) {
      const item = state.items[i];
      if (failedTransient) {
        remaining.push(item);
        continue
      }
      try {
        if (item.kind === 'bind') {
          const localBindingFile = localPath(dir, 'binding', item.localBindingId);
          const saved = readState(localBindingFile);
          if (!saved || typeof saved !== 'object') {
            synced += 1;
            continue
          }
          let dirtyCount = 0;
          let branch = saved.branch || '';
          if (saved.root && existsSync(saved.root)) {
            try {
              const info = inspectRepoState(realpathSync(saved.root));
              dirtyCount = info.dirtyCount;
              branch = info.branch || branch;
            } catch {
              /* fallback to stored metadata */
            }
          }
          const resp = await api('bindings', {
            alias: saved.alias,
            revisionId: saved.revision,
            dirtyCount,
            cliReady: true,
            presets: Array.isArray(saved.presets) ? saved.presets : ['unit'],
            workspaceMode: saved.workspaceMode || 'isolated-clone',
            branch,
          });
          const cloudId = resp?.id;
          if (typeof cloudId === 'string' && /^[a-zA-Z0-9-]{1,100}$/.test(cloudId)) {
            writeState(localPath(dir, 'binding', cloudId), {
              ...saved,
              branch,
              pendingSync: false,
            });
            if (cloudId !== item.localBindingId) {
              rmSync(localBindingFile, { force: true });
            }
          } else {
            writeState(localBindingFile, { ...saved, branch, pendingSync: false });
          }
          syncedAnyBind = true;
          synced += 1;
        } else if (item.kind === 'checkpoint_state') {
          await api('checkpoints/' + item.checkpointId + '/state', item.body || {});
          synced += 1;
        }
      } catch (err) {
        if (err?.status === 401 || err?.status === 403) {
          remaining.push(...state.items.slice(i));
          state.items = remaining;
          state.lastSyncError = err?.message || 'HTTP ' + err.status;
          saveOutbox(dir, state);
          throw err
        }
        if (isTransientCloudError(err)) {
          failedTransient = true;
          state.lastSyncError = err?.message || err?.code || 'offline';
          remaining.push(item);
        } else {
          state.lastSyncError = err?.message || 'HTTP ' + err?.status;
        }
      }
    }

    state.items = remaining;
    if (failedTransient) {
      saveOutbox(dir, state);
      return { ok: false, synced }
    }

    if (state.capabilitiesDirty || syncedAnyBind) {
      try {
        await api('capabilities', probeMachineCapabilities(dir));
        state.capabilitiesDirty = false;
        synced += 1;
      } catch (err) {
        if (err?.status === 401 || err?.status === 403) {
          saveOutbox(dir, state);
          throw err
        }
        if (isTransientCloudError(err)) {
          state.capabilitiesDirty = true;
          state.lastSyncError = err?.message || err?.code || 'offline';
          saveOutbox(dir, state);
          return { ok: false, synced }
        }
        state.capabilitiesDirty = false;
        state.lastSyncError = err?.message || 'HTTP ' + err?.status;
      }
    }

    state.lastSyncedAt = Date.now();
    state.lastSyncError = null;
    saveOutbox(dir, state);
    return { ok: true, synced }
  })().finally(() => {
    activeFlushes.delete(dir);
  });

  activeFlushes.set(dir, promise);
  return promise
}

const TERMINAL_PHASES = new Set(['succeeded', 'failed', 'cancelled', 'blocked']);

function isOfflineContinuablePhase(run) {
  if (!run || run.workflow === 'mock-review-v1') return false
  if (run.phase === 'preflight' || run.phase === 'running') return true
  return false
}

async function flushRunRpcQueue(dir, api, runId, journal) {
  let saved = journal.get(runId);
  if (!saved || !Array.isArray(saved.v2RpcQueue) || saved.v2RpcQueue.length === 0) return { flushed: 0, conflict: false }
  let flushed = 0;
  while (saved.v2RpcQueue.length > 0) {
    const headOp = saved.v2RpcQueue[0];
    try {
      const ack = await api(headOp.path, headOp.body);
      saved.v2RpcQueue.shift();
      if (headOp.kind === 'event' && typeof ack?.seq === 'number') {
        saved.seq = ack.seq;
      }
      if (saved.v2RpcQueue.length === 0 && saved.cachedRun && TERMINAL_PHASES.has(saved.cachedRun.phase)) {
        saved.cachedRun = null;
      }
      journal.save(runId, saved);
      flushed += 1;
    } catch (err) {
      if (err?.status === 401 || err?.status === 403 || isTransientCloudError(err)) {
        throw err
      }
      // Permanent 4xx (e.g. 409/410/404 because run was stopped/changed remotely while offline):
      // drop stale local RPC queue and let next inbox poll reconcile authoritative Cloud state.
      saved.v2RpcQueue = [];
      saved.cachedRun = null;
      journal.save(runId, saved);
      return { flushed, conflict: true }
    }
  }
  return { flushed, conflict: false }
}

function listJournalRunIds(dir) {
  if (!existsSync(dir)) return []
  const ids = [];
  for (const name of readdirSync(dir)) {
    if (!name.startsWith('run-') || !name.endsWith('.json')) continue
    const id = name.slice('run-'.length, -'.json'.length);
    if (/^[a-zA-Z0-9-]+$/.test(id)) ids.push(id);
  }
  return ids
}

function findOfflineContinuableRun(dir, journal) {
  for (const id of listJournalRunIds(dir)) {
    try {
      const saved = journal.get(id);
      if (isOfflineContinuablePhase(saved?.cachedRun)) return saved.cachedRun
    } catch {
      /* ignore corrupt journal entry */
    }
  }
  return null
}

async function tickV2(dir, api, run, journal, binding, simHooks = {}, opts = {}) {
  const isOfflineFallback = Boolean(opts.isOfflineFallback);
  const route = 'runs/' + run.id + '/';
  const manifest = run.spec?.manifest;
  if (!manifest || !Array.isArray(manifest.steps)) {
    throw codedError('BAD_MANIFEST', 'Thiếu manifest hợp lệ cho Run.')
  }
  const stopFlag = !!run.stop || journal.isStopped(run.id);
  const saved = journal.get(run.id) || { claimId: journal.claim(run.id), seq: 0};
  const claimId = saved.claimId;
  let currentSeq = Number(run.seq) || Number(saved.seq) || 0;

  const enqueueAndFlushRpcs = async (rpcs, nextCachedPatch = {}, resultPhase = null) => {
    const cur = journal.get(run.id) || { claimId, seq: currentSeq, pending: null };
    const queue = Array.isArray(cur.v2RpcQueue) ? [...cur.v2RpcQueue] : [];
    for (const r of rpcs) queue.push(r);
    const nextPhase = resultPhase ?? cur.cachedRun?.phase ?? run.phase;
    const nextCached = {
      ...(cur.cachedRun || run),
      ...nextCachedPatch,
      seq: currentSeq,
      phase: nextPhase,
    };
    const clearCachedNow = TERMINAL_PHASES.has(nextPhase) && !isOfflineFallback;
    journal.save(run.id, {
      ...cur,
      seq: currentSeq,
      pending: null,
      v2: state,
      v2RpcQueue: queue,
      cachedRun: nextCached,
    });
    if (!isOfflineFallback) {
      try {
        const res = await flushRunRpcQueue(dir, api, run.id, journal);
        if (clearCachedNow && !res.conflict) {
          const after = journal.get(run.id);
          if (after && (!after.v2RpcQueue || after.v2RpcQueue.length === 0)) {
            journal.save(run.id, { ...after, cachedRun: null });
          }
        }
      } catch (err) {
        if (err?.status === 401 || err?.status === 403) throw err
        // Network dropped mid-send: RPCs + checkpoints remain durably queued in v2RpcQueue.
      }
    }
    return nextPhase
  };

  const postEvent = async (phase, extra = {}, preRpcs = []) => {
    currentSeq += 1;
    const seq = currentSeq;
    const payload = { claimId, seq, phase, ...extra };
    const nextSpec = extra.fulfilledCheckpointReqId && run.spec
      ? { ...run.spec, checkpointReqId: null }
      : run.spec;
    const rpcs = [...preRpcs, { kind: 'event', path: route + 'events', body: payload }];
    return enqueueAndFlushRpcs(rpcs, { spec: nextSpec }, phase)
  };

  if (stopFlag) {
    if (run.phase === 'running' || run.phase === 'preflight') {
      await postEvent('stopping', { entry: { ts: Date.now(), stepId: 'stop', role: 'system', attempt: saved.v2?.attempt ?? 1, status: 'stopping', summary: 'Đang dừng phiên' } });
      return 'stopping'
    }
    await postEvent('cancelled', { entry: { ts: Date.now(), stepId: 'stop', role: 'system', attempt: saved.v2?.attempt ?? 1, status: 'cancelled', summary: 'Đã dừng an toàn' } });
    journal.clearStop(run.id);
    return 'cancelled'
  }

  const rDir = runDir(dir, run.id);
  const workDir = join(rDir, 'working');
  const workspaceMode = normalizeWorkspaceMode(
    run.spec.sourceCheckpointId ? 'isolated-clone' : (manifest.workspaceMode || binding?.workspaceMode || 'isolated-clone'),
  );
  const isDirect = workspaceMode === 'direct';
  const isWorktree = workspaceMode === 'worktree';
  const state = saved.v2 || {
    stepIdx: 0,
    attempt: 1,
    reworks: 0,
    activeMs: 0,
    c0Id: null,
    c1Id: null,
    c2Id: null,
    actionId: null,
    lastApprovalId: null,
    lastPlanFile: null,
    lastTestOutputFile: null,
    lastTestFailure: null,
    lastReviewFeedback: null,
    ownerFeedback: null,
    testPassed: null,
    testTotal: null,
    reviewVerdict: null,
    baseCommit: null,
    workingDir: null,
    branch: null,
    worktreeBranch: null,
    c0Paths: [],
  };
  const activeWorkDir = state.workingDir || workDir;
  const persistV2 = () => journal.save(run.id, { ...journal.get(run.id), v2: state });

  // Preflight: prepare workspace according to mode (direct / worktree / isolated-clone) + C0 checkpoint.
  if (run.phase === 'preflight') {
    if (!binding) {
      await postEvent('failed', { entry: { ts: Date.now(), stepId: 'preflight', role: 'system', attempt: 1, status: 'failed', summary: 'Không tìm thấy cấu hình dự án local' } });
      return 'failed'
    }
    try {
      reconcileOrphanCheckpoints(dir, run.id);
      const repoState = inspectRepoState(binding.root);
      if (!run.spec.sourceCheckpointId && !isDirect && repoState.commit !== binding.head) {
        await postEvent('failed', { entry: { ts: Date.now(), stepId: 'preflight', role: 'system', attempt: 1, status: 'failed', summary: 'HEAD đã thay đổi, cần đăng ký lại' } });
        return 'failed'
      }
      state.baseCommit = repoState.commit;
      state.branch = repoState.branch || '';
      state.bindingId = run.bindingId;
      state.root = binding.root;
      state.workspaceMode = workspaceMode;
      let readyMsg = 'Đã tạo bản sao cô lập và mốc C0';
      if (run.spec.parentRunId && run.spec.sourceCheckpointId) {
        const src = restoreCheckpointToWorkspace(dir, binding.root, run.spec.parentRunId, run.spec.sourceCheckpointId, workDir);
        state.baseCommit = src.baseCommit;
        state.workingDir = workDir;
      } else if (isDirect) {
        state.workingDir = binding.root;
        state.c0Paths = listDirectChangedPaths(binding.root);
        readyMsg = `Chế độ Trực tiếp trên nhánh ${state.branch} · đã lưu mốc đối chiếu C0`;
      } else if (isWorktree) {
        const wtDest = join(rDir, 'worktree');
        const wt = createGitWorktree(binding.root, repoState.commit, wtDest, 'faro/' + run.id.slice(0, 12));
        state.workingDir = wt.workDir;
        state.worktreeBranch = wt.branch;
        writeRawAtomic(join(rDir, 'worktree-meta.json'), JSON.stringify({
          runId: run.id,
          alias: binding.alias || '',
          root: binding.root,
          workDir: wt.workDir,
          branch: wt.branch,
          createdAt: Date.now(),
        }));
        readyMsg = `Đã tạo Git Worktree nhánh ${wt.branch} và mốc C0`;
      } else {
        createIsolatedClone(binding.root, binding.head, workDir);
        state.workingDir = workDir;
      }
      const c0 = captureCheckpoint(dir, { runId: run.id, workingDir: state.workingDir, baseCommit: state.baseCommit }, {
        kind: 'C0',
        label: run.spec.sourceCheckpointId ? 'Khôi phục từ mốc cũ' : 'Bản gốc',
        stepId: 'preflight',
        attempt: 1,
        directMode: isDirect,
        preExistingPaths: isDirect ? state.c0Paths : [],
      });
      state.c0Id = c0.id;
      state.c0Digest = c0.digest;
      persistV2();
      await postEvent('running', {
        stepId: manifest.steps[0]?.id ?? 'plan',
        attempt: 1,
        checkpoint: c0,
        entry: { ts: Date.now(), stepId: 'preflight', role: 'system', attempt: 1, status: 'ready', summary: readyMsg },
      });
      return 'running'
    } catch (error) {
      await postEvent('blocked', { entry: { ts: Date.now(), stepId: 'preflight', role: 'system', attempt: 1, status: 'blocked', summary: (error.code || 'PREFLIGHT_ERROR') } });
      return 'blocked'
    }
  }

  // Handle manual checkpoint request at safe step boundary.
  if (run.spec.checkpointReqId && run.phase === 'running') {
    const manual = captureCheckpoint(dir, { runId: run.id, workingDir: activeWorkDir, baseCommit: state.baseCommit }, {
      kind: 'manual',
      label: 'Mốc thủ công',
      stepId: manifest.steps[state.stepIdx]?.id ?? 'manual',
      attempt: state.attempt,
      directMode: isDirect,
      preExistingPaths: isDirect ? state.c0Paths : [],
    });
    await postEvent('running', {
      checkpoint: manual,
      fulfilledCheckpointReqId: run.spec.checkpointReqId,
      entry: { ts: Date.now(), stepId: 'manual', role: 'system', attempt: state.attempt, status: 'saved', summary: 'Đã lưu mốc thủ công' },
    });
    return 'running'
  }

  const step = manifest.steps[state.stepIdx];
  if (!step) {
    await postEvent('succeeded', { entry: { ts: Date.now(), stepId: 'done', role: 'system', attempt: state.attempt, status: 'succeeded', summary: 'Hoàn tất workflow' } });
    return 'succeeded'
  }

  if (step.kind === 'approval') {
    const activeAp = run.activeApproval;
    if (!state.actionId || activeAp?.actionId !== state.actionId) {
      const cpId = step.action === 'export_patch' ? state.c2Id : state.c0Id;
      const cpDigest = step.action === 'export_patch' ? state.c2Digest : state.c0Digest;
      const actionId = 'act-' + randomUUID();
      const scope = step.action === 'export_patch'
        ? {
            workspaceMode,
            branch: state.worktreeBranch || state.branch || '',
            changedFiles: state.changedFiles ?? 0,
            additions: state.additions ?? 0,
            deletions: state.deletions ?? 0,
            testsPassed: state.testPassed ?? 0,
            testsTotal: state.testTotal ?? 0,
            reviewVerdict: state.reviewVerdict ?? 'pass',
          }
        : {
            workspaceMode,
            branch: state.worktreeBranch || state.branch || '',
            allowedAreas: (manifest.roles.find(r => r.effectiveAccess === 'workspace-write')?.allowedAreas ?? ['src']).slice(0, 6),
            maxReworks: manifest.maxReworks,
            maxActiveMinutes: manifest.maxActiveMinutes,
            testPresets: manifest.testPresets,
          };
      state.actionId = actionId;
      persistV2();
      currentSeq += 1;
      await enqueueAndFlushRpcs(
        [{
          kind: 'approval',
          path: route + 'approvals',
          body: {
            claimId,
            seq: currentSeq,
            actionKind: step.action,
            actionId,
            stepId: step.id,
            attempt: state.attempt,
            checkpointId: cpId,
            checkpointDigest: cpDigest,
            scope,
          },
        }],
        { activeApproval: { id: 'pending-' + actionId, actionId, status: 'pending' } },
        'waiting_approval',
      );
      return 'waiting_approval'
    }

    if (activeAp.status === 'pending') return null
    if (activeAp.status === 'rejected' || activeAp.status === 'cancelled') {
      await postEvent('cancelled', { entry: { ts: Date.now(), stepId: step.id, role: 'owner', attempt: state.attempt, status: activeAp.status, summary: 'Đã từ chối tại cổng duyệt' } });
      return 'cancelled'
    }
    if (activeAp.status === 'expired' || activeAp.status === 'superseded') {
      await postEvent('blocked', { entry: { ts: Date.now(), stepId: step.id, role: 'system', attempt: state.attempt, status: activeAp.status, summary: 'Yêu cầu duyệt hết hạn hoặc mốc đổi' } });
      return 'blocked'
    }
    if (activeAp.status === 'changes_requested') {
      state.ownerFeedback = typeof activeAp.reasonCode === 'string' && activeAp.reasonCode.trim()
        ? activeAp.reasonCode.trim().slice(0, 240)
        : 'Chủ sở hữu yêu cầu điều chỉnh';
      state.actionId = null;
      if (step.action === 'export_patch') {
        const writeIdx = manifest.steps.findIndex(s =>
          s.kind === 'agent' && manifest.roles.find(r => r.role === s.role)?.effectiveAccess === 'workspace-write',
        );
        state.stepIdx = writeIdx >= 0 ? writeIdx : 0;
        state.c2Id = null;
        state.c2Digest = null;
        state.attempt += 1;
        persistV2();
        await postEvent('running', {
          stepId: manifest.steps[state.stepIdx]?.id ?? 'edit',
          attempt: state.attempt,
          entry: { ts: Date.now(), stepId: step.id, role: 'owner', attempt: state.attempt, status: 'changes_requested', summary: 'Chủ sở hữu yêu cầu sửa lại từ A2 — chuyển về Developer' },
        });
        return 'running'
      }
      state.stepIdx = 0;
      state.attempt += 1;
      persistV2();
      await postEvent('running', {
        stepId: manifest.steps[0].id,
        attempt: state.attempt,
        entry: { ts: Date.now(), stepId: step.id, role: 'owner', attempt: state.attempt, status: 'changes_requested', summary: 'Yêu cầu lập lại kế hoạch' },
      });
      return 'running'
    }
    if (activeAp.status === 'approved') {
      await enqueueAndFlushRpcs(
        [{ kind: 'approval_claim', path: 'approvals/' + activeAp.id + '/claim', body: { claimId, actionId: state.actionId } }],
        { activeApproval: { ...activeAp, status: 'claimed' } },
        'waiting_approval',
      );
      return 'claimed'
    }
    if (activeAp.status === 'claimed') {
      if (step.action === 'export_patch') {
        if (isDirect || isWorktree) {
          const check = scanWorkingTree(activeWorkDir, state.baseCommit, {
            allowedAreas: manifest.roles.find(r => r.effectiveAccess === 'workspace-write')?.allowedAreas ?? [],
            directMode: isDirect,
            preExistingPaths: isDirect ? state.c0Paths : [],
          });
          if (state.c2Digest && check.treeDigest !== state.c2Digest) {
            await postEvent(
              'blocked',
              { entry: { ts: Date.now(), stepId: step.id, role: 'system', attempt: state.attempt, status: 'superseded', summary: 'Thư mục đã bị thay đổi sau review C2' } },
              [{ kind: 'approval_result', path: 'approvals/' + activeAp.id + '/result', body: { claimId, actionId: state.actionId, outcome: 'superseded' } }],
            );
            return 'blocked'
          }
          const claimedActionId = state.actionId;
          state.actionId = null;
          state.stepIdx += 1;
          persistV2();
          const summary = isWorktree
            ? `Đã hoàn tất trên nhánh worktree ${state.worktreeBranch} — sẵn sàng merge/PR`
            : `Đã chốt thay đổi trực tiếp trên nhánh ${state.branch || 'HEAD'} — mở IDE xem diff & commit`;
          await postEvent(
            'running',
            {
              stepId: manifest.steps[state.stepIdx]?.id ?? 'export',
              attempt: state.attempt,
              entry: { ts: Date.now(), stepId: step.id, role: 'system', attempt: state.attempt, status: 'exported', summary },
            },
            [{ kind: 'approval_result', path: 'approvals/' + activeAp.id + '/result', body: { claimId, actionId: claimedActionId, outcome: 'completed' } }],
          );
          return 'running'
        }
        const exported = exportVerifiedPatch(dir, binding.root, run.id, state.c2Id, state.actionId);
        if (exported.superseded) {
          await postEvent(
            'blocked',
            { entry: { ts: Date.now(), stepId: step.id, role: 'system', attempt: state.attempt, status: 'superseded', summary: 'Mốc C2 không còn khớp khi xuất patch' } },
            [{ kind: 'approval_result', path: 'approvals/' + activeAp.id + '/result', body: { claimId, actionId: state.actionId, outcome: 'superseded' } }],
          );
          return 'blocked'
        }
        const claimedActionId = state.actionId;
        state.patchPath = exported.patchPath;
        state.actionId = null;
        state.stepIdx += 1;
        persistV2();
        await postEvent(
          'running',
          {
            stepId: manifest.steps[state.stepIdx]?.id ?? 'export',
            attempt: state.attempt,
            entry: { ts: Date.now(), stepId: step.id, role: 'system', attempt: state.attempt, status: 'exported', summary: 'Đã xuất patch cục bộ đã kiểm chứng' },
          },
          [{ kind: 'approval_result', path: 'approvals/' + activeAp.id + '/result', body: { claimId, actionId: claimedActionId, outcome: 'completed' } }],
        );
        return 'running'
      }
      const claimedActionId = state.actionId;
      state.actionId = null;
      state.stepIdx += 1;
      persistV2();
      const approvedSummary = isDirect
        ? `Đã cấp quyền sửa trực tiếp trên nhánh ${state.branch || 'HEAD'}`
        : isWorktree
          ? `Đã cấp quyền sửa trên nhánh worktree ${state.worktreeBranch}`
          : 'Đã cấp quyền sửa trong bản sao cô lập';
      await postEvent(
        'running',
        {
          stepId: manifest.steps[state.stepIdx]?.id ?? 'edit',
          attempt: state.attempt,
          entry: { ts: Date.now(), stepId: step.id, role: 'owner', attempt: state.attempt, status: 'approved', summary: approvedSummary },
        },
        [{ kind: 'approval_result', path: 'approvals/' + activeAp.id + '/result', body: { claimId, actionId: claimedActionId, outcome: 'completed' } }],
      );
      return 'running'
    }
    return null
  }

  const activeBudgetMs = (Number(manifest.maxActiveMinutes) || 0) * 60_000;
  if (activeBudgetMs > 0 && (step.kind === 'agent' || step.kind === 'test') && (state.activeMs || 0) >= activeBudgetMs) {
    await postEvent('blocked', {
      entry: {
        ts: Date.now(),
        stepId: step.id,
        role: 'system',
        attempt: state.attempt,
        status: 'blocked',
        summary: `TIMEOUT_BUDGET: Vượt giới hạn ${manifest.maxActiveMinutes} phút hoạt động`,
      },
    });
    return 'blocked'
  }

  if (step.kind === 'agent') {
    const roleMeta = manifest.roles.find(r => r.role === step.role);
    const isWriter = roleMeta?.effectiveAccess === 'workspace-write';
    const roleCli = roleMeta?.cli || 'sim';
    const providers = loadProviders(dir);
    const safeStep = String(step.id || 'step').replace(/[^a-zA-Z0-9_-]/g, '');
    const runRealCli = roleCli !== 'sim' && (
      isWriter
        ? !simHooks.edit
        : step.out === 'verdict'
          ? !simHooks.review
          : !simHooks.plan
    );

    if (!isWriter) {
      if (step.out === 'verdict') {
        let verdict = 'pass';
        let reviewSummary = '';
        if (runRealCli) {
          const provider = providers[roleCli];
          if (!provider) {
            await postEvent('blocked', { entry: { ts: Date.now(), stepId: step.id, role: step.role, attempt: state.attempt, status: 'blocked', summary: `PROVIDER_MISSING: ${roleCli}` } });
            return 'blocked'
          }
          const t0 = Date.now();
          try {
            const snap = snapshotOriginRepo(binding.root);
            beginLiveStep(run.id, { stepId: step.id, role: step.role, mode: 'read', provider: provider.id, attempt: state.attempt });
            const res = await runProviderStep({
              runDir: rDir,
              provider,
              workingDir: activeWorkDir,
              mode: 'read',
              role: step.role,
              stepId: step.id,
              attempt: state.attempt,
              model: roleMeta?.model,
              promptText: buildRolePrompt({ dir, roleMeta, step, run, state, manifest, workingDir: activeWorkDir, runDir: rDir }),
              signal: simHooks.signal,
              onOutput: (stream, text) => appendLiveChunk(run.id, stream, text),
            });
            finishLiveStep(run.id, `[done] ${step.id} (exit ${res.code})`);
            state.activeMs = (state.activeMs || 0) + (Date.now() - t0);
            verifyOriginUntouched(binding.root, snap);
            const parsedVerdict = parseReviewVerdict(res.raw);
            verdict = parsedVerdict.verdict;
            reviewSummary = parsedVerdict.summary || '';
          } catch (error) {
            finishLiveStep(run.id, `[error] ${error.code || error.message}`);
            state.activeMs = (state.activeMs || 0) + (Date.now() - t0);
            persistV2();
            if (error.code === 'ABORTED') {
              await postEvent('cancelled', { entry: { ts: Date.now(), stepId: step.id, role: step.role, attempt: state.attempt, status: 'cancelled', summary: 'Đã dừng tiến trình CLI theo yêu cầu' } });
              return 'cancelled'
            }
            await postEvent('blocked', { entry: { ts: Date.now(), stepId: step.id, role: step.role, attempt: state.attempt, status: 'blocked', summary: (error.code || 'CLI_ERROR') } });
            return 'blocked'
          }
        } else if (simHooks.review) {
          const simOut = await simHooks.review({ attempt: state.attempt, workingDir: activeWorkDir });
          if (simOut && typeof simOut === 'object') {
            verdict = simOut.verdict === 'changes_requested' ? 'changes_requested' : 'pass';
            reviewSummary = typeof simOut.summary === 'string' ? simOut.summary.slice(0, 200) : '';
          } else {
            verdict = simOut === 'changes_requested' ? 'changes_requested' : 'pass';
          }
        } else {
          writeRawAtomic(join(rDir, 'artifacts', `${safeStep}-${state.attempt}.json`), JSON.stringify({
            provider: 'sim',
            mode: 'read',
            role: step.role,
            stepId: safeStep,
            attempt: state.attempt,
            raw: JSON.stringify({ verdict: 'pass', summary: 'Rà soát mô phỏng đạt (sim).' }),
            finishedAt: Date.now(),
          }));
          reviewSummary = 'Rà soát mô phỏng đạt (sim)';
        }
        state.reviewVerdict = verdict;

        // Read-only verdict workflow (no write step / no C1 checkpoint).
        if (!state.c1Id) {
          state.stepIdx += 1;
          persistV2();
          const fallbackMsg = verdict === 'pass'
            ? 'Rà soát đạt (chỉ đọc)'
            : 'Phát hiện vấn đề cần lưu ý (chỉ đọc)';
          await postEvent('running', {
            stepId: manifest.steps[state.stepIdx]?.id ?? 'done',
            attempt: state.attempt,
            entry: {
              ts: Date.now(),
              stepId: step.id,
              role: step.role,
              attempt: state.attempt,
              status: verdict === 'pass' ? 'pass' : 'findings',
              summary: (reviewSummary || fallbackMsg).slice(0, 220),
            },
          });
          return 'running'
        }

        if (verdict === 'changes_requested') {
          state.lastReviewFeedback = (reviewSummary || 'Reviewer yêu cầu sửa lại').slice(0, 2000);
          if (state.reworks >= manifest.maxReworks) {
            persistV2();
            await postEvent('blocked', { entry: { ts: Date.now(), stepId: step.id, role: step.role, attempt: state.attempt, status: 'blocked', summary: 'Hết lượt sửa lại sau review' } });
            return 'blocked'
          }
          state.reworks += 1;
          state.attempt += 1;
          let targetIdx = manifest.steps.findIndex(s => s.id === step.onReject);
          if (targetIdx < 0) {
            targetIdx = manifest.steps.findIndex(s =>
              s.kind === 'agent' && manifest.roles.find(r => r.role === s.role)?.effectiveAccess === 'workspace-write',
            );
          }
          state.stepIdx = Math.max(0, targetIdx);
          persistV2();
          await postEvent('running', {
            stepId: manifest.steps[state.stepIdx]?.id ?? 'edit',
            attempt: state.attempt,
            entry: { ts: Date.now(), stepId: step.id, role: step.role, attempt: state.attempt - 1, status: 'changes_requested', summary: (reviewSummary || 'Reviewer yêu cầu sửa lại').slice(0, 220) },
          });
          return 'running'
        }
        state.lastReviewFeedback = null;
        const c2 = captureCheckpoint(dir, { runId: run.id, workingDir: activeWorkDir, baseCommit: state.baseCommit }, {
          kind: 'C2',
          label: 'Đã kiểm thử và review',
          stepId: step.id,
          attempt: state.attempt,
          allowedAreas: manifest.roles.find(r => r.effectiveAccess === 'workspace-write')?.allowedAreas ?? [],
          sourceC1Id: state.c1Id,
          testEvidence: { passed: state.testPassed ?? 1, total: state.testTotal ?? 1 },
          reviewEvidence: { verdict: 'pass' },
          directMode: isDirect,
          preExistingPaths: isDirect ? state.c0Paths : [],
        });
        state.c2Id = c2.id;
        state.c2Digest = c2.digest;
        state.stepIdx += 1;
        persistV2();
        await postEvent('running', {
          stepId: manifest.steps[state.stepIdx]?.id ?? 'accept',
          attempt: state.attempt,
          checkpoint: c2,
          entry: { ts: Date.now(), stepId: step.id, role: step.role, attempt: state.attempt, status: 'pass', summary: 'Review đạt, đã gắn mốc C2' },
        });
        return 'running'
      }

      if (runRealCli) {
        const provider = providers[roleCli];
        if (!provider) {
          await postEvent('blocked', { entry: { ts: Date.now(), stepId: step.id, role: step.role, attempt: state.attempt, status: 'blocked', summary: `PROVIDER_MISSING: ${roleCli}` } });
          return 'blocked'
        }
        const t0 = Date.now();
        try {
          const snap = snapshotOriginRepo(binding.root);
          beginLiveStep(run.id, { stepId: step.id, role: step.role, mode: 'read', provider: provider.id, attempt: state.attempt });
          await runProviderStep({
            runDir: rDir,
            provider,
            workingDir: activeWorkDir,
            mode: 'read',
            role: step.role,
            stepId: step.id,
            attempt: state.attempt,
            model: roleMeta?.model,
            promptText: buildRolePrompt({ dir, roleMeta, step, run, state, manifest, workingDir: activeWorkDir, runDir: rDir }),
            signal: simHooks.signal,
            onOutput: (stream, text) => appendLiveChunk(run.id, stream, text),
          });
          finishLiveStep(run.id, `[done] ${step.id}`);
          state.activeMs = (state.activeMs || 0) + (Date.now() - t0);
          verifyOriginUntouched(binding.root, snap);
        } catch (error) {
          finishLiveStep(run.id, `[error] ${error.code || error.message}`);
          state.activeMs = (state.activeMs || 0) + (Date.now() - t0);
          persistV2();
          if (error.code === 'ABORTED') {
            await postEvent('cancelled', { entry: { ts: Date.now(), stepId: step.id, role: step.role, attempt: state.attempt, status: 'cancelled', summary: 'Đã dừng tiến trình CLI theo yêu cầu' } });
            return 'cancelled'
          }
          await postEvent('blocked', { entry: { ts: Date.now(), stepId: step.id, role: step.role, attempt: state.attempt, status: 'blocked', summary: (error.code || 'CLI_ERROR') } });
          return 'blocked'
        }
      } else {
        let planPayload = { stepId: step.id, role: step.role, attempt: state.attempt, simulated: true, summary: `Kế hoạch mô phỏng cho bước ${step.id}`, finishedAt: Date.now() };
        if (simHooks.plan) {
          const res = await simHooks.plan({ workingDir: activeWorkDir, attempt: state.attempt, step });
          if (typeof res === 'string') planPayload.summary = res;
          else if (res && typeof res === 'object') planPayload = { ...planPayload, ...res };
        }
        writeRawAtomic(join(rDir, 'artifacts', `${safeStep}-${state.attempt}.json`), JSON.stringify(planPayload));
      }
      state.lastPlanFile = `${safeStep}-${state.attempt}.json`;
      state.stepIdx += 1;
      persistV2();
      await postEvent('running', {
        stepId: manifest.steps[state.stepIdx]?.id ?? 'done',
        attempt: state.attempt,
        entry: { ts: Date.now(), stepId: step.id, role: step.role, attempt: state.attempt, status: 'done', summary: runRealCli ? `Hoàn tất lập kế hoạch (${roleCli})` : 'Đã hoàn tất lập kế hoạch mô phỏng' },
      });
      return 'running'
    }

    // Writer step: real CLI provider (requires local --allow-write) or deterministic simulation.
    const allowedAreas = roleMeta?.allowedAreas ?? [];
    if (runRealCli) {
      if (binding.allowWrite !== true) {
        await postEvent('blocked', { entry: { ts: Date.now(), stepId: step.id, role: step.role, attempt: state.attempt, status: 'blocked', summary: 'WRITE_NOT_ENABLED: cần bind --allow-write' } });
        return 'blocked'
      }
      const provider = providers[roleCli];
      if (!provider) {
        await postEvent('blocked', { entry: { ts: Date.now(), stepId: step.id, role: step.role, attempt: state.attempt, status: 'blocked', summary: `PROVIDER_MISSING: ${roleCli}` } });
        return 'blocked'
      }
      if (provider.supportsWrite === false) {
        await postEvent('blocked', { entry: { ts: Date.now(), stepId: step.id, role: step.role, attempt: state.attempt, status: 'blocked', summary: `PROVIDER_READ_ONLY: ${roleCli}` } });
        return 'blocked'
      }
      const t0 = Date.now();
      try {
        const snap = isDirect ? null : snapshotOriginRepo(binding.root);
        beginLiveStep(run.id, { stepId: step.id, role: step.role, mode: 'write', provider: provider.id, attempt: state.attempt });
        await runProviderStep({
          runDir: rDir,
          provider,
          workingDir: activeWorkDir,
          mode: 'write',
          role: step.role,
          stepId: step.id,
          attempt: state.attempt,
          model: roleMeta?.model,
          promptText: buildRolePrompt({ dir, roleMeta, step, run, state, manifest, workingDir: activeWorkDir, runDir: rDir }),
          signal: simHooks.signal,
          onOutput: (stream, text) => appendLiveChunk(run.id, stream, text),
        });
        finishLiveStep(run.id, `[done] ${step.id}`);
        state.activeMs = (state.activeMs || 0) + (Date.now() - t0);
        if (snap) verifyOriginUntouched(binding.root, snap);
      } catch (error) {
        finishLiveStep(run.id, `[error] ${error.code || error.message}`);
        state.activeMs = (state.activeMs || 0) + (Date.now() - t0);
        persistV2();
        if (error.code === 'ABORTED') {
          await postEvent('cancelled', { entry: { ts: Date.now(), stepId: step.id, role: step.role, attempt: state.attempt, status: 'cancelled', summary: 'Đã dừng tiến trình CLI theo yêu cầu' } });
          return 'cancelled'
        }
        await postEvent('blocked', { entry: { ts: Date.now(), stepId: step.id, role: step.role, attempt: state.attempt, status: 'blocked', summary: (error.code || 'CLI_ERROR') } });
        return 'blocked'
      }
    } else if (simHooks.edit) {
      await simHooks.edit({ workingDir: activeWorkDir, attempt: state.attempt, allowedAreas });
    } else {
      const area = allowedAreas[0] ? allowedAreas[0].replace(/\/+$/, '') : 'src';
      const target = join(activeWorkDir, ...area.split('/'), 'faro-sim-change.txt');
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, `Simulated workspace change\nattempt=${state.attempt}\n`, 'utf8');
    }
    const c1 = captureCheckpoint(dir, { runId: run.id, workingDir: activeWorkDir, baseCommit: state.baseCommit }, {
      kind: 'C1',
      label: 'Bản sửa lần ' + state.attempt,
      stepId: step.id,
      attempt: state.attempt,
      allowedAreas,
      directMode: isDirect,
      preExistingPaths: isDirect ? state.c0Paths : [],
    });
    state.c1Id = c1.id;
    state.changedFiles = c1.changedFiles;
    state.additions = c1.additions;
    state.deletions = c1.deletions;
    state.stepIdx += 1;
    persistV2();
    await postEvent('running', {
      stepId: manifest.steps[state.stepIdx]?.id ?? 'test',
      attempt: state.attempt,
      checkpoint: c1,
      entry: { ts: Date.now(), stepId: step.id, role: step.role, attempt: state.attempt, status: 'done', summary: `Lưu C1 (${c1.changedFiles} tệp)` },
    });
    return 'running'
  }

  if (step.kind === 'test') {
    const useLiveDir = isDirect || isWorktree;
    const scratchTest = useLiveDir ? activeWorkDir : join(rDir, '.test-copy-' + randomUUID());
    let result;
    const t0 = Date.now();
    try {
      if (!useLiveDir) {
        restoreCheckpointToWorkspace(dir, binding.root, run.id, state.c1Id, scratchTest);
      }
      if (simHooks.test) {
        result = await simHooks.test({ workingDir: scratchTest, attempt: state.attempt, presetId: step.presetId });
      } else {
        const localPresets = loadPresets(dir);
        const preset = localPresets[step.presetId];
        const allSim = manifest.roles.every(r => (r.cli || 'sim') === 'sim');
        if (preset) {
          beginLiveStep(run.id, { stepId: step.id, role: 'test', mode: 'test', provider: preset.id, attempt: state.attempt });
          result = await runTestPreset({
            preset,
            workingDir: scratchTest,
            signal: simHooks.signal,
            onOutput: (stream, text) => appendLiveChunk(run.id, stream, text),
          });
          finishLiveStep(run.id, `[test] exit=${result.code}`);
        } else if (step.presetId === 'unit' && allSim) {
          result = { ok: true, passed: 1, total: 1, code: 0, stdout: 'Simulated unit test pass (sim mode)', stderr: '' };
        } else {
          throw codedError('PRESET_MISSING', `Chưa cấu hình lệnh test thật cho preset '${step.presetId}' (vào Máy & dự án -> Test Presets).`)
        }
      }
      state.activeMs = (state.activeMs || 0) + (Date.now() - t0);
    } catch (error) {
      finishLiveStep(run.id, `[error] ${error.code || error.message}`);
      state.activeMs = (state.activeMs || 0) + (Date.now() - t0);
      persistV2();
      if (error.code === 'ABORTED') {
        await postEvent('cancelled', { entry: { ts: Date.now(), stepId: step.id, role: 'test', attempt: state.attempt, status: 'cancelled', summary: 'Đã dừng tiến trình kiểm thử theo yêu cầu' } });
        return 'cancelled'
      }
      await postEvent('blocked', { entry: { ts: Date.now(), stepId: step.id, role: 'test', attempt: state.attempt, status: 'blocked', summary: (error.code || 'TEST_ERROR') } });
      return 'blocked'
    } finally {
      if (!useLiveDir) rmSync(scratchTest, { recursive: true, force: true });
    }
    const testArtifactName = `test-${state.attempt}.json`;
    writeRawAtomic(join(rDir, 'artifacts', testArtifactName), JSON.stringify({
      stepId: step.id,
      role: 'test',
      mode: 'test',
      attempt: state.attempt,
      presetId: step.presetId,
      ok: Boolean(result.ok),
      passed: result.passed ?? (result.ok ? 1 : 0),
      total: result.total ?? 1,
      exitCode: result.code ?? (result.ok ? 0 : 1),
      stdout: String(result.stdout || '').slice(-16384),
      stderr: String(result.stderr || '').slice(-16384),
      finishedAt: Date.now(),
    }));
    state.lastTestOutputFile = testArtifactName;
    state.testPassed = result.passed ?? (result.ok ? 1 : 0);
    state.testTotal = result.total ?? 1;
    if (!result.ok) {
      const failParts = [`Preset '${step.presetId}' exit=${result.code ?? 1}`];
      if (result.stderr) failParts.push('STDERR:\n' + String(result.stderr).slice(-2e3));
      if (result.stdout) failParts.push('STDOUT:\n' + String(result.stdout).slice(-2e3));
      state.lastTestFailure = failParts.join('\n').slice(0, 4000);
      if (state.reworks >= manifest.maxReworks) {
        persistV2();
        await postEvent('blocked', { entry: { ts: Date.now(), stepId: step.id, role: 'test', attempt: state.attempt, status: 'blocked', summary: 'Hết lượt sửa lại sau kiểm thử lỗi' } });
        return 'blocked'
      }
      state.reworks += 1;
      state.attempt += 1;
      let targetIdx = manifest.steps.findIndex(s => s.id === step.onFail);
      if (targetIdx < 0) {
        targetIdx = manifest.steps.findIndex(s =>
          s.kind === 'agent' && manifest.roles.find(r => r.role === s.role)?.effectiveAccess === 'workspace-write',
        );
      }
      state.stepIdx = Math.max(0, targetIdx);
      persistV2();
      await postEvent('running', {
        stepId: manifest.steps[state.stepIdx]?.id ?? 'edit',
        attempt: state.attempt,
        entry: { ts: Date.now(), stepId: step.id, role: 'test', attempt: state.attempt - 1, status: 'failed', summary: `Test lỗi (${state.testPassed}/${state.testTotal}), yêu cầu sửa lại` },
      });
      return 'running'
    }
    state.lastTestFailure = null;
    state.stepIdx += 1;
    persistV2();
    await postEvent('running', {
      stepId: manifest.steps[state.stepIdx]?.id ?? 'review',
      attempt: state.attempt,
      entry: { ts: Date.now(), stepId: step.id, role: 'test', attempt: state.attempt, status: 'pass', summary: `Test đạt (${state.testPassed}/${state.testTotal})` },
    });
    return 'running'
  }

  if (step.kind === 'exportPatch') {
    state.stepIdx += 1;
    persistV2();
    const doneSummary = isWorktree
      ? `Hoàn tất trên nhánh worktree ${state.worktreeBranch}`
      : isDirect
        ? `Hoàn tất trực tiếp trên nhánh ${state.branch || 'HEAD'}`
        : 'Đã hoàn tất và lưu patch tại máy';
    await postEvent('succeeded', {
      entry: { ts: Date.now(), stepId: step.id, role: 'system', attempt: state.attempt, status: 'succeeded', summary: doneSummary },
    });
    return 'succeeded'
  }
  return null
}

// One transition per tick. The server snapshot doubles as acknowledgement after an interrupted POST.
async function tick(dir, api, simHooks) {
  const journal = openJournal(dir);
  // 1. Flush any durably queued V2 RPCs from prior offline execution before polling inbox.
  for (const rId of listJournalRunIds(dir)) {
    try {
      await flushRunRpcQueue(dir, api, rId, journal);
    } catch (err) {
      if (err?.status === 401 || err?.status === 403) throw err
      // Still offline: fall through to autonomous offline continuation check.
      break
    }
  }

  let run;
  try {
    const inboxRes = await api('inbox');
    run = inboxRes?.run ?? null;
  } catch (inboxErr) {
    if (!isTransientCloudError(inboxErr)) throw inboxErr
    const cachedRun = findOfflineContinuableRun(dir, journal);
    if (!cachedRun) throw inboxErr
    const binding = readState(localPath(dir, 'binding', cachedRun.bindingId));
    return tickV2(dir, api, cachedRun, journal, binding, simHooks, { isOfflineFallback: true })
  }

  if (!run) {
    for (const rId of listJournalRunIds(dir)) {
      const saved = journal.get(rId);
      if (saved?.cachedRun && (!saved.v2RpcQueue || saved.v2RpcQueue.length === 0)) {
        journal.save(rId, { ...saved, cachedRun: null });
      }
    }
    return null
  }
  if (run.schemaVersion !== 1 || !/^[a-zA-Z0-9-]+$/.test(run.id)) {
    throw new Error('Cần phiên bản Workspace Agent tương thích.')
  }
  const route = 'runs/' + run.id + '/';
  if (run.phase === 'queued') {
    const claimId = journal.claim(run.id);
    await api(route + 'claim', { claimId });
    return 'preflight'
  }
  const binding = readState(localPath(dir, 'binding', run.bindingId));
  if (run.workflow !== 'mock-review-v1') {
    const saved = journal.get(run.id) || { claimId: journal.claim(run.id), seq: run.seq || 0, pending: null };
    journal.save(run.id, { ...saved, cachedRun: run });
    return tickV2(dir, api, run, journal, binding, simHooks, { isOfflineFallback: false })
  }
  let phase = nextEvent(run);
  if (!phase) throw new Error('Trạng thái không hợp lệ.')
  if (!run.stop) {
    try {
      if (!binding || binding.revision !== run.revisionId || head(binding.root) !== binding.head) phase = 'failed';
    } catch {
      phase = 'failed';
    }
  }
  const event = journal.pending(run, phase);
  const ack = await api(route + 'events', event);
  if (ack.seq !== event.seq || ack.phase !== event.phase) throw new Error('Phản hồi không khớp.')
  journal.ack(run.id, event.seq);
  return event.phase
}

function createCloudController(dir, { exitOnRevoke = false } = {}) {
  let identity = readState(join(dir, 'identity.json'));
  let timer = null;
  let socket = null;
  let reconnectTimer = null;
  let heartbeat = null;
  let busy = false;
  let again = false;
  let stopped = true;
  let connected = false;
  let revoked = false;
  let retry = 1000;
  let reconnect = 1000;
  let api = null;
  let activeAbort = null;
  let stopCheckInFlight = false;

  function clearTimers() {
    clearTimeout(timer);
    clearTimeout(reconnectTimer);
    clearInterval(heartbeat);
    timer = null;
    reconnectTimer = null;
    heartbeat = null;
  }

  function schedule(delay) {
    clearTimeout(timer);
    if (!stopped && api) timer = setTimeout(poll, delay);
  }

  async function poll() {
    if (stopped || !api) return
    if (busy) { again = true; return }
    busy = true;
    const ac = new AbortController();
    activeAbort = ac;
    let wait = 60000;
    try {
      await flushLocalOutbox(dir, api);
      const phase = await tick(dir, api, { signal: ac.signal });
      if (phase) {
        console.log('Workspace ·', phase);
        wait = ['failed', 'succeeded', 'cancelled', 'blocked'].includes(phase) ? 300 : 1200;
      } else if (getLocalOfflineQueueStatus(dir).pendingCount > 0) {
        wait = 3000;
      }
      retry = 1000;
    } catch (error) {
      if (error.status === 401 || error.status === 403) {
        console.error('Quyền kết nối đã bị thu hồi.');
        revoked = true;
        stopCloud();
        if (exitOnRevoke) process.exitCode = 1;
        return
      }
      console.error('Chờ đồng bộ lại', error.status || error.code || '');
      const hasPending = getLocalOfflineQueueStatus(dir).pendingCount > 0;
      wait = hasPending ? Math.min(retry, 15000) : retry;
      retry = Math.min(retry * 2, hasPending ? 15000 : 60000);
    } finally {
      activeAbort = null;
      busy = false;
      schedule(again ? 0 : wait);
      again = false;
    }
  }

  function connect() {
    if (stopped || !identity) return
    const currentIdentity = identity;
    socket = connectSocket(currentIdentity.origin + '/api/workspace/machine/ws', currentIdentity.token);
    let lastPong = Date.now();
    clearInterval(heartbeat);
    heartbeat = setInterval(() => {
      if (Date.now() - lastPong > 75000) socket?.close();
      else socket?.send('{"type":"ping"}');
    }, 25000);
    socket.on('open', () => {
      if (stopped || identity !== currentIdentity) return
      connected = true;
      revoked = false;
      console.log('Workspace · online · M1–M6.2 Multi-CLI engine (' + AGENT_VERSION + ')');
      reconnect = 1000;
      retry = 1000;
      markCapabilitiesDirty(dir);
      schedule(0);
    });
    socket.on('message', data => {
      if (data === '{"type":"inbox"}') {
        if (busy && activeAbort && !stopCheckInFlight && api) {
          stopCheckInFlight = true;
          api('inbox').then(res => {
            if (!res?.run || res.run.stop || res.run.phase === 'cancelled') {
              activeAbort?.abort();
            }
          }).catch(() => { /* ignore transient check error */ }).finally(() => {
            stopCheckInFlight = false;
          });
        }
        schedule(0);
      } else if (typeof data === 'string' && data.includes('"pong"')) lastPong = Date.now();
    });
    socket.on('close', code => {
      connected = false;
      clearInterval(heartbeat);
      heartbeat = null;
      if (stopped || identity !== currentIdentity) return
      if (code === 4001 || code === 4002) {
        revoked = code === 4001;
        stopCloud();
        if (exitOnRevoke) process.exitCode = 1;
        return
      }
      const hasPending = getLocalOfflineQueueStatus(dir).pendingCount > 0;
      const cap = hasPending ? 15000 : 60000;
      reconnectTimer = setTimeout(connect, Math.min(reconnect, cap));
      reconnect = Math.min(cap, reconnect * 2);
    });
  }

  function stopCloud() {
    stopped = true;
    connected = false;
    activeAbort?.abort();
    clearTimers();
    const oldSocket = socket;
    socket = null;
    oldSocket?.close();
  }

  function startCloud(nextIdentity) {
    stopCloud();
    identity = nextIdentity ?? readState(join(dir, 'identity.json'));
    if (!identity) return
    api = client(identity.origin, identity.token);
    stopped = false;
    revoked = false;
    retry = 1000;
    reconnect = 1000;
    schedule(15000);
    connect();
  }

  async function syncNow() {
    if (stopped || !identity || !api) return getStatus()
    retry = 1000;
    reconnect = 1000;
    if (!connected) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
      connect();
    }
    try {
      await flushLocalOutbox(dir, api);
    } catch (error) {
      if (error?.status === 401 || error?.status === 403) {
        revoked = true;
        stopCloud();
        return getStatus()
      }
    }
    schedule(0);
    return getStatus()
  }

  function getIdentity() {
    return identity
  }

  function clearIdentity() {
    stopCloud();
    identity = null;
    api = null;
    revoked = false;
    rmSync(join(dir, 'identity.json'), { force: true });
  }

  function getStatus() {
    return {
      paired: Boolean(identity),
      connected,
      revoked,
      origin: identity?.origin || null,
      machineId: identity?.machineId || null,
      uid: identity?.uid || null,
    }
  }

  return { startCloud, stopCloud, syncNow, getIdentity, clearIdentity, getStatus }
}

async function syncCapabilitiesBestEffort(dir, identity) {
  markCapabilitiesDirty(dir);
  if (!identity) return
  try {
    await flushLocalOutbox(dir, client(identity.origin, identity.token));
  } catch { /* offline or not paired yet; will sync on next reconnect */ }
}

function sanitizeCommitMessage(raw, fallback) {
  const cleaned = String(raw ?? '')
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '')
    .trim()
    .slice(0, 200);
  return cleaned || fallback
}

function filterRunTouchedEntries(entries, c0Manifest) {
  const c0ByPath = new Map((c0Manifest?.entries || []).map(e => [e.path, e]));
  return (entries || []).filter(e => {
    const prev = c0ByPath.get(e.path);
    if (!prev) return true
    return prev.op !== e.op || prev.sha256 !== e.sha256
  })
}

function safeGitTargetPaths(entries, preExistingSet = null) {
  const paths = [];
  for (const e of entries || []) {
    try {
      validateWorkspaceRelPath(e.path);
    } catch {
      continue
    }
    if (preExistingSet && preExistingSet.has(e.path)) continue
    paths.push(e.path);
  }
  return Array.from(new Set(paths))
}

function executeLocalGitAction(dir, payload = {}) {
  const runId = typeof payload.runId === 'string' ? payload.runId.trim() : '';
  const action = typeof payload.action === 'string' ? payload.action.trim() : '';
  const dryRun = Boolean(payload.dryRun);
  const force = Boolean(payload.force);
  if (!/^[a-zA-Z0-9-]{1,100}$/.test(runId)) {
    throw codedError('INVALID_PATH', 'runId không hợp lệ.')
  }
  if (!['rollback-c0', 'apply-patch', 'merge-worktree', 'commit-scoped'].includes(action)) {
    throw codedError('BAD_ACTION', 'Hành động Git không hợp lệ.')
  }
  const rDir = runDir(dir, runId);
  const saved = openJournal(dir).get(runId)?.v2 || null;
  const binding = saved?.bindingId ? readState(localPath(dir, 'binding', saved.bindingId)) : null;
  const wtMeta = readState(join(rDir, 'worktree-meta.json'));
  const root = binding?.root || saved?.root || wtMeta?.root || '';
  if (!root || !existsSync(join(root, '.git'))) {
    throw codedError('BAD_REPO', 'Không tìm thấy thư mục gốc Git hợp lệ của phiên này.')
  }
  const repoInfo = inspectRepoState(root);
  const targetBranch = repoInfo.branch || 'HEAD';

  if (action === 'rollback-c0') {
    if (saved?.workspaceMode && saved.workspaceMode !== 'direct') {
      throw codedError('MODE_MISMATCH', 'Rollback C0 chỉ áp dụng cho chế độ Trực tiếp.')
    }
    const c1Id = saved?.c1Id;
    if (!c1Id) {
      throw codedError('CHECKPOINT_MISSING', 'Chưa có mốc C1 để đối chiếu hoàn tác.')
    }
    const c1 = loadCheckpointManifest(dir, runId, c1Id);
    const c0 = saved?.c0Id ? loadCheckpointManifest(dir, runId, saved.c0Id) : null;
    const c0ByPath = new Map((c0?.manifest.entries || []).map(e => [e.path, e]));

    const targetEntries = filterRunTouchedEntries(c1.manifest.entries, c0?.manifest);
    const modifiedExternally = [];
    for (const entry of targetEntries) {
      try { validateWorkspaceRelPath(entry.path); } catch { continue }
      const dst = join(root, ...entry.path.split('/'));
      if (entry.op === 'delete') {
        if (existsSync(dst)) modifiedExternally.push(entry.path);
      } else {
        if (!existsSync(dst)) {
          modifiedExternally.push(entry.path);
        } else {
          const curHash = sha256Hex(readFileSync(dst));
          if (curHash !== entry.sha256) modifiedExternally.push(entry.path);
        }
      }
    }

    if (dryRun) {
      return {
        ok: true,
        dryRun: true,
        action,
        branch: targetBranch,
        files: targetEntries.map(e => ({ path: e.path, op: e.op })),
        modifiedExternally,
      }
    }
    if (modifiedExternally.length > 0 && !force) {
      return {
        ok: false,
        needsForce: true,
        action,
        branch: targetBranch,
        modifiedExternally,
        error: 'Phát hiện tệp đã bị sửa thêm bên ngoài sau mốc C1. Xác nhận ghi đè để hoàn tác.',
      }
    }

    let restoredCount = 0;
    for (const entry of targetEntries) {
      try { validateWorkspaceRelPath(entry.path); } catch { continue }
      const dst = join(root, ...entry.path.split('/'));
      const c0Entry = c0ByPath.get(entry.path);
      if (c0Entry && c0) {
        if (c0Entry.op === 'delete') {
          rmSync(dst, { force: true });
        } else {
          const src = join(c0.changesDir, ...c0Entry.path.split('/'));
          const data = readFileSync(src);
          if (sha256Hex(data) !== c0Entry.sha256) {
            throw codedError('TAMPERED_CHECKPOINT', 'Tệp mốc C0 không khớp SHA-256.')
          }
          mkdirSync(dirname(dst), { recursive: true });
          writeFileSync(dst, data);
        }
        restoredCount++;
      } else if (entry.op === 'add') {
        rmSync(dst, { force: true });
        restoredCount++;
      } else {
        const baseData = readCommitFile(root, c1.manifest.baseCommit, entry.path);
        if (baseData !== null) {
          mkdirSync(dirname(dst), { recursive: true });
          writeFileSync(dst, baseData);
          restoredCount++;
        }
      }
    }
    return {
      ok: true,
      action,
      branch: targetBranch,
      restoredCount,
      message: `Đã hoàn tác ${restoredCount} tệp về trạng thái C0 (giữ nguyên file sửa dở không liên quan).`,
    }
  }

  if (action === 'apply-patch') {
    const exportsDir = join(rDir, 'exports');
    let patchFiles = existsSync(exportsDir)
      ? readdirSync(exportsDir).filter(n => n.endsWith('.patch')).sort()
      : [];
    if (patchFiles.length === 0 && saved?.c2Id) {
      const exported = exportVerifiedPatch(dir, root, runId, saved.c2Id, 'manual-' + randomUUID().slice(0, 8));
      if (!exported.superseded && exported.patchPath) {
        patchFiles = [exported.patchPath.split(/[\\/]/).pop()];
      }
    }
    if (patchFiles.length === 0) {
      throw codedError('PATCH_MISSING', 'Chưa tìm thấy tệp .patch để áp dụng (cần duyệt A2 trước).')
    }
    const patchFile = patchFiles[patchFiles.length - 1];
    const patchPath = join(exportsDir, patchFile);
    const cpRefId = saved?.c2Id || saved?.c1Id;
    const files = cpRefId
      ? (loadCheckpointManifest(dir, runId, cpRefId).manifest.entries || []).map(e => ({ path: e.path, op: e.op }))
      : [];
    try {
      runGit(['-C', root, 'apply', '--check', patchPath]);
    } catch (err) {
      const msg = err?.stderr ? err.stderr.toString('utf8').trim().slice(0, 300) : 'Patch xung đột với working tree hiện tại.';
      return { ok: false, action, patchFile, clean: false, error: msg }
    }
    if (dryRun) {
      return { ok: true, dryRun: true, action, branch: targetBranch, patchFile, clean: true, files }
    }
    runGit(['-C', root, 'apply', '--whitespace=nowarn', patchPath]);
    return {
      ok: true,
      action,
      branch: targetBranch,
      patchFile,
      message: `Đã áp patch ${patchFile} vào repo gốc (chưa commit).`,
    }
  }

  if (action === 'merge-worktree') {
    if (!wtMeta || !wtMeta.workDir || !wtMeta.branch || !wtMeta.branch.startsWith('faro/')) {
      throw codedError('WORKTREE_MISSING', 'Không tìm thấy Git Worktree hợp lệ cho phiên này.')
    }
    if (!existsSync(wtMeta.workDir)) {
      throw codedError('WORKTREE_MISSING', 'Thư mục worktree không còn tồn tại trên đĩa.')
    }
    const strategy = payload.strategy === 'merge' ? 'merge' : 'squash';
    const commitMsg = sanitizeCommitMessage(payload.message, `feat(faro): ${runId.slice(0, 8)}`);
    const cpRefId = saved?.c2Id || saved?.c1Id;
    const cpEntries = cpRefId ? (loadCheckpointManifest(dir, runId, cpRefId).manifest.entries || []) : [];
    const files = cpEntries.map(e => ({ path: e.path, op: e.op }));

    if (dryRun) {
      return {
        ok: true,
        dryRun: true,
        action,
        strategy,
        sourceBranch: wtMeta.branch,
        targetBranch,
        files,
      }
    }

    // Commit pending verified changes inside the worktree branch (never blind `git add -A`).
    const wtDirty = listDirectChangedPaths(wtMeta.workDir);
    const wtPaths = safeGitTargetPaths(wtDirty.map(p => ({ path: p })));
    if (wtPaths.length > 0) {
      runGit(['-C', wtMeta.workDir, 'add', '--', ...wtPaths]);
      runGit(['-C', wtMeta.workDir, '-c', 'user.name=FARO Agent', '-c', 'user.email=faro@local.invalid', 'commit', '-m', commitMsg]);
    }

    try {
      if (strategy === 'squash') {
        runGit(['-C', root, 'merge', '--squash', wtMeta.branch]);
      } else {
        runGit(['-C', root, 'merge', '--no-ff', '-m', commitMsg, wtMeta.branch]);
      }
    } catch (err) {
      const detail = err?.stderr ? err.stderr.toString('utf8').trim().slice(0, 300) : 'Merge xung đột với nhánh hiện tại.';
      return { ok: false, action, strategy, sourceBranch: wtMeta.branch, targetBranch, error: detail }
    }

    if (payload.cleanupWorktree === true) {
      removeGitWorktree(root, wtMeta.workDir, wtMeta.branch, { deleteBranch: strategy === 'merge' });
      rmSync(join(rDir, 'worktree-meta.json'), { force: true });
    }
    return {
      ok: true,
      action,
      strategy,
      sourceBranch: wtMeta.branch,
      targetBranch,
      message: strategy === 'squash'
        ? `Đã squash nhánh ${wtMeta.branch} vào ${targetBranch} (chờ bạn kiểm tra & commit).`
        : `Đã merge nhánh ${wtMeta.branch} vào ${targetBranch}.`,
    }
  }

  // commit-scoped: stage ONLY verified files touched by this Run (never `git add -A` or untouched pre-existing WIP).
  const cpRefId = saved?.c2Id || saved?.c1Id;
  if (!cpRefId) {
    throw codedError('CHECKPOINT_MISSING', 'Chưa có mốc C1/C2 để xác định danh sách file cần commit.')
  }
  const { manifest } = loadCheckpointManifest(dir, runId, cpRefId);
  const c0 = saved?.c0Id ? loadCheckpointManifest(dir, runId, saved.c0Id) : null;
  const touchedEntries = filterRunTouchedEntries(manifest.entries, c0?.manifest);
  const paths = safeGitTargetPaths(touchedEntries);
  if (paths.length === 0) {
    throw codedError('NOTHING_TO_COMMIT', 'Không có tệp hợp lệ nào để commit.')
  }
  const commitMsg = sanitizeCommitMessage(payload.message, `feat(faro): ${runId.slice(0, 8)}`);
  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      action,
      branch: targetBranch,
      files: paths.map(p => ({ path: p })),
    }
  }
  runGit(['-C', root, 'add', '--', ...paths]);
  runGit(['-C', root, 'commit', '-m', commitMsg]);
  const newHead = runGit(['--no-optional-locks', '-C', root, 'rev-parse', '--short', 'HEAD'], { maxBuffer: 128 }).toString('utf8').trim();
  return {
    ok: true,
    action,
    branch: targetBranch,
    commit: newHead,
    filesCount: paths.length,
    message: `Đã commit ${paths.length} tệp (${newHead}) trên nhánh ${targetBranch}.`,
  }
}

function getAllowedOrigins() {
  const set = new Set(ALLOWED_WEB_ORIGINS);
  const extra = process.env.FARO_ALLOWED_ORIGINS || '';
  for (const item of extra.split(',')) {
    const clean = item.trim().replace(/\/+$/, '');
    if (clean) set.add(clean);
  }
  return set
}

function isValidLocalHostHeader(hostHeader) {
  if (!hostHeader || typeof hostHeader !== 'string') return false
  const cleaned = hostHeader.trim().toLowerCase();
  return /^(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$/.test(cleaned)
}

function localTokenPath(dir) {
  return join(dir, 'local-token.json')
}

function ensureLocalToken(dir) {
  const saved = readState(localTokenPath(dir));
  if (typeof saved?.token === 'string' && saved.token.length >= 32) return saved.token
  const token = randomBytes(32).toString('hex');
  writeState(localTokenPath(dir), { token });
  return token
}

function constantTimeEquals(a, b) {
  const ba = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  if (ba.length !== bb.length || ba.length === 0) return false
  return timingSafeEqual(ba, bb)
}

function decodeJwtUidUnsafe(jwt) {
  try {
    const parts = String(jwt || '').split('.');
    if (parts.length !== 3) return null
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    return typeof payload?.uid === 'string' && payload.uid ? payload.uid : null
  } catch {
    return null
  }
}

function listLocalBindings(dir) {
  if (!existsSync(dir)) return []
  const out = [];
  for (const name of readdirSync(dir)) {
    if (!name.startsWith('binding-') || !name.endsWith('.json')) continue
    const id = name.slice('binding-'.length, -'.json'.length);
    const data = readState(join(dir, name));
    if (!data || typeof data !== 'object') continue
    let currentHead = null;
    let branch = '';
    let dirtyCount = 0;
    let isSubmodule = false;
    let hasSubmodules = false;
    let submoduleCount = 0;
    let repoValid = false;
    if (data.root && existsSync(data.root)) {
      try {
        const info = inspectRepoState(realpathSync(data.root));
        currentHead = info.commit;
        branch = info.branch || '';
        dirtyCount = info.dirtyCount;
        isSubmodule = Boolean(info.isSubmodule);
        hasSubmodules = Boolean(info.hasSubmodules);
        submoduleCount = info.submoduleCount || 0;
        repoValid = true;
      } catch {
        repoValid = false;
      }
    }
    out.push({
      id,
      alias: data.alias || id.slice(0, 8),
      root: data.root || '',
      head: data.head || '',
      currentHead,
      branch,
      headStale: Boolean(repoValid && data.head && currentHead !== data.head),
      dirtyCount,
      isSubmodule,
      hasSubmodules,
      submoduleCount,
      allowWrite: data.allowWrite === true,
      pendingSync: data.pendingSync === true,
      workspaceMode: normalizeWorkspaceMode(data.workspaceMode || 'isolated-clone'),
      presets: Array.isArray(data.presets) ? data.presets : ['unit'],
      repoValid,
    });
  }
  return out.sort((a, b) => a.alias.localeCompare(b.alias))
}

function buildLocalStatus(dir, cloudCtrl) {
  const allProviders = loadProviders(dir);
  const providers = Object.values(allProviders).map(p => ({
    id: p.id,
    kind: p.kind,
    cmd: p.cmd || '',
    args: Array.isArray(p.args) ? p.args : [],
    readArgs: Array.isArray(p.readArgs) ? p.readArgs : [],
    writeArgs: Array.isArray(p.writeArgs) ? p.writeArgs : [],
    timeoutSec: p.timeoutSec || 180,
    stdin: Boolean(p.stdin),
    supportsWrite: p.supportsWrite !== false,
    builtin: Boolean(p.builtin),
    ready: p.kind === 'sim' ? true : probeBinaryReady(p.cmd),
  }));
  const presets = Object.values(loadPresets(dir));
  return {
    agentVersion: AGENT_VERSION,
    platform: process.platform,
    hostname: hostname(),
    homeDir: homedir(),
    cloud: cloudCtrl ? cloudCtrl.getStatus() : { paired: false, connected: false, origin: null, machineId: null, uid: null, revoked: false },
    providers,
    presets,
    bindings: listLocalBindings(dir),
    worktrees: listLocalWorktrees(dir),
    cachedSkills: loadCachedSkillsIndex(dir),
    offlineQueue: getLocalOfflineQueueStatus(dir),
  }
}

function findExistingBindingId(dir, alias, root) {
  if (!existsSync(dir)) return null
  const normAlias = String(alias || '').trim().toLowerCase();
  for (const name of readdirSync(dir)) {
    if (!name.startsWith('binding-') || !name.endsWith('.json')) continue
    const id = name.slice('binding-'.length, -'.json'.length);
    const data = readState(join(dir, name));
    if (!data || typeof data !== 'object') continue
    if (normAlias && String(data.alias || '').trim().toLowerCase() === normAlias) return id
    if (root && data.root === root) return id
  }
  return null
}

function inspectDirGitFlags(dirPath, { includeTopLevel = false } = {}) {
  const dotGitPath = join(dirPath, '.git');
  const isGitRepo = existsSync(dotGitPath);
  let isSubmodule = false;
  if (isGitRepo) {
    try {
      const isGitFile = lstatSync(dotGitPath).isFile();
      if (isGitFile) {
        let superRoot = '';
        try {
          superRoot = runGit(['--no-optional-locks', '-C', dirPath, 'rev-parse', '--show-superproject-working-tree'], { maxBuffer: 4096 }).toString('utf8').trim();
        } catch {
          superRoot = '';
        }
        if (superRoot) {
          isSubmodule = true;
        } else {
          const gitDirRaw = runGit(['--no-optional-locks', '-C', dirPath, 'rev-parse', '--git-dir'], { maxBuffer: 4096 }).toString('utf8').trim();
          const normalized = resolve(dirPath, gitDirRaw).replace(/\\/g, '/').toLowerCase();
          isSubmodule = normalized.includes('/modules/');
        }
      }
    } catch {
      isSubmodule = false;
    }
  }
  const hasSubmodules = existsSync(join(dirPath, '.gitmodules'));
  let gitTopLevel = null;
  if (includeTopLevel && !isGitRepo) {
    try {
      const topRaw = runGit(['--no-optional-locks', '-C', dirPath, 'rev-parse', '--show-toplevel'], { maxBuffer: 4096 }).toString('utf8').trim();
      if (topRaw && existsSync(topRaw)) {
        gitTopLevel = realpathSync(topRaw);
      }
    } catch {
      gitTopLevel = null;
    }
  }
  return { isGitRepo, isSubmodule, hasSubmodules, gitTopLevel }
}

function browseLocalDirectory(requestedPath) {
  if (!requestedPath || typeof requestedPath !== 'string' || !requestedPath.trim()) {
    const entries = [];
    if (process.platform === 'win32') {
      for (let code = 65; code <= 90; code++) {
        const drive = String.fromCharCode(code) + ':\\';
        if (existsSync(drive)) {
          entries.push({
            name: drive,
            path: drive,
            isGitRepo: existsSync(join(drive, '.git')),
            isSubmodule: false,
            hasSubmodules: false,
          });
        }
      }
    } else {
      entries.push({ name: '/', path: '/', isGitRepo: false, isSubmodule: false, hasSubmodules: false });
    }
    const home = homedir();
    if (existsSync(home)) {
      entries.unshift({
        name: 'Home (' + home + ')',
        path: home,
        isGitRepo: existsSync(join(home, '.git')),
        isSubmodule: false,
        hasSubmodules: false,
      });
    }
    return {
      currentPath: '',
      parentPath: null,
      currentIsGitRepo: false,
      currentIsSubmodule: false,
      currentHasSubmodules: false,
      gitTopLevel: null,
      entries,
    }
  }
  const target = resolve(requestedPath.trim());
  if (!existsSync(target) || !statSync(target).isDirectory()) {
    throw codedError('BAD_PATH', 'Thư mục không tồn tại hoặc không phải thư mục.')
  }
  const curFlags = inspectDirGitFlags(target, { includeTopLevel: true });
  const skip = new Set(['$recycle.bin', 'system volume information', '.git', 'node_modules', 'recovery']);
  const dirents = readdirSync(target, { withFileTypes: true });
  const entries = [];
  for (const d of dirents) {
    if (!d.isDirectory()) continue
    if (skip.has(d.name.toLowerCase())) continue
    const full = join(target, d.name);
    const dotGit = join(full, '.git');
    const isGitRepo = existsSync(dotGit);
    let isSubmodule = false;
    if (isGitRepo) {
      try {
        isSubmodule = lstatSync(dotGit).isFile();
      } catch {
        isSubmodule = false;
      }
    }
    entries.push({
      name: d.name,
      path: full,
      isGitRepo,
      isSubmodule,
      hasSubmodules: existsSync(join(full, '.gitmodules')),
    });
  }
  entries.sort((a, b) => (a.isGitRepo === b.isGitRepo ? a.name.localeCompare(b.name) : a.isGitRepo ? -1 : 1));
  const parent = dirname(target);
  return {
    currentPath: target,
    parentPath: parent !== target ? parent : null,
    currentIsGitRepo: curFlags.isGitRepo,
    currentIsSubmodule: curFlags.isSubmodule,
    currentHasSubmodules: curFlags.hasSubmodules,
    gitTopLevel: curFlags.gitTopLevel,
    entries: entries.slice(0, 200),
  }
}

let activePickerPromise = null;

function runSpawnCapture(cmd, args, { env, timeoutMs = 180_000 } = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(cmd, args, {
      env,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return
      settled = true;
      try { child.kill(); } catch { /* ignore */ }
      rejectPromise(codedError('PICKER_TIMEOUT', 'Hộp thoại chọn thư mục đã hết thời gian chờ.'));
    }, timeoutMs);
    timer.unref?.();
    child.stdout?.on('data', chunk => { stdout += chunk.toString('utf8'); });
    child.stderr?.on('data', chunk => { stderr += chunk.toString('utf8'); });
    child.once('error', err => {
      if (settled) return
      settled = true;
      clearTimeout(timer);
      rejectPromise(err);
    });
    child.once('close', code => {
      if (settled) return
      settled = true;
      clearTimeout(timer);
      resolvePromise({ code: code ?? -1, stdout, stderr });
    });
  })
}

async function runNativeFolderDialog(startDir) {
  const env = { ...process.env, FARO_PICK_INIT_DIR: startDir };
  if (process.platform === 'win32') {
    const psScript = [
      '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
      'Add-Type -AssemblyName System.Windows.Forms',
      'Add-Type -AssemblyName System.Drawing',
      '$owner = New-Object System.Windows.Forms.Form',
      '$owner.TopMost = $true',
      '$owner.ShowInTaskbar = $false',
      '$owner.Opacity = 0',
      '$owner.Width = 1',
      '$owner.Height = 1',
      "$owner.StartPosition = 'Manual'",
      '$owner.Location = New-Object System.Drawing.Point(-32000, -32000)',
      '$dlg = New-Object System.Windows.Forms.FolderBrowserDialog',
      "$dlg.Description = 'Chọn thư mục dự án Git (hỗ trợ cả Git Submodule)'",
      '$dlg.ShowNewFolderButton = $true',
      'if ($env:FARO_PICK_INIT_DIR -and (Test-Path -LiteralPath $env:FARO_PICK_INIT_DIR)) { $dlg.SelectedPath = $env:FARO_PICK_INIT_DIR }',
      'try {',
      '  $owner.Show()',
      '  $owner.Activate()',
      '  if ($dlg.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Write($dlg.SelectedPath) }',
      '} finally {',
      '  $dlg.Dispose()',
      '  $owner.Dispose()',
      '}',
    ].join('; ');
    const res = await runSpawnCapture('powershell.exe', ['-NoProfile', '-Sta', '-NonInteractive', '-Command', psScript], { env });
    if (res.code !== 0) {
      throw codedError('PICKER_FAILED', (res.stderr || 'Không mở được hộp thoại chọn thư mục Windows.').trim().slice(0, 200))
    }
    return res.stdout.trim()
  }
  if (process.platform === 'darwin') {
    const osaScript = [
      'set initDir to system attribute "FARO_PICK_INIT_DIR"',
      'try',
      '  if initDir is not "" then',
      '    return POSIX path of (choose folder with prompt "Chọn thư mục dự án Git" default location (POSIX file initDir))',
      '  else',
      '    return POSIX path of (choose folder with prompt "Chọn thư mục dự án Git")',
      '  end if',
      'on error number -128',
      '  return ""',
      'end try',
    ].join('\n');
    const res = await runSpawnCapture('osascript', ['-e', osaScript], { env });
    if (res.code !== 0) {
      if (res.stderr.includes('-128')) return ''
      throw codedError('PICKER_FAILED', (res.stderr || 'Không mở được Finder chọn thư mục.').trim().slice(0, 200))
    }
    return res.stdout.trim()
  }
  const startArg = startDir.endsWith('/') ? startDir : startDir + '/';
  try {
    const res = await runSpawnCapture('zenity', ['--file-selection', '--directory', '--title=Chọn thư mục dự án Git', `--filename=${startArg}`], { env });
    return res.code === 0 ? res.stdout.trim() : ''
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err
  }
  try {
    const res = await runSpawnCapture('kdialog', ['--getexistingdirectory', startDir], { env });
    return res.code === 0 ? res.stdout.trim() : ''
  } catch (err) {
    if (err?.code === 'ENOENT') {
      throw codedError('PICKER_UNAVAILABLE', 'Máy Linux này chưa cài zenity/kdialog. Hãy chọn thư mục ở danh sách bên dưới.')
    }
    throw err
  }
}

function resolvePickerStartDir(initialPath) {
  if (typeof initialPath === 'string' && initialPath.trim()) {
    const candidate = resolve(initialPath.trim());
    if (existsSync(candidate)) {
      try {
        if (statSync(candidate).isDirectory()) return candidate
      } catch { /* fall through to parent */ }
    }
    const parent = dirname(candidate);
    if (existsSync(parent)) {
      try {
        if (statSync(parent).isDirectory()) return parent
      } catch { /* fall through to home */ }
    }
  }
  return homedir()
}

async function pickLocalDirectory(initialPath, { runner } = {}) {
  const execute = async () => {
    const startDir = resolvePickerStartDir(initialPath);
    const rawPicked = runner ? await runner(startDir) : await runNativeFolderDialog(startDir);
    const trimmed = typeof rawPicked === 'string' ? rawPicked.trim() : '';
    if (!trimmed) return { cancelled: true, path: '' }
    const picked = realpathSync(trimmed);
    const flags = inspectDirGitFlags(picked, { includeTopLevel: true });
    return {
      cancelled: false,
      path: picked,
      name: basename(picked) || picked,
      isGitRepo: flags.isGitRepo,
      isSubmodule: flags.isSubmodule,
      hasSubmodules: flags.hasSubmodules,
      gitTopLevel: flags.gitTopLevel,
    }
  };
  if (runner) return execute()
  if (activePickerPromise) return activePickerPromise
  activePickerPromise = execute().finally(() => {
    activePickerPromise = null;
  });
  return activePickerPromise
}

function readLocalRunArtifacts(dir, runId) {
  if (typeof runId !== 'string' || !/^[a-zA-Z0-9-]{1,100}$/.test(runId)) {
    throw codedError('INVALID_PATH', 'runId không hợp lệ.')
  }
  const rDir = runDir(dir, runId);
  const artifactsDir = join(rDir, 'artifacts');
  const artifacts = [];
  if (existsSync(artifactsDir)) {
    for (const name of readdirSync(artifactsDir)) {
      if (name.startsWith('.') || !name.endsWith('.json')) continue
      const data = readState(join(artifactsDir, name));
      if (!data || typeof data !== 'object') continue
      const rawContent = data.raw !== undefined
        ? unwrapCliOutputText(String(data.raw))
        : (data.stdout !== undefined ? String(data.stdout) : (data.summary !== undefined ? String(data.summary) : JSON.stringify(data, null, 2)));
      artifacts.push({
        file: name,
        stepId: String(data.stepId || name.replace(/\.json$/, '')),
        role: String(data.role || (data.presetId ? 'test' : 'agent')),
        mode: String(data.mode || (data.presetId ? 'test' : 'read')),
        provider: String(data.provider || (data.simulated ? 'sim' : '')),
        attempt: Number(data.attempt) || 1,
        ok: data.ok !== undefined ? Boolean(data.ok) : (data.exitCode === undefined || data.exitCode === 0),
        exitCode: data.exitCode !== undefined ? Number(data.exitCode) : null,
        content: rawContent.slice(0, 32 * 1024),
        stderr: String(data.stderr || '').slice(0, 32 * 1024),
        finishedAt: Number(data.finishedAt || data.createdAt || 0),
      });
    }
    artifacts.sort((a, b) => a.finishedAt - b.finishedAt || a.file.localeCompare(b.file));
  }
  const exportsDir = join(rDir, 'exports');
  const patches = existsSync(exportsDir)
    ? readdirSync(exportsDir).filter(n => n.endsWith('.patch')).sort()
    : [];
  const worktreeMeta = readState(join(rDir, 'worktree-meta.json'));
  return {
    runId,
    artifacts,
    patches,
    worktree: worktreeMeta ? {
      branch: String(worktreeMeta.branch || ''),
      exists: Boolean(worktreeMeta.workDir && existsSync(worktreeMeta.workDir)),
    } : null,
  }
}

function readJsonBody(req) {
  return new Promise((resolvePromise, rejectPromise) => {
    const chunks = [];
    let bytes = 0;
    req.on('data', chunk => {
      bytes += chunk.length;
      if (bytes > MAX_LOCAL_BODY_BYTES) {
        req.destroy();
        rejectPromise(codedError('PAYLOAD_TOO_LARGE', 'Dữ liệu gửi lên vượt quá 512 KiB.'));
        return
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (bytes === 0) return resolvePromise({})
      try {
        resolvePromise(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        rejectPromise(codedError('BAD_JSON', 'JSON không hợp lệ.'));
      }
    });
    req.on('error', err => rejectPromise(err));
  })
}

function startLocalServer(dir, cloudCtrl, { port = DEFAULT_LOCAL_PORT, onShutdown } = {}) {
  const localToken = ensureLocalToken(dir);
  const allowedOrigins = getAllowedOrigins();

  const sendJson = (res, status, data, origin) => {
    const headers = {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    };
    if (origin && allowedOrigins.has(origin)) {
      headers['Access-Control-Allow-Origin'] = origin;
      headers['Access-Control-Allow-Credentials'] = 'true';
      headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type, X-Faro-Workspace-Local';
      headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
      headers['Vary'] = 'Origin';
    }
    res.writeHead(status, headers);
    res.end(JSON.stringify(data));
  };

  const server = createServer(async (req, res) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim().replace(/\/+$/, '') : '';
    try {
      if (!isValidLocalHostHeader(req.headers.host)) {
        return sendJson(res, 403, { error: 'Host không hợp lệ.' })
      }
      if (origin && !allowedOrigins.has(origin)) {
        return sendJson(res, 403, { error: 'Origin không được phép.' })
      }
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          ...(origin ? {
            'Access-Control-Allow-Origin': origin,
            'Access-Control-Allow-Credentials': 'true',
            'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Faro-Workspace-Local',
            'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
            'Vary': 'Origin',
          } : {}),
        });
        return res.end()
      }
      if (req.headers['x-faro-workspace-local'] !== '1') {
        return sendJson(res, 403, { error: 'Thiếu header X-Faro-Workspace-Local: 1.' }, origin)
      }

      const urlObj = new URL(req.url || '/', `http://${LOCAL_HOST}`);
      const path = urlObj.pathname;

      if (req.method === 'GET' && path === '/local/ping') {
        const st = cloudCtrl?.getStatus();
        return sendJson(res, 200, {
          ok: true,
          service: 'faro-workspace-agent',
          agentVersion: AGENT_VERSION,
          paired: Boolean(st?.paired),
        }, origin)
      }

      if (req.method === 'POST' && path === '/local/session') {
        const body = await readJsonBody(req);
        const cloudOrigin = apiOrigin(body.cloudOrigin);
        const userJwt = typeof body.userJwt === 'string' ? body.userJwt.trim() : '';
        if (!userJwt || userJwt.split('.').length !== 3) {
          return sendJson(res, 401, { error: 'Thiếu JWT tài khoản FARO.' }, origin)
        }
        const verifyResp = await fetch(cloudOrigin + '/api/workspace/overview', {
          method: 'GET',
          headers: { Authorization: 'Bearer ' + userJwt },
          redirect: 'error',
          signal: AbortSignal.timeout(10_000),
        });
        if (!verifyResp.ok) {
          return sendJson(res, 401, { error: 'Không xác thực được phiên FARO.' }, origin)
        }
        const uid = decodeJwtUidUnsafe(userJwt);
        const existing = cloudCtrl?.getIdentity();
        if (existing?.uid && existing.origin === cloudOrigin && uid && existing.uid !== uid) {
          return sendJson(res, 403, { error: 'Máy này đang ghép với tài khoản khác.' }, origin)
        }
        return sendJson(res, 200, {
          ok: true,
          localToken,
          status: buildLocalStatus(dir, cloudCtrl),
        }, origin)
      }

      const authHeader = String(req.headers.authorization || '');
      const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!constantTimeEquals(bearer, localToken)) {
        return sendJson(res, 401, { error: 'Token điều khiển local không hợp lệ.' }, origin)
      }

      if (req.method === 'GET' && path === '/local/status') {
        return sendJson(res, 200, buildLocalStatus(dir, cloudCtrl), origin)
      }

      if (req.method === 'POST' && path === '/local/cloud-pair') {
        const body = await readJsonBody(req);
        const originUrl = apiOrigin(body.cloudOrigin);
        const code = typeof body.code === 'string' ? body.code.trim() : '';
        const uid = typeof body.uid === 'string' ? body.uid.trim() : null;
        if (!code) return sendJson(res, 400, { error: 'Thiếu mã ghép máy.' }, origin)
        const { machineId, token } = await client(originUrl)('enroll', { code });
        if (!/^aw_[a-zA-Z0-9-]{72}$/.test(token)) {
          return sendJson(res, 502, { error: 'Token máy từ Cloud không hợp lệ.' }, origin)
        }
        const nextIdentity = { origin: originUrl, token, machineId: machineId || null, uid };
        writeState(join(dir, 'identity.json'), nextIdentity);
        cloudCtrl?.startCloud(nextIdentity);
        await syncCapabilitiesBestEffort(dir, nextIdentity);
        return sendJson(res, 200, buildLocalStatus(dir, cloudCtrl), origin)
      }

      if (req.method === 'POST' && path === '/local/cloud-unpair') {
        cloudCtrl?.clearIdentity();
        return sendJson(res, 200, buildLocalStatus(dir, cloudCtrl), origin)
      }

      if (req.method === 'POST' && path === '/local/fs/browse') {
        const body = await readJsonBody(req);
        return sendJson(res, 200, browseLocalDirectory(body.path), origin)
      }

      if (req.method === 'POST' && path === '/local/fs/pick') {
        const body = await readJsonBody(req);
        return sendJson(res, 200, await pickLocalDirectory(body.initialPath), origin)
      }

      if (req.method === 'POST' && path === '/local/sync') {
        await cloudCtrl?.syncNow?.();
        return sendJson(res, 200, buildLocalStatus(dir, cloudCtrl), origin)
      }

      if (req.method === 'POST' && path === '/local/bindings') {
        const identity = cloudCtrl?.getIdentity();
        if (!identity) return sendJson(res, 400, { error: 'Hãy ghép máy với FARO trước.' }, origin)
        const body = await readJsonBody(req);
        const alias = typeof body.alias === 'string' ? body.alias.trim() : '';
        const rawRoot = typeof body.root === 'string' ? body.root.trim() : '';
        if (!alias || !rawRoot) return sendJson(res, 400, { error: 'Cần tên dự án và thư mục Git.' }, origin)
        const root = realpathSync(rawRoot);
        const info = inspectRepoState(root);
        const presets = Array.isArray(body.presets)
          ? body.presets.filter(p => typeof p === 'string' && validSlug(p)).slice(0, 8)
          : ['unit'];
        if (presets.length === 0) presets.push('unit');
        const allowWrite = body.allowWrite === true;
        const workspaceMode = normalizeWorkspaceMode(body.workspaceMode || 'direct');
        const revisionId = randomUUID();
        const payload = {
          alias, revisionId, dirtyCount: info.dirtyCount, cliReady: true, presets,
          workspaceMode, branch: info.branch || '',
        };
        try {
          const { id } = await client(identity.origin, identity.token)('bindings', payload);
          removeOutboxBind(dir, alias);
          writeState(localPath(dir, 'binding', id), {
            alias, revision: revisionId, root, head: info.commit, presets, allowWrite, workspaceMode,
            branch: info.branch || '', pendingSync: false,
          });
          await syncCapabilitiesBestEffort(dir, identity);
          return sendJson(res, 200, { bindingId: id, queuedOffline: false, status: buildLocalStatus(dir, cloudCtrl) }, origin)
        } catch (err) {
          if (!isTransientCloudError(err)) throw err
          const localId = findExistingBindingId(dir, alias, root) || ('local-' + randomUUID());
          writeState(localPath(dir, 'binding', localId), {
            alias, revision: revisionId, root, head: info.commit, presets, allowWrite, workspaceMode,
            branch: info.branch || '', pendingSync: true,
          });
          enqueueOutboxBind(dir, { localBindingId: localId, alias });
          return sendJson(res, 200, { bindingId: localId, queuedOffline: true, status: buildLocalStatus(dir, cloudCtrl) }, origin)
        }
      }

      if (req.method === 'POST' && path === '/local/runs/artifacts') {
        const body = await readJsonBody(req);
        const rId = typeof body.runId === 'string' ? body.runId.trim() : '';
        return sendJson(res, 200, readLocalRunArtifacts(dir, rId), origin)
      }

      if (req.method === 'POST' && path === '/local/runs/live') {
        const body = await readJsonBody(req);
        const rId = typeof body.runId === 'string' ? body.runId.trim() : '';
        return sendJson(res, 200, readLiveRunStream(rId, body.afterSeq), origin)
      }

      if (req.method === 'POST' && path === '/local/runs/diff') {
        const body = await readJsonBody(req);
        const rId = typeof body.runId === 'string' ? body.runId.trim() : '';
        const cpId = typeof body.checkpointId === 'string' && body.checkpointId.trim() ? body.checkpointId.trim() : undefined;
        return sendJson(res, 200, readLocalRunDiff(dir, rId, { checkpointId: cpId }), origin)
      }

      if (req.method === 'POST' && path === '/local/runs/git-action') {
        const body = await readJsonBody(req);
        const result = executeLocalGitAction(dir, body);
        return sendJson(res, result.ok === false ? 409 : 200, result, origin)
      }

      if (req.method === 'POST' && path === '/local/skills/sync') {
        const body = await readJsonBody(req);
        return sendJson(res, 200, syncLocalSkillsCache(dir, body.skills), origin)
      }

      if (req.method === 'POST' && path === '/local/worktrees/remove') {
        const body = await readJsonBody(req);
        const rId = typeof body.runId === 'string' ? body.runId.trim() : '';
        if (!/^[a-zA-Z0-9-]{1,100}$/.test(rId)) {
          return sendJson(res, 400, { error: 'runId không hợp lệ.' }, origin)
        }
        const metaPath = join(runDir(dir, rId), 'worktree-meta.json');
        const meta = readState(metaPath);
        if (!meta) return sendJson(res, 404, { error: 'Không tìm thấy worktree.' }, origin)
        removeGitWorktree(meta.root, meta.workDir, meta.branch, { deleteBranch: body.deleteBranch === true });
        rmSync(metaPath, { force: true });
        return sendJson(res, 200, buildLocalStatus(dir, cloudCtrl), origin)
      }

      if (req.method === 'POST' && path === '/local/bindings/remove') {
        const body = await readJsonBody(req);
        const id = typeof body.id === 'string' ? body.id.trim() : '';
        const saved = readState(localPath(dir, 'binding', id));
        rmSync(localPath(dir, 'binding', id), { force: true });
        removeOutboxBind(dir, id);
        if (saved?.alias) removeOutboxBind(dir, saved.alias);
        await syncCapabilitiesBestEffort(dir, cloudCtrl?.getIdentity());
        return sendJson(res, 200, buildLocalStatus(dir, cloudCtrl), origin)
      }

      if (req.method === 'POST' && path === '/local/providers') {
        const body = await readJsonBody(req);
        registerProvider(dir, body);
        await syncCapabilitiesBestEffort(dir, cloudCtrl?.getIdentity());
        return sendJson(res, 200, buildLocalStatus(dir, cloudCtrl), origin)
      }

      if (req.method === 'POST' && path === '/local/providers/remove') {
        const body = await readJsonBody(req);
        removeProvider(dir, body.id);
        await syncCapabilitiesBestEffort(dir, cloudCtrl?.getIdentity());
        return sendJson(res, 200, buildLocalStatus(dir, cloudCtrl), origin)
      }

      if (req.method === 'POST' && path === '/local/providers/test') {
        const body = await readJsonBody(req);
        const all = loadProviders(dir);
        const p = all[body.id];
        if (!p) return sendJson(res, 404, { error: 'Không tìm thấy CLI provider.' }, origin)
        if (p.kind === 'sim') {
          return sendJson(res, 200, { ok: true, ready: true, exitCode: 0, versionOutput: 'built-in simulator' }, origin)
        }
        const ready = probeBinaryReady(p.cmd);
        if (!ready) {
          return sendJson(res, 200, { ok: false, ready: false, exitCode: -1, versionOutput: 'Không tìm thấy file thực thi trong PATH.' }, origin)
        }
        try {
          const probeRes = await spawnCliProcess({
            cmd: p.cmd,
            args: ['--version'],
            cwd: homedir(),
            env: sanitizeCliEnv(),
            timeoutMs: 5000,
          });
          const firstLine = (probeRes.stdout || probeRes.stderr || '').split(/\r?\n/).find(l => l.trim()) || '';
          return sendJson(res, 200, {
            ok: true,
            ready: true,
            exitCode: probeRes.code,
            versionOutput: firstLine.trim().slice(0, 120) || 'Đã tìm thấy binary',
          }, origin)
        } catch (err) {
          return sendJson(res, 200, {
            ok: true,
            ready: true,
            exitCode: -1,
            versionOutput: err?.message ? String(err.message).slice(0, 120) : 'Binary sẵn sàng',
          }, origin)
        }
      }

      if (req.method === 'POST' && path === '/local/presets') {
        const body = await readJsonBody(req);
        registerPreset(dir, body);
        await syncCapabilitiesBestEffort(dir, cloudCtrl?.getIdentity());
        return sendJson(res, 200, buildLocalStatus(dir, cloudCtrl), origin)
      }

      if (req.method === 'POST' && path === '/local/presets/remove') {
        const body = await readJsonBody(req);
        removePreset(dir, body.id);
        await syncCapabilitiesBestEffort(dir, cloudCtrl?.getIdentity());
        return sendJson(res, 200, buildLocalStatus(dir, cloudCtrl), origin)
      }

      if (req.method === 'POST' && path === '/local/self-update') {
        const body = await readJsonBody(req);
        const source = typeof body.source === 'string' ? body.source : '';
        if (!source.includes('FARO Workspace Agent') || source.length < 5000 || source.length > 512000) {
          return sendJson(res, 400, { error: 'Mã nguồn cập nhật không hợp lệ.' }, origin)
        }
        const scriptPath = process.argv[1] ? realpathSync(process.argv[1]) : join(dir, 'workspace-agent.mjs');
        writeRawAtomic(scriptPath, source);
        sendJson(res, 200, { ok: true }, origin);
        setTimeout(() => {
          cloudCtrl?.stopCloud();
          server.close(() => {
            const addr = server.address();
            const activePort = (addr && typeof addr === 'object' ? addr.port : port) || DEFAULT_LOCAL_PORT;
            const child = spawn(process.execPath, [scriptPath, '--daemon', '--port', String(activePort)], {
              detached: true,
              stdio: 'ignore',
              windowsHide: true,
            });
            child.unref();
            if (onShutdown) onShutdown(0);
            else process.exit(0);
          });
        }, 250);
        return
      }

      if (req.method === 'POST' && path === '/local/shutdown') {
        sendJson(res, 200, { ok: true }, origin);
        setTimeout(() => {
          cloudCtrl?.stopCloud();
          server.close(() => {
            if (onShutdown) onShutdown(0);
            else process.exit(0);
          });
        }, 120);
        return
      }

      return sendJson(res, 404, { error: 'Không tìm thấy endpoint.' }, origin)
    } catch (error) {
      const msg = error?.code ? `${error.code}: ${error.message}` : (error?.message || 'Lỗi local agent.');
      sendJson(res, error?.status || 400, { error: msg, code: error?.code || undefined }, origin);
    }
  });

  return new Promise((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise);
    server.listen(port, LOCAL_HOST, () => {
      server.removeListener('error', rejectPromise);
      const addr = server.address();
      resolvePromise({ server, port: typeof addr === 'object' && addr ? addr.port : port, localToken });
    });
  })
}

async function shutdownRunningLocalDaemon(dir, port) {
  const saved = readState(localTokenPath(dir));
  if (!saved?.token) return
  try {
    await fetch(`http://${LOCAL_HOST}:${port}/local/shutdown`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + saved.token,
        'X-Faro-Workspace-Local': '1',
      },
      signal: AbortSignal.timeout(2000),
    });
    for (let i = 0; i < 15; i++) {
      await new Promise(r => setTimeout(r, 200));
      try {
        await fetch(`http://${LOCAL_HOST}:${port}/local/ping`, {
          headers: { 'X-Faro-Workspace-Local': '1' },
          signal: AbortSignal.timeout(400),
        });
      } catch {
        break
      }
    }
  } catch {
    /* daemon not running */
  }
}

async function waitForLocalPing(port, timeoutMs = 4500) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://${LOCAL_HOST}:${port}/local/ping`, {
        headers: { 'X-Faro-Workspace-Local': '1' },
        signal: AbortSignal.timeout(600),
      });
      if (res.ok) return await res.json()
    } catch {
      /* waiting for daemon boot */
    }
    await new Promise(r => setTimeout(r, 200));
  }
  return null
}

function registerWindowsStartup(nodeExe, scriptPath, port) {
  const runCmd = `"${nodeExe}" "${scriptPath}" --daemon --port ${port}`;
  const regCmds = [
    ['add', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', 'FaroWorkspaceAgent', '/t', 'REG_SZ', '/d', runCmd, '/f'],
    ['add', 'HKCU\\Software\\Classes\\faro-workspace', '/ve', '/d', 'URL:FARO Workspace Agent Protocol', '/f'],
    ['add', 'HKCU\\Software\\Classes\\faro-workspace', '/v', 'URL Protocol', '/d', '', '/f'],
    ['add', 'HKCU\\Software\\Classes\\faro-workspace\\shell\\open\\command', '/ve', '/d', runCmd, '/f'],
  ];
  for (const args of regCmds) {
    execFileSync('reg.exe', args, { stdio: 'ignore', windowsHide: true });
  }
}

async function runWorkspaceInstall(dir, scriptFilePath, port) {
  const installedScript = join(dir, 'workspace-agent.mjs');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const src = resolve(scriptFilePath);
  const dst = resolve(installedScript);
  if (src.toLowerCase() !== dst.toLowerCase()) {
    copyFileSync(src, dst);
  }
  await shutdownRunningLocalDaemon(dir, port);
  if (process.platform === 'win32') {
    writeRawAtomic(join(dir, 'start-workspace-agent.cmd'), `@echo off\r\n"${process.execPath}" "%~dp0workspace-agent.mjs" --daemon --port ${port}\r\n`);
    registerWindowsStartup(process.execPath, dst, port);
  } else {
    const shPath = join(dir, 'start-workspace-agent.sh');
    writeFileSync(shPath, `#!/usr/bin/env bash\nnohup "${process.execPath}" "${dst}" --daemon --port ${port} > "${join(dir, 'agent.log')}" 2>&1 &\n`, { encoding: 'utf8', mode: 0o755 });
  }
  const child = spawn(process.execPath, [dst, '--daemon', '--port', String(port)], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.unref();
  const ping = await waitForLocalPing(port, 4500);
  if (!ping) {
    throw new Error(`Không thấy Workspace Agent phản hồi tại http://${LOCAL_HOST}:${port}/local/ping.`)
  }
  console.log(`[OK] FARO Workspace Agent (${ping.agentVersion}) đang chạy tại http://${LOCAL_HOST}:${port}`);
}

async function runWorkspaceUninstall(dir, port) {
  await shutdownRunningLocalDaemon(dir, port);
  if (process.platform === 'win32') {
    for (const args of [
      ['delete', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', 'FaroWorkspaceAgent', '/f'],
      ['delete', 'HKCU\\Software\\Classes\\faro-workspace', '/f'],
    ]) {
      try {
        execFileSync('reg.exe', args, { stdio: 'ignore', windowsHide: true });
      } catch {
        /* already removed */
      }
    }
  }
  console.log('[OK] Đã gỡ đăng ký khởi động cùng hệ thống và dừng Workspace Agent.');
}

function serve(dir, identity) {
  const ctrl = createCloudController(dir, { exitOnRevoke: true });
  ctrl.startCloud(identity);
  process.once('SIGINT', () => { ctrl.stopCloud(); process.exitCode = 0; });
  process.once('SIGTERM', () => { ctrl.stopCloud(); process.exitCode = 0; });
  return ctrl
}

function stateDir() {
  return process.env.FARO_WORKSPACE_HOME || join(homedir(), '.faro', 'workspace')
}

function parseFlags(tokens) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (!t.startsWith('--')) {
      positional.push(t);
      continue
    }
    const key = t.slice(2);
    const next = tokens[i + 1];
    if (next === undefined || next.startsWith('--')) {
      flags[key] = true;
    } else {
      flags[key] = next;
      i++;
    }
  }
  return { positional, flags }
}

function parseJsonStringArray(raw, flagName) {
  if (raw === undefined || raw === true) return []
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`--${flagName} phải là JSON array chuỗi hợp lệ.`)
  }
  if (!Array.isArray(parsed) || !parsed.every(x => typeof x === 'string')) {
    throw new Error(`--${flagName} phải là JSON array chuỗi hợp lệ.`)
  }
  return parsed
}

async function main(argv) {
  const [command, ...rest] = argv;
  const { positional, flags } = parseFlags(rest);
  const [arg, folder] = positional;
  const allFlags = parseFlags(argv).flags;
  const rawPort = allFlags.port ?? process.env.FARO_WORKSPACE_PORT;
  const parsedPort = rawPort !== undefined ? Number(rawPort) : DEFAULT_LOCAL_PORT;
  const localPort = Number.isInteger(parsedPort) && parsedPort >= 0 && parsedPort < 65536 ? parsedPort : DEFAULT_LOCAL_PORT;

  process.umask(0o077);
  const dir = stateDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });

  if (allFlags.install) {
    await runWorkspaceInstall(dir, process.argv[1], localPort || DEFAULT_LOCAL_PORT);
    return
  }
  if (allFlags.uninstall) {
    await runWorkspaceUninstall(dir, localPort || DEFAULT_LOCAL_PORT);
    return
  }
  if (allFlags.daemon) {
    process.once('exit', lockRunner(dir));
    const ctrl = createCloudController(dir, { exitOnRevoke: false });
    if (ctrl.getIdentity()) ctrl.startCloud();
    const srv = await startLocalServer(dir, ctrl, {
      port: localPort,
      onShutdown: code => { process.exitCode = code; process.exit(code); },
    });
    console.log(`Workspace Agent (${AGENT_VERSION}) · loopback http://${LOCAL_HOST}:${srv.port}`);
    process.once('SIGINT', () => { ctrl.stopCloud(); srv.server.close(); process.exitCode = 0; });
    process.once('SIGTERM', () => { ctrl.stopCloud(); srv.server.close(); process.exitCode = 0; });
    return
  }

  if (command === 'pair' || command === 'start') process.once('exit', lockRunner(dir));
  const identityPath = join(dir, 'identity.json');
  const identity = readState(identityPath);
  if (command === 'pair') {
    const origin = apiOrigin(arg);
    const reader = createInterface({ input: process.stdin, output: process.stdout });
    console.log('Ghép máy với', origin, '· thay thế kết nối Workspace hiện tại.');
    const code = (await reader.question('Nhập mã một lần từ FARO để xác nhận: ')).trim();
    reader.close();
    const { token } = await client(origin)('enroll', { code });
    if (!/^aw_[a-zA-Z0-9-]{72}$/.test(token)) throw new Error('Token không hợp lệ.')
    writeState(identityPath, { origin, token });
    await syncCapabilitiesBestEffort(dir, { origin, token });
    console.log('Đã ghép máy. Dùng bind để đăng ký dự án.');
  } else if (command === 'provider') {
    const sub = arg;
    if (sub === 'list') {
      const caps = probeMachineCapabilities(dir);
      const all = loadProviders(dir);
      const rows = caps.providers.map(p => ({ ...p, cmd: all[p.id]?.cmd || '', builtin: Boolean(all[p.id]?.builtin) }));
      console.log(JSON.stringify({ providers: rows }, null, 2));
    } else if (sub === 'add' && folder) {
      const entry = registerProvider(dir, {
        id: folder,
        kind: typeof flags.kind === 'string' ? flags.kind : 'generic-cli',
        cmd: typeof flags.cmd === 'string' ? flags.cmd : '',
        args: parseJsonStringArray(flags.args, 'args'),
        readArgs: parseJsonStringArray(flags['read-args'], 'read-args'),
        writeArgs: parseJsonStringArray(flags['write-args'], 'write-args'),
        timeoutSec: flags.timeout !== undefined ? Number(flags.timeout) : 180,
        stdin: flags.stdin === true,
        supportsWrite: flags['read-only'] !== true,
      });
      await syncCapabilitiesBestEffort(dir, identity);
      console.log('Đã đăng ký provider:', entry.id, `(${entry.kind}, write=${entry.supportsWrite})`);
    } else if (sub === 'remove' && folder) {
      const removed = removeProvider(dir, folder);
      await syncCapabilitiesBestEffort(dir, identity);
      console.log(removed ? `Đã xóa provider ${folder}.` : `Không tìm thấy cấu hình tùy chỉnh ${folder}.`);
    } else if (sub === 'test' && folder) {
      const all = loadProviders(dir);
      const p = all[folder];
      if (!p) throw new Error('Không tìm thấy provider: ' + folder)
      const ready = p.kind === 'sim' ? true : probeBinaryReady(p.cmd);
      console.log(JSON.stringify({ id: p.id, kind: p.kind, cmd: p.cmd, ready, supportsWrite: p.supportsWrite !== false }));
      if (!ready) process.exitCode = 1;
    } else {
      throw new Error('Cú pháp: provider list | add <slug> --kind <kind> --cmd <bin> [--args <json>] [--read-args <json>] [--write-args <json>] [--timeout <sec>] [--stdin] [--read-only] | remove <slug> | test <slug>')
    }
  } else if (command === 'preset') {
    const sub = arg;
    if (sub === 'list') {
      console.log(JSON.stringify({ presets: loadPresets(dir) }, null, 2));
    } else if (sub === 'add' && folder) {
      const entry = registerPreset(dir, {
        id: folder,
        cmd: typeof flags.cmd === 'string' ? flags.cmd : '',
        args: parseJsonStringArray(flags.args, 'args'),
        timeoutSec: flags.timeout !== undefined ? Number(flags.timeout) : 120,
      });
      await syncCapabilitiesBestEffort(dir, identity);
      console.log('Đã đăng ký test preset:', entry.id);
    } else if (sub === 'remove' && folder) {
      const removed = removePreset(dir, folder);
      await syncCapabilitiesBestEffort(dir, identity);
      console.log(removed ? `Đã xóa preset ${folder}.` : `Không tìm thấy preset ${folder}.`);
    } else {
      throw new Error('Cú pháp: preset list | add <slug> --cmd <bin> --args <json> [--timeout <sec>] | remove <slug>')
    }
  } else if (!identity) {
    throw new Error('Chạy node workspace-agent.mjs pair <API origin> trước.')
  } else if (command === 'bind' && arg && folder) {
    const root = realpathSync(folder);
    const info = inspectRepoState(root);
    const presets = typeof flags.presets === 'string'
      ? flags.presets.split(',').map(s => s.trim()).filter(Boolean)
      : ['unit'];
    const allowWrite = flags['allow-write'] === true;
    const workspaceMode = normalizeWorkspaceMode(typeof flags.mode === 'string' ? flags.mode : 'isolated-clone');
    const revisionId = randomUUID();
    let queuedOffline = false;
    try {
      const { id } = await client(identity.origin, identity.token)('bindings', {
        alias: arg, revisionId, dirtyCount: info.dirtyCount, cliReady: true, presets,
        workspaceMode, branch: info.branch || '',
      });
      removeOutboxBind(dir, arg);
      writeState(localPath(dir, 'binding', id), {
        alias: arg, revision: revisionId, root, head: info.commit, presets, allowWrite, workspaceMode,
        branch: info.branch || '', pendingSync: false,
      });
      await syncCapabilitiesBestEffort(dir, identity);
    } catch (err) {
      if (!isTransientCloudError(err)) throw err
      const localId = 'local-' + randomUUID();
      writeState(localPath(dir, 'binding', localId), {
        alias: arg, revision: revisionId, root, head: info.commit, presets, allowWrite, workspaceMode,
        branch: info.branch || '', pendingSync: true,
      });
      enqueueOutboxBind(dir, { localBindingId: localId, alias: arg });
      queuedOffline = true;
    }
    console.log(
      queuedOffline ? 'Đã lưu cục bộ (chờ đồng bộ Cloud)' : 'Đã đăng ký',
      arg,
      `[mode=${workspaceMode}]`,
      allowWrite ? '(quyền ghi CLI: BẬT)' : '(quyền ghi CLI: TẮT — dùng --allow-write để bật)',
      info.dirtyCount ? `(cảnh báo: ${info.dirtyCount} file sửa dở bị loại khỏi đầu vào)` : '(checkout sạch)',
    );
  } else if (command === 'start') {
    const ctrl = serve(dir, identity);
    if (localPort > 0) {
      startLocalServer(dir, ctrl, { port: localPort }).then(srv => {
        console.log(`Workspace loopback · http://${LOCAL_HOST}:${srv.port}`);
      }).catch(err => {
        if (allFlags.port !== undefined) console.error('Không mở được loopback port:', err.message);
      });
    }
  } else if (command === 'stop') {
    const { run } = await client(identity.origin, identity.token)('inbox');
    if (!run) return console.log('Không có Run đang hoạt động.')
    openJournal(dir).stop(run.id);
    console.log('Đã đánh dấu dừng. Tiến trình start sẽ xác nhận ở lần đồng bộ tiếp theo.');
  } else if (command === 'inspect' && arg) {
    const rDir = runDir(dir, arg);
    if (folder) {
      const { manifest } = loadCheckpointManifest(dir, arg, folder);
      console.log(JSON.stringify(manifest, null, 2));
    } else {
      const cpRoot = join(rDir, 'checkpoints');
      const exportsDir = join(rDir, 'exports');
      const cps = existsSync(cpRoot) ? readdirSync(cpRoot).filter(n => !n.startsWith('.tmp-')) : [];
      const patches = existsSync(exportsDir) ? readdirSync(exportsDir).filter(n => n.endsWith('.patch')) : [];
      console.log(JSON.stringify({ runId: arg, checkpoints: cps, patches }, null, 2));
    }
  } else if ((command === 'pin' || command === 'unpin') && arg && folder) {
    const pinned = command === 'pin';
    const mPath = join(checkpointDir(dir, arg, folder), 'manifest.json');
    const manifest = readState(mPath);
    if (!manifest) throw new Error('Không tìm thấy checkpoint.')
    writeState(mPath, { ...manifest, pinned });
    try {
      await client(identity.origin, identity.token)('checkpoints/' + folder + '/state', { pinned });
      console.log(pinned ? 'Đã ghim checkpoint.' : 'Đã bỏ ghim checkpoint.');
    } catch (err) {
      if (!isTransientCloudError(err)) throw err
      enqueueOutboxCheckpointState(dir, folder, { pinned });
      console.log(pinned ? 'Đã ghim cục bộ (chờ đồng bộ Cloud).' : 'Đã bỏ ghim cục bộ (chờ đồng bộ Cloud).');
    }
  } else if (command === 'clean') {
    const days = flags.days !== undefined ? Number(flags.days) || 14 : 14;
    const removed = cleanWorkspaceStorage(dir, { retentionDays: days });
    for (const cpId of removed) {
      try {
        await client(identity.origin, identity.token)('checkpoints/' + cpId + '/state', { availability: 'unavailable' });
      } catch (err) {
        if (isTransientCloudError(err)) enqueueOutboxCheckpointState(dir, cpId, { availability: 'unavailable' });
      }
    }
    console.log('Đã dọn', removed.length, 'checkpoint hết hạn.');
  } else {
    throw new Error('Cú pháp: pair <origin> | bind <alias> <repo> [--presets unit] [--allow-write] | provider list|add|remove|test | preset list|add|remove | start | stop | inspect <runId> [cpId] | pin|unpin <runId> <cpId> | clean [--days 14]')
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.code ? 'Workspace Agent: ' + error.code + ' ' + error.message : error.message);
    process.exitCode = 1;
  });
}

export { apiOrigin, appendLiveChunk, beginLiveStep, buildRolePrompt, buildUnifiedDiff, captureCheckpoint, cleanWorkspaceStorage, connectSocket, createCloudController, createGitWorktree, createIsolatedClone, executeLocalGitAction, exportVerifiedPatch, finishLiveStep, flushLocalOutbox, getLocalOfflineQueueStatus, inspectRepoState, isTransientCloudError, killProcessTree, listCommitTreeEntries, listLocalWorktrees, loadCachedSkillsIndex, loadCheckpointManifest, loadPresets, loadProviders, lockRunner, nextEvent, openJournal, parseReviewVerdict, pickLocalDirectory, probeMachineCapabilities, readLiveRunStream, readLocalRunArtifacts, readLocalRunDiff, reconcileOrphanCheckpoints, registerPreset, registerProvider, removeGitWorktree, removePreset, removeProvider, renameWithRetry, resolveSkillContent, resolveSpawnCommand, restoreCheckpointToWorkspace, runProviderStep, runTestPreset, sanitizeCliEnv, snapshotOriginRepo, startLocalServer, syncLocalSkillsCache, tick, validateWorkspaceRelPath, verifyOriginUntouched };
