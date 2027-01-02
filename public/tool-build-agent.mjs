#!/usr/bin/env node
/**
 * Tool Note — Zero-Dependency Local Build Agent
 *
 * Binds strictly to 127.0.0.1 so the web app (Cloudflare Pages / Firebase Hosting / localhost)
 * can execute local Docker/shell build commands and stream output in real time over NDJSON.
 *
 * Usage:
 *   node tool-build-agent.mjs [--port 17420] [--token <secret>] [--origin https://example.com]
 */

import http from 'node:http'
import https from 'node:https'
import tls from 'node:tls'
import net from 'node:net'
import zlib from 'node:zlib'
import { spawn, execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { StringDecoder } from 'node:string_decoder'
import { pathToFileURL } from 'node:url'

export const AGENT_VERSION = '2.7.0'

export function extractAgentVersionFromSource(source) {
  if (!source || typeof source !== 'string') return null
  const match = source.match(/export\s+const\s+AGENT_VERSION\s*=\s*['"](\d+(?:\.\d+)*)['"]/)
  return match ? match[1] : null
}

export function isAllowedUpdateUrl(urlStr) {
  if (!urlStr || typeof urlStr !== 'string') return false
  let parsed
  try {
    parsed = new URL(urlStr.trim())
  } catch {
    return false
  }
  if (parsed.pathname !== '/tool-build-agent.mjs') return false
  if (parsed.search || parsed.hash || parsed.username || parsed.password) return false
  const origin = `${parsed.protocol}//${parsed.host}`
  if (origin === 'https://thangdo-note.pages.dev') return true
  if (
    parsed.protocol === 'http:' &&
    (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') &&
    (parsed.port === '5173' || parsed.port === '4173')
  ) {
    return true
  }
  return false
}
export const DANGEROUS_ENV_KEYS = new Set([
  'BASH_ENV',
  'ENV',
  'NODE_OPTIONS',
  'NODE_PATH',
  'NODE_EXTRA_CA_CERTS',
  'LD_PRELOAD',
  'LD_LIBRARY_PATH',
  'DYLD_INSERT_LIBRARIES',
  'DYLD_LIBRARY_PATH',
  'DYLD_FRAMEWORK_PATH',
  'PYTHONSTARTUP',
  'PYTHONPATH',
  'RUBYOPT',
  'PERL5OPT',
  'CLASSPATH',
  'JAVA_TOOL_OPTIONS',
  'JDK_JAVA_OPTIONS',
  '_JAVA_OPTIONS',
  'MAVEN_OPTS',
  'GRADLE_OPTS',
  'PATH',
  'PATHEXT',
  'COMSPEC',
  'SHELL',
  'PSMODULEPATH',
  'PROMPT_COMMAND',
  'IFS',
  'KUBECONFIG',
  'GIT_SSH_COMMAND',
  'GIT_EXEC_PATH',
  'GIT_ASKPASS',
  'SSH_ASKPASS',
  'DOCKER_HOST',
  'SSL_CERT_FILE',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'ALL_PROXY',
  'NO_PROXY',
])

export function sanitizeSpawnExtraEnv(extraEnv) {
  const safe = {}
  if (!extraEnv || typeof extraEnv !== 'object') return safe
  for (const [key, value] of Object.entries(extraEnv)) {
    if (typeof key !== 'string' || typeof value !== 'string') continue
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue
    if (DANGEROUS_ENV_KEYS.has(key.toUpperCase())) continue
    safe[key] = value
  }
  return safe
}

export function isValidLocalHostHeader(hostHeader) {
  if (!hostHeader || typeof hostHeader !== 'string') return false
  const cleaned = hostHeader.trim().toLowerCase()
  return (
    /^(127\.0\.0\.1|localhost)(:\d{1,5})?$/.test(cleaned) ||
    /^\[::1\](:\d{1,5})?$/.test(cleaned)
  )
}
export const MAX_AGENT_CONCURRENT_RUNS = 12
export const BUILD_RUN_TIMEOUT_MS = 30 * 60 * 1000
export const EXEC_RUN_TIMEOUT_MS = 2 * 60 * 1000
export const RING_BUFFER_MAX_LINES = 500
export const RING_BUFFER_TTL_MS = 10 * 60 * 1000
export const RING_BUFFER_MAX_RUNS = 20
export const MAX_CONCURRENT_LOG_STREAMS = 4
export const LOG_STREAM_TIMEOUT_MS = 30 * 60 * 1000
export const MAX_LOG_TAIL_LINES = 5000

const k8sHttpsAgent = new https.Agent({
  keepAlive: true,
  maxSockets: 6,
  keepAliveMsecs: 30000,
})
const k8sHttpAgent = new http.Agent({
  keepAlive: true,
  maxSockets: 6,
  keepAliveMsecs: 30000,
})
// Dedicated keep-alive pools for long-lived pod log streams so tailing never starves Build Tool K8s RPCs.
const k8sLogStreamHttpsAgent = new https.Agent({
  keepAlive: true,
  maxSockets: 8,
  keepAliveMsecs: 30000,
})
const k8sLogStreamHttpAgent = new http.Agent({
  keepAlive: true,
  maxSockets: 8,
  keepAliveMsecs: 30000,
})

export const activeTempFiles = new Set()

export function cleanupAllTempFiles() {
  for (const tmpPath of Array.from(activeTempFiles)) {
    try {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath)
      }
    } catch {
      // ignore cleanup failure
    } finally {
      activeTempFiles.delete(tmpPath)
    }
  }
}

const DEFAULT_PORT = 17420
const HOST = '127.0.0.1'
const IS_WIN = process.platform === 'win32'
const MAX_BODY_BYTES = 2 * 1024 * 1024

export function parseArgs(argv) {
  const opts = {
    port: DEFAULT_PORT,
    token: null,
    origins: [],
    cloudApis: [],
    proxy: null,
    strictPair: false,
    allowDevUpdate: false,
    showToken: false,
    configPath: null,
    install: false,
    uninstall: false,
    daemon: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--strict-pair') {
      opts.strictPair = true
    } else if (arg === '--allow-dev-update') {
      opts.allowDevUpdate = true
    } else if (arg === '--show-token') {
      opts.showToken = true
    } else if (arg === '--install') {
      opts.install = true
    } else if (arg === '--uninstall') {
      opts.uninstall = true
    } else if (arg === '--daemon') {
      opts.daemon = true
    } else if (arg === '--config' && argv[i + 1]) {
      opts.configPath = argv[i + 1].trim()
      i += 1
    } else if (arg.startsWith('--config=')) {
      opts.configPath = arg.slice(9).trim()
    } else if (arg === '--port' && argv[i + 1]) {
      const parsed = Number.parseInt(argv[i + 1], 10)
      if (Number.isFinite(parsed) && parsed > 0 && parsed < 65536) {
        opts.port = parsed
      }
      i += 1
    } else if (arg.startsWith('--port=')) {
      const parsed = Number.parseInt(arg.slice(7), 10)
      if (Number.isFinite(parsed) && parsed > 0 && parsed < 65536) {
        opts.port = parsed
      }
    } else if (arg === '--token' && argv[i + 1]) {
      opts.token = argv[i + 1].trim()
      i += 1
    } else if (arg.startsWith('--token=')) {
      opts.token = arg.slice(8).trim()
    } else if (arg === '--origin' && argv[i + 1]) {
      opts.origins.push(argv[i + 1].trim().replace(/\/+$/, ''))
      i += 1
    } else if (arg.startsWith('--origin=')) {
      opts.origins.push(arg.slice(9).trim().replace(/\/+$/, ''))
    } else if (arg === '--cloud-api' && argv[i + 1]) {
      opts.cloudApis.push(argv[i + 1].trim().replace(/\/+$/, ''))
      i += 1
    } else if (arg.startsWith('--cloud-api=')) {
      opts.cloudApis.push(arg.slice(12).trim().replace(/\/+$/, ''))
    } else if (arg === '--proxy' && argv[i + 1]) {
      opts.proxy = argv[i + 1].trim()
      i += 1
    } else if (arg.startsWith('--proxy=')) {
      opts.proxy = arg.slice(8).trim()
    }
  }
  return opts
}

export function getDefaultInstallDir(homeDir = os.homedir()) {
  return path.join(homeDir, '.tool-note')
}

export function buildWindowsRegistryCommands(nodeExe, installedScriptPath) {
  const launchCmd = `"${nodeExe}" "${installedScriptPath}" --daemon`
  return [
    ['add', 'HKCU\\Software\\Classes\\toolnote-agent', '/ve', '/d', 'URL:Tool Note Local Agent', '/f'],
    ['add', 'HKCU\\Software\\Classes\\toolnote-agent', '/v', 'URL Protocol', '/d', '', '/f'],
    ['add', 'HKCU\\Software\\Classes\\toolnote-agent\\shell\\open\\command', '/ve', '/d', launchCmd, '/f'],
    ['add', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', 'ToolNoteBuildAgent', '/d', launchCmd, '/f'],
  ]
}

export function parseNetstatListeningPid(netstatOutput, port) {
  const targetPort = String(port)
  const lines = String(netstatOutput || '').split(/\r?\n/)
  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line || !/^TCP\s+/i.test(line)) continue
    const parts = line.split(/\s+/)
    if (parts.length < 5) continue
    const localAddr = parts[1]
    const state = parts[3]
    const pidStr = parts[4]
    if (state.toUpperCase() !== 'LISTENING') continue
    if (
      localAddr === `127.0.0.1:${targetPort}` ||
      localAddr === `0.0.0.0:${targetPort}` ||
      localAddr === `[::1]:${targetPort}`
    ) {
      const pid = Number.parseInt(pidStr, 10)
      if (Number.isInteger(pid) && pid > 0) return pid
    }
  }
  return null
}

export function buildForwardAgentArgs(argv) {
  const forward = []
  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i] || '')
    if (arg === '--install' || arg === '--uninstall' || arg === '--daemon') continue
    if (/^toolnote-agent:\/\//i.test(arg)) continue
    forward.push(arg)
  }
  return forward
}

const PID_FILE_PATH = path.join(getDefaultInstallDir(), 'agent.pid')

function writePidFile(port) {
  try {
    const dir = path.dirname(PID_FILE_PATH)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(
      PID_FILE_PATH,
      JSON.stringify({
        pid: process.pid,
        port,
        version: AGENT_VERSION,
        startedAt: new Date().toISOString(),
      }),
      { encoding: 'utf8', mode: 0o600 },
    )
  } catch {
    // Non-fatal: PID file is only used for clean upgrade/uninstall
  }
}

function cleanupPidFile() {
  try {
    if (!fs.existsSync(PID_FILE_PATH)) return
    const raw = JSON.parse(fs.readFileSync(PID_FILE_PATH, 'utf8'))
    if (raw && raw.pid === process.pid) {
      fs.unlinkSync(PID_FILE_PATH)
    }
  } catch {
    // ignore cleanup failure
  }
}

function isPortOpen(port, timeoutMs = 300) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: HOST, port })
    let settled = false
    const finish = (open) => {
      if (settled) return
      settled = true
      try {
        socket.setTimeout(0)
        socket.removeAllListeners()
        socket.destroy()
      } catch { /* ignore */ }
      resolve(open)
    }
    socket.setTimeout(timeoutMs)
    socket.once('connect', () => finish(true))
    socket.once('timeout', () => finish(false))
    socket.once('error', () => finish(false))
  })
}

function localHttpRequest({ port, method = 'GET', pathname = '/', headers = {}, timeoutMs = 1500 }) {
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (err, result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (err) reject(err)
      else resolve(result)
    }

    const req = http.request(
      {
        host: HOST,
        port,
        method,
        path: pathname,
        agent: false,
        headers: {
          ...headers,
          Connection: 'close',
        },
      },
      (res) => {
        const chunks = []
        res.on('data', (chunk) => chunks.push(chunk))
        res.on('error', (err) => finish(err))
        res.on('end', () => {
          finish(null, {
            ok: (res.statusCode || 0) >= 200 && (res.statusCode || 0) < 300,
            status: res.statusCode || 0,
            body: Buffer.concat(chunks).toString('utf8'),
          })
        })
      },
    )

    const timer = setTimeout(() => {
      try { req.destroy(new Error('timeout')) } catch { /* ignore */ }
      finish(new Error('timeout'))
    }, timeoutMs)

    req.once('error', (err) => finish(err))
    req.end()
  })
}

async function waitForPortClosed(port, timeoutMs = 2500) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (!(await isPortOpen(port, 200))) return true
    await new Promise((r) => setTimeout(r, 150))
  }
  return !(await isPortOpen(port, 200))
}

async function stopExistingAgent(port, authToken) {
  if (!(await isPortOpen(port, 250))) return true

  // 1) Try authenticated graceful shutdown API
  try {
    await localHttpRequest({
      port,
      method: 'POST',
      pathname: '/api/shutdown',
      headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
      timeoutMs: 1500,
    })
    if (await waitForPortClosed(port, 2500)) return true
  } catch {
    // Legacy agent without /api/shutdown or unreachable endpoint -> fall through
  }

  // 2) Try PID file written by agent v2.5+
  try {
    if (fs.existsSync(PID_FILE_PATH)) {
      const info = JSON.parse(fs.readFileSync(PID_FILE_PATH, 'utf8'))
      const pid = Number(info?.pid)
      if (Number.isInteger(pid) && pid > 0 && pid !== process.pid) {
        try { process.kill(pid) } catch { /* already exited */ }
        if (await waitForPortClosed(port, 2000)) return true
      }
    }
  } catch {
    // ignore invalid PID file
  }

  // 3) Windows fallback for legacy agents without /api/shutdown or agent.pid
  if (IS_WIN) {
    try {
      const netstatOut = execFileSync('netstat.exe', ['-ano', '-p', 'TCP'], {
        encoding: 'utf8',
        windowsHide: true,
      })
      const pid = parseNetstatListeningPid(netstatOut, port)
      if (pid && pid !== process.pid) {
        const taskOut = execFileSync(
          'tasklist.exe',
          ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'],
          { encoding: 'utf8', windowsHide: true },
        )
        if (/^"node\.exe",/im.test(taskOut.trim())) {
          try { process.kill(pid) } catch { /* already exited */ }
          if (await waitForPortClosed(port, 2000)) return true
        }
      }
    } catch {
      // ignore fallback errors
    }
  }

  return !(await isPortOpen(port, 250))
}

async function waitForAgentHealth(port, authToken, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await localHttpRequest({
        port,
        method: 'GET',
        pathname: '/api/health',
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
        timeoutMs: 800,
      })
      if (res.ok) {
        return JSON.parse(res.body)
      }
    } catch {
      // keep polling until deadline
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  return null
}

async function runAgentInstall(scriptFilePath, rawArgv) {
  const installDir = getDefaultInstallDir()
  const installedScript = path.join(installDir, 'tool-build-agent.mjs')
  const legacyVbs = path.join(installDir, 'start-agent-hidden.vbs')

  fs.mkdirSync(installDir, { recursive: true })

  const resolvedSource = path.resolve(scriptFilePath)
  const resolvedDest = path.resolve(installedScript)
  if (resolvedSource.toLowerCase() !== resolvedDest.toLowerCase()) {
    fs.copyFileSync(resolvedSource, resolvedDest)
  }

  if (fs.existsSync(legacyVbs)) {
    try { fs.unlinkSync(legacyVbs) } catch { /* ignore */ }
  }

  if (IS_WIN) {
    const startCmd = path.join(installDir, 'start-agent.cmd')
    fs.writeFileSync(
      startCmd,
      `@echo off\r\n"${process.execPath}" "%~dp0tool-build-agent.mjs" --daemon\r\n`,
      'utf8',
    )
    for (const regArgs of buildWindowsRegistryCommands(process.execPath, resolvedDest)) {
      execFileSync('reg.exe', regArgs, { stdio: 'ignore', windowsHide: true })
    }
  } else {
    const startSh = path.join(installDir, 'start-agent.sh')
    const shContent = [
      '#!/usr/bin/env bash',
      'nohup node "$HOME/.tool-note/tool-build-agent.mjs" > "$HOME/.tool-note/agent.log" 2>&1 &',
      'echo "Started Tool Note Build Agent (log: $HOME/.tool-note/agent.log)"',
      '',
    ].join('\n')
    fs.writeFileSync(startSh, shContent, { encoding: 'utf8', mode: 0o755 })
    try { fs.chmodSync(startSh, 0o755) } catch { /* ignore */ }
  }

  console.log('[install] Dang khoi dong lai Local Build Agent...')
  const stopped = await stopExistingAgent(cliOpts.port, AUTH_TOKEN)
  if (!stopped) {
    console.error(`[install] Cong ${cliOpts.port} van dang bi chiem. Hay dong process cu thu cong roi chay lai.`)
    process.exitCode = 1
    return
  }

  const forwardArgs = buildForwardAgentArgs(rawArgv)
  const child = spawn(process.execPath, [resolvedDest, ...forwardArgs], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  })
  child.unref()

  const health = await waitForAgentHealth(cliOpts.port, AUTH_TOKEN, 4000)
  if (!health) {
    console.error(`[install] Agent da duoc cai nhung chua phan hoi tren http://${HOST}:${cliOpts.port}/api/health.`)
    process.exitCode = 1
    return
  }

  console.log('')
  console.log('======================================================')
  console.log(`  [OK] Tool Note Local Build Agent v${health.version || AGENT_VERSION}`)
  console.log('======================================================')
  console.log(`  URL:     http://${HOST}:${cliOpts.port}`)
  console.log(`  Proxy:   ${health.cloudProxy ? `${health.cloudProxy} (${health.cloudProxySource})` : 'direct'}`)
  try {
    const probeRes = await cloudHttpRequest('https://tool-note-api.thangdo-note.workers.dev/api/health', {
      timeoutMs: 6000,
    })
    console.log(`  Cloud:   OK (HTTP ${probeRes.status})`)
  } catch (err) {
    const detail = [err?.code, err?.statusCode, err?.message].filter(Boolean).join(' ')
    console.log(`  Cloud:   LOI (${detail || 'unknown error'})`)
  }
  console.log(`  Cai tai: ${resolvedDest}`)
  if (IS_WIN) {
    console.log('  Startup: HKCU\\...\\Run\\ToolNoteBuildAgent (node --daemon)')
    console.log('  Proto:   toolnote-agent:// (khong dung .vbs / PowerShell Bypass)')
  }
  console.log('======================================================')
  console.log('  Mo Tool Note -> Build Tool de tu dong ket noi!')
  console.log('')
  process.exitCode = 0
}

async function runAgentUninstall() {
  const installDir = getDefaultInstallDir()
  const legacyVbs = path.join(installDir, 'start-agent-hidden.vbs')

  await stopExistingAgent(cliOpts.port, AUTH_TOKEN)

  if (IS_WIN) {
    const deleteCmds = [
      ['delete', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', 'ToolNoteBuildAgent', '/f'],
      ['delete', 'HKCU\\Software\\Classes\\toolnote-agent', '/f'],
    ]
    for (const regArgs of deleteCmds) {
      try {
        execFileSync('reg.exe', regArgs, { stdio: 'ignore', windowsHide: true })
      } catch {
        // Key/value may already be absent
      }
    }
  }

  for (const filePath of [legacyVbs, PID_FILE_PATH]) {
    if (fs.existsSync(filePath)) {
      try { fs.unlinkSync(filePath) } catch { /* ignore */ }
    }
  }

  console.log('[OK] Da go dang ky Tool Note Local Build Agent.')
  process.exitCode = 0
}

const cliOpts = parseArgs(process.argv.slice(2))
const CONFIG_PATH =
  cliOpts.configPath ||
  (process.env.TOOL_NOTE_AGENT_CONFIG ? process.env.TOOL_NOTE_AGENT_CONFIG.trim() : '') ||
  path.join(os.homedir(), '.tool-note-build-agent.json')

function loadOrCreateToken(cliToken) {
  if (cliToken && cliToken.length >= 8) return cliToken
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'))
      if (raw && typeof raw.token === 'string' && raw.token.length >= 16) {
        return raw.token
      }
    }
  } catch {
    // Regenerate config below if unreadable
  }
  const token = crypto.randomBytes(32).toString('hex')
  try {
    fs.writeFileSync(CONFIG_PATH, JSON.stringify({ token, createdAt: new Date().toISOString() }, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    })
    if (!IS_WIN) {
      fs.chmodSync(CONFIG_PATH, 0o600)
    }
  } catch (err) {
    console.warn(`[build-agent] Could not save token to ${CONFIG_PATH}: ${err.message}`)
  }
  return token
}

const AUTH_TOKEN = loadOrCreateToken(cliOpts.token)
const EXTRA_ORIGINS = new Set(cliOpts.origins.filter(Boolean))
const EXTRA_CLOUD_APIS = new Set(cliOpts.cloudApis.filter(Boolean))

export function isAllowedOrigin(origin) {
  if (!origin) return true
  const normalized = origin.trim().replace(/\/+$/, '')
  if (EXTRA_ORIGINS.has(normalized)) return true
  if (normalized === 'https://thangdo-note.pages.dev') return true
  if (/^http:\/\/(localhost|127\.0\.0\.1):(5173|4173)$/i.test(normalized)) return true
  if (normalized === 'tauri://localhost' || normalized === 'http://tauri.localhost' || normalized === 'https://tauri.localhost') return true
  return false
}

const WINDOWS_PROXY_HIT_TTL_MS = 5 * 60 * 1000
const WINDOWS_PROXY_MISS_TTL_MS = 30_000
const windowsProxyCache = new Map()
let cachedWindowsCombinedCAs = null
let windowsCaAttempted = false

export function clearWindowsProxyCache() {
  windowsProxyCache.clear()
}

export function isTlsCertError(err) {
  const code = String(err?.code || '').toUpperCase()
  if (
    code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' ||
    code === 'SELF_SIGNED_CERT_IN_CHAIN' ||
    code === 'DEPTH_ZERO_SELF_SIGNED_CERT' ||
    code === 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY' ||
    code === 'UNABLE_TO_GET_ISSUER_CERT' ||
    code === 'CERT_UNTRUSTED'
  ) {
    return true
  }
  const msg = String(err?.message || '').toLowerCase()
  return (
    msg.includes('unable to verify the first certificate') ||
    msg.includes('self-signed certificate')
  )
}

export function derBase64LinesToPemList(output) {
  const pems = []
  for (const rawLine of String(output || '').split(/\r?\n/)) {
    const b64 = rawLine.trim()
    if (!b64 || b64.length < 32 || !/^[A-Za-z0-9+/=]+$/.test(b64)) continue
    const wrapped = b64.match(/.{1,64}/g)?.join('\n') || b64
    pems.push(`-----BEGIN CERTIFICATE-----\n${wrapped}\n-----END CERTIFICATE-----`)
  }
  return pems
}

export function parseNetshWinhttpProxy(output) {
  const text = String(output || '')
  if (!text || /direct access/i.test(text)) return null
  const serverMatch = text.match(/Proxy Server\(s\)\s*:\s*(.+)/i)
  if (!serverMatch) return null
  const proxyServer = serverMatch[1].trim()
  if (!proxyServer || /^\(none\)$/i.test(proxyServer)) return null
  let proxyOverride = ''
  const bypassMatch = text.match(/Bypass List\s*:\s*(.+)/i)
  if (bypassMatch) {
    const rawBypass = bypassMatch[1].trim()
    if (rawBypass && !/^\(none\)$/i.test(rawBypass)) {
      proxyOverride = rawBypass
    }
  }
  return { proxyServer, proxyOverride }
}

function loadWindowsCombinedRootCAs() {
  if (!IS_WIN) return null
  if (windowsCaAttempted) return cachedWindowsCombinedCAs
  windowsCaAttempted = true
  try {
    const out = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'Get-ChildItem Cert:\\LocalMachine\\Root,Cert:\\CurrentUser\\Root -ErrorAction SilentlyContinue | ForEach-Object { [Convert]::ToBase64String($_.RawData) }',
      ],
      {
        encoding: 'utf8',
        timeout: 4000,
        windowsHide: true,
        maxBuffer: 8 * 1024 * 1024,
      },
    )
    const winPems = derBase64LinesToPemList(out)
    if (winPems.length > 0) {
      cachedWindowsCombinedCAs = [...tls.rootCertificates, ...winPems]
    }
  } catch {
    // Keep default Node root certificates
  }
  return cachedWindowsCombinedCAs
}

export function isLoopbackHost(hostname) {
  const h = String(hostname || '').trim().replace(/^\[|\]$/g, '').toLowerCase()
  if (!h) return false
  return (
    h === 'localhost' ||
    h === '127.0.0.1' ||
    h === '::1' ||
    h.startsWith('127.') ||
    h.endsWith('.localhost')
  )
}

export function normalizeProxyUrl(raw) {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed || /[\s\r\n]/.test(trimmed)) return null
  const withScheme = trimmed.includes('://') ? trimmed : `http://${trimmed}`
  let u
  try {
    u = new URL(withScheme)
  } catch {
    return null
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
  if (!u.hostname) return null
  const defaultPort = u.protocol === 'https:' ? 443 : 80
  const port = u.port ? Number.parseInt(u.port, 10) : defaultPort
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null
  const username = u.username ? decodeURIComponent(u.username) : ''
  const password = u.password ? decodeURIComponent(u.password) : ''
  return {
    url: u.href.replace(/\/+$/, ''),
    protocol: u.protocol,
    hostname: u.hostname,
    port,
    username,
    password,
    displayUrl: `${u.protocol}//${u.hostname}:${port}`,
  }
}

export function parseWindowsProxyServerString(rawProxyServer, targetScheme = 'https') {
  const trimmed = String(rawProxyServer || '').trim()
  if (!trimmed) return null
  if (trimmed.includes('=')) {
    const schemeMap = {}
    for (const part of trimmed.split(';')) {
      const idx = part.indexOf('=')
      if (idx <= 0) continue
      const k = part.slice(0, idx).trim().toLowerCase()
      const v = part.slice(idx + 1).trim()
      if (k && v) schemeMap[k] = v
    }
    let normalizedScheme = String(targetScheme || 'https').trim().toLowerCase().replace(/:$/, '')
    if (normalizedScheme === 'wss') normalizedScheme = 'https'
    else if (normalizedScheme === 'ws') normalizedScheme = 'http'
    const selected = normalizedScheme === 'https'
      ? (schemeMap.https || schemeMap.http || null)
      : (schemeMap.http || null)
    return selected ? normalizeProxyUrl(selected) : null
  }
  return normalizeProxyUrl(trimmed)
}

export function parseWindowsRegInternetSettings(regOutput) {
  let proxyEnable = false
  let proxyServer = ''
  let proxyOverride = ''
  let autoConfigUrl = ''
  for (const line of String(regOutput || '').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z0-9_]+)\s+REG_[A-Z_]+\s+(.*)$/)
    if (!match) continue
    const key = match[1].toLowerCase()
    const val = match[2].trim()
    if (key === 'proxyenable') {
      proxyEnable = val === '0x1' || val === '1'
    } else if (key === 'proxyserver') {
      proxyServer = val
    } else if (key === 'proxyoverride') {
      proxyOverride = val
    } else if (key === 'autoconfigurl') {
      autoConfigUrl = val
    }
  }
  return { proxyEnable, proxyServer, proxyOverride, autoConfigUrl }
}

export function isNoProxyMatch(targetUrl, noProxyStr) {
  let parsed
  try {
    parsed = new URL(targetUrl)
  } catch {
    return true
  }
  if (isLoopbackHost(parsed.hostname)) return true
  if (!noProxyStr || typeof noProxyStr !== 'string') return false

  const targetHost = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  const isSecureTarget = parsed.protocol === 'https:' || parsed.protocol === 'wss:'
  const targetPort = String(parsed.port || (isSecureTarget ? 443 : 80))

  for (const rawEntry of noProxyStr.split(/[,;\s]+/)) {
    const token = rawEntry.trim().toLowerCase()
    if (!token) continue
    if (token === '*') return true
    if (token === '<local>') {
      if (!targetHost.includes('.')) return true
      continue
    }
    let patternHost = token
    let patternPort = null
    if (token.startsWith('[')) {
      const m = token.match(/^\[([^\]]+)\](?::(\d+))?$/)
      if (!m) continue
      patternHost = m[1]
      patternPort = m[2] || null
    } else {
      const firstColon = token.indexOf(':')
      if (firstColon > 0 && firstColon === token.lastIndexOf(':')) {
        patternHost = token.slice(0, firstColon)
        patternPort = token.slice(firstColon + 1)
      }
    }
    if (patternPort && patternPort !== targetPort) continue
    if (!patternHost) continue
    if (patternHost.includes('*')) {
      const escaped = patternHost.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
      if (new RegExp(`^${escaped}$`, 'i').test(targetHost)) return true
    } else if (patternHost.startsWith('.')) {
      if (targetHost === patternHost.slice(1) || targetHost.endsWith(patternHost)) return true
    } else if (targetHost === patternHost || targetHost.endsWith(`.${patternHost}`)) {
      return true
    }
  }
  return false
}

function detectWindowsSystemProxy(targetUrl) {
  if (!IS_WIN) return null
  let parsed
  try {
    parsed = new URL(targetUrl)
  } catch {
    return null
  }
  const cacheKey = `${parsed.protocol}//${parsed.host}`
  const cached = windowsProxyCache.get(cacheKey)
  if (cached) {
    const ttl = cached.value ? WINDOWS_PROXY_HIT_TTL_MS : WINDOWS_PROXY_MISS_TTL_MS
    if (Date.now() - cached.ts < ttl) {
      return cached.value
    }
  }
  let resolved = null

  const regKeys = [
    {
      path: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings',
      source: 'windows-hkcu',
    },
    {
      path: 'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings',
      source: 'windows-hklm',
    },
  ]
  for (const regEntry of regKeys) {
    if (resolved) break
    try {
      const regOutput = execFileSync(
        'reg',
        ['query', regEntry.path],
        { encoding: 'utf8', timeout: 2500, windowsHide: true },
      )
      const settings = parseWindowsRegInternetSettings(regOutput)
      if (settings.proxyEnable && settings.proxyServer) {
        if (!isNoProxyMatch(targetUrl, settings.proxyOverride)) {
          const proxy = parseWindowsProxyServerString(settings.proxyServer, parsed.protocol)
          if (proxy) resolved = { ...proxy, source: regEntry.source }
        }
      }
    } catch {
      // continue to next probe
    }
  }

  if (!resolved) {
    try {
      const probeScheme = parsed.protocol === 'wss:' ? 'https:' : parsed.protocol === 'ws:' ? 'http:' : parsed.protocol
      const probeUrl = `${probeScheme}//${parsed.host}${parsed.pathname || '/'}`
      const psOutput = execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          '[System.Net.WebRequest]::GetSystemWebProxy().GetProxy($env:TOOL_NOTE_PROXY_PROBE).AbsoluteUri',
        ],
        {
          encoding: 'utf8',
          timeout: 3500,
          windowsHide: true,
          env: { ...process.env, TOOL_NOTE_PROXY_PROBE: probeUrl },
        },
      ).trim()
      if (psOutput && psOutput.toLowerCase() !== probeUrl.toLowerCase()) {
        let sameOrigin = false
        try {
          const pOut = new URL(psOutput)
          const pProbe = new URL(probeUrl)
          sameOrigin = pOut.origin.toLowerCase() === pProbe.origin.toLowerCase()
        } catch {
          sameOrigin = false
        }
        if (!sameOrigin) {
          const proxy = normalizeProxyUrl(psOutput)
          if (proxy) resolved = { ...proxy, source: 'windows-system' }
        }
      }
    } catch {
      // continue to WinHTTP probe
    }
  }

  if (!resolved) {
    try {
      const winhttpOut = execFileSync(
        'netsh',
        ['winhttp', 'show', 'proxy'],
        { encoding: 'utf8', timeout: 2500, windowsHide: true },
      )
      const parsedWinhttp = parseNetshWinhttpProxy(winhttpOut)
      if (parsedWinhttp && !isNoProxyMatch(targetUrl, parsedWinhttp.proxyOverride)) {
        const proxy = parseWindowsProxyServerString(parsedWinhttp.proxyServer, parsed.protocol)
        if (proxy) resolved = { ...proxy, source: 'windows-winhttp' }
      }
    } catch {
      // ignore WinHTTP probe failure
    }
  }

  windowsProxyCache.set(cacheKey, { ts: Date.now(), value: resolved })
  return resolved
}

