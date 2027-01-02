import { AGENT_VERSION, BLOCKED_ENV_RE, BUILTIN_PROVIDERS, SAFE_ENV_KEYS, VALID_PROVIDER_KINDS, VALID_SLUG_RE } from './config.mjs'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { codedError, readState, writeState } from './state.mjs'
import { execFileSync } from 'node:child_process'


export function validSlug(s) {
  return typeof s === 'string' && s.length > 0 && s.length <= 64 && VALID_SLUG_RE.test(s)
}

export function isFileSafe(p) {
  try {
    return existsSync(p) && statSync(p).isFile()
  } catch {
    return false
  }
}

function resolveExecutablePath(cmd) {
  if (typeof cmd !== 'string' || !cmd.trim()) return null
  const bin = cmd.trim()
  if (bin.includes('/') || bin.includes('\\')) return isFileSafe(bin) ? bin : null
  const pathVal = process.env.PATH || process.env.Path || ''
  const dirs = pathVal.split(delimiter).filter(Boolean)
  const exts = process.platform === 'win32'
    ? ['', '.exe', '.com', '.cmd', '.bat', '.mjs', '.js', '.ps1', ...((process.env.PATHEXT || '').split(';').filter(Boolean))]
    : ['']
  const seen = new Set()
  for (const d of dirs) {
    for (const ext of exts) {
      const candidate = join(d, bin + ext)
      if (seen.has(candidate)) continue
      seen.add(candidate)
      if (isFileSafe(candidate)) return candidate
    }
  }
  return null
}

export function probeBinaryReady(cmd) {
  return Boolean(resolveExecutablePath(cmd))
}