export function resolveOutboundProxy(targetUrl, options = {}) {
  let parsed
  try {
    parsed = new URL(targetUrl)
  } catch {
    return null
  }
  if (isLoopbackHost(parsed.hostname)) return null

  const cliProxy = options.cliProxy !== undefined ? options.cliProxy : cliOpts.proxy
  const env = options.env !== undefined ? options.env : process.env
  const systemProxyResolver =
    options.systemProxyResolver !== undefined
      ? options.systemProxyResolver
      : IS_WIN
        ? detectWindowsSystemProxy
        : null

  if (typeof cliProxy === 'string' && cliProxy.trim()) {
    const trimmed = cliProxy.trim()
    if (/^(direct|none)$/i.test(trimmed)) return null
    const parsedProxy = normalizeProxyUrl(trimmed)
    if (parsedProxy) return { ...parsedProxy, source: 'cli' }
  }

  const noProxyVal = env?.NO_PROXY || env?.no_proxy || ''
  if (noProxyVal && isNoProxyMatch(targetUrl, noProxyVal)) {
    return null
  }

  const isSecureTarget = parsed.protocol === 'https:' || parsed.protocol === 'wss:'
  const envKeys = isSecureTarget
    ? ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy']
    : ['HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy']
  for (const key of envKeys) {
    const rawVal = env?.[key]
    if (typeof rawVal !== 'string' || !rawVal.trim()) continue
    const parsedProxy = normalizeProxyUrl(rawVal)
    if (parsedProxy) return { ...parsedProxy, source: `env:${key}` }
  }

  if (typeof systemProxyResolver === 'function') {
    const sysProxy = systemProxyResolver(targetUrl)
    if (sysProxy) return sysProxy
  }
  return null
}

function buildProxyAuthHeader(proxy) {
  if (!proxy || (!proxy.username && !proxy.password)) return null
  const token = Buffer.from(`${proxy.username}:${proxy.password}`).toString('base64')
  return `Basic ${token}`
}

function formatHostForAuthority(hostname, port) {
  const bare = String(hostname || '').replace(/^\[|\]$/g, '')
  const hostPart = bare.includes(':') ? `[${bare}]` : bare
  return `${hostPart}:${port}`
}

function openHttpProxyTunnel(proxy, targetHost, targetPort, timeoutMs = 15000, tlsCa = null, opts = {}) {
  return new Promise((resolve, reject) => {
    const proxyHost = String(proxy.hostname || '').replace(/^\[|\]$/g, '')
    const isProxySecure = proxy.protocol === 'https:'
    const authority = formatHostForAuthority(targetHost, targetPort)
    const proxyConnectTimeoutMs = Number(opts?.proxyConnectTimeoutMs) > 0 ? Number(opts.proxyConnectTimeoutMs) : 0
    const sock = isProxySecure
      ? tls.connect({
          host: proxyHost,
          port: proxy.port,
          servername: proxyHost,
          rejectUnauthorized: true,
          ...(tlsCa ? { ca: tlsCa } : {}),
        })
      : net.connect({ host: proxyHost, port: proxy.port })

    let settled = false
    let connected = false
    let buf = Buffer.alloc(0)
    let timer = null
    let connectTimer = null

    const cleanup = () => {
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
      if (connectTimer !== null) {
        clearTimeout(connectTimer)
        connectTimer = null
      }
      sock.removeListener('data', onData)
      sock.removeListener('error', onError)
      sock.removeListener('close', onClose)
      sock.removeListener(isProxySecure ? 'secureConnect' : 'connect', onConnect)
    }

    const fail = (message, statusCode, meta = {}) => {
      if (settled) return
      settled = true
      cleanup()
      if (!sock.destroyed) sock.destroy()
      const err = new Error(message)
      err.isProxyError = true
      if (statusCode) err.statusCode = statusCode
      if (meta.isProxyUnreachable) err.isProxyUnreachable = true
      if (meta.code) err.code = meta.code
      reject(err)
    }

    timer = setTimeout(() => {
      fail(`Proxy CONNECT timeout (${Math.round(timeoutMs / 1000)}s)`, undefined, {
        isProxyUnreachable: !connected,
        code: 'ETIMEDOUT',
      })
    }, timeoutMs)
    if (typeof timer.unref === 'function') timer.unref()

    if (proxyConnectTimeoutMs > 0 && proxyConnectTimeoutMs < timeoutMs) {
      connectTimer = setTimeout(() => {
        if (!connected) {
          fail(`Proxy unreachable timeout (${Math.round(proxyConnectTimeoutMs / 1000)}s)`, undefined, {
            isProxyUnreachable: true,
            code: 'ETIMEDOUT',
          })
        }
      }, proxyConnectTimeoutMs)
      if (typeof connectTimer.unref === 'function') connectTimer.unref()
    }

    const onConnect = () => {
      connected = true
      if (connectTimer !== null) {
        clearTimeout(connectTimer)
        connectTimer = null
      }
      const lines = [
        `CONNECT ${authority} HTTP/1.1`,
        `Host: ${authority}`,
        'Proxy-Connection: Keep-Alive',
        `User-Agent: ToolNoteBuildAgent/${AGENT_VERSION}`,
      ]
      const authHeader = buildProxyAuthHeader(proxy)
      if (authHeader) lines.push(`Proxy-Authorization: ${authHeader}`)
      lines.push('', '')
      sock.write(lines.join('\r\n'))
    }

    const onData = (chunk) => {
      if (settled) return
      buf = Buffer.concat([buf, chunk])
      const headerEnd = buf.indexOf('\r\n\r\n')
      if (headerEnd < 0) {
        if (buf.length > 16384) {
          fail('Proxy CONNECT response header too large')
        }
        return
      }
      const headerStr = buf.subarray(0, headerEnd).toString('utf8')
      const statusLine = headerStr.split('\r\n')[0] || ''
      const statusMatch = statusLine.match(/^HTTP\/1\.\d\s+(\d{3})/)
      const statusCode = statusMatch ? Number.parseInt(statusMatch[1], 10) : 0
      if (statusCode !== 200) {
        fail(`Proxy CONNECT failed (${statusCode || statusLine})`, statusCode || undefined)
        return
      }
      const head = buf.subarray(headerEnd + 4)
      settled = true
      cleanup()
      resolve({ socket: sock, head })
    }

    const onError = (err) => {
      fail(`Proxy connection error: ${err?.message || err}`, undefined, {
        isProxyUnreachable: !connected,
        code: err?.code,
      })
    }

    const onClose = () => {
      fail('Proxy connection closed unexpectedly', undefined, {
        isProxyUnreachable: !connected,
      })
    }

    sock.once(isProxySecure ? 'secureConnect' : 'connect', onConnect)
    sock.on('data', onData)
    sock.on('error', onError)
    sock.on('close', onClose)
  })
}

export async function cloudHttpRequest(
  urlStr,
  options = {},
) {
  const {
    method = 'GET',
    headers = {},
    body = null,
    timeoutMs = 15000,
    proxyUrl,
    signal,
    _ca = null,
    _caRetried = false,
  } = options
  if (signal?.aborted) {
    const abortErr = new Error('The operation was aborted')
    abortErr.name = 'AbortError'
    throw abortErr
  }
  const parsed = new URL(urlStr)
  const isSecure = parsed.protocol === 'https:'
  const targetPort = Number(parsed.port || (isSecure ? 443 : 80))
  const targetHost = parsed.hostname.replace(/^\[|\]$/g, '')
  const activeCa = _ca || cachedWindowsCombinedCAs

  let proxy = null
  if (proxyUrl === null || proxyUrl === false) {
    proxy = null
  } else if (typeof proxyUrl === 'string') {
    proxy = normalizeProxyUrl(proxyUrl)
  } else {
    proxy = resolveOutboundProxy(urlStr)
  }

  let rawTunnel = null
  let tunneledTlsSocket = null
  let reqHeaders = { ...headers }
  if (!reqHeaders['User-Agent'] && !reqHeaders['user-agent']) {
    reqHeaders['User-Agent'] = `ToolNoteBuildAgent/${AGENT_VERSION}`
  }

  const performOnce = async () => {
    let tunnelAgent = null
    if (proxy && isSecure) {
      const tunneled = await openHttpProxyTunnel(proxy, parsed.hostname, targetPort, timeoutMs, activeCa)
      rawTunnel = tunneled.socket
      const head = tunneled.head
      if (signal?.aborted) {
        if (!rawTunnel.destroyed) rawTunnel.destroy()
        const abortErr = new Error('The operation was aborted')
        abortErr.name = 'AbortError'
        throw abortErr
      }
      if (!reqHeaders.Connection && !reqHeaders.connection) {
        reqHeaders.Connection = 'close'
      }
      // Node's https.request ignores reqOpts.createConnection when `agent: false` is set.
      // Use a dedicated one-shot https.Agent so TLS always routes through the CONNECT tunnel.
      tunnelAgent = new https.Agent({ keepAlive: false })
      tunnelAgent.createConnection = () => {
        if (head && head.length > 0) {
          rawTunnel.unshift(head)
        }
        tunneledTlsSocket = tls.connect({
          socket: rawTunnel,
          servername: targetHost,
          rejectUnauthorized: true,
          ...(activeCa ? { ca: activeCa } : {}),
        })
        return tunneledTlsSocket
      }
    }

    const makeReqOptions = () => {
      if (!proxy) {
        return {
          transport: isSecure ? https : http,
          reqOpts: {
            hostname: targetHost,
            port: targetPort,
            path: `${parsed.pathname}${parsed.search}`,
            method,
            headers: reqHeaders,
            agent: false,
            timeout: timeoutMs,
            ...(isSecure && activeCa ? { ca: activeCa } : {}),
          },
        }
      }
      if (isSecure) {
        return {
          transport: https,
          reqOpts: {
            hostname: targetHost,
            port: targetPort,
            path: `${parsed.pathname}${parsed.search}`,
            method,
            headers: reqHeaders,
            agent: tunnelAgent,
            timeout: timeoutMs,
          },
        }
      }
      const authHeader = buildProxyAuthHeader(proxy)
      if (authHeader && !reqHeaders['Proxy-Authorization'] && !reqHeaders['proxy-authorization']) {
        reqHeaders['Proxy-Authorization'] = authHeader
      }
      if (!reqHeaders.Host && !reqHeaders.host) {
        reqHeaders.Host = parsed.host
      }
      const proxyHost = String(proxy.hostname || '').replace(/^\[|\]$/g, '')
      return {
        transport: proxy.protocol === 'https:' ? https : http,
        reqOpts: {
          hostname: proxyHost,
          port: proxy.port,
          path: urlStr,
          method,
          headers: reqHeaders,
          agent: false,
          timeout: timeoutMs,
          ...(proxy.protocol === 'https:' && activeCa ? { ca: activeCa } : {}),
        },
      }
    }

    return new Promise((resolve, reject) => {
      const { transport, reqOpts } = makeReqOptions()
      let settled = false
      let req = null
      let overallTimer = null

      const destroyAll = (err) => {
        if (req) req.destroy(err)
        if (tunneledTlsSocket && !tunneledTlsSocket.destroyed) tunneledTlsSocket.destroy()
        if (rawTunnel && !rawTunnel.destroyed) rawTunnel.destroy()
      }

      const finish = (fn, val) => {
        if (settled) return
        settled = true
        if (overallTimer !== null) {
          clearTimeout(overallTimer)
          overallTimer = null
        }
        if (signal) signal.removeEventListener('abort', onAbort)
        fn(val)
      }

      const onAbort = () => {
        const abortErr = new Error('The operation was aborted')
        abortErr.name = 'AbortError'
        destroyAll(abortErr)
        finish(reject, abortErr)
      }
      if (signal) signal.addEventListener('abort', onAbort, { once: true })

      overallTimer = setTimeout(() => {
        const err = new Error(`Cloud HTTP request timeout (${Math.round(timeoutMs / 1000)}s)`)
        err.code = 'ETIMEDOUT'
        destroyAll(err)
        finish(reject, err)
      }, timeoutMs)
      if (typeof overallTimer.unref === 'function') overallTimer.unref()

      req = transport.request(reqOpts, (res) => {
        const chunks = []
        res.on('data', (chunk) => chunks.push(chunk))
        res.on('end', () => {
          const bodyStr = Buffer.concat(chunks).toString('utf8')
          const status = res.statusCode || 0
          finish(resolve, {
            ok: status >= 200 && status < 300,
            status,
            statusText: res.statusMessage || '',
            headers: res.headers,
            text: async () => bodyStr,
            json: async () => JSON.parse(bodyStr),
          })
        })
        res.on('error', (err) => finish(reject, err))
      })

      req.on('timeout', () => {
        const err = new Error(`Cloud HTTP request timeout (${Math.round(timeoutMs / 1000)}s)`)
        err.code = 'ETIMEDOUT'
        destroyAll(err)
        finish(reject, err)
      })
      req.on('error', (err) => finish(reject, err))

      if (body !== null && body !== undefined) {
        req.write(body)
      }
      req.end()
    })
  }

  try {
    return await performOnce()
  } catch (err) {
    if (isSecure && IS_WIN && !_caRetried && isTlsCertError(err)) {
      const combinedCa = loadWindowsCombinedRootCAs()
      if (combinedCa && combinedCa.length > 0) {
        return cloudHttpRequest(urlStr, { ...options, _ca: combinedCa, _caRetried: true })
      }
    }
    throw err
  }
}

const pairRateLimitTimestamps = []
export function checkPairRateLimit(now = Date.now(), maxAttempts = 10, windowMs = 5 * 60 * 1000) {
  while (pairRateLimitTimestamps.length > 0 && now - pairRateLimitTimestamps[0] >= windowMs) {
    pairRateLimitTimestamps.shift()
  }
  if (pairRateLimitTimestamps.length >= maxAttempts) {
    return false
  }
  pairRateLimitTimestamps.push(now)
  return true
}

export async function verifyPairCloudIdentity({
  userJwt,
  cloudApiBase,
  pairedUid,
  fetchImpl = cloudHttpRequest,
}) {
  const token = String(userJwt || '').trim()
  if (!token || token.split('.').length !== 3) {
    return { ok: false, status: 401, error: 'Thiếu hoặc sai định dạng JWT tài khoản Tool Note để ghép nối.' }
  }
  const apiBase = String(cloudApiBase || 'https://tool-note-api.thangdo-note.workers.dev')
    .trim()
    .replace(/\/+$/, '')
  if (!isValidCloudApiBase(apiBase)) {
    return { ok: false, status: 403, error: `Cloud API base không được phép: ${apiBase}` }
  }
  const detectedProxy = resolveOutboundProxy(`${apiBase}/api/auth/me`)
  const proxyTag = detectedProxy
    ? `via ${detectedProxy.displayUrl} (${detectedProxy.source})`
    : 'direct'
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 12000)
  try {
    const res = await fetchImpl(`${apiBase}/api/auth/me`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    })
    if (!res.ok) {
      if (res.status === 401) {
        return { ok: false, status: 401, error: 'JWT không hợp lệ hoặc đã hết hạn.' }
      }
      const snippet = typeof res.text === 'function'
        ? (await res.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 160)
        : ''
      return {
        ok: false,
        status: res.status === 407 ? 502 : res.status,
        error: `Cloud API trả về HTTP ${res.status} (${proxyTag})${snippet ? `: ${snippet}` : ''}`,
      }
    }
    const data = await res.json()
    const user = data?.user
    if (!user || typeof user.uid !== 'string' || !user.uid.trim()) {
      return { ok: false, status: 401, error: 'Phản hồi xác thực tài khoản không hợp lệ.' }
    }
    if (user.status !== 'approved') {
      return { ok: false, status: 403, error: 'Tài khoản chưa được phê duyệt.' }
    }
    const hasBuildPerm = user.role === 'admin' || user.permissions?.buildTool === true
    if (!hasBuildPerm) {
      return { ok: false, status: 403, error: 'Tài khoản chưa được cấp quyền Build Tool.' }
    }
    if (pairedUid && user.uid !== pairedUid) {
      return { ok: false, status: 403, error: 'Agent trên máy này đang ghép nối với một tài khoản khác.' }
    }
    return { ok: true, status: 200, user }
  } catch (err) {
    const detail = [err?.code, err?.statusCode, err?.message || err].filter(Boolean).join(' ')
    const authHint = err?.statusCode === 407
      ? ' — Proxy yêu cầu xác thực, hãy chạy agent với --proxy http://user:pass@host:port'
      : ''
    return {
      ok: false,
      status: 502,
      error: `Không xác minh được JWT qua Cloud API (${proxyTag}): ${detail}${authHint}`,
    }
  } finally {
    clearTimeout(timer)
  }
}

function setCorsHeaders(req, res) {
  const origin = req.headers.origin
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Vary', 'Origin')
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Tool-Note-Pair, X-Tool-Note-User-Jwt')
  res.setHeader('Access-Control-Allow-Private-Network', 'true')
  res.setHeader('Access-Control-Max-Age', '86400')
}

function verifyBearerToken(req) {
  const header = req.headers.authorization || ''
  if (!header.startsWith('Bearer ')) return false
  const provided = header.slice(7).trim()
  if (!provided) return false
  const a = Buffer.from(provided, 'utf8')
  const b = Buffer.from(AUTH_TOKEN, 'utf8')
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(data))
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    req.on('data', (chunk) => {
      total += chunk.length
      if (total > MAX_BODY_BYTES) {
        reject(new Error('Request body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({})
        return
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        reject(new Error('Invalid JSON body'))
      }
    })
    req.on('error', reject)
  })
}

function expandHome(inputPath) {
  if (!inputPath || typeof inputPath !== 'string') return ''
  let trimmed = inputPath.trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    trimmed = trimmed.slice(1, -1).trim()
  }
  if (trimmed === '~') return os.homedir()
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return path.join(os.homedir(), trimmed.slice(2))
  }
  return trimmed
}

function probeExecutable(cmd, args = ['--version']) {
  try {
    execFileSync(cmd, args, { stdio: 'ignore', windowsHide: true, timeout: 3000 })
    return true
  } catch {
    return false
  }
}

function findGitBashOnWindows() {
  const candidates = [
    'C:\\Program Files\\Git\\bin\\bash.exe',
    'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
  ]
  if (process.env.LOCALAPPDATA) {
    candidates.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'Git', 'bin', 'bash.exe'))
  }
  try {
    const whereOut = execFileSync('where.exe', ['git'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 3000,
    })
    for (const line of whereOut.split(/\r?\n/)) {
      const gitExe = line.trim()
      if (!gitExe) continue
      const gitDir = path.dirname(gitExe)
      candidates.push(path.resolve(gitDir, '..', 'bin', 'bash.exe'))
      candidates.push(path.resolve(gitDir, '..', 'usr', 'bin', 'bash.exe'))
    }
  } catch {
    // ignore if git not on PATH
  }
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate
    }
  }
  return null
}

function detectShells() {
  const shells = []
  if (IS_WIN) {
    const gitBash = findGitBashOnWindows()
    if (gitBash) {
      shells.push({ id: 'git-bash', label: 'Git Bash', bin: gitBash })
    }
    if (probeExecutable('pwsh.exe', ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'])) {
      shells.push({ id: 'pwsh', label: 'PowerShell 7+', bin: 'pwsh.exe' })
    }
    shells.push({ id: 'powershell', label: 'Windows PowerShell', bin: 'powershell.exe' })
    if (probeExecutable('wsl.exe', ['--status'])) {
      shells.push({ id: 'wsl', label: 'WSL (bash)', bin: 'wsl.exe' })
    }
  } else {
    if (fs.existsSync('/bin/bash')) {
      shells.push({ id: 'bash', label: 'Bash (/bin/bash)', bin: '/bin/bash' })
    }
    if (fs.existsSync('/bin/zsh')) {
      shells.push({ id: 'zsh', label: 'Zsh (/bin/zsh)', bin: '/bin/zsh' })
    }
    const envShell = process.env.SHELL
    if (envShell && fs.existsSync(envShell) && !shells.some((s) => s.bin === envShell)) {
      shells.push({ id: path.basename(envShell), label: envShell, bin: envShell })
    }
    if (shells.length === 0) {
      shells.push({ id: 'sh', label: 'sh (/bin/sh)', bin: '/bin/sh' })
    }
  }
  const defaultShell = IS_WIN
    ? (shells.find((s) => s.id === 'git-bash')?.id || 'powershell')
    : (shells.find((s) => s.id === 'bash')?.id || shells[0].id)
  return { defaultShell, detectedShells: shells }
}

const SHELL_INFO = detectShells()

function resolveShell(requested) {
  const reqId = (requested || 'auto').toLowerCase()
  const targetId = reqId === 'auto' ? SHELL_INFO.defaultShell : reqId
  const found = SHELL_INFO.detectedShells.find((s) => s.id === targetId)
  if (found) return found
  if (targetId === 'powershell' && IS_WIN) {
    return { id: 'powershell', label: 'Windows PowerShell', bin: 'powershell.exe' }
  }
  if (targetId === 'pwsh' && IS_WIN) {
    return { id: 'pwsh', label: 'PowerShell 7+', bin: 'pwsh.exe' }
  }
  if (targetId === 'wsl' && IS_WIN) {
    return { id: 'wsl', label: 'WSL (bash)', bin: 'wsl.exe' }
  }
  if (targetId === 'bash' && !IS_WIN) {
    return { id: 'bash', label: 'Bash', bin: '/bin/bash' }
  }
  if (targetId === 'zsh' && !IS_WIN) {
    return { id: 'zsh', label: 'Zsh', bin: '/bin/zsh' }
  }
  return SHELL_INFO.detectedShells[0] || { id: IS_WIN ? 'powershell' : 'bash', label: 'Default', bin: IS_WIN ? 'powershell.exe' : '/bin/sh' }
}

function buildSpawnEnv(shellSpec, extraEnv) {
  const env = {
    ...process.env,
    FORCE_COLOR: '1',
    CLICOLOR_FORCE: '1',
  }
  if (IS_WIN) {
    const homeFwd = os.homedir().replace(/\\/g, '/')
    if (shellSpec.id === 'git-bash') {
      env.HOME = homeFwd
    }
  }
  const safeExtra = sanitizeSpawnExtraEnv(extraEnv)
  Object.assign(env, safeExtra)
  return env
}

function stripOuterQuotes(value) {
  const trimmed = String(value || '').trim()
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim()
  }
  return trimmed
}

export function normalizeDockerRegistryHost(rawServer) {
  const stripped = stripOuterQuotes(rawServer)
  if (!stripped) return ''
  return stripped.replace(/^https?:\/\//i, '').replace(/\/.*$/, '').trim()
}

function splitShellSegments(command) {
  const segments = []
  let current = ''
  let quote = ''
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i]
    if (quote === "'") {
      current += ch
      if (ch === "'") quote = ''
      continue
    }
    if (quote === '"') {
      current += ch
      if (ch === '\\' && i + 1 < command.length) {
        i += 1
        current += command[i]
      } else if (ch === '"') {
        quote = ''
      }
      continue
    }
    if (ch === '\\' && i + 1 < command.length) {
      current += ch + command[i + 1]
      i += 1
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      current += ch
      continue
    }
    if (ch === '\n' || ch === '\r' || ch === ';') {
      if (current.trim()) segments.push(current.trim())
      current = ''
      continue
    }
    if ((ch === '&' && command[i + 1] === '&') || (ch === '|' && command[i + 1] === '|')) {
      if (current.trim()) segments.push(current.trim())
      current = ''
      i += 1
      continue
    }
    if (ch === '|') {
      if (current.trim()) segments.push(current.trim())
      current = ''
      continue
    }
    current += ch
  }
  if (current.trim()) segments.push(current.trim())
  return segments
}

function tokenizeShellSegment(segment) {
  const tokens = []
  let current = ''
  let hasToken = false
  let quote = ''
  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i]
    if (quote === "'") {
      if (ch === "'") {
        quote = ''
      } else {
        current += ch
      }
      hasToken = true
      continue
    }
    if (quote === '"') {
      if (ch === '\\' && i + 1 < segment.length && (segment[i + 1] === '"' || segment[i + 1] === '\\')) {
        i += 1
        current += segment[i]
      } else if (ch === '"') {
        quote = ''
      } else {
        current += ch
      }
      hasToken = true
      continue
    }
    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current)
        current = ''
        hasToken = false
      }
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      hasToken = true
      continue
    }
    current += ch
    hasToken = true
  }
  if (hasToken) tokens.push(current)
  return tokens
}

const DOCKER_GLOBAL_VALUE_FLAGS = new Set([
  '-H',
  '--host',
  '-c',
  '--context',
  '-l',
  '--log-level',
  '--config',
  '--tlscacert',
  '--tlscert',
  '--tlskey',
])

const DOCKER_LOGIN_VALUE_FLAGS = new Set(['-u', '--username', '-p', '--password'])

export function extractDockerConfigLoginTargets(command) {
  if (!command || typeof command !== 'string') return []
  const targets = []
  const seen = new Set()
  const segments = splitShellSegments(command)

  for (const segment of segments) {
    const tokens = tokenizeShellSegment(segment)
    let i = 0
    while (i < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i])) {
      i += 1
    }
    if (i >= tokens.length || !/^docker(?:\.exe)?$/i.test(tokens[i])) continue
    i += 1

    let configDir = ''
    let subcommand = ''
    while (i < tokens.length) {
      const tok = tokens[i]
      if (tok.startsWith('--config=')) {
        configDir = tok.slice('--config='.length)
        i += 1
        continue
      }
      if (tok === '--config') {
        if (i + 1 < tokens.length) {
          configDir = tokens[i + 1]
          i += 2
          continue
        }
        i += 1
        continue
      }
      if (DOCKER_GLOBAL_VALUE_FLAGS.has(tok)) {
        i += 2
        continue
      }
      if (tok.startsWith('-')) {
        i += 1
        continue
      }
      subcommand = tok.toLowerCase()
      i += 1
      break
    }

    if (subcommand !== 'login' || !configDir.trim()) continue

    let rawServer = ''
    while (i < tokens.length) {
      const tok = tokens[i]
      if (DOCKER_LOGIN_VALUE_FLAGS.has(tok)) {
        i += 2
        continue
      }
      if (tok.startsWith('-')) {
        i += 1
        continue
      }
      rawServer = tok
      break
    }

    const registry = normalizeDockerRegistryHost(rawServer) || 'index.docker.io'
    const dedupKey = `${configDir}\0${registry}`
    if (seen.has(dedupKey)) continue
    seen.add(dedupKey)
    targets.push({ configDir, registry })
  }

  return targets
}

export function resolveDockerConfigDir(
  rawConfigDir,
  { homeDir = os.homedir(), cwd = '', isWindows = IS_WIN } = {},
) {
  let expanded = stripOuterQuotes(rawConfigDir)
  if (!expanded) return null
  if (expanded === '~') {
    expanded = homeDir
  } else if (expanded.startsWith('~/') || expanded.startsWith('~\\')) {
    expanded = path.join(homeDir, expanded.slice(2))
  }
  expanded = expanded
    .replace(/\$env:HOME(?![A-Za-z0-9_])/gi, () => homeDir)
    .replace(/\$\{HOME\}/g, () => homeDir)
    .replace(/\$HOME(?![A-Za-z0-9_])/g, () => homeDir)
    .replace(/\$env:USERPROFILE(?![A-Za-z0-9_])/gi, () => homeDir)
    .replace(/\$\{USERPROFILE\}/g, () => homeDir)
    .replace(/\$USERPROFILE(?![A-Za-z0-9_])/g, () => homeDir)
    .replace(/%USERPROFILE%/gi, () => homeDir)

  if (!isWindows) {
    expanded = expanded.replace(/\\/g, '/')
  }

  if (/[$%`]/.test(expanded)) return null

  const isAbs = path.isAbsolute(expanded) || /^[A-Za-z]:[\\/]/.test(expanded)
  let resolved
  if (isAbs) {
    resolved = path.resolve(expanded)
  } else if (cwd && typeof cwd === 'string' && cwd.trim()) {
    resolved = path.resolve(cwd, expanded)
  } else {
    return null
  }

  if (resolved === path.parse(resolved).root) return null

  const defaultDockerDir = path.resolve(homeDir, '.docker')
  const matchesDefault = isWindows
    ? resolved.toLowerCase() === defaultDockerDir.toLowerCase()
    : resolved === defaultDockerDir
  if (matchesDefault) return null

  return resolved
}

export function ensureIsolatedDockerConfigsForCommand(
  command,
  { homeDir = os.homedir(), cwd = '', shellId = '', isWindows = IS_WIN } = {},
) {
  if (shellId === 'wsl') return []
  const targets = extractDockerConfigLoginTargets(command)
  if (targets.length === 0) return []

  const results = []
  for (const { configDir, registry } of targets) {
    const resolvedDir = resolveDockerConfigDir(configDir, { homeDir, cwd, isWindows })
    if (!resolvedDir) continue

    fs.mkdirSync(resolvedDir, { recursive: true, mode: 0o700 })
    const configFilePath = path.join(resolvedDir, 'config.json')
    const existed = fs.existsSync(configFilePath)
    let cfg = {}

    if (existed) {
      let parsed
      try {
        parsed = JSON.parse(fs.readFileSync(configFilePath, 'utf8'))
      } catch {
        continue
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        continue
      }
      cfg = parsed
    }

    let changed = !existed
    if (!cfg.auths || typeof cfg.auths !== 'object' || Array.isArray(cfg.auths)) {
      cfg.auths = {}
      changed = true
    }
    if (!cfg.credHelpers || typeof cfg.credHelpers !== 'object' || Array.isArray(cfg.credHelpers)) {
      cfg.credHelpers = {}
      changed = true
    }

    const keysToIsolate =
      registry === 'index.docker.io'
        ? ['index.docker.io', 'https://index.docker.io/v1/']
        : [registry]
    for (const key of keysToIsolate) {
      if (cfg.credHelpers[key] !== '') {
        cfg.credHelpers[key] = ''
        changed = true
      }
    }

    if (changed) {
      fs.writeFileSync(configFilePath, `${JSON.stringify(cfg, null, 2)}\n`, {
        encoding: 'utf8',
        mode: 0o600,
      })
    }

    results.push({ configDir: resolvedDir, configFilePath, registry, updated: changed })
  }

  return results
}

function spawnShellCommand(shellSpec, command, cwd, extraEnv) {
  try {
    ensureIsolatedDockerConfigsForCommand(command, { cwd, shellId: shellSpec.id })
  } catch {
    // non-fatal: let docker command proceed and surface its own error
  }
  const env = buildSpawnEnv(shellSpec, extraEnv)
  if (shellSpec.id === 'powershell' || shellSpec.id === 'pwsh') {
    const wrapped = `$ErrorActionPreference='Stop'; if (-not $env:HOME) { $env:HOME = $env:USERPROFILE }; ${command}`
    return spawn(shellSpec.bin, ['-NoProfile', '-Command', wrapped], {
      cwd,
      env,
      windowsHide: true,
    })
  }
  if (shellSpec.id === 'wsl') {
    return spawn(shellSpec.bin, ['--', 'bash', '-lc', command], {
      cwd,
      env,
      windowsHide: true,
    })
  }
  // Git Bash on Windows, bash/zsh/sh on POSIX
  return spawn(shellSpec.bin, ['-lc', command], {
    cwd,
    env,
    detached: !IS_WIN,
    windowsHide: true,
  })
}

function isExistingDirectory(dirPath) {
  if (!dirPath) return false
  try {
    return fs.existsSync(dirPath) && fs.statSync(dirPath).isDirectory()
  } catch {
    return false
  }
}

function killProcessTree(child) {
  if (!child || child.exitCode !== null || !child.pid) return
  if (IS_WIN) {
    try {
      const killer = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      })
      killer.on('error', () => {
        try {
          child.kill('SIGTERM')
        } catch {
          // ignore
        }
      })
    } catch {
      try {
        child.kill('SIGTERM')
      } catch {
        // ignore
      }
    }
    return
  }
  try {
    process.kill(-child.pid, 'SIGTERM')
  } catch {
    try {
      child.kill('SIGTERM')
    } catch {
      // ignore
    }
  }
  const timer = setTimeout(() => {
    try {
      if (child.exitCode === null) {
        process.kill(-child.pid, 'SIGKILL')
      }
    } catch {
      // ignore
    }
  }, 2000)
  if (typeof timer.unref === 'function') timer.unref()
}

const activeRuns = new Map()
const activeBuildRunIds = new Set()
const activeBuildTagRuns = new Map()

export function buildRunTagKeys(noteId, projectId, envId) {
  const pid = typeof projectId === 'string' ? projectId.trim() : ''
  const rawEnv = typeof envId === 'string' ? envId.trim() : ''
  if (!pid || !rawEnv) return []
  const nid = typeof noteId === 'string' ? noteId.trim() : ''
  const parts = new Set()
  for (const seg of rawEnv.split('+')) {
    const clean = seg.trim().toLowerCase()
    if (clean) parts.add(clean)
  }
  return Array.from(parts)
    .sort()
    .map((part) => (nid ? `${nid}::${pid}::${part}` : `${pid}::${part}`))
}

function findConflictingTagRun(tagKeys, incomingRunId) {
  if (!Array.isArray(tagKeys) || tagKeys.length === 0) return null
  for (const [existingRunId, info] of activeBuildTagRuns.entries()) {
    if (incomingRunId && existingRunId === incomingRunId) continue
    if (info.tagKeys.some((k) => tagKeys.includes(k))) {
      return { runId: existingRunId, ...info }
    }
  }
  return null
}

function getPrimaryActiveBuildRunId() {
  for (const id of activeBuildRunIds) return id
  return null
}

function writeNdjson(res, payload) {
  if (res.writableEnded || res.destroyed) return
  try {
    res.write(`${JSON.stringify(payload)}\n`)
  } catch {
    // ignore broken pipe
  }
}

async function executeRun(res, body) {
  const isExec = Boolean(body.isExec)
  const noteId =
    typeof body.templateNoteId === 'string'
      ? body.templateNoteId.trim()
      : typeof body.noteId === 'string'
        ? body.noteId.trim()
        : ''
  const projectId = typeof body.projectId === 'string' ? body.projectId.trim() : ''
  const envId = typeof body.envId === 'string' ? body.envId.trim() : ''
  const tagKeys = isExec ? [] : buildRunTagKeys(noteId, projectId, envId)
  if (!isExec && tagKeys.length > 0) {
    const conflict = findConflictingTagRun(tagKeys, null)
    if (conflict) {
      sendJson(res, 409, {
        ok: false,
        code: 'BUILD_TAG_BUSY',
        activeRunId: conflict.runId,
        error: `Tag "${conflict.title}" đang được build trên Agent. Mỗi tag chỉ cho phép 1 phiên build tại 1 thời điểm.`,
      })
      return
    }
  }
  if (activeRuns.size >= MAX_AGENT_CONCURRENT_RUNS) {
    sendJson(res, 429, { error: `Agent đạt giới hạn ${MAX_AGENT_CONCURRENT_RUNS} tiến trình chạy cùng lúc.` })
    return
  }

  const rawCwd = expandHome(body.cwd || '')
  let resolvedCwd = rawCwd ? path.resolve(rawCwd) : ''
  if (!resolvedCwd && body.allowHomeFallback) {
    resolvedCwd = os.homedir()
  }
  if (!isExistingDirectory(resolvedCwd)) {
    sendJson(res, 400, {
      error: resolvedCwd
        ? `Thư mục không tồn tại: ${resolvedCwd}`
        : 'Chưa cấu hình thư mục làm việc (cwd).',
    })
    return
  }

  const steps = Array.isArray(body.steps)
    ? body.steps.filter((s) => s && typeof s.command === 'string' && s.command.trim().length > 0)
    : []
  if (steps.length === 0) {
    sendJson(res, 400, { error: 'Danh sách lệnh trống.' })
    return
  }

  const maskedValues = Array.isArray(body.maskedValues) ? body.maskedValues : []
  const originClientId = typeof body.originClientId === 'string' ? body.originClientId : undefined
  const shellSpec = resolveShell(body.shell)
  const runId = crypto.randomUUID()
  const startedAt = Date.now()
  const runTitle =
    typeof body.title === 'string' && body.title.trim()
      ? body.title.trim().slice(0, 120)
      : (steps[0]?.label || steps[0]?.command || '').slice(0, 80)
  const normalizedStepsMeta = steps.map((s, idx) => ({
    id: typeof s.id === 'string' && s.id ? s.id : `step-${idx + 1}`,
    label: typeof s.label === 'string' && s.label ? s.label : `step-${idx + 1}`,
    ...(typeof s.completesEnv === 'string' && s.completesEnv.trim()
      ? { completesEnv: s.completesEnv.trim() }
      : {}),
  }))
  const emitCloudEvent = (evt) => {
    if (cloudWs?.isOpen?.()) {
      cloudWs.sendJson({
        type: 'build_event',
        originClientId,
        profileId: cloudCfg?.profileId,
        event: evt,
      })
    }
  }
  const runState = {
    child: null,
    aborted: false,
    timedOut: false,
  }
  activeRuns.set(runId, runState)
  if (!isExec) activeBuildRunIds.add(runId)
  if (!isExec && tagKeys.length > 0) {
    activeBuildTagRuns.set(runId, { tagKeys, title: runTitle, noteId, projectId, envId })
  }
  runBuffers.start(
    runId,
    { title: runTitle, cwd: resolvedCwd, shell: shellSpec.id, isExec, startedAt },
    startedAt,
  )
  runBuffers.setSteps(runId, normalizedStepsMeta)
  sendAgentStatus()

  const timeoutMs = isExec ? EXEC_RUN_TIMEOUT_MS : BUILD_RUN_TIMEOUT_MS
  const runTimeout = setTimeout(() => {
    runState.timedOut = true
    runState.aborted = true
    if (runState.child) killProcessTree(runState.child)
  }, timeoutMs)
  if (typeof runTimeout.unref === 'function') runTimeout.unref()

  const onClientClose = () => {
    if (!res.writableEnded && activeRuns.has(runId)) {
      runState.aborted = true
      if (runState.child) killProcessTree(runState.child)
    }
  }
  res.on('close', onClientClose)

  res.writeHead(200, {
    'Content-Type': 'application/x-ndjson; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  })

  const startEvt = {
    type: 'run_start',
    runId,
    title: runTitle,
    isExec,
    ...(noteId ? { noteId } : {}),
    ...(projectId ? { projectId } : {}),
    ...(envId ? { envId } : {}),
    cwd: resolvedCwd,
    shell: shellSpec.id,
    shellLabel: shellSpec.label,
    startedAt,
    steps: normalizedStepsMeta,
  }
  writeNdjson(res, startEvt)
  emitCloudEvent(startEvt)

  const completedEnvs = []
  let finalExitCode = 0
  let ok = true

  try {
    for (let index = 0; index < steps.length; index += 1) {
      if (runState.aborted) {
        ok = false
        finalExitCode = runState.timedOut ? 124 : 130
        break
      }

      const step = steps[index]
      const stepId = normalizedStepsMeta[index].id
      const label = normalizedStepsMeta[index].label
      const command = step.command.trim()
      const displayCommand = maskSecretValuesInCommand(command, maskedValues)
      const completesEnv = normalizedStepsMeta[index].completesEnv
      const stepStart = Date.now()
      runBuffers.updateStep(runId, stepId, { status: 'running' })

      const stepStartEvt = {
        type: 'step_start',
        runId,
        stepId,
        label,
        command: displayCommand,
        index,
        total: steps.length,
        completesEnv,
      }
      writeNdjson(res, stepStartEvt)
      emitCloudEvent(stepStartEvt)

      const cloudStdoutBatcher = createOutputBatcher({
        flushMs: 50,
        maxBytes: 16384,
        onFlush: (text) => {
          emitCloudEvent({ type: 'output', runId, stepId, stream: 'stdout', data: text })
        },
      })
      const cloudStderrBatcher = createOutputBatcher({
        flushMs: 50,
        maxBytes: 16384,
        onFlush: (text) => {
          emitCloudEvent({ type: 'output', runId, stepId, stream: 'stderr', data: text })
        },
      })

      const exitCode = await new Promise((resolve) => {
        let settled = false
        const finish = (code) => {
          if (settled) return
          settled = true
          runState.child = null
          cloudStdoutBatcher.flush()
          cloudStderrBatcher.flush()
          resolve(typeof code === 'number' ? code : 1)
        }

        let child
        try {
          child = spawnShellCommand(shellSpec, command, resolvedCwd, body.env)
        } catch (err) {
          const msg = `Failed to start shell (${shellSpec.bin}): ${err.message}\n`
          runBuffers.append(runId, 'stderr', msg)
          writeNdjson(res, { type: 'output', runId, stepId, stream: 'stderr', data: msg })
          cloudStderrBatcher.push(msg)
          finish(1)
          return
        }

        runState.child = child
        child.stdout.setEncoding('utf8')
        child.stderr.setEncoding('utf8')

        child.stdout.on('data', (chunk) => {
          const safe = maskSecretValuesInCommand(chunk, maskedValues)
          runBuffers.append(runId, 'stdout', safe)
          writeNdjson(res, { type: 'output', runId, stepId, stream: 'stdout', data: safe })
          cloudStdoutBatcher.push(safe)
        })
        child.stderr.on('data', (chunk) => {
          const safe = maskSecretValuesInCommand(chunk, maskedValues)
          runBuffers.append(runId, 'stderr', safe)
          writeNdjson(res, { type: 'output', runId, stepId, stream: 'stderr', data: safe })
          cloudStderrBatcher.push(safe)
        })
        child.on('error', (err) => {
          const msg = `Process error: ${err.message}\n`
          runBuffers.append(runId, 'stderr', msg)
          writeNdjson(res, { type: 'output', runId, stepId, stream: 'stderr', data: msg })
          cloudStderrBatcher.push(msg)
          finish(1)
        })
        child.on('close', (code) => {
          finish(runState.timedOut ? 124 : code === null ? (runState.aborted ? 130 : 1) : code)
        })
      })

      const durationMs = Date.now() - stepStart
      runBuffers.updateStep(runId, stepId, { status: exitCode === 0 ? 'success' : 'error', durationMs })
      const stepEndEvt = {
        type: 'step_end',
        runId,
        stepId,
        exitCode,
        durationMs,
        completesEnv,
      }
      writeNdjson(res, stepEndEvt)
      emitCloudEvent(stepEndEvt)

      if (exitCode === 0 && completesEnv && !completedEnvs.includes(completesEnv)) {
        completedEnvs.push(completesEnv)
      }

      if (exitCode !== 0 || runState.aborted) {
        ok = false
        finalExitCode = exitCode
        break
      }
    }
  } finally {
    clearTimeout(runTimeout)
    res.off('close', onClientClose)
    activeRuns.delete(runId)
    activeBuildRunIds.delete(runId)
    activeBuildTagRuns.delete(runId)
    const endEvt = {
      type: 'run_end',
      runId,
      ok,
      exitCode: finalExitCode,
      aborted: runState.aborted && !runState.timedOut,
      timedOut: runState.timedOut,
      completedEnvs,
      durationMs: Date.now() - startedAt,
    }
    runBuffers.complete(runId, endEvt)
    writeNdjson(res, endEvt)
    emitCloudEvent(endEvt)
    sendAgentStatus()
    if (!res.writableEnded && !res.destroyed) {
      res.end()
    }
  }
}

const K8S_SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'target', '.next', 'build'])

function splitImageRef(raw) {
  if (!raw || typeof raw !== 'string') return null
  let cleaned = raw.trim()
  // Strip inline YAML comments outside quotes
  if ((cleaned.startsWith('"') && cleaned.includes('"', 1)) || (cleaned.startsWith("'") && cleaned.includes("'", 1))) {
    const q = cleaned[0]
    cleaned = cleaned.slice(1, cleaned.indexOf(q, 1)).trim()
  } else {
    const hashIdx = cleaned.indexOf(' #')
    if (hashIdx >= 0) cleaned = cleaned.slice(0, hashIdx).trim()
    cleaned = cleaned.replace(/^['"]|['"]$/g, '').trim()
  }
  if (!cleaned || cleaned.includes('{{') || cleaned.includes('}}') || /\s/.test(cleaned)) {
    return null
  }
  const digestIdx = cleaned.indexOf('@')
  const withoutDigest = digestIdx >= 0 ? cleaned.slice(0, digestIdx) : cleaned
  if (!withoutDigest) return null
  const lastSlash = withoutDigest.lastIndexOf('/')
  const lastColon = withoutDigest.lastIndexOf(':')
  let repo = withoutDigest
  let tag = ''
  if (lastColon > lastSlash && lastColon > 0) {
    repo = withoutDigest.slice(0, lastColon)
    tag = withoutDigest.slice(lastColon + 1)
  }
  if (!repo) return null
  return {
    image: tag ? `${repo}:${tag}` : repo,
    repo,
    tag,
  }
}

function unquoteYamlValue(raw) {
  if (!raw) return ''
  let v = raw.trim()
  if ((v.startsWith('"') && v.includes('"', 1)) || (v.startsWith("'") && v.includes("'", 1))) {
    const q = v[0]
    return v.slice(1, v.indexOf(q, 1)).trim()
  }
  const hashIdx = v.indexOf(' #')
  if (hashIdx >= 0) v = v.slice(0, hashIdx).trim()
  return v.replace(/^['"]|['"]$/g, '').trim()
}

function parseYamlImagesFromText(text, sourceFile) {
  if (!text || typeof text !== 'string') return []
  const lines = text.split(/\r?\n/)
  const out = []
  const seen = new Set()

  let docKind = ''
  let workload = ''
  let namespace = ''
  let inMetadata = false
  let metadataIndent = -1
  let containerName = ''
  let pendingRepo = null
  let pendingRepoIndent = -1

  const pushImage = (ref, extraContainer) => {
    if (!ref) return
    const key = `${ref.image}|${workload}|${namespace}|${sourceFile || ''}`
    if (seen.has(key)) return
    seen.add(key)
    const entry = {
      image: ref.image,
      repo: ref.repo,
      tag: ref.tag,
    }
    if (workload) entry.workload = workload
    if (namespace) entry.namespace = namespace
    if (extraContainer) entry.container = extraContainer
    if (sourceFile) entry.sourceFile = sourceFile
    out.push(entry)
  }

  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (!trimmed || trimmed.startsWith('#')) continue

    if (trimmed === '---') {
      if (pendingRepo) {
        pushImage(splitImageRef(pendingRepo), containerName)
        pendingRepo = null
        pendingRepoIndent = -1
      }
      docKind = ''
      workload = ''
      namespace = ''
      inMetadata = false
      metadataIndent = -1
      containerName = ''
      continue
    }

    const indent = rawLine.length - rawLine.trimStart().length

    // Flush pending Helm repository if indent drops back out of its sibling block
    if (pendingRepo && indent < pendingRepoIndent) {
      pushImage(splitImageRef(pendingRepo), containerName)
      pendingRepo = null
      pendingRepoIndent = -1
    }

    if (inMetadata && indent <= metadataIndent) {
      inMetadata = false
      metadataIndent = -1
    }

    const kindMatch = rawLine.match(/^\s*kind\s*:\s*(.+)$/)
    if (kindMatch && indent === 0) {
      docKind = unquoteYamlValue(kindMatch[1])
      continue
    }

    const metaMatch = rawLine.match(/^(\s*)metadata\s*:\s*$/)
    if (metaMatch) {
      inMetadata = true
      metadataIndent = indent
      continue
    }

    if (inMetadata && indent > metadataIndent) {
      const nameMatch = rawLine.match(/^\s*name\s*:\s*(.+)$/)
      if (nameMatch && !workload) {
        const val = unquoteYamlValue(nameMatch[1])
        if (val && !val.includes('{{')) workload = docKind ? `${docKind}/${val}` : val
        continue
      }
      const nsMatch = rawLine.match(/^\s*namespace\s*:\s*(.+)$/)
      if (nsMatch && !namespace) {
        const val = unquoteYamlValue(nsMatch[1])
        if (val && !val.includes('{{')) namespace = val
        continue
      }
    }

    // Track container name in K8s manifests
    const containerMatch = rawLine.match(/^\s*-\s*name\s*:\s*(.+)$/)
    if (containerMatch) {
      const val = unquoteYamlValue(containerMatch[1])
      if (val && !val.includes('{{')) containerName = val
    }

    // K8s image: field
    const imageMatch = rawLine.match(/^\s*(?:-\s*)?image\s*:\s*(.+)$/)
    if (imageMatch) {
      const rawVal = imageMatch[1].trim()
      if (rawVal && rawVal !== '|' && rawVal !== '>') {
        pushImage(splitImageRef(rawVal), containerName)
      }
      continue
    }

    // Helm repository: + sibling tag:
    const repoMatch = rawLine.match(/^\s*(?:-\s*)?repository\s*:\s*(.+)$/)
    if (repoMatch) {
      if (pendingRepo) {
        pushImage(splitImageRef(pendingRepo), containerName)
      }
      const val = unquoteYamlValue(repoMatch[1])
      if (val && !val.includes('{{') && !/\s/.test(val)) {
        pendingRepo = val
        pendingRepoIndent = indent
      } else {
        pendingRepo = null
        pendingRepoIndent = -1
      }
      continue
    }

    const tagMatch = rawLine.match(/^\s*tag\s*:\s*(.+)$/)
    if (tagMatch && pendingRepo && indent >= pendingRepoIndent) {
      const tagVal = unquoteYamlValue(tagMatch[1])
      const combined = tagVal && !tagVal.includes('{{') ? `${pendingRepo}:${tagVal}` : pendingRepo
      pushImage(splitImageRef(combined), containerName)
      pendingRepo = null
      pendingRepoIndent = -1
    }
  }

  if (pendingRepo) {
    pushImage(splitImageRef(pendingRepo), containerName)
  }
  return out
}

function collectYamlFilesRecursively(dirPath, maxDepth = 4, maxFiles = 200) {
  const files = []
  const walk = (currentDir, depth) => {
    if (depth > maxDepth || files.length >= maxFiles) return
    let entries
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (files.length >= maxFiles) break
      const name = entry.name
      if (entry.isDirectory()) {
        if (K8S_SKIP_DIRS.has(name)) continue
        walk(path.join(currentDir, name), depth + 1)
      } else if (entry.isFile() && /\.(ya?ml)$/i.test(name)) {
        files.push(path.join(currentDir, name))
      }
    }
  }
  walk(dirPath, 0)
  return files
}

function isLikelyKubeconfig(text) {
  if (!text || typeof text !== 'string') return false
  return /^\s*apiVersion\s*:/m.test(text) && /^\s*(?:clusters|contexts|current-context)\s*:/m.test(text)
}

function extractKubeconfigContexts(text) {
  if (!text || typeof text !== 'string') return []
  const contexts = new Set()
  const currentMatch = text.match(/^\s*current-context\s*:\s*(.+)$/m)
  if (currentMatch) {
    const val = unquoteYamlValue(currentMatch[1])
    if (val) contexts.add(val)
  }
  const lines = text.split(/\r?\n/)
  let inContexts = false
  let contextsIndent = -1
  let inContextObject = false
  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const indent = rawLine.length - rawLine.trimStart().length
    if (/^\s*contexts\s*:\s*$/.test(rawLine)) {
      inContexts = true
      contextsIndent = indent
      inContextObject = false
      continue
    }
    const isDashItem = /^\s*-\s+/.test(rawLine)
    if (inContexts && (indent < contextsIndent || (indent === contextsIndent && !isDashItem))) {
      inContexts = false
      inContextObject = false
    }
    if (!inContexts) continue
    if (/^\s*-\s*context\s*:/.test(rawLine)) {
      inContextObject = true
      continue
    }
    const dashName = rawLine.match(/^\s*-\s*name\s*:\s*(.+)$/)
    if (dashName) {
      const val = unquoteYamlValue(dashName[1])
      if (val) contexts.add(val)
      inContextObject = false
      continue
    }
    if (inContextObject && /^\s*name\s*:/.test(rawLine)) {
      // skip nested context.user/cluster unless it's item-level name
      continue
    }
    const plainName = rawLine.match(/^\s*name\s*:\s*(.+)$/)
    if (plainName && indent <= contextsIndent + 4) {
      const val = unquoteYamlValue(plainName[1])
      if (val) contexts.add(val)
    }
  }
  return Array.from(contexts)
}

let cachedKubectlBin = null

function findKubectlBinary() {
  if (cachedKubectlBin && (cachedKubectlBin === 'kubectl' || fs.existsSync(cachedKubectlBin))) {
    return cachedKubectlBin
  }
  if (!IS_WIN) {
    cachedKubectlBin = 'kubectl'
    return cachedKubectlBin
  }

  const candidates = []
  const envPaths = (process.env.PATH || '').split(';')
  for (const dir of envPaths) {
    if (dir && dir.trim()) candidates.push(path.join(dir.trim(), 'kubectl.exe'))
  }
  if (process.env.ProgramFiles) {
    candidates.push(path.join(process.env.ProgramFiles, 'Docker', 'Docker', 'resources', 'bin', 'kubectl.exe'))
  }
  if (process.env.LOCALAPPDATA) {
    candidates.push(path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links', 'kubectl.exe'))
    candidates.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'Rancher Desktop', 'resources', 'resources', 'win32', 'bin', 'kubectl.exe'))
  }
  candidates.push(path.join(os.homedir(), 'scoop', 'shims', 'kubectl.exe'))
  candidates.push(path.join(os.homedir(), '.rd', 'bin', 'kubectl.exe'))
  if (process.env.ChocolateyInstall) {
    candidates.push(path.join(process.env.ChocolateyInstall, 'bin', 'kubectl.exe'))
  }
  candidates.push('C:\\ProgramData\\chocolatey\\bin\\kubectl.exe')
  candidates.push('C:\\kubectl\\kubectl.exe')

  for (const c of candidates) {
    if (c && fs.existsSync(c)) {
      cachedKubectlBin = c
      return c
    }
  }

  try {
    const whereOut = execFileSync('where.exe', ['kubectl'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 3000,
    })
    const first = whereOut.split(/\r?\n/).map((l) => l.trim()).find(Boolean)
    if (first && fs.existsSync(first)) {
      cachedKubectlBin = first
      return first
    }
  } catch {
    // ignore if not found via where.exe
  }

  try {
    const regOut = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')",
      ],
      { encoding: 'utf8', windowsHide: true, timeout: 4000 },
    )
    for (const dir of regOut.split(';')) {
      const cleaned = dir.trim()
      if (!cleaned) continue
      const candidate = path.join(cleaned, 'kubectl.exe')
      if (fs.existsSync(candidate)) {
        cachedKubectlBin = candidate
        return candidate
      }
    }
  } catch {
    // ignore registry PATH lookup failure
  }

  return 'kubectl'
}

function collectFromKubeconfig(filePath, opts = {}) {
  const context = typeof opts.context === 'string' ? opts.context.trim() : ''
  const namespace = typeof opts.namespace === 'string' ? opts.namespace.trim() : ''
  if (context.startsWith('-') || namespace.startsWith('-')) {
    throw new Error('Tên context/namespace không hợp lệ (không được bắt đầu bằng "-").')
  }
  const args = ['--kubeconfig', filePath]
  if (context) args.push('--context', context)
  args.push('get', 'deployments,statefulsets,daemonsets')
  if (namespace) args.push('-n', namespace)
  else args.push('-A')
  args.push('-o', 'json')

  const kubectlBin = findKubectlBinary()
  let stdout
  try {
    stdout = execFileSync(kubectlBin, args, {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 25000,
      maxBuffer: 25 * 1024 * 1024,
    })
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      throw new Error('Không tìm thấy lệnh kubectl trên máy local. Hãy cài kubectl hoặc dùng file manifest .yml.')
    }
    const stderrText = err && err.stderr ? String(err.stderr).trim() : ''
    const detail = stderrText || (err && err.message ? err.message : 'kubectl execution failed')
    throw new Error(`kubectl lỗi: ${detail.slice(0, 600)}`)
  }

  let parsed
  try {
    parsed = JSON.parse(stdout || '{}')
  } catch {
    throw new Error('Không parse được JSON trả về từ kubectl.')
  }

  const items = Array.isArray(parsed.items) ? parsed.items : []
  const images = []
  const seen = new Set()
  for (const item of items) {
    if (!item || typeof item !== 'object') continue
    const kind = typeof item.kind === 'string' ? item.kind : ''
    const name = item.metadata?.name ? String(item.metadata.name) : ''
    const ns = item.metadata?.namespace ? String(item.metadata.namespace) : namespace
    const workload = kind && name ? `${kind}/${name}` : name
    const spec = item.spec?.template?.spec
    const containers = [
      ...(Array.isArray(spec?.containers) ? spec.containers : []),
      ...(Array.isArray(spec?.initContainers) ? spec.initContainers : []),
    ]
    for (const c of containers) {
      const ref = splitImageRef(c?.image)
      if (!ref) continue
      const cName = c?.name ? String(c.name) : ''
      const key = `${ref.image}|${workload}|${ns}|${cName}`
      if (seen.has(key)) continue
      seen.add(key)
      const entry = {
        image: ref.image,
        repo: ref.repo,
        tag: ref.tag,
      }
      if (workload) entry.workload = workload
      if (ns) entry.namespace = ns
      if (cName) entry.container = cName
      images.push(entry)
    }
  }
  return images
}

function parseKubeconfigNamedBlocks(lines, sectionName) {
  const items = []
  let inSection = false
  let sectionIndent = -1
  let current = null
  let subKey = ''
  let subIndent = -1

  const flush = () => {
    if (current) items.push(current)
    current = null
    subKey = ''
    subIndent = -1
  }

  for (const rawLine of lines) {
    const uncommented = rawLine.replace(/\s+#.*$/, '')
    const trimmed = uncommented.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const indent = uncommented.length - uncommented.trimStart().length
    if (new RegExp(`^\\s*${sectionName}\\s*:\\s*$`).test(uncommented) && indent === 0) {
      inSection = true
      sectionIndent = indent
      continue
    }
    const isDashItem = /^\s*-\s+/.test(uncommented)
    if (inSection && (indent < sectionIndent || (indent === sectionIndent && !isDashItem))) {
      flush()
      inSection = false
      continue
    }
    if (!inSection) continue

    const isItemStart = isDashItem && indent <= sectionIndent + 2
    if (isItemStart) {
      flush()
      current = { _sub: {} }
      const inlineKv = uncommented.replace(/^\s*-\s+/, '').match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/)
      if (inlineKv) {
        const k = inlineKv[1]
        const v = inlineKv[2].trim()
        const keyCol = uncommented.indexOf(k)
        if (!v) {
          subKey = k
          subIndent = keyCol >= 0 ? keyCol : indent + 2
          current._sub[subKey] = {}
        } else {
          current[k] = unquoteYamlValue(v)
        }
      }
      continue
    }

    if (!current) continue
    if (subKey && indent <= subIndent) {
      subKey = ''
      subIndent = -1
    }

    const kv = uncommented.match(/^\s*([A-Za-z0-9_-]+)\s*:\s*(.*)$/)
    if (!kv) continue
    const k = kv[1]
    const v = kv[2].trim()
    if (!v) {
      if (!subKey) {
        subKey = k
        subIndent = indent
        current._sub[subKey] = current._sub[subKey] || {}
      }
    } else if (subKey && indent > subIndent) {
      current._sub[subKey][k] = unquoteYamlValue(v)
    } else {
      current[k] = unquoteYamlValue(v)
    }
  }
  flush()
  return items
}

export function hasDangerousKubeconfigPlugin(rawText, parsedKube) {
  if (parsedKube?.user?.hasExecPlugin) return true
  const text = String(rawText || '')
  if (/\b(?:exec|auth-provider|tokenFile)\s*:/i.test(text)) return true
  if (/"(?:exec|auth-provider|tokenFile)"\s*:/i.test(text)) return true
  return false
}

export function parseKubeconfigYaml(text, requestedContext) {
  const lines = String(text || '').split(/\r?\n/)
  const currentMatch = String(text || '').match(/^\s*current-context\s*:\s*(.+)$/m)
  const currentContext = currentMatch ? unquoteYamlValue(currentMatch[1]) : ''

  const rawContexts = parseKubeconfigNamedBlocks(lines, 'contexts')
  const rawClusters = parseKubeconfigNamedBlocks(lines, 'clusters')
  const rawUsers = parseKubeconfigNamedBlocks(lines, 'users')

  const contexts = rawContexts
    .map((c) => ({
      name: c.name || '',
      cluster: c._sub?.context?.cluster || '',
      user: c._sub?.context?.user || '',
      namespace: c._sub?.context?.namespace || '',
    }))
    .filter((c) => c.name)

  const targetName = (requestedContext || '').trim() || currentContext || contexts[0]?.name || ''
  const activeContext = contexts.find((c) => c.name === targetName) || null
  const clusterBlock = activeContext
    ? rawClusters.find((c) => c.name === activeContext.cluster)
    : rawClusters[0]
  const userBlock = activeContext
    ? rawUsers.find((u) => u.name === activeContext.user)
    : rawUsers[0]

  const clusterSub = clusterBlock?._sub?.cluster || {}
  const userSub = userBlock?._sub?.user || {}
  const hasExecPlugin = Boolean(userSub.exec || userSub['auth-provider'])

  return {
    currentContext,
    contextNames: contexts.map((c) => c.name),
    activeContext,
    cluster: clusterBlock
      ? {
          name: clusterBlock.name || '',
          server: (clusterSub.server || '').replace(/\/+$/, ''),
          caData: clusterSub['certificate-authority-data'] || '',
          caFile: clusterSub['certificate-authority'] || '',
          insecureSkipTlsVerify: String(clusterSub['insecure-skip-tls-verify'] || '').toLowerCase() === 'true',
          proxyUrl: (clusterSub['proxy-url'] || '').trim(),
          tlsServerName: (clusterSub['tls-server-name'] || '').trim(),
        }
      : null,
    user: userBlock
      ? {
          name: userBlock.name || '',
          token: userSub.token || '',
          clientCertData: userSub['client-certificate-data'] || '',
          clientCertFile: userSub['client-certificate'] || '',
          clientKeyData: userSub['client-key-data'] || '',
          clientKeyFile: userSub['client-key'] || '',
          username: userSub.username || '',
          password: userSub.password || '',
          hasExecPlugin,
        }
      : null,
  }
}

function readKubeTlsAsset(baseDir, b64Data, filePath) {
  if (b64Data) {
    return Buffer.from(b64Data, 'base64')
  }
  if (filePath) {
    // Disallow reading arbitrary local files from in-memory/cloud kubeconfigs (baseDir === '')
    if (!baseDir) return undefined
    const resolved = path.isAbsolute(filePath) ? filePath : path.resolve(baseDir, filePath)
    if (fs.existsSync(resolved)) {
      return fs.readFileSync(resolved)
    }
  }
  return undefined
}

function compareDottedVersions(a, b) {
  const left = String(a || '').trim()
  const right = String(b || '').trim()
  if (!left || !right) return null
  if (!/^\d+(?:\.\d+)*$/.test(left) || !/^\d+(?:\.\d+)*$/.test(right)) return null
  const pa = left.split('.').map((n) => Number.parseInt(n, 10))
  const pb = right.split('.').map((n) => Number.parseInt(n, 10))
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i += 1) {
    const na = pa[i] ?? 0
    const nb = pb[i] ?? 0
    if (na > nb) return 1
    if (na < nb) return -1
  }
  return 0
}

export function classifyK8sSyncOutcome(currentImage, targetImage) {
  const currentRef = splitImageRef(currentImage)
  const targetRef = splitImageRef(targetImage)
  if (!targetRef) {
    return { action: 'repo-mismatch', currentTag: currentRef?.tag || '', targetTag: '' }
  }
  if (currentRef?.repo && targetRef.repo && currentRef.repo.toLowerCase() !== targetRef.repo.toLowerCase()) {
    return { action: 'repo-mismatch', currentTag: currentRef.tag, targetTag: targetRef.tag }
  }
  if (currentRef && currentRef.image === targetRef.image) {
    return { action: 'already-synced', currentTag: currentRef.tag, targetTag: targetRef.tag }
  }
  if (currentRef?.tag && targetRef.tag) {
    const cmp = compareDottedVersions(currentRef.tag, targetRef.tag)
    if (cmp === 0) {
      return { action: 'already-synced', currentTag: currentRef.tag, targetTag: targetRef.tag }
    }
    if (cmp !== null && cmp > 0) {
      return { action: 'cluster-ahead', currentTag: currentRef.tag, targetTag: targetRef.tag }
    }
  }
  return { action: 'patch', currentTag: currentRef?.tag || '', targetTag: targetRef.tag }
}

export function createKubeconfigParseCache(maxEntries = 16, parseFn = parseKubeconfigYaml) {
  const map = new Map()
  return {
    get(content, context = '') {
      const key = crypto
        .createHash('sha256')
        .update(String(content || ''))
        .update('\0')
        .update(String(context || ''))
        .digest('hex')
      if (map.has(key)) {
        const val = map.get(key)
        map.delete(key)
        map.set(key, val)
        return val
      }
      const parsed = parseFn(content, context)
      if (map.size >= maxEntries) {
        const oldestKey = map.keys().next().value
        if (oldestKey !== undefined) map.delete(oldestKey)
      }
      map.set(key, parsed)
      return parsed
    },
    size() {
      return map.size
    },
  }
}

const kubeconfigCache = createKubeconfigParseCache(16, parseKubeconfigYaml)

export function maskSecretValuesInCommand(command, maskedValues = []) {
  let out = String(command || '')
  for (const val of maskedValues) {
    if (typeof val === 'string' && val.length >= 3) {
      out = out.split(val).join('••••••')
    }
  }
  return out
}

export function normalizeMultilineCommand(command) {
  return String(command || '')
    .replace(/\r\n/g, '\n')
    .replace(/[\\^]\s*\n\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

export function parseCurlHttpResponse(rawOutput, durationMs = 0) {
  const raw = String(rawOutput || '')
  const normalized = raw.replace(/\r\n/g, '\n')
  const blocks = normalized.split('\n\n')
  let headerBlockIdx = -1
  for (let i = 0; i < blocks.length; i += 1) {
    if (/^HTTP\/\d(?:\.\d)?\s+\d{3}/i.test(blocks[i].trim())) {
      headerBlockIdx = i
    } else if (headerBlockIdx >= 0) {
      break
    }
  }
  let statusCode = 0
  let statusText = ''
  const headers = {}
  let body = raw
  if (headerBlockIdx >= 0) {
    const headerLines = blocks[headerBlockIdx].split('\n')
    const statusMatch = headerLines[0].trim().match(/^HTTP\/\d(?:\.\d)?\s+(\d{3})\s*(.*)$/i)
    if (statusMatch) {
      statusCode = Number.parseInt(statusMatch[1], 10)
      statusText = statusMatch[2].trim()
    }
    for (let i = 1; i < headerLines.length; i += 1) {
      const colon = headerLines[i].indexOf(':')
      if (colon > 0) {
        const k = headerLines[i].slice(0, colon).trim().toLowerCase()
        const v = headerLines[i].slice(colon + 1).trim()
        headers[k] = v
      }
    }
    body = blocks.slice(headerBlockIdx + 1).join('\n\n')
  }
  let isJson = false
  const trimmedBody = body.trim()
  if ((trimmedBody.startsWith('{') && trimmedBody.endsWith('}')) || (trimmedBody.startsWith('[') && trimmedBody.endsWith(']'))) {
    try {
      JSON.parse(trimmedBody)
      isJson = true
    } catch {
      isJson = false
    }
  }
  return {
    statusCode,
    statusText,
    headers,
    body,
    sizeBytes: Buffer.byteLength(body, 'utf8'),
    durationMs,
    isJson,
  }
}

export function createOutputBatcher({ flushMs = 50, maxBytes = 16384, onFlush }) {
  let buf = ''
  let bufBytes = 0
  let timer = null

  const emitChunk = (str) => {
    if (!str) return
    onFlush(str)
  }

  const flush = () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    if (buf.length === 0) return
    const toSend = buf
    buf = ''
    bufBytes = 0
    emitChunk(toSend)
  }

  const push = (chunk) => {
    const str = String(chunk || '')
    if (!str) return
    const chunkBytes = Buffer.byteLength(str, 'utf8')
    if (chunkBytes > maxBytes) {
      flush()
      // Split safely on UTF-8 character boundaries
      let part = ''
      let partBytes = 0
      for (const ch of str) {
        const cb = Buffer.byteLength(ch, 'utf8')
        if (partBytes + cb > maxBytes && part.length > 0) {
          emitChunk(part)
          part = ch
          partBytes = cb
        } else {
          part += ch
          partBytes += cb
        }
      }
      if (part) emitChunk(part)
      return
    }
    if (bufBytes + chunkBytes > maxBytes) {
      flush()
    }
    buf += str
    bufBytes += chunkBytes
    if (timer === null) {
      timer = setTimeout(flush, flushMs)
      if (typeof timer.unref === 'function') timer.unref()
    }
  }

  return { push, flush }
}

export function createRunBufferStore({
  maxLines = RING_BUFFER_MAX_LINES,
  ttlMs = RING_BUFFER_TTL_MS,
  maxRuns = RING_BUFFER_MAX_RUNS,
} = {}) {
  const runs = new Map()
  const prune = (now) => {
    for (const [id, entry] of runs.entries()) {
      if (entry.completedAt && now - entry.completedAt > ttlMs) {
        runs.delete(id)
      }
    }
    while (runs.size > maxRuns) {
      const oldest = runs.keys().next().value
      if (oldest === undefined) break
      runs.delete(oldest)
    }
  }
  const ensureEntry = (runId, now) => {
    let entry = runs.get(runId)
    if (!entry) {
      entry = {
        title: '',
        cwd: '',
        shell: '',
        isExec: false,
        startedAt: now,
        status: 'running',
        durationMs: null,
        steps: [],
        lines: [],
        pendingCompletion: null,
        updatedAt: now,
        completedAt: null,
      }
      runs.set(runId, entry)
    }
    return entry
  }
  return {
    start(runId, meta = {}, now = Date.now()) {
      prune(now)
      const entry = ensureEntry(runId, meta.startedAt || now)
      if (typeof meta.title === 'string') entry.title = meta.title
      if (typeof meta.cwd === 'string') entry.cwd = meta.cwd
      if (typeof meta.shell === 'string') entry.shell = meta.shell
      if (typeof meta.isExec === 'boolean') entry.isExec = meta.isExec
      if (typeof meta.startedAt === 'number' && Number.isFinite(meta.startedAt)) {
        entry.startedAt = meta.startedAt
      }
      entry.status = 'running'
      entry.updatedAt = now
    },
    setSteps(runId, steps = [], now = Date.now()) {
      prune(now)
      const entry = ensureEntry(runId, now)
      entry.steps = Array.isArray(steps)
        ? steps.map((s) => ({
            id: String(s.id || ''),
            label: String(s.label || s.id || ''),
            status: s.status || 'pending',
            ...(typeof s.durationMs === 'number' ? { durationMs: s.durationMs } : {}),
          }))
        : []
      entry.updatedAt = now
    },
    updateStep(runId, stepId, patch = {}, now = Date.now()) {
      prune(now)
      const entry = runs.get(runId)
      if (!entry) return
      const existing = entry.steps.find((s) => s.id === stepId)
      if (existing) {
        if (patch.status) existing.status = patch.status
        if (typeof patch.durationMs === 'number') existing.durationMs = patch.durationMs
        if (typeof patch.label === 'string' && patch.label) existing.label = patch.label
      } else {
        entry.steps.push({
          id: String(stepId || ''),
          label: String(patch.label || stepId || ''),
          status: patch.status || 'running',
          ...(typeof patch.durationMs === 'number' ? { durationMs: patch.durationMs } : {}),
        })
      }
      entry.updatedAt = now
    },
    append(runId, stream, data, now = Date.now()) {
      prune(now)
      const entry = ensureEntry(runId, now)
      entry.lines.push({ stream, data })
      if (entry.lines.length > maxLines) {
        entry.lines.splice(0, entry.lines.length - maxLines)
      }
      entry.updatedAt = now
    },
    complete(runId, runEndEvent, now = Date.now()) {
      prune(now)
      const entry = ensureEntry(runId, now)
      entry.pendingCompletion = runEndEvent
      entry.status = runEndEvent?.aborted
        ? 'aborted'
        : runEndEvent?.ok
          ? 'success'
          : 'error'
      entry.durationMs =
        typeof runEndEvent?.durationMs === 'number'
          ? runEndEvent.durationMs
          : Math.max(0, now - (entry.startedAt || now))
      entry.updatedAt = now
      entry.completedAt = now
    },
    get(runId, now = Date.now()) {
      prune(now)
      return runs.get(runId) || null
    },
    getAttachPayload(runId, { maxBytes = 200_000, now = Date.now() } = {}) {
      prune(now)
      const buf = runs.get(runId)
      if (!buf) return null
      const keptLines = []
      let usedBytes = 0
      let linesTruncated = false
      for (let i = buf.lines.length - 1; i >= 0; i -= 1) {
        const line = buf.lines[i]
        const lineBytes = Buffer.byteLength(JSON.stringify(line), 'utf8') + 1
        if (usedBytes + lineBytes > maxBytes && keptLines.length > 0) {
          linesTruncated = true
          break
        }
        if (lineBytes > maxBytes && keptLines.length === 0) {
          const maxData = Math.max(256, maxBytes - 128)
          const truncatedData = Buffer.from(String(line.data || ''), 'utf8').subarray(0, maxData).toString('utf8')
          keptLines.push({ stream: line.stream, data: truncatedData })
          linesTruncated = true
          break
        }
        keptLines.push(line)
        usedBytes += lineBytes
      }
      keptLines.reverse()
      return {
        runId,
        title: buf.title || '',
        cwd: buf.cwd || '',
        shell: buf.shell || '',
        isExec: Boolean(buf.isExec),
        status: buf.status || (buf.completedAt ? 'success' : 'running'),
        active: !buf.completedAt,
        startedAt: buf.startedAt || buf.updatedAt,
        durationMs: buf.durationMs ?? null,
        steps: buf.steps.map((s) => ({ ...s })),
        lines: keptLines,
        linesTruncated,
        pendingCompletion: buf.pendingCompletion,
      }
    },
    list(now = Date.now()) {
      prune(now)
      return Array.from(runs.entries())
        .map(([runId, entry]) => ({
          runId,
          title: entry.title || '',
          cwd: entry.cwd || '',
          shell: entry.shell || '',
          isExec: Boolean(entry.isExec),
          status: entry.status || (entry.completedAt ? 'success' : 'running'),
          active: !entry.completedAt,
          startedAt: entry.startedAt || entry.updatedAt || now,
          durationMs: entry.durationMs ?? null,
          lineCount: entry.lines.length,
          updatedAt: entry.updatedAt || now,
        }))
        .sort((a, b) => (b.active ? 1 : 0) - (a.active ? 1 : 0) || b.updatedAt - a.updatedAt)
        .slice(0, maxRuns)
    },
  }
}

export function createSleepWakeDetector({
  intervalMs = 5000,
  jumpThresholdMs = 15000,
  nowFn = () => Date.now(),
  onWake,
} = {}) {
  let lastTick = nowFn()
  const checkNow = () => {
    const now = nowFn()
    const elapsed = now - lastTick
    lastTick = now
    if (elapsed > jumpThresholdMs) {
      onWake?.(elapsed)
      return true
    }
    return false
  }
  const timer = setInterval(checkNow, intervalMs)
  if (typeof timer.unref === 'function') timer.unref()
  return {
    checkNow,
    stop() {
      clearInterval(timer)
    },
  }
}

export function computeReconnectDelayMs(attempt, randFn = Math.random) {
  const base = Math.min(30000, 2000 * Math.pow(2, Math.max(0, attempt)))
  const jitter = 0.8 + randFn() * 0.4 // ±20%
  return Math.round(base * jitter)
}

export function encodeWsClientFrame(opcode, payloadBuffer, maskKey = crypto.randomBytes(4)) {
  const payload = Buffer.isBuffer(payloadBuffer) ? payloadBuffer : Buffer.from(payloadBuffer || '')
  const len = payload.length
  let header
  if (len < 126) {
    header = Buffer.alloc(2)
    header[1] = 0x80 | len
  } else if (len < 65536) {
    header = Buffer.alloc(4)
    header[1] = 0x80 | 126
    header.writeUInt16BE(len, 2)
  } else {
    header = Buffer.alloc(10)
    header[1] = 0x80 | 127
    header.writeBigUInt64BE(BigInt(len), 2)
  }
  header[0] = 0x80 | (opcode & 0x0f)
  const masked = Buffer.alloc(len)
  for (let i = 0; i < len; i += 1) {
    masked[i] = payload[i] ^ maskKey[i % 4]
  }
  return Buffer.concat([header, maskKey, masked])
}

export function parseWsFrames(buffer) {
  const frames = []
  let offset = 0
  while (offset + 2 <= buffer.length) {
    const b0 = buffer[offset]
    const b1 = buffer[offset + 1]
    const fin = (b0 & 0x80) !== 0
    const opcode = b0 & 0x0f
    const masked = (b1 & 0x80) !== 0
    let len = b1 & 0x7f
    let headerLen = 2
    if (len === 126) {
      if (offset + 4 > buffer.length) break
      len = buffer.readUInt16BE(offset + 2)
      headerLen = 4
    } else if (len === 127) {
      if (offset + 10 > buffer.length) break
      const bigLen = buffer.readBigUInt64BE(offset + 2)
      if (bigLen > BigInt(16 * 1024 * 1024)) {
        throw new Error('WebSocket frame exceeds 16 MB safety cap')
      }
      len = Number(bigLen)
      headerLen = 10
    }
    const maskLen = masked ? 4 : 0
    if (offset + headerLen + maskLen + len > buffer.length) break
    let payload = buffer.subarray(offset + headerLen + maskLen, offset + headerLen + maskLen + len)
    if (masked) {
      const mask = buffer.subarray(offset + headerLen, offset + headerLen + 4)
      const unmasked = Buffer.alloc(len)
      for (let i = 0; i < len; i += 1) {
        unmasked[i] = payload[i] ^ mask[i % 4]
      }
      payload = unmasked
    } else {
      payload = Buffer.from(payload)
    }
    frames.push({ fin, opcode, payload })
    offset += headerLen + maskLen + len
  }
  return { frames, remainder: buffer.subarray(offset) }
}

export function createNodeWsClient(wsUrl, extraHeaders = {}, handlers = {}) {
  const parsed = new URL(wsUrl)
  const isSecure = parsed.protocol === 'wss:'
  const port = Number(parsed.port || (isSecure ? 443 : 80))
  const key = crypto.randomBytes(16).toString('base64')
  const expectedAccept = crypto
    .createHash('sha1')
    .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest('base64')

  let socket = null
  let proxySocket = null
  let closed = false
  let upgraded = false
  let rxBuffer = Buffer.alloc(0)
  let fragChunks = []
  let fragBytes = 0
  let pingTimer = null
  let pongTimer = null
  let handshakeTimer = null

  const clearWatchdog = () => {
    if (handshakeTimer !== null) {
      clearTimeout(handshakeTimer)
      handshakeTimer = null
    }
    if (pingTimer !== null) {
      clearInterval(pingTimer)
      pingTimer = null
    }
    if (pongTimer !== null) {
      clearTimeout(pongTimer)
      pongTimer = null
    }
  }

  const emitClose = (code, reason = '') => {
    if (closed) return
    closed = true
    clearWatchdog()
    if (socket && !socket.destroyed) socket.destroy()
    if (proxySocket && !proxySocket.destroyed) proxySocket.destroy()
    handlers.onClose?.(code, reason)
  }

  const sendFrame = (opcode, payload) => {
    if (closed || !upgraded || !socket || socket.destroyed) return false
    try {
      socket.write(encodeWsClientFrame(opcode, payload))
      return true
    } catch {
      return false
    }
  }

  const startPongDeadline = (timeoutMs) => {
    if (pongTimer !== null) clearTimeout(pongTimer)
    pongTimer = setTimeout(() => {
      const err = new Error('WebSocket pong timeout (dead connection)')
      handlers.onError?.(err)
      emitClose(1006, err.message)
    }, timeoutMs)
    if (typeof pongTimer.unref === 'function') pongTimer.unref()
  }

  const clearPongDeadline = () => {
    if (pongTimer !== null) {
      clearTimeout(pongTimer)
      pongTimer = null
    }
  }

  const sendUpgrade = (wsSocket) => {
    try {
      wsSocket.setNoDelay(true)
      wsSocket.setKeepAlive(true, 15000)
    } catch {
      // ignore socket option errors
    }
    const reqPath = `${parsed.pathname}${parsed.search}`
    const lines = [
      `GET ${reqPath} HTTP/1.1`,
      `Host: ${parsed.host}`,
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Key: ${key}`,
      'Sec-WebSocket-Version: 13',
    ]
    for (const [k, v] of Object.entries(extraHeaders)) {
      if (v) lines.push(`${k}: ${v}`)
    }
    lines.push('', '')
    wsSocket.write(lines.join('\r\n'))
  }

  const processIncomingData = (chunk) => {
    if (closed) return
    rxBuffer = Buffer.concat([rxBuffer, chunk])
    if (!upgraded) {
      const headerEnd = rxBuffer.indexOf('\r\n\r\n')
      if (headerEnd < 0) {
        if (rxBuffer.length > 16384) {
          const err = new Error('HTTP upgrade header too large')
          handlers.onError?.(err)
          emitClose(1002, err.message)
        }
        return
      }
      const headerStr = rxBuffer.subarray(0, headerEnd).toString('utf8')
      const statusLine = headerStr.split('\r\n')[0] || ''
      const statusMatch = statusLine.match(/^HTTP\/1\.\d\s+(\d{3})/)
      const statusCode = statusMatch ? Number.parseInt(statusMatch[1], 10) : 0
      if (statusCode !== 101) {
        const err = new Error(`WS upgrade rejected (${statusCode || statusLine})`)
        err.statusCode = statusCode
        handlers.onError?.(err)
        emitClose(statusCode === 401 || statusCode === 403 ? 4001 : 1006, err.message)
        return
      }
      const acceptMatch = headerStr.match(/sec-websocket-accept:\s*([^\r\n]+)/i)
      if (!acceptMatch || acceptMatch[1].trim() !== expectedAccept) {
        const err = new Error('Invalid Sec-WebSocket-Accept header')
        handlers.onError?.(err)
        emitClose(1002, err.message)
        return
      }
      upgraded = true
      if (handshakeTimer !== null) {
        clearTimeout(handshakeTimer)
        handshakeTimer = null
      }
      rxBuffer = rxBuffer.subarray(headerEnd + 4)
      handlers.onOpen?.()
      if (closed) return
      const pingMs = handlers.pingMs ?? 45000
      const pongTimeoutMs = handlers.pongTimeoutMs ?? 12000
      pingTimer = setInterval(() => {
        if (closed || !upgraded) return
        sendFrame(0x9, Buffer.alloc(0))
        startPongDeadline(pongTimeoutMs)
      }, pingMs)
      if (typeof pingTimer.unref === 'function') pingTimer.unref()
    }

    let parsedFrames
    try {
      parsedFrames = parseWsFrames(rxBuffer)
    } catch (err) {
      handlers.onError?.(err)
      emitClose(1009, err.message)
      return
    }
    rxBuffer = parsedFrames.remainder
    for (const f of parsedFrames.frames) {
      // Any incoming WS frame proves the remote peer is alive
      clearPongDeadline()
      if (f.opcode === 0x9) {
        sendFrame(0xa, f.payload)
      } else if (f.opcode === 0xa) {
        // pong already cleared deadline above
      } else if (f.opcode === 0x8) {
        let code = 1000
        let reason = ''
        if (f.payload.length >= 2) {
          code = f.payload.readUInt16BE(0)
          reason = f.payload.subarray(2).toString('utf8')
        }
        sendFrame(0x8, f.payload.subarray(0, 125))
        emitClose(code, reason)
        return
      } else if (f.opcode === 0x1 || f.opcode === 0x0) {
        if (f.opcode === 0x1) {
          fragChunks = []
          fragBytes = 0
        }
        fragBytes += f.payload.length
        if (fragBytes > 16 * 1024 * 1024) {
          const err = new Error('Fragmented WebSocket message exceeds 16 MB limit')
          handlers.onError?.(err)
          emitClose(1009, err.message)
          return
        }
        fragChunks.push(f.payload)
        if (f.fin) {
          const text = Buffer.concat(fragChunks).toString('utf8')
          fragChunks = []
          fragBytes = 0
          handlers.onMessage?.(text)
        }
      }
    }
  }

  const attachWsSocket = (wsSocket, initialBuffer = null, connectEvent = null) => {
    socket = wsSocket
    wsSocket.on('data', processIncomingData)
    wsSocket.on('error', (err) => {
      if (IS_WIN && isSecure && isTlsCertError(err) && !windowsCaAttempted) {
        loadWindowsCombinedRootCAs()
      }
      if (!closed) {
        handlers.onError?.(err)
        emitClose(1006, err.message)
      }
    })
    wsSocket.on('close', () => {
      emitClose(1006, 'socket_closed')
    })
    if (initialBuffer && initialBuffer.length > 0) {
      rxBuffer = Buffer.concat([rxBuffer, initialBuffer])
    }
    if (connectEvent) {
      wsSocket.on(connectEvent, () => sendUpgrade(wsSocket))
    } else {
      sendUpgrade(wsSocket)
    }
  }

  let proxy = null
  if (handlers.proxyUrl === null || handlers.proxyUrl === false) {
    proxy = null
  } else if (typeof handlers.proxyUrl === 'string') {
    proxy = normalizeProxyUrl(handlers.proxyUrl)
  } else {
    proxy = resolveOutboundProxy(wsUrl)
  }

  const handshakeTimeoutMs = handlers.handshakeTimeoutMs ?? 15000
  handshakeTimer = setTimeout(() => {
    if (!closed && !upgraded) {
      const err = new Error('WebSocket handshake timeout (15s)')
      handlers.onError?.(err)
      emitClose(1006, err.message)
    }
  }, handshakeTimeoutMs)
  if (typeof handshakeTimer.unref === 'function') handshakeTimer.unref()

  const bareTargetHost = parsed.hostname.replace(/^\[|\]$/g, '')
  if (proxy) {
    openHttpProxyTunnel(proxy, parsed.hostname, port, handshakeTimeoutMs, cachedWindowsCombinedCAs)
      .then(({ socket: tunneled, head }) => {
        if (closed) {
          if (!tunneled.destroyed) tunneled.destroy()
          return
        }
        proxySocket = tunneled
        if (isSecure) {
          if (head && head.length > 0) {
            tunneled.unshift(head)
          }
          const tlsSock = tls.connect({
            socket: tunneled,
            servername: bareTargetHost,
            rejectUnauthorized: true,
            ...(cachedWindowsCombinedCAs ? { ca: cachedWindowsCombinedCAs } : {}),
          })
          attachWsSocket(tlsSock, null, 'secureConnect')
        } else {
          attachWsSocket(tunneled, head, null)
        }
      })
      .catch((err) => {
        if (IS_WIN && isSecure && isTlsCertError(err) && !windowsCaAttempted) {
          loadWindowsCombinedRootCAs()
        }
        if (!closed) {
          err.isProxyError = true
          handlers.onError?.(err)
          emitClose(1006, err.message)
        }
      })
  } else {
    const rawSocket = isSecure
      ? tls.connect({
          host: bareTargetHost,
          port,
          servername: bareTargetHost,
          rejectUnauthorized: true,
          ...(cachedWindowsCombinedCAs ? { ca: cachedWindowsCombinedCAs } : {}),
        })
      : net.connect({ host: bareTargetHost, port })
    attachWsSocket(rawSocket, null, isSecure ? 'secureConnect' : 'connect')
  }

  return {
    sendText(text) {
      return sendFrame(0x1, Buffer.from(String(text), 'utf8'))
    },
    sendJson(obj) {
      return sendFrame(0x1, Buffer.from(JSON.stringify(obj), 'utf8'))
    },
    pingNow(timeoutMs = 4000) {
      if (closed || !upgraded) return false
      const sent = sendFrame(0x9, Buffer.alloc(0))
      if (sent) startPongDeadline(timeoutMs)
      return sent
    },
    close(code = 1000, reason = '') {
      if (closed) return
      const reasonBuf = Buffer.from(String(reason || ''), 'utf8').subarray(0, 100)
      const payload = Buffer.alloc(2 + reasonBuf.length)
      payload.writeUInt16BE(code, 0)
      reasonBuf.copy(payload, 2)
      sendFrame(0x8, payload)
      emitClose(code, reason)
    },
    isOpen() {
      return upgraded && !closed
    },
  }
}