export function resolveSpawnCommand(cmd, args = [], opts = {}) {
  const platform = opts.platform || process.platform
  const list = Array.isArray(args) ? args : []
  if (platform !== 'win32') return { cmd, args: list }
  const found = opts.resolvedPath !== undefined ? opts.resolvedPath : resolveExecutablePath(cmd)
  if (!found) return { cmd, args: list }
  const lower = found.toLowerCase()
  if (lower.endsWith('.mjs') || lower.endsWith('.js') || lower.endsWith('.cjs')) {
    return { cmd: process.execPath, args: [found, ...list] }
  }
  if (lower.endsWith('.ps1')) {
    return { cmd: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-File', found, ...list] }
  }
  if (lower.endsWith('.cmd') || lower.endsWith('.bat')) {
    try {
      const snippet = readFileSync(found).subarray(0, 4096).toString('utf8')
      // Match common npm .cmd shim patterns: "%dp0%\node_modules\pkg\bin.js" or "%~dp0\...\cli.mjs"
      const re = /["']?%~?dp0%\\([^"'\r\n]+?\.(?:mjs|cjs|js))["']?/gi
      let match
      while ((match = re.exec(snippet)) !== null) {
        const rel = match[1].replace(/\\/g, '/')
        const target = resolve(dirname(found), rel)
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

export function loadProviders(dir) {
  const custom = readState(providersPath(dir)) || {}
  const merged = {}
  for (const [id, def] of Object.entries(BUILTIN_PROVIDERS)) {
    merged[id] = { ...def }
  }
  for (const [id, cfg] of Object.entries(custom)) {
    if (!validSlug(id) || !cfg || typeof cfg !== 'object') continue
    merged[id] = { ...cfg, id, builtin: Boolean(BUILTIN_PROVIDERS[id]) }
  }
  return merged
}

export function registerProvider(dir, cfg) {
  if (!cfg || !validSlug(cfg.id)) {
    throw codedError('INVALID_PROVIDER', 'Provider ID phải là kebab-case slug hợp lệ.')
  }
  const kind = cfg.kind || 'generic-cli'
  if (!VALID_PROVIDER_KINDS.has(kind)) {
    throw codedError('INVALID_PROVIDER', 'Kind provider không được hỗ trợ: ' + kind)
  }
  const cmd = String(cfg.cmd || '').trim()
  if (kind !== 'sim' && !cmd) {
    throw codedError('INVALID_PROVIDER', 'Thiếu đường dẫn hoặc lệnh CLI (--cmd).')
  }
  const normArgs = val => {
    if (val === undefined || val === null) return []
    if (!Array.isArray(val) || !val.every(x => typeof x === 'string')) {
      throw codedError('INVALID_PROVIDER', 'Tham số args phải là mảng JSON chuỗi.')
    }
    return val
  }
  const timeoutSec = Math.max(5, Math.min(900, Number(cfg.timeoutSec ?? 180) || 180))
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
  }
  const saved = readState(providersPath(dir)) || {}
  saved[cfg.id] = entry
  writeState(providersPath(dir), saved)
  return entry
}

export function removeProvider(dir, id) {
  if (!validSlug(id) || id === 'sim') {
    throw codedError('INVALID_PROVIDER', 'Không thể xóa provider sim mặc định.')
  }
  const saved = readState(providersPath(dir)) || {}
  if (!(id in saved)) return false
  delete saved[id]
  writeState(providersPath(dir), saved)
  return true
}

export function loadPresets(dir) {
  const saved = readState(presetsPath(dir)) || {}
  const out = {}
  for (const [id, cfg] of Object.entries(saved)) {
    if (!validSlug(id) || !cfg || typeof cfg !== 'object') continue
    out[id] = { ...cfg, id }
  }
  return out
}

export function registerPreset(dir, cfg) {
  if (!cfg || !validSlug(cfg.id)) {
    throw codedError('INVALID_PRESET', 'Preset ID phải là kebab-case slug hợp lệ.')
  }
  const cmd = String(cfg.cmd || '').trim()
  if (!cmd) throw codedError('INVALID_PRESET', 'Thiếu lệnh kiểm thử (--cmd).')
  if (!Array.isArray(cfg.args) || !cfg.args.every(x => typeof x === 'string')) {
    throw codedError('INVALID_PRESET', 'Tham số --args phải là mảng JSON chuỗi.')
  }
  const timeoutSec = Math.max(5, Math.min(600, Number(cfg.timeoutSec ?? 120) || 120))
  const entry = { id: cfg.id, cmd, args: cfg.args, timeoutSec }
  const saved = readState(presetsPath(dir)) || {}
  saved[cfg.id] = entry
  writeState(presetsPath(dir), saved)
  return entry
}

export function removePreset(dir, id) {
  if (!validSlug(id)) return false
  const saved = readState(presetsPath(dir)) || {}
  if (!(id in saved)) return false
  delete saved[id]
  writeState(presetsPath(dir), saved)
  return true
}

export function probeMachineCapabilities(dir) {
  const allProviders = loadProviders(dir)
  const providers = Object.values(allProviders).slice(0, 32).map(p => ({
    id: p.id,
    kind: VALID_PROVIDER_KINDS.has(p.kind) ? p.kind : 'generic-cli',
    ready: p.kind === 'sim' ? true : probeBinaryReady(p.cmd),
    supportsWrite: p.supportsWrite !== false,
  }))
  const presetSet = new Set(['unit'])
  for (const id of Object.keys(loadPresets(dir))) {
    if (presetSet.size >= 16) break
    presetSet.add(id)
  }
  const writeEnabledBindings = []
  if (existsSync(dir)) {
    for (const name of readdirSync(dir)) {
      if (!name.startsWith('binding-') || !name.endsWith('.json')) continue
      const bindingId = name.slice('binding-'.length, -'.json'.length)
      const data = readState(join(dir, name))
      if (data?.allowWrite === true && writeEnabledBindings.length < 64) {
        writeEnabledBindings.push(bindingId)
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

export function sanitizeCliEnv(baseEnv = process.env) {
  const env = {}
  for (const key of SAFE_ENV_KEYS) {
    if (BLOCKED_ENV_RE.test(key)) continue
    if (typeof baseEnv[key] === 'string' && baseEnv[key].length > 0) {
      env[key] = baseEnv[key]
    }
  }
  env.GIT_CONFIG_NOSYSTEM = '1'
  env.GIT_TERMINAL_PROMPT = '0'
  env.GIT_NO_LAZY_FETCH = '1'
  env.GIT_CONFIG_COUNT = '1'
  env.GIT_CONFIG_KEY_0 = 'core.autocrlf'
  env.GIT_CONFIG_VALUE_0 = 'false'
  env.CI = '1'
  return env
}

export function killProcessTree(child) {
  if (!child || child.exitCode !== null || !child.pid) return
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        stdio: 'ignore', windowsHide: true, timeout: 5000,
      })
    } else {
      process.kill(-child.pid, 'SIGKILL')
    }
  } catch {
    try { child.kill('SIGKILL') } catch { /* process may have already exited */ }
  }
}