const K8S_PROXY_UNREACHABLE_TTL_MS = 60 * 1000
const K8S_PROXY_CONNECT_TIMEOUT_MS = 2500
const k8sUnreachableProxyCache = new Map()

export function clearK8sProxyReachabilityCache() {
  k8sUnreachableProxyCache.clear()
}

function isK8sProxyMarkedUnreachable(proxy) {
  if (!proxy?.displayUrl) return false
  const expiresAt = k8sUnreachableProxyCache.get(proxy.displayUrl)
  if (!expiresAt) return false
  if (Date.now() >= expiresAt) {
    k8sUnreachableProxyCache.delete(proxy.displayUrl)
    return false
  }
  return true
}

function markK8sProxyUnreachable(proxy) {
  if (!proxy?.displayUrl) return
  k8sUnreachableProxyCache.set(proxy.displayUrl, Date.now() + K8S_PROXY_UNREACHABLE_TTL_MS)
}

function canFallbackDirectFromProxy(proxy, err) {
  if (!proxy || proxy.source !== 'kubeconfig:proxy-url') return false
  if (!err) return false
  if (err.isProxyUnreachable) return true
  if (err.isProxyError && !err.statusCode) {
    const code = String(err.code || '').toUpperCase()
    return (
      code === 'ETIMEDOUT' ||
      code === 'ECONNREFUSED' ||
      code === 'EHOSTUNREACH' ||
      code === 'ENETUNREACH' ||
      code === 'ENOTFOUND' ||
      code === 'EAI_AGAIN'
    )
  }
  return false
}

function appendSkippedProxyNote(err, skippedProxy) {
  if (!err || !skippedProxy?.displayUrl) return err
  const msg = String(err.message || err)
  if (msg.includes(skippedProxy.displayUrl)) return err
  const wrapped = new Error(`${msg} (đã bỏ qua proxy không kết nối được: ${skippedProxy.displayUrl})`)
  if (err.code) wrapped.code = err.code
  if (err.statusCode) wrapped.statusCode = err.statusCode
  return wrapped
}

function probeProxyTcpReachable(proxy, timeoutMs = K8S_PROXY_CONNECT_TIMEOUT_MS) {
  return new Promise((resolve) => {
    const proxyHost = String(proxy.hostname || '').replace(/^\[|\]$/g, '')
    const sock = net.connect({ host: proxyHost, port: proxy.port })
    let settled = false
    const finish = (ok) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (!sock.destroyed) sock.destroy()
      resolve(ok)
    }
    const timer = setTimeout(() => finish(false), timeoutMs)
    if (typeof timer.unref === 'function') timer.unref()
    sock.once('connect', () => finish(true))
    sock.once('error', () => finish(false))
  })
}

export function resolveK8sProxy(targetUrl, kubeProxyUrl = '', options = {}) {
  let parsed
  try {
    parsed = new URL(targetUrl)
  } catch {
    return null
  }
  if (isLoopbackHost(parsed.hostname)) return null

  const cliProxy = options.cliProxy !== undefined ? options.cliProxy : cliOpts.proxy
  if (typeof cliProxy === 'string' && /^(direct|none)$/i.test(cliProxy.trim())) {
    return null
  }

  if (typeof kubeProxyUrl === 'string' && kubeProxyUrl.trim()) {
    const trimmed = kubeProxyUrl.trim()
    if (/^(direct|none)$/i.test(trimmed)) return null
    const parsedProxy = normalizeProxyUrl(trimmed)
    if (!parsedProxy) {
      throw new Error(`Kubeconfig proxy-url không hợp lệ hoặc giao thức chưa hỗ trợ: ${trimmed}`)
    }
    return { ...parsedProxy, source: 'kubeconfig:proxy-url' }
  }

  return resolveOutboundProxy(targetUrl, options)
}

function buildK8sTlsOpts(parsedKube, baseDir) {
  const tlsOpts = {
    rejectUnauthorized: parsedKube?.cluster?.insecureSkipTlsVerify ? false : true,
  }
  if (parsedKube?.cluster) {
    const ca = readKubeTlsAsset(baseDir, parsedKube.cluster.caData, parsedKube.cluster.caFile)
    if (ca) tlsOpts.ca = ca
    if (parsedKube.cluster.tlsServerName) {
      tlsOpts.servername = parsedKube.cluster.tlsServerName
    }
  }
  if (parsedKube?.user) {
    const cert = readKubeTlsAsset(baseDir, parsedKube.user.clientCertData, parsedKube.user.clientCertFile)
    const key = readKubeTlsAsset(baseDir, parsedKube.user.clientKeyData, parsedKube.user.clientKeyFile)
    if (cert) tlsOpts.cert = cert
    if (key) tlsOpts.key = key
  }
  return tlsOpts
}

function resolveK8sTlsServername(targetHost, tlsOpts) {
  if (tlsOpts && typeof tlsOpts.servername === 'string' && tlsOpts.servername.trim()) {
    return tlsOpts.servername.trim()
  }
  if (net.isIP(targetHost) === 0) {
    return targetHost
  }
  return undefined
}

function decodeCompressedBody(buffer, contentEncoding) {
  const enc = String(contentEncoding || '').trim().toLowerCase()
  if (!enc || enc === 'identity') return buffer
  try {
    if (enc === 'gzip' || enc === 'x-gzip') return zlib.gunzipSync(buffer)
    if (enc === 'deflate') return zlib.inflateSync(buffer)
  } catch {
    return buffer
  }
  return buffer
}

async function openK8sHttpRequest(urlStr, opts = {}, onResponse) {
  const {
    method = 'GET',
    headers = {},
    tlsOpts = {},
    proxyUrl = '',
    poolAgent = null,
    connectTimeoutMs = 15000,
    overallTimeoutMs = 0,
  } = opts
  const parsedUrl = new URL(urlStr)
  const isHttps = parsedUrl.protocol === 'https:'
  const targetHost = parsedUrl.hostname.replace(/^\[|\]$/g, '')
  const targetPort = Number(parsedUrl.port || (isHttps ? 443 : 80))
  let proxy = resolveK8sProxy(urlStr, proxyUrl)
  let skippedProxy = null
  if (proxy && proxy.source === 'kubeconfig:proxy-url' && isK8sProxyMarkedUnreachable(proxy)) {
    skippedProxy = proxy
    proxy = null
  }
  const servername = isHttps ? resolveK8sTlsServername(targetHost, tlsOpts) : undefined

  const reqHeaders = { ...headers }
  if (!reqHeaders['User-Agent'] && !reqHeaders['user-agent']) {
    reqHeaders['User-Agent'] = `ToolNoteBuildAgent/${AGENT_VERSION}`
  }

  let rawTunnel = null
  let tunneledTlsSocket = null
  const cleanupTunnel = () => {
    if (tunneledTlsSocket && !tunneledTlsSocket.destroyed) {
      try { tunneledTlsSocket.destroy() } catch { /* ignore */ }
    }
    if (rawTunnel && !rawTunnel.destroyed) {
      try { rawTunnel.destroy() } catch { /* ignore */ }
    }
  }

  const openDirect = () => {
    const client = isHttps ? https : http
    const reqOpts = {
      method,
      agent: poolAgent || (isHttps ? k8sHttpsAgent : k8sHttpAgent),
      protocol: parsedUrl.protocol,
      hostname: targetHost,
      port: targetPort,
      path: `${parsedUrl.pathname}${parsedUrl.search}`,
      headers: reqHeaders,
      ...(overallTimeoutMs > 0 ? { timeout: overallTimeoutMs } : {}),
      ...(isHttps ? { ...tlsOpts, ...(servername ? { servername } : {}) } : {}),
    }
    return { req: client.request(reqOpts, onResponse), cleanupTunnel, proxy: null, skippedProxy }
  }

  if (!proxy) {
    return openDirect()
  }

  if (isHttps) {
    let tunneled
    try {
      const proxyConnectTimeoutMs =
        proxy.source === 'kubeconfig:proxy-url'
          ? Math.min(connectTimeoutMs, K8S_PROXY_CONNECT_TIMEOUT_MS)
          : 0
      tunneled = await openHttpProxyTunnel(
        proxy,
        targetHost,
        targetPort,
        connectTimeoutMs,
        cachedWindowsCombinedCAs,
        { proxyConnectTimeoutMs },
      )
      k8sUnreachableProxyCache.delete(proxy.displayUrl)
    } catch (err) {
      if (canFallbackDirectFromProxy(proxy, err)) {
        markK8sProxyUnreachable(proxy)
        skippedProxy = proxy
        proxy = null
        return openDirect()
      }
      throw err
    }
    rawTunnel = tunneled.socket
    const head = tunneled.head
    if (!reqHeaders.Connection && !reqHeaders.connection) {
      reqHeaders.Connection = 'close'
    }
    // Node's https.request ignores reqOpts.createConnection when `agent: false` is set.
    // Use a dedicated one-shot https.Agent so TLS always routes through the CONNECT tunnel.
    const tunnelAgent = new https.Agent({ keepAlive: false })
    tunnelAgent.createConnection = () => {
      if (head && head.length > 0) {
        rawTunnel.unshift(head)
      }
      tunneledTlsSocket = tls.connect({
        socket: rawTunnel,
        ...tlsOpts,
        ...(servername ? { servername } : {}),
      })
      return tunneledTlsSocket
    }
    const reqOpts = {
      method,
      agent: tunnelAgent,
      hostname: targetHost,
      port: targetPort,
      path: `${parsedUrl.pathname}${parsedUrl.search}`,
      headers: reqHeaders,
      ...(overallTimeoutMs > 0 ? { timeout: overallTimeoutMs } : {}),
    }
    return { req: https.request(reqOpts, onResponse), cleanupTunnel, proxy, skippedProxy: null }
  }

  if (proxy.source === 'kubeconfig:proxy-url') {
    const reachable = await probeProxyTcpReachable(
      proxy,
      Math.min(connectTimeoutMs, K8S_PROXY_CONNECT_TIMEOUT_MS),
    )
    if (!reachable) {
      markK8sProxyUnreachable(proxy)
      skippedProxy = proxy
      proxy = null
      return openDirect()
    }
    k8sUnreachableProxyCache.delete(proxy.displayUrl)
  }

  const authHeader = buildProxyAuthHeader(proxy)
  if (authHeader && !reqHeaders['Proxy-Authorization'] && !reqHeaders['proxy-authorization']) {
    reqHeaders['Proxy-Authorization'] = authHeader
  }
  if (!reqHeaders.Host && !reqHeaders.host) {
    reqHeaders.Host = parsedUrl.host
  }
  const proxyHost = String(proxy.hostname || '').replace(/^\[|\]$/g, '')
  const client = proxy.protocol === 'https:' ? https : http
  const reqOpts = {
    method,
    agent: false,
    hostname: proxyHost,
    port: proxy.port,
    path: urlStr,
    headers: reqHeaders,
    ...(overallTimeoutMs > 0 ? { timeout: overallTimeoutMs } : {}),
    ...(proxy.protocol === 'https:' && cachedWindowsCombinedCAs ? { ca: cachedWindowsCombinedCAs } : {}),
  }
  return { req: client.request(reqOpts, onResponse), cleanupTunnel, proxy, skippedProxy: null }
}

export async function fetchK8sResourceJson(urlStr, tlsOpts = {}, authHeader = '', extraOpts = {}) {
  const timeoutMs = Number(extraOpts?.timeoutMs) > 0 ? Number(extraOpts.timeoutMs) : 15000
  const proxyUrl = typeof extraOpts?.proxyUrl === 'string' ? extraOpts.proxyUrl : ''
  try {
    new URL(urlStr)
  } catch {
    throw new Error(`URL K8s không hợp lệ: ${urlStr}`)
  }

  return new Promise((resolve, reject) => {
    let settled = false
    let req = null
    let cleanupTunnel = null
    let skippedProxy = null

    const finish = (fn, val) => {
      if (settled) return
      settled = true
      clearTimeout(overallTimer)
      if (cleanupTunnel) cleanupTunnel()
      fn(fn === reject ? appendSkippedProxyNote(val, skippedProxy) : val)
    }

    const overallTimer = setTimeout(() => {
      const err = new Error(`K8s API timeout sau ${Math.round(timeoutMs / 1000)}s`)
      if (req) req.destroy(err)
      finish(reject, err)
    }, timeoutMs)
    if (typeof overallTimer.unref === 'function') overallTimer.unref()

    openK8sHttpRequest(
      urlStr,
      {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'Accept-Encoding': 'gzip',
          ...(authHeader ? { Authorization: authHeader } : {}),
        },
        tlsOpts,
        proxyUrl,
        connectTimeoutMs: timeoutMs,
        overallTimeoutMs: timeoutMs,
      },
      (res) => {
        const chunks = []
        res.on('data', (chunk) => chunks.push(chunk))
        res.on('end', () => {
          const decoded = decodeCompressedBody(Buffer.concat(chunks), res.headers['content-encoding'])
          const body = decoded.toString('utf8')
          if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
            try {
              finish(resolve, JSON.parse(body || '{}'))
            } catch {
              finish(reject, new Error(`K8s API trả về JSON không hợp lệ (${res.statusCode})`))
            }
          } else {
            finish(reject, new Error(`K8s API HTTP ${res.statusCode}: ${body.slice(0, 240)}`))
          }
        })
        res.on('error', (err) => finish(reject, err))
      },
    )
      .then((opened) => {
        req = opened.req
        cleanupTunnel = opened.cleanupTunnel
        skippedProxy = opened.skippedProxy || null
        if (settled) {
          req.destroy()
          cleanupTunnel()
          return
        }
        req.on('timeout', () => {
          req.destroy(new Error(`K8s API timeout sau ${Math.round(timeoutMs / 1000)}s`))
        })
        req.on('error', (err) => finish(reject, err))
        req.end()
      })
      .catch((err) => finish(reject, err))
  })
}

async function collectFromKubeconfigDirectApi(filePath, parsedKube, opts = {}) {
  const baseDir = filePath ? path.dirname(filePath) : ''
  const serverUrl = parsedKube.cluster?.server
  if (!serverUrl) {
    throw new Error('Kubeconfig không có địa chỉ cluster server.')
  }
  const tlsOpts = buildK8sTlsOpts(parsedKube, baseDir)
  const reqExtraOpts = { proxyUrl: parsedKube.cluster?.proxyUrl || '' }

  let authHeader = ''
  if (parsedKube.user?.token) {
    authHeader = `Bearer ${parsedKube.user.token}`
  } else if (parsedKube.user?.username && parsedKube.user?.password) {
    const encoded = Buffer.from(`${parsedKube.user.username}:${parsedKube.user.password}`, 'utf8').toString('base64')
    authHeader = `Basic ${encoded}`
  }

  const ns = (typeof opts.namespace === 'string' && opts.namespace.trim())
    ? opts.namespace.trim()
    : (parsedKube.activeContext?.namespace || '')
  const nsSegment = ns ? `namespaces/${encodeURIComponent(ns)}/` : ''
  const resources = [
    { name: 'deployments', kind: 'Deployment' },
    { name: 'statefulsets', kind: 'StatefulSet' },
    { name: 'daemonsets', kind: 'DaemonSet' },
  ]

  const settled = await Promise.allSettled(
    resources.map((r) => fetchK8sResourceJson(`${serverUrl}/apis/apps/v1/${nsSegment}${r.name}`, tlsOpts, authHeader, reqExtraOpts)),
  )

  const images = []
  const seen = new Set()
  const errors = []
  let succeeded = 0

  settled.forEach((result, idx) => {
    if (result.status !== 'fulfilled') {
      errors.push(`${resources[idx].name}: ${result.reason?.message || String(result.reason)}`)
      return
    }
    succeeded += 1
    const items = Array.isArray(result.value?.items) ? result.value.items : []
    for (const item of items) {
      if (!item || typeof item !== 'object') continue
      const kind = typeof item.kind === 'string' ? item.kind : resources[idx].kind
      const name = item.metadata?.name ? String(item.metadata.name) : ''
      const itemNs = item.metadata?.namespace ? String(item.metadata.namespace) : ns
      const workload = kind && name ? `${kind}/${name}` : name
      const spec = item.spec?.template?.spec
      const containers = [
        ...(Array.isArray(spec?.containers) ? spec.containers : []),
        ...(Array.isArray(spec?.initContainers) ? spec.initContainers : []),
      ]
      for (const c of containers) {
        const ref = splitImageRef(c?.image)
        if (!ref) continue
        const cName = c?.name ? String(c.name) : ''
        const key = `${ref.image}|${workload}|${itemNs}|${cName}`
        if (seen.has(key)) continue
        seen.add(key)
        const entry = { image: ref.image, repo: ref.repo, tag: ref.tag }
        if (workload) entry.workload = workload
        if (itemNs) entry.namespace = itemNs
        if (cName) entry.container = cName
        images.push(entry)
      }
    }
  })

  if (succeeded === 0) {
    throw new Error(`Direct K8s API thất bại: ${errors.join('; ').slice(0, 500)}`)
  }
  return images
}

function parseWorkloadSpec(workload) {
  if (!workload || typeof workload !== 'string') return null
  const parts = workload.trim().split('/')
  if (parts.length !== 2) return null
  const rawKind = parts[0].trim().toLowerCase()
  const name = parts[1].trim()
  if (!/^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$/i.test(name)) return null
  if (rawKind === 'deployment' || rawKind === 'deployments' || rawKind === 'deploy') {
    return { kind: 'Deployment', plural: 'deployments', name }
  }
  if (rawKind === 'statefulset' || rawKind === 'statefulsets' || rawKind === 'sts') {
    return { kind: 'StatefulSet', plural: 'statefulsets', name }
  }
  if (rawKind === 'daemonset' || rawKind === 'daemonsets' || rawKind === 'ds') {
    return { kind: 'DaemonSet', plural: 'daemonsets', name }
  }
  return null
}

async function patchK8sResourceJson(urlStr, tlsOpts, authHeader, patchObj, contentType = 'application/json-patch+json', extraOpts = {}) {
  const timeoutMs = Number(extraOpts?.timeoutMs) > 0 ? Number(extraOpts.timeoutMs) : 15000
  const proxyUrl = typeof extraOpts?.proxyUrl === 'string' ? extraOpts.proxyUrl : ''
  try {
    new URL(urlStr)
  } catch {
    throw new Error(`URL K8s không hợp lệ: ${urlStr}`)
  }
  const payload = JSON.stringify(patchObj)

  return new Promise((resolve, reject) => {
    let settled = false
    let req = null
    let cleanupTunnel = null
    let skippedProxy = null

    const finish = (fn, val) => {
      if (settled) return
      settled = true
      clearTimeout(overallTimer)
      if (cleanupTunnel) cleanupTunnel()
      fn(fn === reject ? appendSkippedProxyNote(val, skippedProxy) : val)
    }

    const overallTimer = setTimeout(() => {
      const err = new Error(`K8s PATCH timeout sau ${Math.round(timeoutMs / 1000)}s`)
      if (req) req.destroy(err)
      finish(reject, err)
    }, timeoutMs)
    if (typeof overallTimer.unref === 'function') overallTimer.unref()

    openK8sHttpRequest(
      urlStr,
      {
        method: 'PATCH',
        headers: {
          Accept: 'application/json',
          'Accept-Encoding': 'gzip',
          'Content-Type': contentType,
          'Content-Length': Buffer.byteLength(payload, 'utf8'),
          ...(authHeader ? { Authorization: authHeader } : {}),
        },
        tlsOpts,
        proxyUrl,
        connectTimeoutMs: timeoutMs,
        overallTimeoutMs: timeoutMs,
      },
      (res) => {
        const chunks = []
        res.on('data', (chunk) => chunks.push(chunk))
        res.on('end', () => {
          const decoded = decodeCompressedBody(Buffer.concat(chunks), res.headers['content-encoding'])
          const body = decoded.toString('utf8')
          if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
            try {
              finish(resolve, JSON.parse(body || '{}'))
            } catch {
              finish(resolve, {})
            }
          } else {
            const err = new Error(`K8s PATCH HTTP ${res.statusCode}: ${body.slice(0, 260)}`)
            err.statusCode = res.statusCode
            finish(reject, err)
          }
        })
        res.on('error', (err) => finish(reject, err))
      },
    )
      .then((opened) => {
        req = opened.req
        cleanupTunnel = opened.cleanupTunnel
        skippedProxy = opened.skippedProxy || null
        if (settled) {
          req.destroy()
          cleanupTunnel()
          return
        }
        req.on('timeout', () => {
          req.destroy(new Error(`K8s PATCH timeout sau ${Math.round(timeoutMs / 1000)}s`))
        })
        req.on('error', (err) => finish(reject, err))
        req.write(payload)
        req.end()
      })
      .catch((err) => finish(reject, err))
  })
}

export async function updateWorkloadImageDirectApi(filePath, parsedKube, opts = {}) {
  const spec = parseWorkloadSpec(opts.workload)
  if (!spec) {
    throw new Error(`Workload không hợp lệ (cần Deployment/name, StatefulSet/name hoặc DaemonSet/name): ${opts.workload}`)
  }
  const baseDir = filePath ? path.dirname(filePath) : ''
  const serverUrl = parsedKube.cluster?.server
  if (!serverUrl) {
    throw new Error('Kubeconfig không có địa chỉ cluster server.')
  }
  const tlsOpts = buildK8sTlsOpts(parsedKube, baseDir)
  const reqExtraOpts = { proxyUrl: parsedKube.cluster?.proxyUrl || '' }

  let authHeader = ''
  if (parsedKube.user?.token) {
    authHeader = `Bearer ${parsedKube.user.token}`
  } else if (parsedKube.user?.username && parsedKube.user?.password) {
    const encoded = Buffer.from(`${parsedKube.user.username}:${parsedKube.user.password}`, 'utf8').toString('base64')
    authHeader = `Basic ${encoded}`
  }

  const ns = (typeof opts.namespace === 'string' && opts.namespace.trim())
    ? opts.namespace.trim()
    : (parsedKube.activeContext?.namespace || 'default')
  const resourceUrl = `${serverUrl}/apis/apps/v1/namespaces/${encodeURIComponent(ns)}/${spec.plural}/${encodeURIComponent(spec.name)}`

  const locateContainer = (workloadDoc) => {
    const podSpec = workloadDoc?.spec?.template?.spec
    const containers = Array.isArray(podSpec?.containers) ? podSpec.containers : []
    const initContainers = Array.isArray(podSpec?.initContainers) ? podSpec.initContainers : []
    let listKey = 'containers'
    let containerIdx = -1
    const requestedContainer = typeof opts.container === 'string' ? opts.container.trim() : ''
    if (requestedContainer === '*') {
      throw new Error('Không cho phép container wildcard "*" để tránh ghi đè nhầm sidecar.')
    }
    if (requestedContainer) {
      containerIdx = containers.findIndex((c) => c && c.name === requestedContainer)
      if (containerIdx < 0) {
        containerIdx = initContainers.findIndex((c) => c && c.name === requestedContainer)
        if (containerIdx >= 0) listKey = 'initContainers'
      }
      if (containerIdx < 0) {
        throw new Error(`Không tìm thấy container "${requestedContainer}" trong ${spec.kind}/${spec.name} (ns: ${ns}) — huỷ để tránh làm sai cấu trúc pod.`)
      }
    } else if (containers.length === 1) {
      containerIdx = 0
    } else if (containers.length > 1) {
      throw new Error(`${spec.kind}/${spec.name} có ${containers.length} container (${containers.map((c) => c?.name).join(', ')}). Hãy chỉ định rõ tên container để không sửa nhầm sidecar.`)
    } else {
      throw new Error(`Không tìm thấy container trong ${spec.kind}/${spec.name} (ns: ${ns}).`)
    }
    const foundContainer = (listKey === 'initContainers' ? initContainers : containers)[containerIdx]
    return {
      listKey,
      containerIdx,
      targetContainer: String(foundContainer.name),
      currentImage: typeof foundContainer.image === 'string' ? foundContainer.image : '',
    }
  }

  // Always GET the live workload first to check idempotency and validate repo
  const existing = await fetchK8sResourceJson(resourceUrl, tlsOpts, authHeader, reqExtraOpts)
  const { listKey, containerIdx, targetContainer, currentImage } = locateContainer(existing)
  const outcome = classifyK8sSyncOutcome(currentImage, opts.image)
  if (outcome.action === 'repo-mismatch') {
    const currentRef = splitImageRef(currentImage)
    const newRef = splitImageRef(opts.image)
    throw new Error(`Chỉ cho phép đổi tag/version cùng repository (hiện tại: ${currentRef?.repo || currentImage}, mới: ${newRef?.repo || opts.image}).`)
  }
  if (outcome.action === 'already-synced' || outcome.action === 'cluster-ahead') {
    return {
      ok: true,
      alreadySynced: true,
      syncState: outcome.action,
      transport: 'direct-api',
      workload: `${spec.kind}/${spec.name}`,
      namespace: ns,
      container: targetContainer,
      image: currentImage,
    }
  }

  // Atomic RFC 6902 JSON Patch: verify container name & current image, then replace ONLY its image field
  try {
    await patchK8sResourceJson(
      resourceUrl,
      tlsOpts,
      authHeader,
      [
        { op: 'test', path: `/spec/template/spec/${listKey}/${containerIdx}/name`, value: targetContainer },
        { op: 'test', path: `/spec/template/spec/${listKey}/${containerIdx}/image`, value: currentImage },
        { op: 'replace', path: `/spec/template/spec/${listKey}/${containerIdx}/image`, value: opts.image },
      ],
      'application/json-patch+json',
      reqExtraOpts,
    )
  } catch (err) {
    if (err && (err.statusCode === 409 || err.statusCode === 422)) {
      // Another machine may have just patched the exact same version -> re-GET once
      const rechecked = await fetchK8sResourceJson(resourceUrl, tlsOpts, authHeader, reqExtraOpts)
      const latest = locateContainer(rechecked)
      const latestOutcome = classifyK8sSyncOutcome(latest.currentImage, opts.image)
      if (latestOutcome.action === 'already-synced' || latestOutcome.action === 'cluster-ahead') {
        return {
          ok: true,
          alreadySynced: true,
          syncState: latestOutcome.action,
          transport: 'direct-api',
          workload: `${spec.kind}/${spec.name}`,
          namespace: ns,
          container: latest.targetContainer,
          image: latest.currentImage,
        }
      }
      throw new Error(`Xung đột K8s khi cập nhật (cluster hiện đang ở ${latest.currentImage}): ${err.message}`)
    }
    throw err
  }

  return {
    ok: true,
    alreadySynced: false,
    syncState: 'updated',
    transport: 'direct-api',
    workload: `${spec.kind}/${spec.name}`,
    namespace: ns,
    container: targetContainer,
    image: opts.image,
  }
}

function updateWorkloadImageViaKubectl(filePath, opts = {}) {
  const spec = parseWorkloadSpec(opts.workload)
  if (!spec) {
    throw new Error(`Workload không hợp lệ: ${opts.workload}`)
  }
  const ns = (typeof opts.namespace === 'string' && opts.namespace.trim()) ? opts.namespace.trim() : 'default'
  const context = typeof opts.context === 'string' ? opts.context.trim() : ''
  const targetContainer = typeof opts.container === 'string' ? opts.container.trim() : ''
  if (!targetContainer || targetContainer === '*') {
    throw new Error('Phải chỉ định rõ tên container (không dùng "*" để tránh ghi đè nhầm sidecar).')
  }
  if (context.startsWith('-') || ns.startsWith('-') || targetContainer.startsWith('-')) {
    throw new Error('Tham số context/namespace/container không hợp lệ (không được bắt đầu bằng "-").')
  }
  const args = ['--kubeconfig', filePath]
  if (context) args.push('--context', context)
  args.push('-n', ns, 'set', 'image', `${spec.kind}/${spec.name}`, `${targetContainer}=${opts.image}`)

  const kubectlBin = findKubectlBinary()
  try {
    execFileSync(kubectlBin, args, {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 25000,
    })
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      throw new Error('Không tìm thấy lệnh kubectl trên máy local.')
    }
    const stderrText = err && err.stderr ? String(err.stderr).trim() : ''
    throw new Error(`kubectl set image lỗi: ${(stderrText || err.message || 'failed').slice(0, 500)}`)
  }
  return {
    ok: true,
    transport: 'kubectl',
    workload: `${spec.kind}/${spec.name}`,
    namespace: ns,
    container: targetContainer,
    image: opts.image,
  }
}

async function withTempKubeconfig(content, fn) {
  const tmpPath = path.join(os.tmpdir(), `tool-note-kc-${crypto.randomBytes(8).toString('hex')}.kubeconfig`)
  fs.writeFileSync(tmpPath, content, { encoding: 'utf8', mode: 0o600 })
  activeTempFiles.add(tmpPath)
  try {
    return await fn(tmpPath)
  } finally {
    activeTempFiles.delete(tmpPath)
    try {
      fs.unlinkSync(tmpPath)
    } catch {
      // ignore cleanup failure
    }
  }
}

function loadAgentConfigJson() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'))
      if (parsed && typeof parsed === 'object') return parsed
    }
  } catch {
    // ignore corrupt config
  }
  return {}
}

function saveAgentConfigJson(data) {
  try {
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 })
    if (!IS_WIN) fs.chmodSync(CONFIG_PATH, 0o600)
  } catch (err) {
    console.warn(`[build-agent] Could not save config: ${err.message}`)
  }
}

export function isValidCloudApiBase(urlStr, extraAllowed = EXTRA_CLOUD_APIS) {
  try {
    const u = new URL(urlStr)
    const origin = u.origin.replace(/\/+$/, '')
    if (extraAllowed && extraAllowed.has(origin)) return true
    if (origin === 'https://tool-note-api.thangdo-note.workers.dev') return true
    if (origin === 'http://127.0.0.1:8787' || origin === 'http://localhost:8787') return true
    return false
  } catch {
    return false
  }
}

async function fetchCloudK8sMaterial(cloudCfg, configId, envId) {
  if (!cloudCfg?.apiBaseUrl || !cloudCfg?.machineToken) {
    throw new Error('Agent chưa ghép nối Cloud Relay để tải kubeconfig dùng chung.')
  }
  const url = `${cloudCfg.apiBaseUrl.replace(/\/+$/, '')}/api/build/agent/k8s-material/${encodeURIComponent(configId)}/${encodeURIComponent(envId)}`
  const res = await cloudHttpRequest(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${cloudCfg.machineToken}`,
      Accept: 'application/json',
    },
    timeoutMs: 15000,
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`Không tải được kubeconfig cloud (HTTP ${res.status}): ${text.slice(0, 200)}`)
  }
  return res.json()
}

const runBuffers = createRunBufferStore({
  maxLines: RING_BUFFER_MAX_LINES,
  ttlMs: RING_BUFFER_TTL_MS,
  maxRuns: RING_BUFFER_MAX_RUNS,
})

let cloudCfg = (() => {
  const cfg = loadAgentConfigJson()
  return cfg.cloud && typeof cfg.cloud === 'object' ? cfg.cloud : null
})()
let cloudWs = null
let cloudSeq = 0
let cloudAttempt = 0
let cloudReconnectTimer = null
let cloudConnected = false
let cloudError = null
let shuttingDown = false

function clearCloudReconnect() {
  if (cloudReconnectTimer !== null) {
    clearTimeout(cloudReconnectTimer)
    cloudReconnectTimer = null
  }
}

function disconnectCloudRelay() {
  cloudSeq += 1
  clearCloudReconnect()
  cloudConnected = false
  const prev = cloudWs
  cloudWs = null
  if (prev) {
    prev.close(1000, 'manual_disconnect')
  }
}

function scheduleCloudReconnect(seq) {
  if (shuttingDown || !cloudCfg || seq !== cloudSeq) return
  clearCloudReconnect()
  const delay = computeReconnectDelayMs(cloudAttempt)
  cloudAttempt += 1
  cloudReconnectTimer = setTimeout(() => {
    cloudReconnectTimer = null
    if (seq === cloudSeq) connectCloudRelay()
  }, delay)
  if (typeof cloudReconnectTimer.unref === 'function') cloudReconnectTimer.unref()
}

const WORKSPACE_SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'target',
  '.next',
  '.nuxt',
  '.angular',
  '.venv',
  'venv',
  '__pycache__',
  '.idea',
  '.vscode',
  '.gradle',
  'out',
  'bin',
  'obj',
  'coverage',
  'vendor',
  '.cache',
  'tmp',
  'logs',
])

const WORKSPACE_MARKER_FILES = new Set([
  'package.json',
  'angular.json',
  'vite.config.ts',
  'vite.config.js',
  'next.config.mjs',
  'next.config.js',
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
  'Dockerfile',
  'docker-compose.yml',
  'Cargo.toml',
  'go.mod',
  'pyproject.toml',
  'requirements.txt',
  'Makefile',
  '.git',
])

function readDirHintName(dirPath, markers) {
  if (markers.includes('package.json')) {
    try {
      const pkgPath = path.join(dirPath, 'package.json')
      const stat = fs.statSync(pkgPath)
      if (stat.size <= 64 * 1024) {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))
        if (typeof pkg?.name === 'string' && pkg.name.trim()) return pkg.name.trim()
      }
    } catch {
      // ignore invalid package.json
    }
  }
  if (markers.includes('pom.xml')) {
    try {
      const pomPath = path.join(dirPath, 'pom.xml')
      const fd = fs.openSync(pomPath, 'r')
      const buf = Buffer.alloc(2048)
      const bytesRead = fs.readSync(fd, buf, 0, 2048, 0)
      fs.closeSync(fd)
      const head = buf.subarray(0, bytesRead).toString('utf8').replace(/<parent[\s\S]*?<\/parent>/gi, '')
      const m = head.match(/<artifactId>\s*([^<\s]+)\s*<\/artifactId>/i)
      if (m && m[1]) return m[1].trim()
    } catch {
      // ignore unreadable pom.xml
    }
  }
  return undefined
}

export function scanWorkspaceDirs(rootDir, opts = {}) {
  const maxDepth = Math.min(Math.max(Number(opts.maxDepth) || 3, 1), 5)
  const maxDirs = Math.min(Math.max(Number(opts.maxDirs) || 200, 10), 400)
  const timeoutMs = Math.min(Math.max(Number(opts.timeoutMs) || 3000, 200), 10000)
  const deadline = Date.now() + timeoutMs
  const resolvedRoot = path.resolve(rootDir)
  const results = []
  const queue = [{ dir: resolvedRoot, relPath: '', depth: 0 }]

  while (queue.length > 0 && results.length < maxDirs && Date.now() < deadline) {
    const current = queue.shift()
    let entries
    try {
      entries = fs.readdirSync(current.dir, { withFileTypes: true })
    } catch {
      continue
    }
    const markers = []
    const subdirs = []
    for (const entry of entries) {
      const name = entry.name
      if (WORKSPACE_MARKER_FILES.has(name)) {
        markers.push(name)
      }
      if (name === '.git' || WORKSPACE_SKIP_DIRS.has(name) || name.startsWith('.')) {
        continue
      }
      const childPath = path.join(current.dir, name)
      let st
      try {
        // lstat skips symlinks to prevent loops or escaping workspaceRoot
        st = fs.lstatSync(childPath)
      } catch {
        continue
      }
      if (st.isSymbolicLink() || !st.isDirectory()) continue
      if (current.depth < maxDepth) {
        const rel = current.relPath ? `${current.relPath}/${name}` : name
        subdirs.push({ dir: childPath, relPath: rel, depth: current.depth + 1 })
      }
    }

    if (current.relPath || markers.length > 0) {
      const hintName = readDirHintName(current.dir, markers)
      results.push({
        relPath: current.relPath,
        markers,
        ...(hintName ? { hintName } : {}),
      })
    }
    for (const sub of subdirs) {
      queue.push(sub)
    }
  }
  return results
}

function handleCheckPathsPayload(body) {
  const workspaceRoot = expandHome(body?.workspaceRoot || '')
  const resolvedRoot = workspaceRoot ? path.resolve(workspaceRoot) : ''
  let workspaceRootExists = false
  try {
    workspaceRootExists = Boolean(resolvedRoot) && fs.existsSync(resolvedRoot) && fs.statSync(resolvedRoot).isDirectory()
  } catch {
    workspaceRootExists = false
  }
  const relPaths = Array.isArray(body?.paths) ? body.paths : []
  const results = {}
  for (const rel of relPaths) {
    if (typeof rel !== 'string') continue
    const expanded = expandHome(rel)
    const fullPath = path.isAbsolute(expanded)
      ? path.resolve(expanded)
      : (resolvedRoot ? path.resolve(resolvedRoot, expanded) : '')
    let exists = false
    if (fullPath) {
      try {
        exists = fs.existsSync(fullPath) && fs.statSync(fullPath).isDirectory()
      } catch {
        exists = false
      }
    }
    results[rel] = { fullPath, exists }
  }
  const scannedDirs =
    body?.scanDirs && workspaceRootExists
      ? scanWorkspaceDirs(resolvedRoot, { maxDepth: body.maxDepth, maxDirs: body.maxDirs })
      : undefined
  return {
    workspaceRoot: resolvedRoot,
    workspaceRootExists,
    results,
    ...(scannedDirs ? { scannedDirs } : {}),
  }
}

async function handleK8sCollectPayload(body) {
  const cfg = body?.envCfg && typeof body.envCfg === 'object' ? { ...body.envCfg, ...body } : (body || {})
  let rawPath = typeof cfg.path === 'string' ? expandHome(cfg.path) : ''
  let fileContent = typeof cfg.fileContent === 'string' ? cfg.fileContent : ''
  let fileName = typeof cfg.fileName === 'string' && cfg.fileName.trim() ? cfg.fileName.trim() : 'uploaded-k8s-file'
  let sourceType = cfg.sourceType === 'kubeconfig' || cfg.sourceType === 'manifest' || cfg.sourceType === 'web-api' ? cfg.sourceType : 'auto'
  let context = typeof cfg.context === 'string' ? cfg.context.trim() : ''
  let namespace = typeof cfg.namespace === 'string' ? cfg.namespace.trim() : ''
  const allowInsecureTls = Boolean(cfg.insecureSkipTlsVerify === true)

  if (!fileContent.trim() && !rawPath && body.cloudK8sRef?.configId && body.cloudK8sRef?.envId) {
    const mat = await fetchCloudK8sMaterial(cloudCfg, body.cloudK8sRef.configId, body.cloudK8sRef.envId)
    fileContent = mat.fileContent || ''
    fileName = mat.fileName || fileName
    sourceType = mat.sourceType || sourceType
    context = context || mat.context || ''
    namespace = namespace || mat.namespace || ''
    if (sourceType === 'web-api' && mat.filePathHint) {
      rawPath = mat.filePathHint
    }
  }

  if (sourceType === 'web-api' && rawPath) {
    const nsSeg = namespace ? `namespaces/${encodeURIComponent(namespace)}/` : ''
    const baseUrl = rawPath.replace(/\/+$/, '')
    const authHeader = fileContent.trim() ? `Bearer ${fileContent.trim()}` : ''
    const resources = ['deployments', 'statefulsets', 'daemonsets']
    const images = []
    const seen = new Set()
    for (const r of resources) {
      const json = await fetchK8sResourceJson(`${baseUrl}/apis/apps/v1/${nsSeg}${r}`, { rejectUnauthorized: !allowInsecureTls }, authHeader)
      const items = Array.isArray(json?.items) ? json.items : []
      for (const item of items) {
        const name = item.metadata?.name || ''
        const itemNs = item.metadata?.namespace || namespace
        const workload = `${item.kind || r}/${name}`
        for (const c of [...(item.spec?.template?.spec?.containers || []), ...(item.spec?.template?.spec?.initContainers || [])]) {
          const ref = splitImageRef(c?.image)
          if (!ref) continue
          const key = `${ref.image}|${workload}|${itemNs}|${c?.name || ''}`
          if (seen.has(key)) continue
          seen.add(key)
          images.push({ image: ref.image, repo: ref.repo, tag: ref.tag, workload, namespace: itemNs, container: c?.name || undefined })
        }
      }
    }
    return { ok: true, detectedSourceType: 'web-api', transport: 'direct-api', resolvedPath: baseUrl, images }
  }

  if (fileContent.trim()) {
    const detectedSourceType = sourceType === 'auto' ? (isLikelyKubeconfig(fileContent) ? 'kubeconfig' : 'manifest') : sourceType
    if (detectedSourceType === 'kubeconfig') {
      const parsedKube = kubeconfigCache.get(fileContent, context)
      const contexts = Array.from(new Set([...extractKubeconfigContexts(fileContent), ...parsedKube.contextNames]))
      if (hasDangerousKubeconfigPlugin(fileContent, parsedKube)) {
        throw new Error('Kubeconfig từ Cloud không được phép chứa exec/auth-provider plugin vì lý do bảo mật.')
      }
      if (!parsedKube.cluster?.server) {
        throw new Error('Kubeconfig từ Cloud thiếu cluster.server (không hỗ trợ fallback kubectl cho file inline vì lý do bảo mật).')
      }
      const images = await collectFromKubeconfigDirectApi('', parsedKube, { context, namespace })
      return { ok: true, detectedSourceType: 'kubeconfig', transport: 'direct-api', resolvedPath: fileName, contexts, images }
    }
    return { ok: true, detectedSourceType: 'manifest', transport: 'manifest', resolvedPath: fileName, images: parseYamlImagesFromText(fileContent, fileName) }
  }

  if (!rawPath) throw new Error('Thiếu đường dẫn hoặc file kubeconfig / manifest .yml.')
  const resolvedPath = path.resolve(rawPath)
  const stat = fs.statSync(resolvedPath)
  if (stat.isDirectory()) {
    if (sourceType === 'kubeconfig') throw new Error(`Chế độ kubeconfig yêu cầu file: ${resolvedPath}`)
    const files = collectYamlFilesRecursively(resolvedPath, 4, 200)
    const images = []
    for (const file of files) {
      try {
        images.push(...parseYamlImagesFromText(fs.readFileSync(file, 'utf8'), path.relative(resolvedPath, file)))
      } catch { /* skip */ }
    }
    return { ok: true, detectedSourceType: 'manifest', resolvedPath, images }
  }
  const text = fs.readFileSync(resolvedPath, 'utf8')
  const detectedSourceType = sourceType === 'auto' ? (isLikelyKubeconfig(text) ? 'kubeconfig' : 'manifest') : sourceType
  if (detectedSourceType === 'kubeconfig') {
    const parsedKube = kubeconfigCache.get(text, context)
    const contexts = Array.from(new Set([...extractKubeconfigContexts(text), ...parsedKube.contextNames]))
    if (parsedKube.cluster?.server && !parsedKube.user?.hasExecPlugin) {
      try {
        const images = await collectFromKubeconfigDirectApi(resolvedPath, parsedKube, { context, namespace })
        return { ok: true, detectedSourceType: 'kubeconfig', transport: 'direct-api', resolvedPath, contexts, images }
      } catch {
        const images = collectFromKubeconfig(resolvedPath, { context, namespace })
        return { ok: true, detectedSourceType: 'kubeconfig', transport: 'kubectl', resolvedPath, contexts, images }
      }
    }
    const images = collectFromKubeconfig(resolvedPath, { context, namespace })
    return { ok: true, detectedSourceType: 'kubeconfig', transport: 'kubectl', resolvedPath, contexts, images }
  }
  return { ok: true, detectedSourceType: 'manifest', resolvedPath, images: parseYamlImagesFromText(text, path.basename(resolvedPath)) }
}

const K8S_DNS_NAME_RE = /^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$/

export function isValidK8sDnsName(name) {
  if (typeof name !== 'string') return false
  const trimmed = name.trim()
  if (!trimmed || trimmed.length > 253 || trimmed.startsWith('-')) return false
  return K8S_DNS_NAME_RE.test(trimmed)
}

export function clampTailLines(val, fallback = 500) {
  const n = Number(val)
  if (!Number.isFinite(n) || n <= 0) return fallback
  return Math.min(MAX_LOG_TAIL_LINES, Math.max(1, Math.floor(n)))
}

function deriveOwnerWorkload(meta) {
  const refs = Array.isArray(meta?.ownerReferences) ? meta.ownerReferences : []
  if (refs.length === 0) return ''
  const owner = refs[0]
  const kind = typeof owner?.kind === 'string' ? owner.kind : ''
  const name = typeof owner?.name === 'string' ? owner.name : ''
  if (!kind || !name) return ''
  if (kind === 'ReplicaSet') {
    const depMatch = name.match(/^(.+)-[a-f0-9]{8,10}$/i)
    if (depMatch && depMatch[1]) return `Deployment/${depMatch[1]}`
  }
  return `${kind}/${name}`
}

function mapContainerStatus(statusObj, specObj) {
  const stateObj = statusObj?.state || {}
  const lastStateObj = statusObj?.lastState || {}
  let state = 'unknown'
  let reason = ''
  let exitCode = null
  if (stateObj.waiting) {
    state = 'waiting'
    reason = typeof stateObj.waiting.reason === 'string' ? stateObj.waiting.reason : 'Waiting'
  } else if (stateObj.running) {
    state = 'running'
  } else if (stateObj.terminated) {
    state = 'terminated'
    reason = typeof stateObj.terminated.reason === 'string' ? stateObj.terminated.reason : 'Terminated'
    if (typeof stateObj.terminated.exitCode === 'number') exitCode = stateObj.terminated.exitCode
  }
  const lastTerm = lastStateObj.terminated || null
  return {
    name: String(statusObj?.name || specObj?.name || ''),
    image: String(statusObj?.image || specObj?.image || ''),
    ready: Boolean(statusObj?.ready),
    restartCount: Number(statusObj?.restartCount || 0),
    state,
    reason,
    exitCode,
    lastTerminationReason: lastTerm && typeof lastTerm.reason === 'string' ? lastTerm.reason : '',
    lastExitCode: lastTerm && typeof lastTerm.exitCode === 'number' ? lastTerm.exitCode : null,
  }
}

export function normalizePodSummary(podItem) {
  if (!podItem || typeof podItem !== 'object') return null
  const meta = podItem.metadata || {}
  const spec = podItem.spec || {}
  const status = podItem.status || {}
  const name = String(meta.name || '')
  const namespace = String(meta.namespace || '')
  if (!name) return null

  const specContainers = Array.isArray(spec.containers) ? spec.containers : []
  const statusContainers = Array.isArray(status.containerStatuses) ? status.containerStatuses : []
  const containerSpecMap = new Map(specContainers.map((c) => [c?.name, c]))
  const containers = statusContainers.length > 0
    ? statusContainers.map((cs) => mapContainerStatus(cs, containerSpecMap.get(cs?.name)))
    : specContainers.map((sc) => mapContainerStatus({ name: sc?.name, image: sc?.image }, sc))

  const specInit = Array.isArray(spec.initContainers) ? spec.initContainers : []
  const statusInit = Array.isArray(status.initContainerStatuses) ? status.initContainerStatuses : []
  const initSpecMap = new Map(specInit.map((c) => [c?.name, c]))
  const initContainers = statusInit.length > 0
    ? statusInit.map((cs) => mapContainerStatus(cs, initSpecMap.get(cs?.name)))
    : specInit.map((sc) => mapContainerStatus({ name: sc?.name, image: sc?.image }, sc))

  const readyCount = containers.filter((c) => c.ready).length
  const restarts = containers.reduce((sum, c) => sum + (c.restartCount || 0), 0)
  const phase = String(status.phase || 'Unknown')
  let statusReason = phase
  if (meta.deletionTimestamp) {
    statusReason = 'Terminating'
  } else {
    const waitingBad = [...initContainers, ...containers].find(
      (c) => c.state === 'waiting' && c.reason && c.reason !== 'ContainerCreating',
    )
    const termBad = [...initContainers, ...containers].find(
      (c) => c.state === 'terminated' && c.reason && c.reason !== 'Completed',
    )
    const lastOom = [...initContainers, ...containers].find(
      (c) => c.lastTerminationReason === 'OOMKilled' || c.lastExitCode === 137,
    )
    if (waitingBad) {
      statusReason = waitingBad.reason
    } else if (termBad) {
      statusReason = termBad.reason
    } else if (lastOom && readyCount < containers.length) {
      statusReason = 'OOMKilled'
    } else if (containers.some((c) => c.state === 'waiting' && c.reason === 'ContainerCreating')) {
      statusReason = 'ContainerCreating'
    } else if (phase === 'Succeeded') {
      statusReason = 'Completed'
    }
  }

  const createdAt = typeof meta.creationTimestamp === 'string' ? meta.creationTimestamp : ''
  const createdMs = createdAt ? Date.parse(createdAt) : NaN
  const ageSec = Number.isFinite(createdMs) ? Math.max(0, Math.floor((Date.now() - createdMs) / 1000)) : 0

  return {
    name,
    namespace,
    phase,
    podIP: typeof status.podIP === 'string' ? status.podIP : '',
    nodeName: typeof spec.nodeName === 'string' ? spec.nodeName : '',
    createdAt,
    ageSec,
    ownerWorkload: deriveOwnerWorkload(meta),
    readyCount,
    totalContainers: containers.length,
    restarts,
    statusReason,
    containers,
    initContainers,
  }
}

export function normalizePodEvent(evItem) {
  if (!evItem || typeof evItem !== 'object') return null
  return {
    type: String(evItem.type || 'Normal'),
    reason: String(evItem.reason || ''),
    message: String(evItem.message || ''),
    count: Number(evItem.count || 1),
    firstTimestamp: String(evItem.firstTimestamp || evItem.eventTime || evItem.metadata?.creationTimestamp || ''),
    lastTimestamp: String(evItem.lastTimestamp || evItem.eventTime || evItem.firstTimestamp || evItem.metadata?.creationTimestamp || ''),
    sourceComponent: String(evItem.source?.component || evItem.reportingComponent || ''),
  }
}

const activeLogStreams = new Map()

function stopK8sLogStream(streamId, reason = 'stopped') {
  const entry = activeLogStreams.get(streamId)
  if (!entry) return false
  activeLogStreams.delete(streamId)
  entry.stopped = true
  entry.stopReason = reason
  if (entry.timer) {
    clearTimeout(entry.timer)
    entry.timer = null
  }
  if (entry.batcher) {
    try {
      entry.batcher.flush()
    } catch { /* ignore */ }
  }
  if (entry.upstreamReq) {
    try {
      entry.upstreamReq.destroy()
    } catch { /* ignore */ }
    entry.upstreamReq = null
  }
  if (entry.cleanupTunnel) {
    try {
      entry.cleanupTunnel()
    } catch { /* ignore */ }
    entry.cleanupTunnel = null
  }
  if (entry.child) {
    killProcessTree(entry.child)
    entry.child = null
  }
  if (entry.tempFile) {
    activeTempFiles.delete(entry.tempFile)
    try {
      if (fs.existsSync(entry.tempFile)) fs.unlinkSync(entry.tempFile)
    } catch { /* ignore */ }
    entry.tempFile = null
  }
  return true
}

function stopAllK8sLogStreams(reason = 'shutdown') {
  for (const streamId of Array.from(activeLogStreams.keys())) {
    stopK8sLogStream(streamId, reason)
  }
}

async function resolveK8sConnection(body) {
  const cfg = body?.envCfg && typeof body.envCfg === 'object' ? { ...body.envCfg, ...body } : (body || {})
  let rawPath = typeof cfg.path === 'string' ? expandHome(cfg.path) : ''
  let fileContent = typeof cfg.fileContent === 'string' ? cfg.fileContent : ''
  let sourceType = cfg.sourceType === 'kubeconfig' || cfg.sourceType === 'manifest' || cfg.sourceType === 'web-api' ? cfg.sourceType : 'auto'
  let context = typeof cfg.context === 'string' ? cfg.context.trim() : ''
  let namespace = typeof cfg.namespace === 'string' ? cfg.namespace.trim() : ''
  const allowInsecureTls = Boolean(cfg.insecureSkipTlsVerify === true)

  if (!fileContent.trim() && !rawPath && body?.cloudK8sRef?.configId && body?.cloudK8sRef?.envId) {
    const mat = await fetchCloudK8sMaterial(cloudCfg, body.cloudK8sRef.configId, body.cloudK8sRef.envId)
    fileContent = mat.fileContent || ''
    sourceType = mat.sourceType || sourceType
    context = context || mat.context || ''
    namespace = namespace || mat.namespace || ''
    if (sourceType === 'web-api' && mat.filePathHint) {
      rawPath = mat.filePathHint
    }
  }

  if (sourceType === 'web-api' && rawPath) {
    const serverUrl = rawPath.replace(/\/+$/, '')
    const authHeader = fileContent.trim() ? `Bearer ${fileContent.trim()}` : ''
    return {
      mode: 'direct-api',
      serverUrl,
      tlsOpts: { rejectUnauthorized: !allowInsecureTls },
      authHeader,
      proxyUrl: '',
      namespace,
      context,
      filePath: '',
      fileContent: '',
      parsedKube: null,
    }
  }

  let resolvedPath = ''
  let text = fileContent
  if (!text.trim()) {
    if (!rawPath) throw new Error('Thiếu cấu hình kubeconfig hoặc K8s API.')
    resolvedPath = path.resolve(rawPath)
    text = fs.readFileSync(resolvedPath, 'utf8')
  }
  const detectedSourceType = sourceType === 'auto' ? (isLikelyKubeconfig(text) ? 'kubeconfig' : 'manifest') : sourceType
  if (detectedSourceType !== 'kubeconfig') {
    throw new Error('Nguồn K8s hiện tại là file manifest YAML tĩnh — không thể lấy Pods/Logs trực tiếp. Hãy chọn môi trường có kubeconfig hoặc K8s API.')
  }

  const parsedKube = kubeconfigCache.get(text, context)
  const isInlineContent = !resolvedPath
  if (isInlineContent && hasDangerousKubeconfigPlugin(text, parsedKube)) {
    throw new Error('Kubeconfig từ Cloud không được phép chứa exec/auth-provider plugin vì lý do bảo mật.')
  }
  if (isInlineContent && !parsedKube.cluster?.server) {
    throw new Error('Kubeconfig từ Cloud thiếu cluster.server (từ chối fallback kubectl cho file inline vì lý do bảo mật).')
  }
  const effectiveNs = namespace || parsedKube.activeContext?.namespace || ''
  const baseDir = resolvedPath ? path.dirname(resolvedPath) : ''
  const tlsOpts = buildK8sTlsOpts(parsedKube, baseDir)
  let authHeader = ''
  if (parsedKube.user?.token) {
    authHeader = `Bearer ${parsedKube.user.token}`
  } else if (parsedKube.user?.username && parsedKube.user?.password) {
    authHeader = `Basic ${Buffer.from(`${parsedKube.user.username}:${parsedKube.user.password}`, 'utf8').toString('base64')}`
  }

  const mode = isInlineContent
    ? 'direct-api'
    : (parsedKube.cluster?.server && !parsedKube.user?.hasExecPlugin ? 'direct-api' : 'kubectl')
  return {
    mode,
    serverUrl: parsedKube.cluster?.server || '',
    tlsOpts,
    authHeader,
    proxyUrl: parsedKube.cluster?.proxyUrl || '',
    namespace: effectiveNs,
    context,
    filePath: resolvedPath,
    fileContent: resolvedPath ? '' : text,
    parsedKube,
  }
}

function runKubectlJson(conn, args) {
  const kubectlBin = findKubectlBinary()
  const execArgs = (kcPath) => {
    const finalArgs = ['--kubeconfig', kcPath]
    if (conn.context) {
      if (conn.context.startsWith('-')) throw new Error('Tên context không hợp lệ.')
      finalArgs.push('--context', conn.context)
    }
    finalArgs.push(...args)
    const stdout = execFileSync(kubectlBin, finalArgs, {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 25000,
      maxBuffer: 25 * 1024 * 1024,
    })
    return JSON.parse(stdout || '{}')
  }
  if (conn.fileContent) {
    return withTempKubeconfig(conn.fileContent, async (tmpPath) => execArgs(tmpPath))
  }
  return Promise.resolve(execArgs(conn.filePath))
}

async function handleK8sListPodsPayload(body) {
  const conn = await resolveK8sConnection(body)
  const reqNs = typeof body?.namespace === 'string' ? body.namespace.trim() : ''
  const targetNs = reqNs || conn.namespace || ''
  if (targetNs && !isValidK8sDnsName(targetNs)) {
    throw new Error(`Namespace không hợp lệ: ${targetNs}`)
  }
  const workloadFilter = typeof body?.workloadFilter === 'string' ? body.workloadFilter.trim().toLowerCase() : ''

  const formatPods = (items) => {
    let pods = items.map(normalizePodSummary).filter(Boolean)
    if (workloadFilter) {
      pods = pods.filter(
        (p) =>
          p.name.toLowerCase().includes(workloadFilter) ||
          (p.ownerWorkload && p.ownerWorkload.toLowerCase().includes(workloadFilter)),
      )
    }
    pods.sort((a, b) => {
      const aBad = a.statusReason !== 'Running' && a.statusReason !== 'Completed' ? 0 : 1
      const bBad = b.statusReason !== 'Running' && b.statusReason !== 'Completed' ? 0 : 1
      if (aBad !== bBad) return aBad - bBad
      return a.name.localeCompare(b.name)
    })
    return pods
  }

  if (conn.mode === 'direct-api') {
    try {
      const podPath = targetNs
        ? `/api/v1/namespaces/${encodeURIComponent(targetNs)}/pods`
        : '/api/v1/pods'
      const [podsRes, nsRes] = await Promise.allSettled([
        fetchK8sResourceJson(`${conn.serverUrl}${podPath}`, conn.tlsOpts, conn.authHeader, { proxyUrl: conn.proxyUrl }),
        fetchK8sResourceJson(`${conn.serverUrl}/api/v1/namespaces`, conn.tlsOpts, conn.authHeader, { proxyUrl: conn.proxyUrl }),
      ])
      if (podsRes.status !== 'fulfilled') {
        throw podsRes.reason || new Error('Không đọc được danh sách Pod.')
      }
      const rawItems = Array.isArray(podsRes.value?.items) ? podsRes.value.items : []
      const pods = formatPods(rawItems)
      const nsSet = new Set()
      if (nsRes.status === 'fulfilled' && Array.isArray(nsRes.value?.items)) {
        for (const nsItem of nsRes.value.items) {
          const n = nsItem?.metadata?.name
          if (typeof n === 'string' && n) nsSet.add(n)
        }
      }
      if (targetNs) nsSet.add(targetNs)
      for (const p of pods) {
        if (p.namespace) nsSet.add(p.namespace)
      }
      return {
        ok: true,
        transport: 'direct-api',
        namespace: targetNs,
        namespaces: Array.from(nsSet).sort(),
        pods,
      }
    } catch (err) {
      if (!conn.filePath && !conn.fileContent) throw err
      // Fall through to kubectl fallback for local/in-memory kubeconfigs
    }
  }

  const kubectlArgs = ['get', 'pods', ...(targetNs ? ['-n', targetNs] : ['-A']), '-o', 'json']
  const parsed = await runKubectlJson(conn, kubectlArgs)
  const rawItems = Array.isArray(parsed?.items) ? parsed.items : []
  const pods = formatPods(rawItems)
  const nsSet = new Set(targetNs ? [targetNs] : [])
  for (const p of pods) {
    if (p.namespace) nsSet.add(p.namespace)
  }
  return {
    ok: true,
    transport: 'kubectl',
    namespace: targetNs,
    namespaces: Array.from(nsSet).sort(),
    pods,
  }
}

async function handleK8sPodEventsPayload(body) {
  const conn = await resolveK8sConnection(body)
  const ns = (typeof body?.namespace === 'string' ? body.namespace.trim() : '') || conn.namespace || 'default'
  const pod = typeof body?.pod === 'string' ? body.pod.trim() : ''
  if (!isValidK8sDnsName(ns)) throw new Error(`Namespace không hợp lệ: ${ns}`)
  if (!isValidK8sDnsName(pod)) throw new Error(`Tên Pod không hợp lệ: ${pod}`)

  const mapEvents = (rawItems) => {
    const events = rawItems.map(normalizePodEvent).filter(Boolean)
    events.sort((a, b) => {
      const ta = Date.parse(a.lastTimestamp || a.firstTimestamp || '') || 0
      const tb = Date.parse(b.lastTimestamp || b.firstTimestamp || '') || 0
      return tb - ta
    })
    return events
  }

  if (conn.mode === 'direct-api') {
    try {
      const selector = encodeURIComponent(`involvedObject.name=${pod}`)
      const url = `${conn.serverUrl}/api/v1/namespaces/${encodeURIComponent(ns)}/events?fieldSelector=${selector}`
      const json = await fetchK8sResourceJson(url, conn.tlsOpts, conn.authHeader, { proxyUrl: conn.proxyUrl })
      const items = Array.isArray(json?.items) ? json.items : []
      return { ok: true, transport: 'direct-api', namespace: ns, pod, events: mapEvents(items) }
    } catch (err) {
      if (!conn.filePath && !conn.fileContent) throw err
    }
  }

  const parsed = await runKubectlJson(conn, [
    'get',
    'events',
    '-n',
    ns,
    '--field-selector',
    `involvedObject.name=${pod}`,
    '-o',
    'json',
  ])
  const items = Array.isArray(parsed?.items) ? parsed.items : []
  return { ok: true, transport: 'kubectl', namespace: ns, pod, events: mapEvents(items) }
}

async function startK8sPodLogStream(body, emitFn, onDone) {
  const streamId =
    typeof body?.streamId === 'string' && body.streamId.trim()
      ? body.streamId.trim().slice(0, 80)
      : crypto.randomUUID()

  if (activeLogStreams.size >= MAX_CONCURRENT_LOG_STREAMS) {
    const errText = `Đạt giới hạn ${MAX_CONCURRENT_LOG_STREAMS} luồng log K8s song song.`
    emitFn({ type: 'log_end', streamId, ok: false, reason: 'limit', error: errText })
    onDone?.()
    return streamId
  }

  let conn
  try {
    conn = await resolveK8sConnection(body)
  } catch (err) {
    emitFn({ type: 'log_end', streamId, ok: false, reason: 'config_error', error: err.message })
    onDone?.()
    return streamId
  }

  const ns = (typeof body?.namespace === 'string' ? body.namespace.trim() : '') || conn.namespace || 'default'
  const pod = typeof body?.pod === 'string' ? body.pod.trim() : ''
  const container = typeof body?.container === 'string' ? body.container.trim() : ''
  if (!isValidK8sDnsName(ns)) {
    emitFn({ type: 'log_end', streamId, ok: false, reason: 'invalid_arg', error: `Namespace không hợp lệ: ${ns}` })
    onDone?.()
    return streamId
  }
  if (!isValidK8sDnsName(pod)) {
    emitFn({ type: 'log_end', streamId, ok: false, reason: 'invalid_arg', error: `Tên Pod không hợp lệ: ${pod}` })
    onDone?.()
    return streamId
  }
  if (container && !isValidK8sDnsName(container)) {
    emitFn({ type: 'log_end', streamId, ok: false, reason: 'invalid_arg', error: `Tên Container không hợp lệ: ${container}` })
    onDone?.()
    return streamId
  }

  const tailLines = clampTailLines(body?.tailLines, 500)
  const follow = Boolean(body?.follow)
  const previous = Boolean(body?.previous)
  const timestamps = body?.timestamps !== false
  const rawSince = Number(body?.sinceSeconds)
  const sinceSeconds = Number.isFinite(rawSince) && rawSince > 0 ? Math.min(604800, Math.floor(rawSince)) : null

  const entry = {
    streamId,
    stopped: false,
    stopReason: '',
    upstreamReq: null,
    cleanupTunnel: null,
    child: null,
    tempFile: null,
    batcher: null,
    timer: null,
  }
  activeLogStreams.set(streamId, entry)

  let ended = false
  const finish = (ok, reason, error) => {
    if (ended) return
    ended = true
    const finalReason = entry.stopReason || reason
    if (entry.batcher) {
      try {
        entry.batcher.flush()
      } catch { /* ignore */ }
    }
    stopK8sLogStream(streamId, finalReason)
    emitFn({
      type: 'log_end',
      streamId,
      ok: Boolean(ok),
      reason: finalReason,
      ...(error ? { error: String(error).slice(0, 400) } : {}),
    })
    onDone?.()
  }

  entry.timer = setTimeout(
    () => finish(false, 'timeout', 'Đã hết thời gian theo dõi log (30 phút).'),
    follow ? LOG_STREAM_TIMEOUT_MS : 30000,
  )
  if (typeof entry.timer.unref === 'function') entry.timer.unref()

  const batcher = createOutputBatcher({
    flushMs: 80,
    maxBytes: 16384,
    onFlush: (text) => {
      if (!ended && text) {
        emitFn({ type: 'log_chunk', streamId, data: text })
      }
    },
  })
  entry.batcher = batcher

  emitFn({
    type: 'log_start',
    streamId,
    namespace: ns,
    pod,
    container,
    follow,
    previous,
    transport: conn.mode,
  })

  if (conn.mode === 'direct-api') {
    const params = new URLSearchParams({
      tailLines: String(tailLines),
      timestamps: timestamps ? 'true' : 'false',
      follow: follow ? 'true' : 'false',
    })
    if (previous) params.set('previous', 'true')
    if (container) params.set('container', container)
    if (sinceSeconds) params.set('sinceSeconds', String(sinceSeconds))
    const logUrl = `${conn.serverUrl}/api/v1/namespaces/${encodeURIComponent(ns)}/pods/${encodeURIComponent(pod)}/log?${params.toString()}`

    let parsedUrl
    try {
      parsedUrl = new URL(logUrl)
    } catch {
      finish(false, 'invalid_url', 'URL K8s API không hợp lệ.')
      return streamId
    }
    const isHttps = parsedUrl.protocol === 'https:'
    const decoder = new StringDecoder('utf8')
    let opened
    try {
      opened = await openK8sHttpRequest(
        logUrl,
        {
          method: 'GET',
          headers: {
            Accept: 'text/plain, */*',
            ...(conn.authHeader ? { Authorization: conn.authHeader } : {}),
          },
          tlsOpts: conn.tlsOpts,
          proxyUrl: conn.proxyUrl,
          poolAgent: isHttps ? k8sLogStreamHttpsAgent : k8sLogStreamHttpAgent,
          connectTimeoutMs: 15000,
          overallTimeoutMs: 0,
        },
        (upstreamRes) => {
          const code = upstreamRes.statusCode || 0
          if (code < 200 || code >= 300) {
            const errChunks = []
            let errLen = 0
            upstreamRes.on('data', (chunk) => {
              if (errLen < 2048) {
                errChunks.push(chunk)
                errLen += chunk.length
              }
            })
            upstreamRes.on('end', () => {
              const msg = Buffer.concat(errChunks).toString('utf8').slice(0, 400)
              finish(false, 'http_error', `K8s Log API HTTP ${code}: ${msg || 'Lỗi đọc log pod'}`)
            })
            return
          }
          upstreamRes.on('data', (chunk) => {
            if (entry.stopped) return
            const str = decoder.write(chunk)
            if (str) batcher.push(str)
          })
          upstreamRes.on('end', () => {
            const tail = decoder.end()
            if (tail) batcher.push(tail)
            finish(true, entry.stopped ? entry.stopReason : 'eof')
          })
          upstreamRes.on('error', (err) => {
            finish(entry.stopped, entry.stopped ? entry.stopReason : 'stream_error', entry.stopped ? undefined : err.message)
          })
        },
      )
    } catch (err) {
      finish(entry.stopped, entry.stopped ? entry.stopReason : 'network_error', entry.stopped ? undefined : err.message)
      return streamId
    }
    const upstreamReq = opened.req
    if (entry.stopped) {
      opened.cleanupTunnel()
      upstreamReq.destroy()
      return streamId
    }
    entry.upstreamReq = upstreamReq
    entry.cleanupTunnel = opened.cleanupTunnel
    upstreamReq.on('error', (err) => {
      finish(entry.stopped, entry.stopped ? entry.stopReason : 'network_error', entry.stopped ? undefined : err.message)
    })
    upstreamReq.end()
    return streamId
  }

  // Fallback to kubectl logs spawn
  let kcPath = conn.filePath
  if (!kcPath && conn.fileContent) {
    const tmpPath = path.join(os.tmpdir(), `tool-note-log-kc-${crypto.randomBytes(8).toString('hex')}.kubeconfig`)
    fs.writeFileSync(tmpPath, conn.fileContent, { encoding: 'utf8', mode: 0o600 })
    activeTempFiles.add(tmpPath)
    entry.tempFile = tmpPath
    kcPath = tmpPath
  }
  const args = ['--kubeconfig', kcPath]
  if (conn.context) {
    if (conn.context.startsWith('-')) {
      finish(false, 'invalid_arg', 'Tên context không hợp lệ.')
      return streamId
    }
    args.push('--context', conn.context)
  }
  args.push('logs', '-n', ns, pod, `--tail=${tailLines}`)
  if (container) args.push('-c', container)
  if (timestamps) args.push('--timestamps=true')
  if (previous) args.push('--previous')
  if (follow) args.push('-f')
  if (sinceSeconds) args.push(`--since=${sinceSeconds}s`)

  const kubectlBin = findKubectlBinary()
  const stdoutDecoder = new StringDecoder('utf8')
  const stderrDecoder = new StringDecoder('utf8')
  let stderrTail = ''
  let child
  try {
    child = spawn(kubectlBin, args, { windowsHide: true })
  } catch (err) {
    finish(false, 'spawn_error', err.message)
    return streamId
  }
  entry.child = child
  child.stdout.on('data', (chunk) => {
    if (entry.stopped) return
    const str = stdoutDecoder.write(chunk)
    if (str) batcher.push(str)
  })
  child.stderr.on('data', (chunk) => {
    const str = stderrDecoder.write(chunk)
    if (str) stderrTail = (stderrTail + str).slice(-500)
  })
  child.on('error', (err) => {
    finish(false, 'kubectl_error', err.code === 'ENOENT' ? 'Không tìm thấy lệnh kubectl trên máy local.' : err.message)
  })
  child.on('close', (code) => {
    const tail = stdoutDecoder.end()
    if (tail) batcher.push(tail)
    if (entry.stopped) {
      finish(true, entry.stopReason)
    } else if (code === 0) {
      finish(true, 'eof')
    } else {
      finish(false, 'kubectl_exit', stderrTail.trim() || `kubectl logs thoát với mã ${code}`)
    }
  })
  return streamId
}

// ============================================================================
// K8s Pod HTTP-Only Execution (v2.4.0 — Strict Argv, NO sh -c)
// ============================================================================
export const MAX_POD_HTTP_BODY_BYTES = 256 * 1024
export const MAX_POD_HTTP_TIMEOUT_SEC = 25
export const MAX_POD_EXEC_OUTPUT_BYTES = 1024 * 1024
export const MAX_CONCURRENT_POD_HTTP = 4
const POD_HTTP_HARD_TIMEOUT_MS = 30 * 1000

const VALID_POD_HTTP_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'])
const BLOCKED_POD_HTTP_HOSTS = new Set([
  '0.0.0.0',
  '::',
  '::1',
  '169.254.169.254',
  'metadata.google.internal',
  'metadata.goog',
  '100.100.100.200',
  'kubernetes',
  'kubernetes.default',
  'kubernetes.default.svc',
  'kubernetes.default.svc.cluster.local',
])

let activePodHttpCount = 0

export function isBlockedPodHttpHost(hostname) {
  const host = String(hostname || '')
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '')
  if (!host) return true
  if (BLOCKED_POD_HTTP_HOSTS.has(host)) return true
  if (host.startsWith('169.254.')) return true
  if (host.startsWith('::ffff:169.254.')) return true
  if (host.startsWith('::ffff:a9fe:')) return true
  if (host === 'fd00:ec2::254') return true
  if (/^fe80:/i.test(host)) return true
  if (/^kubernetes(?:\.default(?:\.svc(?:\..+)?)?)?$/i.test(host)) return true
  if (host.endsWith('.metadata.google.internal')) return true
  return false
}

export function validateAndBuildPodHttpArgv(spec) {
  if (!spec || typeof spec !== 'object') {
    throw new Error('Thiếu thông số HTTP request cho Pod.')
  }
  const method = String(spec.method || 'GET').trim().toUpperCase()
  if (!VALID_POD_HTTP_METHODS.has(method)) {
    throw new Error(`HTTP method không hợp lệ: ${method}`)
  }
  const url = typeof spec.url === 'string' ? spec.url.trim() : ''
  if (!url) throw new Error('Thiếu URL cần gọi trong Pod.')
  if (/[\0\r\n]/.test(url)) throw new Error('URL chứa ký tự điều khiển không hợp lệ.')
  let parsedUrl
  try {
    parsedUrl = new URL(url)
  } catch {
    throw new Error(`URL không hợp lệ: ${url}`)
  }
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new Error(`Chỉ cho phép http:// hoặc https:// trong Pod (đã chặn ${parsedUrl.protocol}).`)
  }
  if (isBlockedPodHttpHost(parsedUrl.hostname)) {
    throw new Error(`Đã chặn host nhạy cảm (${parsedUrl.hostname}) vì lý do bảo mật cluster/metadata.`)
  }

  const rawTimeout = Number(spec.timeoutSec)
  const timeoutSec = Number.isFinite(rawTimeout)
    ? Math.min(MAX_POD_HTTP_TIMEOUT_SEC, Math.max(1, Math.trunc(rawTimeout)))
    : MAX_POD_HTTP_TIMEOUT_SEC
  const insecure = Boolean(spec.insecure)
  const followRedirects = Boolean(spec.followRedirects)

  const headers = []
  if (Array.isArray(spec.headers)) {
    if (spec.headers.length > 64) {
      throw new Error('Quá nhiều HTTP headers (tối đa 64).')
    }
    for (const h of spec.headers) {
      if (!h || typeof h !== 'object') continue
      const k = String(h.key || '').trim()
      const v = String(h.value ?? '')
      if (!k) continue
      if (/[\r\n\0]/.test(k) || /[\r\n\0]/.test(v) || k.includes(':')) {
        throw new Error(`Header không hợp lệ hoặc chứa CRLF: ${k}`)
      }
      if (k.startsWith('-')) {
        throw new Error(`Tên header không hợp lệ: ${k}`)
      }
      headers.push({ key: k, value: v })
    }
  }

  const body = typeof spec.body === 'string' ? spec.body : ''
  if (body.includes('\0')) {
    throw new Error('Body request chứa ký tự null (\\0) không hợp lệ.')
  }
  const bodyBytes = Buffer.byteLength(body, 'utf8')
  if (bodyBytes > MAX_POD_HTTP_BODY_BYTES) {
    throw new Error('Body request vượt quá giới hạn 256 KB khi gọi trong Pod.')
  }

  // Strict curl argv — NO sh -c, ALWAYS --data-raw (blocks @file reads) & --noproxy for cluster-internal hosts
  const curlArgv = [
    'curl',
    '--proto',
    '=http,https',
    '--noproxy',
    '127.0.0.1,localhost,.svc,.cluster.local',
    '-sS',
    '-i',
    '--connect-timeout',
    '8',
    '--max-time',
    String(timeoutSec),
  ]
  if (insecure) curlArgv.push('-k')
  if (followRedirects) curlArgv.push('-L', '--proto-redir', '=http,https', '--max-redirs', '5')
  if (method === 'HEAD') {
    curlArgv.push('-I')
  } else {
    curlArgv.push('-X', method)
  }
  for (const h of headers) {
    curlArgv.push('-H', `${h.key}: ${h.value}`)
  }
  if (body.length > 0 && method !== 'HEAD') {
    curlArgv.push('--data-raw', body)
  }
  curlArgv.push('--', url)

  // Safe wget fallback argv (only for GET/HEAD/POST — outputs to stdout via -O -)
  let wgetArgv = null
  if (method === 'GET' || method === 'HEAD' || method === 'POST') {
    wgetArgv = [
      'wget',
      '-q',
      '-S',
      '-O',
      '-',
      '-T',
      String(timeoutSec),
      followRedirects ? '--max-redirect=5' : '--max-redirect=0',
    ]
    if (insecure) wgetArgv.push('--no-check-certificate')
    if (method === 'HEAD') wgetArgv.push('--spider')
    for (const h of headers) {
      wgetArgv.push(`--header=${h.key}: ${h.value}`)
    }
    if (method === 'POST') {
      wgetArgv.push(`--post-data=${body}`)
    }
    wgetArgv.push('--', url)
  }

  const preferTool = spec.preferTool === 'wget' ? 'wget' : spec.preferTool === 'curl' ? 'curl' : 'auto'

  return {
    method,
    url,
    timeoutSec,
    preferTool,
    curlArgv,
    wgetArgv,
  }
}

export function normalizeWgetOutputToHttp(stdout, stderr) {
  const errLines = String(stderr || '').replace(/\r\n/g, '\n').split('\n')
  const headerLines = []
  let foundStatus = false
  for (const line of errLines) {
    const statusMatch = line.match(/HTTP\/\d(?:\.\d)?\s+\d{3}[^\r\n]*/i)
    if (statusMatch && (/^\s*HTTP\//i.test(line) || /server returned error:/i.test(line))) {
      if (foundStatus) headerLines.length = 0
      foundStatus = true
      headerLines.push(statusMatch[0].trim())
    } else if (foundStatus && /^\s+[A-Za-z0-9-]+:\s*/.test(line)) {
      headerLines.push(line.trim())
    }
  }
  const body = String(stdout || '')
  if (headerLines.length > 0) {
    return `${headerLines.join('\n')}\n\n${body}`
  }
  return body || String(stderr || '')
}

export function pickBestRunningPod(pods, opts = {}) {
  const list = Array.isArray(pods) ? pods : []
  const explicitPod = typeof opts.podName === 'string' ? opts.podName.trim() : ''
  const workload = typeof opts.workload === 'string' ? opts.workload.trim().toLowerCase() : ''

  if (explicitPod && explicitPod !== '__auto__') {
    if (!isValidK8sDnsName(explicitPod)) {
      throw new Error(`Tên Pod không hợp lệ: ${explicitPod}`)
    }
    const found = list.find((p) => p.name === explicitPod)
    if (found) return found
    return {
      name: explicitPod,
      namespace: opts.namespace || 'default',
      ownerWorkload: '',
      statusReason: 'Unknown',
      readyCount: 0,
      totalContainers: 0,
      restarts: 0,
      containers: [],
    }
  }

  if (!workload) {
    throw new Error('Chưa chọn Service/Workload hoặc Pod đích để gọi API.')
  }
  const wlBase = workload.includes('/') ? workload.split('/').pop() : workload
  const candidates = list.filter((p) => {
    const owner = String(p.ownerWorkload || '').toLowerCase()
    const name = String(p.name || '').toLowerCase()
    return owner === workload || (wlBase && (owner.endsWith(`/${wlBase}`) || name.startsWith(`${wlBase}-`)))
  })
  if (candidates.length === 0) {
    throw new Error(`Không tìm thấy Pod nào thuộc workload "${opts.workload}".`)
  }
  const running = candidates.filter((p) => {
    const phaseOk = String(p.phase || '').toLowerCase() === 'running' || String(p.statusReason || '').toLowerCase() === 'running'
    return phaseOk
  })
  if (running.length === 0) {
    throw new Error(
      `Workload "${opts.workload}" hiện chưa có Pod nào ở trạng thái Running (${candidates.map((p) => `${p.name}: ${p.statusReason || p.phase}`).join(', ').slice(0, 200)}).`,
    )
  }
  running.sort((a, b) => {
    const aReady = a.readyCount > 0 && a.readyCount >= a.totalContainers ? 0 : 1
    const bReady = b.readyCount > 0 && b.readyCount >= b.totalContainers ? 0 : 1
    if (aReady !== bReady) return aReady - bReady
    const aR = Number(a.restarts || 0)
    const bR = Number(b.restarts || 0)
    if (aR !== bR) return aR - bR
    return String(b.name || '').localeCompare(String(a.name || ''))
  })
  return running[0]
}

function isExecutableNotFoundResult(result) {
  if (!result) return false
  if (result.exitCode === 127 || result.exitCode === 126) return true
  const combined = `${result.stderr || ''}\n${result.stdout || ''}`.toLowerCase()
  return (
    combined.includes('executable file not found') ||
    combined.includes('no such file or directory') ||
    combined.includes('command not found') ||
    combined.includes(': not found')
  )
}

function execK8sPodDirectWs(conn, opts) {
  return new Promise((resolve, reject) => {
    const { namespace, pod, container, argv, timeoutMs } = opts
    const params = new URLSearchParams()
    params.set('stdin', 'false')
    params.set('stdout', 'true')
    params.set('stderr', 'true')
    params.set('tty', 'false')
    if (container) params.set('container', container)
    for (const arg of argv) params.append('command', arg)

    let parsedServer
    try {
      parsedServer = new URL(conn.serverUrl)
    } catch {
      reject(new Error('URL K8s API không hợp lệ.'))
      return
    }
    const isSecure = parsedServer.protocol === 'https:'
    const port = Number(parsedServer.port || (isSecure ? 443 : 80))
    const basePath = parsedServer.pathname.replace(/\/+$/, '')
    const reqPath = `${basePath}/api/v1/namespaces/${encodeURIComponent(namespace)}/pods/${encodeURIComponent(pod)}/exec?${params.toString()}`
    const key = crypto.randomBytes(16).toString('base64')
    const expectedAccept = crypto
      .createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64')

    let settled = false
    let upgraded = false
    let rxBuffer = Buffer.alloc(0)
    let fragChunks = []
    let fragBytes = 0
    const stdoutChunks = []
    let stdoutBytes = 0
    const stderrChunks = []
    let stderrBytes = 0
    let statusText = ''
    let truncated = false
    let socket = null
    let proxySocket = null
    let skippedProxy = null

    const finish = (err, exitCode = 0) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (socket && !socket.destroyed) {
        try {
          if (upgraded) socket.write(encodeWsClientFrame(0x8, Buffer.alloc(0)))
        } catch { /* ignore */ }
        socket.destroy()
      }
      if (proxySocket && !proxySocket.destroyed) {
        try { proxySocket.destroy() } catch { /* ignore */ }
      }
      if (err) {
        reject(appendSkippedProxyNote(err, skippedProxy))
        return
      }
      let finalExit = exitCode
      if (statusText) {
        try {
          const statusObj = JSON.parse(statusText)
          if (statusObj?.status === 'Success') {
            finalExit = 0
          } else {
            const causes = Array.isArray(statusObj?.details?.causes) ? statusObj.details.causes : []
            const codeCause = causes.find((c) => c?.reason === 'ExitCode')
            if (codeCause && codeCause.message) {
              const parsed = Number.parseInt(codeCause.message, 10)
              if (Number.isFinite(parsed)) finalExit = parsed
            } else if (finalExit === 0) {
              finalExit = 1
            }
            if (statusObj?.message && stderrBytes === 0) {
              const msgBuf = Buffer.from(String(statusObj.message), 'utf8')
              stderrChunks.push(msgBuf)
              stderrBytes += msgBuf.length
            }
          }
        } catch { /* ignore non-JSON status */ }
      }
      resolve({
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
        exitCode: finalExit,
        truncated,
        transport: 'direct-ws',
      })
    }

    const timer = setTimeout(() => {
      finish(new Error(`Timeout sau ${Math.round(timeoutMs / 1000)}s khi gọi API trong Pod.`))
    }, timeoutMs)
    if (typeof timer.unref === 'function') timer.unref()

    const pushChannelData = (channel, payload) => {
      if (!payload || payload.length === 0) return
      if (channel === 1) {
        const remaining = MAX_POD_EXEC_OUTPUT_BYTES - (stdoutBytes + stderrBytes)
        if (remaining <= 0) {
          truncated = true
          return
        }
        const slice = payload.length > remaining ? payload.subarray(0, remaining) : payload
        if (slice.length < payload.length) truncated = true
        stdoutChunks.push(slice)
        stdoutBytes += slice.length
      } else if (channel === 2) {
        const remaining = MAX_POD_EXEC_OUTPUT_BYTES - (stdoutBytes + stderrBytes)
        if (remaining <= 0) {
          truncated = true
          return
        }
        const slice = payload.length > remaining ? payload.subarray(0, remaining) : payload
        if (slice.length < payload.length) truncated = true
        stderrChunks.push(slice)
        stderrBytes += slice.length
      } else if (channel === 3 && statusText.length < 16384) {
        statusText += payload.toString('utf8')
      }
    }

    const targetHost = parsedServer.hostname.replace(/^\[|\]$/g, '')
    const servername = isSecure ? resolveK8sTlsServername(targetHost, conn.tlsOpts) : undefined
    let proxy = null
    try {
      proxy = resolveK8sProxy(conn.serverUrl, conn.proxyUrl || '')
    } catch (err) {
      finish(err)
      return
    }

    const sendUpgrade = () => {
      if (settled || !socket || socket.destroyed) return
      const lines = [
        `GET ${reqPath} HTTP/1.1`,
        `Host: ${parsedServer.host}`,
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Key: ${key}`,
        'Sec-WebSocket-Version: 13',
        'Sec-WebSocket-Protocol: v4.channel.k8s.io',
      ]
      if (conn.authHeader) lines.push(`Authorization: ${conn.authHeader}`)
      lines.push('', '')
      socket.write(lines.join('\r\n'))
    }

    const attachSocketListeners = (sock) => {
      sock.on('data', (chunk) => {
        if (settled) return
        rxBuffer = Buffer.concat([rxBuffer, chunk])
        if (!upgraded) {
          const headerEnd = rxBuffer.indexOf('\r\n\r\n')
          if (headerEnd < 0) {
            if (rxBuffer.length > 32768) finish(new Error('K8s Exec WS upgrade header quá lớn.'))
            return
          }
          const headerStr = rxBuffer.subarray(0, headerEnd).toString('utf8')
          const statusLine = headerStr.split('\r\n')[0] || ''
          const statusMatch = statusLine.match(/^HTTP\/1\.\d\s+(\d{3})/)
          const statusCode = statusMatch ? Number.parseInt(statusMatch[1], 10) : 0
          if (statusCode !== 101) {
            const restBody = rxBuffer.subarray(headerEnd + 4, headerEnd + 516).toString('utf8')
            const err = new Error(`K8s Exec WS từ chối (HTTP ${statusCode || statusLine}): ${restBody.slice(0, 240)}`)
            err.statusCode = statusCode
            finish(err)
            return
          }
          const acceptMatch = headerStr.match(/sec-websocket-accept:\s*([^\r\n]+)/i)
          if (!acceptMatch || acceptMatch[1].trim() !== expectedAccept) {
            finish(new Error('Sec-WebSocket-Accept không hợp lệ từ K8s Exec API.'))
            return
          }
          upgraded = true
          rxBuffer = rxBuffer.subarray(headerEnd + 4)
        }

        let parsedFrames
        try {
          parsedFrames = parseWsFrames(rxBuffer)
        } catch (err) {
          finish(err)
          return
        }
        rxBuffer = parsedFrames.remainder
        for (const f of parsedFrames.frames) {
          if (f.opcode === 0x9) {
            try {
              sock.write(encodeWsClientFrame(0xa, f.payload))
            } catch { /* ignore */ }
          } else if (f.opcode === 0x8) {
            finish(null, 0)
            return
          } else if (f.opcode === 0x2 || f.opcode === 0x1 || f.opcode === 0x0) {
            if (f.opcode !== 0x0) {
              fragChunks = []
              fragBytes = 0
            }
            fragBytes += f.payload.length
            if (fragBytes > 4 * 1024 * 1024) {
              finish(new Error('Dữ liệu WebSocket Exec vượt quá giới hạn 4 MB.'))
              return
            }
            fragChunks.push(f.payload)
            if (f.fin) {
              const full = Buffer.concat(fragChunks)
              fragChunks = []
              fragBytes = 0
              if (full.length >= 1) {
                pushChannelData(full[0], full.subarray(1))
              }
            }
          }
        }
      })

      sock.on('end', () => finish(null, 0))
      sock.on('close', () => finish(null, 0))
      sock.on('error', (err) => finish(err))
    }

    const connectDirect = () => {
      if (settled) return
      const tlsConnectOpts = {
        host: targetHost,
        port,
        ...conn.tlsOpts,
        ...(servername ? { servername } : {}),
      }
      socket = isSecure
        ? tls.connect(tlsConnectOpts)
        : net.connect({ host: targetHost, port })
      socket.on(isSecure ? 'secureConnect' : 'connect', sendUpgrade)
      attachSocketListeners(socket)
    }

    if (proxy && proxy.source === 'kubeconfig:proxy-url' && isK8sProxyMarkedUnreachable(proxy)) {
      skippedProxy = proxy
      proxy = null
    }

    if (!proxy) {
      connectDirect()
      return
    }

    const connectTimeoutMs = Math.min(timeoutMs, 15000)
    const proxyConnectTimeoutMs =
      proxy.source === 'kubeconfig:proxy-url'
        ? Math.min(connectTimeoutMs, K8S_PROXY_CONNECT_TIMEOUT_MS)
        : 0

    openHttpProxyTunnel(proxy, targetHost, port, connectTimeoutMs, cachedWindowsCombinedCAs, { proxyConnectTimeoutMs })
      .then((tunneled) => {
        k8sUnreachableProxyCache.delete(proxy.displayUrl)
        if (settled) {
          if (!tunneled.socket.destroyed) tunneled.socket.destroy()
          return
        }
        proxySocket = tunneled.socket
        if (tunneled.head && tunneled.head.length > 0) {
          proxySocket.unshift(tunneled.head)
        }
        if (isSecure) {
          socket = tls.connect({
            socket: proxySocket,
            ...conn.tlsOpts,
            ...(servername ? { servername } : {}),
          })
          socket.on('secureConnect', sendUpgrade)
          attachSocketListeners(socket)
        } else {
          socket = proxySocket
          attachSocketListeners(socket)
          sendUpgrade()
        }
      })
      .catch((err) => {
        if (!settled && canFallbackDirectFromProxy(proxy, err)) {
          markK8sProxyUnreachable(proxy)
          skippedProxy = proxy
          proxy = null
          connectDirect()
          return
        }
        finish(err)
      })
  })
}

function execK8sPodViaKubectl(conn, opts) {
  const { namespace, pod, container, argv, timeoutMs } = opts
  const runWithPath = (kcPath) =>
    new Promise((resolve, reject) => {
      const kubectlBin = findKubectlBinary()
      const args = ['--kubeconfig', kcPath]
      if (conn.context) {
        if (conn.context.startsWith('-')) {
          reject(new Error('Tên context không hợp lệ.'))
          return
        }
        args.push('--context', conn.context)
      }
      args.push('exec', '-n', namespace, pod)
      if (container) args.push('-c', container)
      args.push('--', ...argv)

      let stdoutBytes = 0
      let stderrBytes = 0
      const stdoutChunks = []
      const stderrChunks = []
      let truncated = false
      let timedOut = false
      let child
      try {
        // Strictly shell: false (default) with argv array
        child = spawn(kubectlBin, args, { windowsHide: true, shell: false })
      } catch (err) {
        reject(err)
        return
      }
      const timer = setTimeout(() => {
        timedOut = true
        killProcessTree(child)
      }, timeoutMs)
      if (typeof timer.unref === 'function') timer.unref()

      child.stdout.on('data', (chunk) => {
        const remaining = MAX_POD_EXEC_OUTPUT_BYTES - (stdoutBytes + stderrBytes)
        if (remaining <= 0) {
          truncated = true
          return
        }
        const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk
        if (slice.length < chunk.length) truncated = true
        stdoutChunks.push(slice)
        stdoutBytes += slice.length
      })
      child.stderr.on('data', (chunk) => {
        const remaining = MAX_POD_EXEC_OUTPUT_BYTES - (stdoutBytes + stderrBytes)
        if (remaining <= 0) {
          truncated = true
          return
        }
        const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk
        if (slice.length < chunk.length) truncated = true
        stderrChunks.push(slice)
        stderrBytes += slice.length
      })
      child.on('error', (err) => {
        clearTimeout(timer)
        reject(
          err.code === 'ENOENT'
            ? new Error('Không tìm thấy lệnh kubectl trên máy local (và kết nối Direct K8s Exec WS không khả dụng).')
            : err,
        )
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        if (timedOut) {
          reject(new Error(`Timeout sau ${Math.round(timeoutMs / 1000)}s khi gọi API trong Pod.`))
          return
        }
        resolve({
          stdout: Buffer.concat(stdoutChunks).toString('utf8'),
          stderr: Buffer.concat(stderrChunks).toString('utf8'),
          exitCode: typeof code === 'number' ? code : 1,
          truncated,
          transport: 'kubectl',
        })
      })
    })

  if (conn.fileContent) {
    return withTempKubeconfig(conn.fileContent, (tmpPath) => runWithPath(tmpPath))
  }
  return runWithPath(conn.filePath)
}

async function handleK8sPodHttpPayload(body) {
  if (activePodHttpCount >= MAX_CONCURRENT_POD_HTTP) {
    throw new Error(`Đạt giới hạn ${MAX_CONCURRENT_POD_HTTP} lệnh gọi API trong Pod song song. Hãy đợi lệnh trước hoàn tất.`)
  }
  const built = validateAndBuildPodHttpArgv(body?.request || body)
  const conn = await resolveK8sConnection(body)
  const maskedValues = Array.isArray(body?.maskedValues) ? body.maskedValues : []
  const reqNs = typeof body?.namespace === 'string' ? body.namespace.trim() : ''
  const targetNs = reqNs || conn.namespace || 'default'
  if (!isValidK8sDnsName(targetNs)) {
    throw new Error(`Namespace không hợp lệ: ${targetNs}`)
  }

  let podName = typeof body?.pod === 'string' ? body.pod.trim() : ''
  const workload = typeof body?.workload === 'string' ? body.workload.trim() : ''
  let container = typeof body?.container === 'string' ? body.container.trim() : ''

  if ((!podName || podName === '__auto__') && workload) {
    const podListRes = await handleK8sListPodsPayload({
      ...body,
      namespace: targetNs,
      workloadFilter: '',
    })
    const best = pickBestRunningPod(podListRes.pods || [], { workload, namespace: targetNs })
    podName = best.name
    if (!container && Array.isArray(best.containers) && best.containers.length > 0) {
      container = best.containers[0].name || ''
    }
  }
  if (!isValidK8sDnsName(podName)) {
    throw new Error(`Tên Pod không hợp lệ: ${podName || '(trống)'}`)
  }
  if (container && !isValidK8sDnsName(container)) {
    throw new Error(`Tên Container không hợp lệ: ${container}`)
  }

  activePodHttpCount += 1
  const startedAt = Date.now()
  try {
    const runArgv = async (argv) => {
      const execOpts = {
        namespace: targetNs,
        pod: podName,
        container,
        argv,
        timeoutMs: POD_HTTP_HARD_TIMEOUT_MS,
      }
      if (conn.mode === 'direct-api') {
        try {
          return await execK8sPodDirectWs(conn, execOpts)
        } catch (err) {
          if (!conn.filePath && !conn.fileContent) throw err
          return execK8sPodViaKubectl(conn, execOpts)
        }
      }
      return execK8sPodViaKubectl(conn, execOpts)
    }

    let toolUsed = 'curl'
    let res
    if (built.preferTool === 'wget' && built.wgetArgv) {
      toolUsed = 'wget'
      const wgetRes = await runArgv(built.wgetArgv)
      if (isExecutableNotFoundResult(wgetRes)) {
        const curlRes = await runArgv(built.curlArgv)
        if (isExecutableNotFoundResult(curlRes)) {
          throw new Error(
            `Pod "${podName}" không có cả wget lẫn curl (có thể là Distroless image). Hãy chọn Pod/Service khác cùng namespace để gọi sang http://<service>:<port>/...`,
          )
        }
        toolUsed = 'curl'
        res = curlRes
      } else {
        res = {
          ...wgetRes,
          stdout: normalizeWgetOutputToHttp(wgetRes.stdout, wgetRes.stderr),
        }
      }
    } else {
      res = await runArgv(built.curlArgv)
      if (isExecutableNotFoundResult(res)) {
        if (built.wgetArgv) {
          const wgetRes = await runArgv(built.wgetArgv)
          if (isExecutableNotFoundResult(wgetRes)) {
            throw new Error(
              `Pod "${podName}" không có cả curl lẫn wget (có thể là Distroless image). Hãy chọn Pod/Service khác cùng namespace để gọi sang http://<service>:<port>/...`,
            )
          }
          toolUsed = 'wget'
          res = {
            ...wgetRes,
            stdout: normalizeWgetOutputToHttp(wgetRes.stdout, wgetRes.stderr),
          }
        } else {
          throw new Error(
            `Pod "${podName}" không có curl (method ${built.method} không hỗ trợ fallback wget). Hãy chọn Pod khác cùng namespace có cài curl.`,
          )
        }
      }
    }

    const durationMs = Date.now() - startedAt
    const rawOutput = maskSecretValuesInCommand(
      res.stdout || (res.exitCode !== 0 ? res.stderr : ''),
      maskedValues,
    )
    const stderr = maskSecretValuesInCommand(res.stderr || '', maskedValues)
    return {
      ok: true,
      rawOutput,
      stderr,
      exitCode: res.exitCode,
      durationMs,
      namespace: targetNs,
      podName,
      container,
      workload,
      toolUsed,
      transport: res.transport,
      truncated: Boolean(res.truncated),
    }
  } finally {
    activePodHttpCount = Math.max(0, activePodHttpCount - 1)
  }
}

async function handleK8sSetImagePayload(body) {
  const cfg = body?.envCfg && typeof body.envCfg === 'object' ? { ...body.envCfg, ...body } : (body || {})
  let rawPath = typeof cfg.path === 'string' ? expandHome(cfg.path) : ''
  let fileContent = typeof cfg.fileContent === 'string' ? cfg.fileContent : ''
  const workload = typeof body.workload === 'string' ? body.workload.trim() : ''
  const image = typeof body.image === 'string' ? body.image.trim() : ''
  let namespace = typeof cfg.namespace === 'string' ? cfg.namespace.trim() : ''
  let context = typeof cfg.context === 'string' ? cfg.context.trim() : ''
  const container = typeof body.container === 'string' ? body.container.trim() : ''
  let sourceType = cfg.sourceType || 'auto'
  const allowInsecureTls = Boolean(cfg.insecureSkipTlsVerify === true)

  if (!workload || !parseWorkloadSpec(workload)) throw new Error(`Workload không hợp lệ: ${workload}`)
  if (!image || /\s/.test(image)) throw new Error(`Image không hợp lệ: ${image}`)

  if (!fileContent.trim() && !rawPath && body.cloudK8sRef?.configId && body.cloudK8sRef?.envId) {
    const mat = await fetchCloudK8sMaterial(cloudCfg, body.cloudK8sRef.configId, body.cloudK8sRef.envId)
    fileContent = mat.fileContent || ''
    sourceType = mat.sourceType || sourceType
    context = context || mat.context || ''
    namespace = namespace || mat.namespace || ''
    if (sourceType === 'web-api' && mat.filePathHint) {
      rawPath = mat.filePathHint
    }
  }

  if (sourceType === 'web-api' && rawPath) {
    const parsedSynthetic = {
      cluster: { server: rawPath.replace(/\/+$/, ''), insecureSkipTlsVerify: allowInsecureTls },
      user: fileContent.trim() ? { token: fileContent.trim() } : {},
      activeContext: { namespace },
    }
    return updateWorkloadImageDirectApi('', parsedSynthetic, { workload, namespace, container, image })
  }

  let resolvedPath = ''
  let text = ''
  if (fileContent.trim()) {
    text = fileContent
  } else {
    if (!rawPath) throw new Error('Thiếu đường dẫn hoặc nội dung file kubeconfig.')
    resolvedPath = path.resolve(rawPath)
    text = fs.readFileSync(resolvedPath, 'utf8')
  }

  const parsedKube = kubeconfigCache.get(text, context)
  if (fileContent.trim()) {
    if (hasDangerousKubeconfigPlugin(fileContent, parsedKube)) {
      throw new Error('Kubeconfig từ Cloud không được phép chứa exec/auth-provider plugin vì lý do bảo mật.')
    }
    if (!parsedKube.cluster?.server) {
      throw new Error('Kubeconfig từ Cloud thiếu cluster.server (từ chối fallback kubectl cho file inline vì lý do bảo mật).')
    }
    return updateWorkloadImageDirectApi('', parsedKube, { workload, namespace, container, image })
  }
  if (parsedKube.cluster?.server && !parsedKube.user?.hasExecPlugin) {
    try {
      return await updateWorkloadImageDirectApi(resolvedPath, parsedKube, { workload, namespace, container, image })
    } catch (err) {
      // Only fall back to kubectl for transport/auth issues, never for repo-mismatch/container safety errors
      if (/repository|container|wildcard|Xung đột K8s/i.test(err.message)) throw err
    }
  }
  const execOpts = { workload, namespace: namespace || parsedKube.activeContext?.namespace || 'default', context, container, image }
  const result = updateWorkloadImageViaKubectl(resolvedPath, execOpts)
  return { ...result, alreadySynced: false, syncState: 'updated' }
}

let sleepWakeDetector = null

function sendAgentStatus(targetWs) {
  const liveWs = targetWs || cloudWs
  if (!liveWs?.isOpen?.()) return false
  return liveWs.sendJson({
    type: 'agent_status',
    activeRuns: activeRuns.size,
    activeBuilds: activeBuildRunIds.size,
    activeBuildRunId: getPrimaryActiveBuildRunId(),
    activeBuildRunIds: Array.from(activeBuildRunIds),
    hostname: os.hostname(),
    platform: process.platform,
    version: AGENT_VERSION,
    defaultShell: SHELL_INFO.defaultShell,
    detectedShells: SHELL_INFO.detectedShells,
  })
}

function executeRelayRun(ws, msg) {
  const isExec = msg.type === 'build_exec'
  const runId = typeof msg.runId === 'string' && msg.runId ? msg.runId : crypto.randomUUID()
  const originClientId = typeof msg.originClientId === 'string' ? msg.originClientId : undefined
  const noteId =
    typeof msg.templateNoteId === 'string'
      ? msg.templateNoteId.trim()
      : typeof msg.noteId === 'string'
        ? msg.noteId.trim()
        : ''
  const projectId = typeof msg.projectId === 'string' ? msg.projectId.trim() : ''
  const envId = typeof msg.envId === 'string' ? msg.envId.trim() : ''
  const tagKeys = isExec ? [] : buildRunTagKeys(noteId, projectId, envId)

  const emitEvent = (evt) => {
    const liveWs = cloudWs || ws
    liveWs?.sendJson?.({
      type: 'build_event',
      originClientId,
      profileId: cloudCfg?.profileId,
      event: evt,
    })
  }

  if (activeRuns.has(runId)) {
    emitEvent({
      type: 'run_end',
      runId,
      ok: false,
      exitCode: 1,
      aborted: false,
      completedEnvs: [],
      durationMs: 0,
      error: 'Run ID đang chạy trên agent.',
    })
    return
  }

  if (!isExec && tagKeys.length > 0) {
    const conflict = findConflictingTagRun(tagKeys, runId)
    if (conflict) {
      emitEvent({
        type: 'run_end',
        runId,
        ok: false,
        exitCode: 125,
        aborted: false,
        completedEnvs: [],
        durationMs: 0,
        code: 'BUILD_TAG_BUSY',
        activeRunId: conflict.runId,
        error: `Tag "${conflict.title}" đang được build trên Agent. Mỗi tag chỉ cho phép 1 phiên build tại 1 thời điểm.`,
      })
      return
    }
  }

  if (activeRuns.size >= MAX_AGENT_CONCURRENT_RUNS) {
    emitEvent({ type: 'run_end', runId, ok: false, exitCode: 125, aborted: false, completedEnvs: [], durationMs: 0, error: `Agent đạt giới hạn ${MAX_AGENT_CONCURRENT_RUNS} tiến trình chạy cùng lúc.` })
    return
  }

  const rawCwd = expandHome(msg.cwd || '')
  let resolvedCwd = rawCwd ? path.resolve(rawCwd) : ''
  if (!resolvedCwd && (msg.allowHomeFallback || isExec)) resolvedCwd = os.homedir()
  if (!isExistingDirectory(resolvedCwd)) {
    const errText = resolvedCwd ? `Thư mục không tồn tại: ${resolvedCwd}` : 'Chưa cấu hình thư mục làm việc (cwd).'
    emitEvent({ type: 'output', runId, stepId: 'init', stream: 'stderr', data: `${errText}\n` })
    emitEvent({ type: 'run_end', runId, ok: false, exitCode: 1, aborted: false, completedEnvs: [], durationMs: 0, error: errText })
    return
  }

  const rawSteps = isExec
    ? [{ id: 'exec', label: String(msg.command || '').slice(0, 40), command: String(msg.command || '').trim() }]
    : (Array.isArray(msg.steps) ? msg.steps : [])
  const steps = rawSteps.filter((s) => s && typeof s.command === 'string' && s.command.trim().length > 0)
  if (steps.length === 0) {
    emitEvent({ type: 'run_end', runId, ok: false, exitCode: 1, aborted: false, completedEnvs: [], durationMs: 0, error: 'Danh sách lệnh trống.' })
    return
  }

  const maskedValues = Array.isArray(msg.maskedValues) ? msg.maskedValues : []
  const shellSpec = resolveShell(msg.shell)
  const startedAt = Date.now()
  const runTitle =
    typeof msg.title === 'string' && msg.title.trim()
      ? msg.title.trim().slice(0, 120)
      : (steps[0]?.label || steps[0]?.command || '').slice(0, 80)
  const normalizedStepsMeta = steps.map((s, idx) => ({
    id: typeof s.id === 'string' && s.id ? s.id : `step-${idx + 1}`,
    label: typeof s.label === 'string' && s.label ? s.label : `step-${idx + 1}`,
    ...(typeof s.completesEnv === 'string' && s.completesEnv.trim()
      ? { completesEnv: s.completesEnv.trim() }
      : {}),
  }))
  const runState = { child: null, aborted: false, timedOut: false }
  activeRuns.set(runId, runState)
  if (!isExec) activeBuildRunIds.add(runId)
  if (!isExec && tagKeys.length > 0) {
    activeBuildTagRuns.set(runId, { tagKeys, title: runTitle, noteId, projectId, envId })
  }
  runBuffers.start(
    runId,
    { title: runTitle, cwd: resolvedCwd, shell: shellSpec.id, isExec, startedAt },
    startedAt,
  )
  runBuffers.setSteps(runId, normalizedStepsMeta)
  sendAgentStatus(cloudWs || ws)

  const timeoutMs = isExec ? EXEC_RUN_TIMEOUT_MS : BUILD_RUN_TIMEOUT_MS
  const runTimeout = setTimeout(() => {
    runState.timedOut = true
    runState.aborted = true
    if (runState.child) killProcessTree(runState.child)
  }, timeoutMs)
  if (typeof runTimeout.unref === 'function') runTimeout.unref()

  ;(async () => {
    emitEvent({
      type: 'run_start',
      runId,
      title: runTitle,
      isExec,
      ...(noteId ? { noteId } : {}),
      ...(projectId ? { projectId } : {}),
      ...(envId ? { envId } : {}),
      cwd: resolvedCwd,
      shell: shellSpec.id,
      shellLabel: shellSpec.label,
      startedAt,
      steps: normalizedStepsMeta,
    })
    const completedEnvs = []
    let ok = true
    let finalExitCode = 0
    try {
      for (let i = 0; i < steps.length; i += 1) {
        if (runState.aborted) {
          ok = false
          finalExitCode = runState.timedOut ? 124 : 130
          break
        }
        const step = steps[i]
        const stepId = normalizedStepsMeta[i].id
        const rawCmd = isExec && msg.parseHttpMeta ? normalizeMultilineCommand(step.command) : step.command.trim()
        const displayCmd = maskSecretValuesInCommand(rawCmd, maskedValues)
        const completesEnv = normalizedStepsMeta[i].completesEnv
        const stepStart = Date.now()
        runBuffers.updateStep(runId, stepId, { status: 'running' })
        emitEvent({ type: 'step_start', runId, stepId, label: normalizedStepsMeta[i].label, command: displayCmd, index: i, total: steps.length, completesEnv })

        const stdoutBatcher = createOutputBatcher({
          flushMs: 50,
          maxBytes: 16384,
          onFlush: (text) => {
            const safe = maskSecretValuesInCommand(text, maskedValues)
            runBuffers.append(runId, 'stdout', safe)
            emitEvent({ type: 'output', runId, stepId, stream: 'stdout', data: safe })
          },
        })
        const stderrBatcher = createOutputBatcher({
          flushMs: 50,
          maxBytes: 16384,
          onFlush: (text) => {
            const safe = maskSecretValuesInCommand(text, maskedValues)
            runBuffers.append(runId, 'stderr', safe)
            emitEvent({ type: 'output', runId, stepId, stream: 'stderr', data: safe })
          },
        })

        const exitCode = await new Promise((resolve) => {
          let settled = false
          const finish = (code) => {
            if (settled) return
            settled = true
            runState.child = null
            stdoutBatcher.flush()
            stderrBatcher.flush()
            resolve(typeof code === 'number' ? code : 1)
          }
          let child
          try {
            child = spawnShellCommand(shellSpec, rawCmd, resolvedCwd, msg.env)
          } catch (err) {
            stderrBatcher.push(`Failed to start shell: ${err.message}\n`)
            finish(1)
            return
          }
          runState.child = child
          child.stdout.setEncoding('utf8')
          child.stderr.setEncoding('utf8')
          child.stdout.on('data', (c) => stdoutBatcher.push(c))
          child.stderr.on('data', (c) => stderrBatcher.push(c))
          child.on('error', (err) => {
            stderrBatcher.push(`Process error: ${err.message}\n`)
            finish(1)
          })
          child.on('close', (code) => finish(runState.timedOut ? 124 : code === null ? (runState.aborted ? 130 : 1) : code))
        })

        const durationMs = Date.now() - stepStart
        runBuffers.updateStep(runId, stepId, { status: exitCode === 0 ? 'success' : 'error', durationMs })
        emitEvent({ type: 'step_end', runId, stepId, exitCode, durationMs, completesEnv })
        if (exitCode === 0 && completesEnv && !completedEnvs.includes(completesEnv)) completedEnvs.push(completesEnv)
        if (exitCode !== 0 || runState.aborted) {
          ok = false
          finalExitCode = exitCode
          break
        }
      }
    } finally {
      clearTimeout(runTimeout)
      activeRuns.delete(runId)
      activeBuildRunIds.delete(runId)
      activeBuildTagRuns.delete(runId)
      const endEvt = { type: 'run_end', runId, ok, exitCode: finalExitCode, aborted: runState.aborted && !runState.timedOut, timedOut: runState.timedOut, completedEnvs, durationMs: Date.now() - startedAt }
      runBuffers.complete(runId, endEvt)
      emitEvent(endEvt)
      sendAgentStatus(cloudWs || ws)
    }
  })()
}

function connectCloudRelay(onSettled) {
  if (shuttingDown || !cloudCfg?.apiBaseUrl || !cloudCfg?.machineToken) {
    onSettled?.()
    return
  }
  const seq = ++cloudSeq
  clearCloudReconnect()
  if (cloudWs) {
    cloudWs.close(1000, 'reconnecting')
    cloudWs = null
  }
  cloudError = null
  let settled = false
  const settleOnce = () => {
    if (settled) return
    settled = true
    onSettled?.()
  }
  const wsBase = cloudCfg.apiBaseUrl.replace(/\/+$/, '').replace(/^http/i, 'ws')
  const wsUrl = `${wsBase}/api/build/agent/ws`

  const client = createNodeWsClient(
    wsUrl,
    { Authorization: `Bearer ${cloudCfg.machineToken}` },
    {
      onOpen: () => {
        if (seq !== cloudSeq) return
        cloudConnected = true
        cloudAttempt = 0
        cloudError = null
        console.log(`[build-agent] Cloud relay CONNECTED (${cloudCfg.profileName || cloudCfg.profileId})`)
        sendAgentStatus(client)
        settleOnce()
      },
      onMessage: async (text) => {
        if (seq !== cloudSeq) return
        let msg
        try {
          msg = JSON.parse(text)
        } catch {
          return
        }
        if (!msg || typeof msg.type !== 'string') return
        if (msg.type === 'pong') return
        if (msg.type === 'build_run' || msg.type === 'build_exec') {
          executeRelayRun(client, msg)
          return
        }
        if (msg.type === 'build_stop') {
          const runState = activeRuns.get(msg.runId)
          if (runState) {
            runState.aborted = true
            if (runState.child) killProcessTree(runState.child)
          }
          return
        }
        if (msg.type === 'list_runs') {
          client.sendJson({
            type: 'rpc_result',
            reqId: msg.reqId,
            ok: true,
            data: {
              runs: runBuffers.list(),
              activeRuns: activeRuns.size,
              activeBuilds: activeBuildRunIds.size,
              activeBuildRunId: getPrimaryActiveBuildRunId(),
              activeBuildRunIds: Array.from(activeBuildRunIds),
              hostname: os.hostname(),
              platform: process.platform,
              version: AGENT_VERSION,
            },
          })
          return
        }
        if (msg.type === 'run_attach') {
          const payload = runBuffers.getAttachPayload(msg.runId)
          client.sendJson({
            type: 'rpc_result',
            reqId: msg.reqId,
            ok: Boolean(payload),
            data: payload,
          })
          return
        }
        if (msg.type === 'check_paths') {
          const data = handleCheckPathsPayload(msg)
          client.sendJson({ type: 'rpc_result', reqId: msg.reqId, ok: true, data })
          return
        }
        if (msg.type === 'k8s_collect') {
          try {
            const data = await handleK8sCollectPayload(msg)
            client.sendJson({ type: 'rpc_result', reqId: msg.reqId, ok: true, data })
          } catch (err) {
            client.sendJson({ type: 'rpc_result', reqId: msg.reqId, ok: false, error: err.message })
          }
          return
        }
        if (msg.type === 'k8s_set_image') {
          try {
            const data = await handleK8sSetImagePayload(msg)
            client.sendJson({ type: 'rpc_result', reqId: msg.reqId, ok: true, data })
          } catch (err) {
            client.sendJson({ type: 'rpc_result', reqId: msg.reqId, ok: false, error: err.message })
          }
          return
        }
        if (msg.type === 'k8s_list_pods') {
          try {
            const data = await handleK8sListPodsPayload(msg)
            client.sendJson({ type: 'rpc_result', reqId: msg.reqId, ok: true, data })
          } catch (err) {
            client.sendJson({ type: 'rpc_result', reqId: msg.reqId, ok: false, error: err.message })
          }
          return
        }
        if (msg.type === 'k8s_pod_events') {
          try {
            const data = await handleK8sPodEventsPayload(msg)
            client.sendJson({ type: 'rpc_result', reqId: msg.reqId, ok: true, data })
          } catch (err) {
            client.sendJson({ type: 'rpc_result', reqId: msg.reqId, ok: false, error: err.message })
          }
          return
        }
        if (msg.type === 'k8s_pod_http') {
          try {
            const data = await handleK8sPodHttpPayload(msg)
            client.sendJson({ type: 'rpc_result', reqId: msg.reqId, ok: true, data })
          } catch (err) {
            client.sendJson({ type: 'rpc_result', reqId: msg.reqId, ok: false, error: err.message })
          }
          return
        }
        if (msg.type === 'k8s_logs_start') {
          const originClientId = typeof msg.originClientId === 'string' ? msg.originClientId : undefined
          void startK8sPodLogStream(msg, (evt) => {
            const liveWs = cloudWs || client
            liveWs?.sendJson?.({
              type: 'k8s_log_event',
              originClientId,
              profileId: cloudCfg?.profileId,
              event: evt,
            })
          })
          return
        }
        if (msg.type === 'k8s_logs_stop') {
          if (typeof msg.streamId === 'string' && msg.streamId) {
            stopK8sLogStream(msg.streamId, 'stopped_by_client')
          }
          return
        }
        if (msg.type === 'web_clients_empty') {
          stopAllK8sLogStreams('no_web_clients')
        }
      },
      onError: (err) => {
        if (seq !== cloudSeq) return
        cloudError = err.message
        if (err.isProxyError) {
          cloudError = `Lỗi Proxy (${err.message}) — kiểm tra cấu hình HTTP_PROXY/HTTPS_PROXY hoặc --proxy.`
        } else if (err.statusCode === 401 || err.statusCode === 403) {
          cloudError = 'Token đã bị thu hồi hoặc không hợp lệ — hãy ghép nối lại trên web.'
        }
        settleOnce()
      },
      onClose: (code, reason) => {
        if (seq !== cloudSeq) return
        cloudConnected = false
        cloudWs = null
        stopAllK8sLogStreams('ws_closed')
        settleOnce()
        if (code === 4001) {
          cloudError = 'Token đã bị thu hồi — hãy ghép nối lại trên web.'
          console.warn('[build-agent] Cloud relay stopped (token revoked).')
          return
        }
        if (code === 4002 || reason === 'replaced_by_new_connection') {
          cloudError = 'Kết nối đã được thay thế bởi phiên agent khác cùng profile.'
          console.warn('[build-agent] Cloud relay stopped (replaced by new connection).')
          return
        }
        scheduleCloudReconnect(seq)
      },
    },
  )
  cloudWs = client
}

const server = http.createServer(async (req, res) => {
  if (!isValidLocalHostHeader(req.headers.host)) {
    sendJson(res, 403, { error: 'Invalid Host header (loopback only)' })
    return
  }
  const origin = req.headers.origin
  if (origin && !isAllowedOrigin(origin)) {
    sendJson(res, 403, { error: `Origin not allowed: ${origin}` })
    return
  }
  setCorsHeaders(req, res)

  if (req.method === 'OPTIONS') {
    res.writeHead(204)
    res.end()
    return
  }

  let pathname = '/'
  try {
    pathname = new URL(req.url || '/', `http://${HOST}`).pathname
  } catch {
    sendJson(res, 400, { error: 'Invalid URL' })
    return
  }

  // Origin + Cloud-JWT verified 1-click auto-pair endpoint
  if (req.method === 'POST' && pathname === '/api/pair') {
    if (cliOpts.strictPair) {
      sendJson(res, 403, { error: 'Auto-pair disabled (--strict-pair). Paste token manually.' })
      return
    }
    if (!origin || !isAllowedOrigin(origin)) {
      sendJson(res, 403, { error: 'Auto-pair requires an allowed web Origin header.' })
      return
    }
    if (req.headers['x-tool-note-pair'] !== '1') {
      sendJson(res, 403, { error: 'Missing X-Tool-Note-Pair header.' })
      return
    }
    if (!checkPairRateLimit()) {
      sendJson(res, 429, { error: 'Quá nhiều yêu cầu ghép nối. Vui lòng chờ vài phút rồi thử lại.' })
      return
    }
    let body = {}
    try {
      body = (await readJsonBody(req)) || {}
    } catch {
      body = {}
    }
    const userJwt = req.headers['x-tool-note-user-jwt'] || body.userJwt || ''
    const cloudApiBase = body.cloudApiBase || cloudCfg?.apiBaseUrl || cloudCfg?.apiBase || 'https://tool-note-api.thangdo-note.workers.dev'
    const authCheck = await verifyPairCloudIdentity({
      userJwt,
      cloudApiBase,
      pairedUid: cloudCfg?.uid || '',
    })
    if (!authCheck.ok) {
      sendJson(res, authCheck.status, { error: authCheck.error })
      return
    }
    sendJson(res, 200, {
      ok: true,
      token: AUTH_TOKEN,
      version: AGENT_VERSION,
      platform: process.platform,
      hostname: os.hostname(),
      homeDir: os.homedir(),
      defaultShell: SHELL_INFO.defaultShell,
      detectedShells: SHELL_INFO.detectedShells,
      activeRuns: activeRuns.size,
    })
    return
  }

  if (!verifyBearerToken(req)) {
    sendJson(res, 401, { error: 'Unauthorized: invalid or missing pairing token' })
    return
  }

  if (req.method === 'GET' && pathname === '/api/health') {
    if (cloudCfg && !cloudConnected && cloudReconnectTimer !== null) {
      cloudAttempt = 0
      connectCloudRelay()
    }
    const detectedProxy = resolveOutboundProxy(
      cloudCfg?.apiBaseUrl || 'https://tool-note-api.thangdo-note.workers.dev',
    )
    sendJson(res, 200, {
      ok: true,
      version: AGENT_VERSION,
      platform: process.platform,
      hostname: os.hostname(),
      homeDir: os.homedir(),
      defaultShell: SHELL_INFO.defaultShell,
      detectedShells: SHELL_INFO.detectedShells,
      activeRuns: activeRuns.size,
      activeBuilds: activeBuildRunIds.size,
      activeBuildRunId: getPrimaryActiveBuildRunId(),
      activeBuildRunIds: Array.from(activeBuildRunIds),
      cloudConnected,
      cloudProfileId: cloudCfg?.profileId || null,
      cloudProfileName: cloudCfg?.profileName || null,
      cloudError,
      cloudProxy: detectedProxy?.displayUrl || null,
      cloudProxySource: detectedProxy?.source || null,
    })
    return
  }

  if (req.method === 'POST' && pathname === '/api/shutdown') {
    sendJson(res, 200, { ok: true, shuttingDown: true })
    setTimeout(() => gracefulShutdown('api_shutdown'), 30).unref()
    return
  }

  if (req.method === 'POST' && pathname === '/api/self-update') {
    if (activeRuns.size > 0) {
      sendJson(res, 409, {
        error: `Đang có ${activeRuns.size} lệnh build chạy. Hãy chờ xong hoặc dừng trước khi cập nhật Agent.`,
      })
      return
    }
    let body = {}
    try {
      body = (await readJsonBody(req)) || {}
    } catch {
      sendJson(res, 400, { error: 'Payload không hợp lệ.' })
      return
    }
    const requestedUrl =
      typeof body.sourceUrl === 'string' && body.sourceUrl.trim()
        ? body.sourceUrl.trim()
        : 'https://thangdo-note.pages.dev/tool-build-agent.mjs'
    if (!isAllowedUpdateUrl(requestedUrl)) {
      sendJson(res, 403, { error: 'Nguồn cập nhật Agent không nằm trong danh sách cho phép.' })
      return
    }
    const isDevLocalUpdate = /^http:\/\/(127\.0\.0\.1|localhost):(5173|4173)\//i.test(requestedUrl)
    if (isDevLocalUpdate && !cliOpts.allowDevUpdate && process.env.TOOL_AGENT_ALLOW_DEV_UPDATE !== '1') {
      sendJson(res, 403, {
        error: 'Cập nhật qua HTTP localhost đã bị tắt mặc định. Khởi động với --allow-dev-update nếu đang dev.',
      })
      return
    }
    const installDir = getDefaultInstallDir()
    const installedScript = path.join(installDir, 'tool-build-agent.mjs')
    const tmpScript = path.join(installDir, `tool-build-agent.update.${process.pid}.mjs`)
    try {
      fs.mkdirSync(installDir, { recursive: true })
      const dlRes = await cloudHttpRequest(requestedUrl, { timeoutMs: 25000 })
      if (dlRes.status !== 200) {
        sendJson(res, 502, { error: `Không tải được bản cập nhật (HTTP ${dlRes.status}).` })
        return
      }
      const nextSource = await dlRes.text()
      const byteLen = Buffer.byteLength(nextSource, 'utf8')
      if (byteLen < 10_000 || byteLen > 2_000_000) {
        sendJson(res, 502, { error: 'File Agent tải về không hợp lệ (sai kích thước).' })
        return
      }
      if (typeof body.expectedSha256 === 'string' && body.expectedSha256.trim()) {
        const expected = body.expectedSha256.trim().toLowerCase()
        const actual = crypto.createHash('sha256').update(nextSource, 'utf8').digest('hex').toLowerCase()
        const expBuf = Buffer.from(expected, 'utf8')
        const actBuf = Buffer.from(actual, 'utf8')
        if (expBuf.length !== actBuf.length || !crypto.timingSafeEqual(expBuf, actBuf)) {
          sendJson(res, 502, { error: 'Checksum SHA-256 bản cập nhật không khớp — đã hủy cập nhật.' })
          return
        }
      }
      const nextVersion = extractAgentVersionFromSource(nextSource)
      if (!nextVersion) {
        sendJson(res, 502, { error: 'File tải về không chứa AGENT_VERSION hợp lệ.' })
        return
      }
      fs.writeFileSync(tmpScript, nextSource, 'utf8')
      try {
        execFileSync(process.execPath, ['--check', tmpScript], {
          stdio: 'pipe',
          windowsHide: true,
          timeout: 10000,
        })
      } catch {
        try { fs.unlinkSync(tmpScript) } catch { /* ignore */ }
        sendJson(res, 502, { error: 'Kiểm tra cú pháp bản cập nhật thất bại — đã giữ nguyên bản cũ.' })
        return
      }
      try {
        fs.renameSync(tmpScript, installedScript)
      } catch {
        fs.copyFileSync(tmpScript, installedScript)
        try { fs.unlinkSync(tmpScript) } catch { /* ignore */ }
      }
      const forwardArgs = buildForwardAgentArgs(process.argv.slice(2))
      sendJson(res, 200, {
        ok: true,
        updating: true,
        fromVersion: AGENT_VERSION,
        toVersion: nextVersion,
      })
      setTimeout(() => {
        try {
          const child = spawn(
            process.execPath,
            [installedScript, '--install', ...forwardArgs],
            {
              detached: true,
              stdio: 'ignore',
              windowsHide: true,
            },
          )
          child.unref()
        } catch {
          // ignore spawn error; client polls /api/health
        }
      }, 150).unref()
    } catch (err) {
      try { if (fs.existsSync(tmpScript)) fs.unlinkSync(tmpScript) } catch { /* ignore */ }
      sendJson(res, 502, {
        error: err instanceof Error ? err.message : 'Lỗi cập nhật Local Agent.',
      })
    }
    return
  }

  if (req.method === 'POST' && pathname === '/api/cloud-pair') {
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      sendJson(res, 400, { error: err.message })
      return
    }
    const apiBaseUrl = typeof body.apiBaseUrl === 'string' ? body.apiBaseUrl.trim().replace(/\/+$/, '') : ''
    const machineToken = typeof body.machineToken === 'string' ? body.machineToken.trim() : ''
    const profileId = typeof body.profileId === 'string' ? body.profileId.trim() : ''
    const profileName = typeof body.profileName === 'string' ? body.profileName.trim() : ''
    if (!isValidCloudApiBase(apiBaseUrl)) {
      sendJson(res, 400, { error: 'apiBaseUrl phải dùng https:// (hoặc localhost khi dev).' })
      return
    }
    if (!machineToken.startsWith('tnm_') || machineToken.length < 20) {
      sendJson(res, 400, { error: 'machineToken không hợp lệ.' })
      return
    }
    if (!profileId) {
      sendJson(res, 400, { error: 'Thiếu profileId.' })
      return
    }
    cloudCfg = { apiBaseUrl, machineToken, profileId, profileName }
    const existingCfg = loadAgentConfigJson()
    saveAgentConfigJson({ ...existingCfg, token: AUTH_TOKEN, cloud: cloudCfg })
    await new Promise((resolve) => {
      const waitTimer = setTimeout(resolve, 1500)
      if (typeof waitTimer.unref === 'function') waitTimer.unref()
      connectCloudRelay(() => {
        clearTimeout(waitTimer)
        resolve()
      })
    })
    sendJson(res, 200, {
      ok: true,
      profileId,
      profileName,
      cloudConnected,
      cloudError,
    })
    return
  }

  if (req.method === 'POST' && pathname === '/api/cloud-unpair') {
    disconnectCloudRelay()
    cloudCfg = null
    cloudError = null
    const existingCfg = loadAgentConfigJson()
    delete existingCfg.cloud
    saveAgentConfigJson({ ...existingCfg, token: AUTH_TOKEN })
    sendJson(res, 200, { ok: true })
    return
  }

  if (req.method === 'POST' && pathname === '/api/check-paths') {
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      sendJson(res, 400, { error: err.message })
      return
    }
    sendJson(res, 200, handleCheckPathsPayload(body))
    return
  }

  if (req.method === 'POST' && pathname === '/api/k8s/collect') {
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      sendJson(res, 400, { error: err.message })
      return
    }
    try {
      const data = await handleK8sCollectPayload(body)
      sendJson(res, 200, data)
    } catch (err) {
      sendJson(res, 400, { error: err.message })
    }
    return
  }

  if (req.method === 'POST' && pathname === '/api/k8s/set-image') {
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      sendJson(res, 400, { error: err.message })
      return
    }
    try {
      const result = await handleK8sSetImagePayload(body)
      sendJson(res, 200, result)
    } catch (err) {
      sendJson(res, 400, { error: err.message })
    }
    return
  }

  if (req.method === 'POST' && pathname === '/api/k8s/pods') {
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      sendJson(res, 400, { error: err.message })
      return
    }
    try {
      const data = await handleK8sListPodsPayload(body)
      sendJson(res, 200, data)
    } catch (err) {
      sendJson(res, 400, { error: err.message })
    }
    return
  }

  if (req.method === 'POST' && pathname === '/api/k8s/pod-events') {
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      sendJson(res, 400, { error: err.message })
      return
    }
    try {
      const data = await handleK8sPodEventsPayload(body)
      sendJson(res, 200, data)
    } catch (err) {
      sendJson(res, 400, { error: err.message })
    }
    return
  }

  if (req.method === 'POST' && pathname === '/api/k8s/pod-http') {
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      sendJson(res, 400, { error: err.message })
      return
    }
    try {
      const data = await handleK8sPodHttpPayload(body)
      sendJson(res, 200, data)
    } catch (err) {
      sendJson(res, 400, { error: err.message })
    }
    return
  }

  if (req.method === 'POST' && pathname === '/api/k8s/pod-logs') {
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      sendJson(res, 400, { error: err.message })
      return
    }
    const streamId =
      typeof body?.streamId === 'string' && body.streamId.trim()
        ? body.streamId.trim().slice(0, 80)
        : crypto.randomUUID()
    res.writeHead(200, {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    })
    const onClose = () => {
      if (!res.writableEnded) {
        stopK8sLogStream(streamId, 'client_closed')
      }
    }
    res.on('close', onClose)
    await startK8sPodLogStream(
      { ...body, streamId },
      (evt) => writeNdjson(res, evt),
      () => {
        res.off('close', onClose)
        if (!res.writableEnded && !res.destroyed) res.end()
      },
    )
    return
  }

  const logStopMatch = pathname.match(/^\/api\/k8s\/pod-logs\/([^/]+)\/stop$/)
  if (req.method === 'POST' && logStopMatch) {
    let streamId = ''
    try {
      streamId = decodeURIComponent(logStopMatch[1])
    } catch {
      sendJson(res, 400, { error: 'Invalid streamId encoding' })
      return
    }
    const stopped = stopK8sLogStream(streamId, 'stopped_by_client')
    sendJson(res, 200, { ok: true, streamId, stopped })
    return
  }

  if (req.method === 'GET' && pathname === '/api/runs') {
    sendJson(res, 200, {
      runs: runBuffers.list(),
      activeRuns: activeRuns.size,
      activeBuilds: activeBuildRunIds.size,
      activeBuildRunId: getPrimaryActiveBuildRunId(),
      activeBuildRunIds: Array.from(activeBuildRunIds),
    })
    return
  }

  const runGetMatch = pathname.match(/^\/api\/runs\/([^/]+)$/)
  if (req.method === 'GET' && runGetMatch) {
    let runId = ''
    try {
      runId = decodeURIComponent(runGetMatch[1])
    } catch {
      sendJson(res, 400, { error: 'Invalid runId encoding' })
      return
    }
    const payload = runBuffers.getAttachPayload(runId)
    if (!payload) {
      sendJson(res, 404, { error: 'Run not found' })
      return
    }
    sendJson(res, 200, payload)
    return
  }

  if (req.method === 'POST' && pathname === '/api/runs') {
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      sendJson(res, 400, { error: err.message })
      return
    }
    await executeRun(res, body)
    return
  }

  if (req.method === 'POST' && pathname === '/api/exec') {
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      sendJson(res, 400, { error: err.message })
      return
    }
    const cmd = typeof body.command === 'string' ? body.command.trim() : ''
    if (!cmd) {
      sendJson(res, 400, { error: 'Thiếu lệnh command.' })
      return
    }
    await executeRun(res, {
      isExec: true,
      originClientId: body.originClientId,
      title: typeof body.title === 'string' && body.title.trim() ? body.title.trim() : cmd.slice(0, 40),
      cwd: body.cwd || '',
      shell: body.shell || 'auto',
      allowHomeFallback: true,
      env: body.env,
      maskedValues: body.maskedValues,
      steps: [{ id: 'exec', label: cmd, command: cmd }],
    })
    return
  }

  const stopMatch = pathname.match(/^\/api\/runs\/([^/]+)\/stop$/)
  if (req.method === 'POST' && stopMatch) {
    let runId = ''
    try {
      runId = decodeURIComponent(stopMatch[1])
    } catch {
      sendJson(res, 400, { error: 'Invalid runId encoding' })
      return
    }
    const runState = activeRuns.get(runId)
    if (!runState) {
      sendJson(res, 404, { error: 'Run not found or already finished' })
      return
    }
    runState.aborted = true
    if (runState.child) {
      killProcessTree(runState.child)
    }
    sendJson(res, 200, { ok: true, runId })
    return
  }

  sendJson(res, 404, { error: `Not found: ${req.method} ${pathname}` })
})

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    console.log(`[build-agent] Agent already running on http://${HOST}:${cliOpts.port}`)
    process.exit(0)
  } else {
    console.error(`[build-agent] Server error: ${err.message}`)
    process.exit(1)
  }
})

function gracefulShutdown(signal) {
  if (shuttingDown) return
  shuttingDown = true
  console.log(`[build-agent] Shutting down (${signal})...`)
  sleepWakeDetector?.stop?.()
  sleepWakeDetector = null
  disconnectCloudRelay()
  for (const runState of activeRuns.values()) {
    runState.aborted = true
    if (runState.child) killProcessTree(runState.child)
  }
  activeRuns.clear()
  activeBuildRunIds.clear()
  activeBuildTagRuns.clear()
  stopAllK8sLogStreams('shutdown')
  cleanupAllTempFiles()
  cleanupPidFile()
  try {
    k8sHttpsAgent.destroy()
    k8sHttpAgent.destroy()
    k8sLogStreamHttpsAgent.destroy()
    k8sLogStreamHttpAgent.destroy()
  } catch { /* ignore */ }
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 1500).unref()
}

const isMainModule = (() => {
  if (!process.argv[1]) return false
  try {
    return import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
  } catch {
    return false
  }
})()

if (isMainModule) {
  const rawArgv = process.argv.slice(2)
  if (cliOpts.daemon) {
    const child = spawn(
      process.execPath,
      [path.resolve(process.argv[1]), ...buildForwardAgentArgs(rawArgv)],
      {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      },
    )
    child.unref()
    process.exitCode = 0
  } else if (cliOpts.install) {
    runAgentInstall(process.argv[1], rawArgv).catch((err) => {
      console.error(`[install] Loi: ${err?.message || err}`)
      process.exitCode = 1
    })
  } else if (cliOpts.uninstall) {
    runAgentUninstall().catch((err) => {
      console.error(`[uninstall] Loi: ${err?.message || err}`)
      process.exitCode = 1
    })
  } else {
    process.on('SIGINT', () => gracefulShutdown('SIGINT'))
    process.on('SIGTERM', () => gracefulShutdown('SIGTERM'))
    process.on('exit', () => {
      cleanupAllTempFiles()
      cleanupPidFile()
    })

    server.listen(cliOpts.port, HOST, () => {
      writePidFile(cliOpts.port)
      console.log('')
      console.log('======================================================')
      console.log(`  Tool Note Local Build Agent v${AGENT_VERSION}`)
      console.log('======================================================')
      console.log(`  URL:    http://${HOST}:${cliOpts.port}`)
      console.log(`  Pair:   ${cliOpts.strictPair ? 'manual token only (--strict-pair)' : '1-click auto-pair ENABLED (allowed origins only)'}`)
      const maskedToken = cliOpts.showToken
        ? AUTH_TOKEN
        : `${String(AUTH_TOKEN || '').slice(0, 6)}...${String(AUTH_TOKEN || '').slice(-4)} (use --show-token to reveal)`
      console.log(`  Token:  ${maskedToken}`)
      console.log(`  Config: ${CONFIG_PATH}`)
      console.log(`  Shell:  ${SHELL_INFO.defaultShell} (${SHELL_INFO.detectedShells.map((s) => s.id).join(', ')})`)
      const detectedProxy = resolveOutboundProxy(
        cloudCfg?.apiBaseUrl || 'https://tool-note-api.thangdo-note.workers.dev',
      )
      console.log(`  Cloud:  ${cloudCfg ? `ENABLED (${cloudCfg.profileName || cloudCfg.profileId})` : 'not paired yet'}`)
      console.log(`  Proxy:  ${detectedProxy ? `${detectedProxy.displayUrl} (${detectedProxy.source})` : 'direct'}`)
      console.log('  Bind:   loopback only (127.0.0.1)')
      console.log('======================================================')
      console.log('  Open Tool Note -> Build Tool: auto-connects in 1 click!')
      console.log('  (Use Token above only if --strict-pair is enabled.)')
      console.log('  Press Ctrl+C to stop.')
      console.log('')
      if (cloudCfg) {
        connectCloudRelay()
      }
      sleepWakeDetector = createSleepWakeDetector({
        intervalMs: 5000,
        jumpThresholdMs: 15000,
        onWake: () => {
          if (cloudWs?.isOpen?.()) {
            cloudWs.pingNow(4000)
          } else if (cloudCfg && !cloudConnected && cloudReconnectTimer !== null) {
            cloudAttempt = 0
            connectCloudRelay()
          }
        },
      })
    })
  }
}
