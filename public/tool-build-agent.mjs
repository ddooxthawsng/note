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
import { spawn, execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const AGENT_VERSION = '1.4.0'
const DEFAULT_PORT = 17420
const HOST = '127.0.0.1'
const IS_WIN = process.platform === 'win32'
const CONFIG_PATH = path.join(os.homedir(), '.tool-note-build-agent.json')
const MAX_BODY_BYTES = 2 * 1024 * 1024

function parseArgs(argv) {
  const opts = {
    port: DEFAULT_PORT,
    token: null,
    origins: [],
    strictPair: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--strict-pair') {
      opts.strictPair = true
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
    }
  }
  return opts
}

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

const cliOpts = parseArgs(process.argv.slice(2))
const AUTH_TOKEN = loadOrCreateToken(cliOpts.token)
const EXTRA_ORIGINS = new Set(cliOpts.origins.filter(Boolean))

function isAllowedOrigin(origin) {
  if (!origin) return true
  const normalized = origin.trim().replace(/\/+$/, '')
  if (EXTRA_ORIGINS.has(normalized)) return true
  if (normalized === 'https://thangdo-note.pages.dev') return true
  if (/^https:\/\/[a-z0-9-]+\.thangdo-note\.pages\.dev$/i.test(normalized)) return true
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(normalized)) return true
  if (/^https:\/\/[a-z0-9-]+\.web\.app$/i.test(normalized)) return true
  if (/^https:\/\/[a-z0-9-]+\.firebaseapp\.com$/i.test(normalized)) return true
  return false
}

function setCorsHeaders(req, res) {
  const origin = req.headers.origin
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Vary', 'Origin')
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Tool-Note-Pair')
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
  if (extraEnv && typeof extraEnv === 'object') {
    for (const [key, value] of Object.entries(extraEnv)) {
      if (typeof key === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(key) && typeof value === 'string') {
        env[key] = value
      }
    }
  }
  return env
}

function spawnShellCommand(shellSpec, command, cwd, extraEnv) {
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

function killProcessTree(child) {
  if (!child || child.exitCode !== null || !child.pid) return
  if (IS_WIN) {
    try {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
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

function writeNdjson(res, payload) {
  if (res.writableEnded || res.destroyed) return
  try {
    res.write(`${JSON.stringify(payload)}\n`)
  } catch {
    // ignore broken pipe
  }
}

async function executeRun(res, body) {
  const rawCwd = expandHome(body.cwd || '')
  let resolvedCwd = rawCwd ? path.resolve(rawCwd) : ''
  if (!resolvedCwd && body.allowHomeFallback) {
    resolvedCwd = os.homedir()
  }
  if (!resolvedCwd || !fs.existsSync(resolvedCwd) || !fs.statSync(resolvedCwd).isDirectory()) {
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

  const shellSpec = resolveShell(body.shell)
  const runId = crypto.randomUUID()
  const startedAt = Date.now()
  const runState = {
    child: null,
    aborted: false,
  }
  activeRuns.set(runId, runState)

  res.writeHead(200, {
    'Content-Type': 'application/x-ndjson; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  })

  writeNdjson(res, {
    type: 'run_start',
    runId,
    cwd: resolvedCwd,
    shell: shellSpec.id,
    shellLabel: shellSpec.label,
    startedAt,
  })

  const completedEnvs = []
  let finalExitCode = 0
  let ok = true

  try {
    for (let index = 0; index < steps.length; index += 1) {
      if (runState.aborted) {
        ok = false
        finalExitCode = -1
        break
      }

      const step = steps[index]
      const stepId = typeof step.id === 'string' && step.id ? step.id : `step-${index + 1}`
      const label = typeof step.label === 'string' && step.label ? step.label : stepId
      const command = step.command.trim()
      const completesEnv =
        typeof step.completesEnv === 'string' && step.completesEnv.trim().length > 0
          ? step.completesEnv.trim()
          : undefined
      const stepStart = Date.now()

      writeNdjson(res, {
        type: 'step_start',
        runId,
        stepId,
        label,
        command,
        index,
        total: steps.length,
        completesEnv,
      })

      const exitCode = await new Promise((resolve) => {
        let settled = false
        const finish = (code) => {
          if (settled) return
          settled = true
          runState.child = null
          resolve(typeof code === 'number' ? code : 1)
        }

        let child
        try {
          child = spawnShellCommand(shellSpec, command, resolvedCwd, body.env)
        } catch (err) {
          writeNdjson(res, {
            type: 'output',
            runId,
            stepId,
            stream: 'stderr',
            data: `Failed to start shell (${shellSpec.bin}): ${err.message}\n`,
          })
          finish(1)
          return
        }

        runState.child = child
        child.stdout.setEncoding('utf8')
        child.stderr.setEncoding('utf8')

        child.stdout.on('data', (chunk) => {
          writeNdjson(res, { type: 'output', runId, stepId, stream: 'stdout', data: chunk })
        })
        child.stderr.on('data', (chunk) => {
          writeNdjson(res, { type: 'output', runId, stepId, stream: 'stderr', data: chunk })
        })
        child.on('error', (err) => {
          writeNdjson(res, {
            type: 'output',
            runId,
            stepId,
            stream: 'stderr',
            data: `Process error: ${err.message}\n`,
          })
          finish(1)
        })
        child.on('close', (code) => {
          finish(code === null ? (runState.aborted ? 130 : 1) : code)
        })
      })

      const durationMs = Date.now() - stepStart
      writeNdjson(res, {
        type: 'step_end',
        runId,
        stepId,
        exitCode,
        durationMs,
        completesEnv,
      })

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
    activeRuns.delete(runId)
    writeNdjson(res, {
      type: 'run_end',
      runId,
      ok,
      exitCode: finalExitCode,
      aborted: runState.aborted,
      completedEnvs,
      durationMs: Date.now() - startedAt,
    })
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
    const trimmed = rawLine.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const indent = rawLine.length - rawLine.trimStart().length
    if (new RegExp(`^\\s*${sectionName}\\s*:\\s*$`).test(rawLine) && indent === 0) {
      inSection = true
      sectionIndent = indent
      continue
    }
    const isDashItem = /^\s*-\s+/.test(rawLine)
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
      const inlineKv = rawLine.replace(/^\s*-\s+/, '').match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/)
      if (inlineKv) {
        const k = inlineKv[1]
        const v = inlineKv[2].trim()
        const keyCol = rawLine.indexOf(k)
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

    const kv = rawLine.match(/^\s*([A-Za-z0-9_-]+)\s*:\s*(.*)$/)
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

function parseKubeconfigYaml(text, requestedContext) {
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
    const resolved = path.isAbsolute(filePath) ? filePath : path.resolve(baseDir, filePath)
    if (fs.existsSync(resolved)) {
      return fs.readFileSync(resolved)
    }
  }
  return undefined
}

function fetchK8sResourceJson(urlStr, tlsOpts, authHeader) {
  return new Promise((resolve, reject) => {
    let parsedUrl
    try {
      parsedUrl = new URL(urlStr)
    } catch {
      reject(new Error(`URL K8s không hợp lệ: ${urlStr}`))
      return
    }
    const isHttps = parsedUrl.protocol === 'https:'
    const client = isHttps ? https : http
    const reqOpts = {
      method: 'GET',
      protocol: parsedUrl.protocol,
      hostname: parsedUrl.hostname,
      port: parsedUrl.port || (isHttps ? 443 : 80),
      path: `${parsedUrl.pathname}${parsedUrl.search}`,
      headers: {
        Accept: 'application/json',
        ...(authHeader ? { Authorization: authHeader } : {}),
      },
      timeout: 15000,
      ...(isHttps ? tlsOpts : {}),
    }
    const req = client.request(reqOpts, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8')
        if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
          try {
            resolve(JSON.parse(body || '{}'))
          } catch {
            reject(new Error(`K8s API trả về JSON không hợp lệ (${res.statusCode})`))
          }
        } else {
          reject(new Error(`K8s API HTTP ${res.statusCode}: ${body.slice(0, 240)}`))
        }
      })
    })
    req.on('timeout', () => {
      req.destroy(new Error('K8s API timeout sau 15s'))
    })
    req.on('error', (err) => reject(err))
    req.end()
  })
}

async function collectFromKubeconfigDirectApi(filePath, parsedKube, opts = {}) {
  const baseDir = path.dirname(filePath)
  const serverUrl = parsedKube.cluster?.server
  if (!serverUrl) {
    throw new Error('Kubeconfig không có địa chỉ cluster server.')
  }
  const tlsOpts = {
    rejectUnauthorized: parsedKube.cluster.insecureSkipTlsVerify ? false : true,
  }
  const ca = readKubeTlsAsset(baseDir, parsedKube.cluster.caData, parsedKube.cluster.caFile)
  if (ca) tlsOpts.ca = ca
  if (parsedKube.user) {
    const cert = readKubeTlsAsset(baseDir, parsedKube.user.clientCertData, parsedKube.user.clientCertFile)
    const key = readKubeTlsAsset(baseDir, parsedKube.user.clientKeyData, parsedKube.user.clientKeyFile)
    if (cert) tlsOpts.cert = cert
    if (key) tlsOpts.key = key
  }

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
    resources.map((r) => fetchK8sResourceJson(`${serverUrl}/apis/apps/v1/${nsSegment}${r.name}`, tlsOpts, authHeader)),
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

function patchK8sResourceJson(urlStr, tlsOpts, authHeader, patchObj, contentType = 'application/json-patch+json') {
  return new Promise((resolve, reject) => {
    let parsedUrl
    try {
      parsedUrl = new URL(urlStr)
    } catch {
      reject(new Error(`URL K8s không hợp lệ: ${urlStr}`))
      return
    }
    const payload = JSON.stringify(patchObj)
    const isHttps = parsedUrl.protocol === 'https:'
    const client = isHttps ? https : http
    const reqOpts = {
      method: 'PATCH',
      protocol: parsedUrl.protocol,
      hostname: parsedUrl.hostname,
      port: parsedUrl.port || (isHttps ? 443 : 80),
      path: `${parsedUrl.pathname}${parsedUrl.search}`,
      headers: {
        Accept: 'application/json',
        'Content-Type': contentType,
        'Content-Length': Buffer.byteLength(payload, 'utf8'),
        ...(authHeader ? { Authorization: authHeader } : {}),
      },
      timeout: 15000,
      ...(isHttps ? tlsOpts : {}),
    }
    const req = client.request(reqOpts, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8')
        if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
          try {
            resolve(JSON.parse(body || '{}'))
          } catch {
            resolve({})
          }
        } else {
          reject(new Error(`K8s PATCH HTTP ${res.statusCode}: ${body.slice(0, 260)}`))
        }
      })
    })
    req.on('timeout', () => {
      req.destroy(new Error('K8s PATCH timeout sau 15s'))
    })
    req.on('error', (err) => reject(err))
    req.write(payload)
    req.end()
  })
}

async function updateWorkloadImageDirectApi(filePath, parsedKube, opts = {}) {
  const spec = parseWorkloadSpec(opts.workload)
  if (!spec) {
    throw new Error(`Workload không hợp lệ (cần Deployment/name, StatefulSet/name hoặc DaemonSet/name): ${opts.workload}`)
  }
  const baseDir = path.dirname(filePath)
  const serverUrl = parsedKube.cluster?.server
  if (!serverUrl) {
    throw new Error('Kubeconfig không có địa chỉ cluster server.')
  }
  const tlsOpts = {
    rejectUnauthorized: parsedKube.cluster.insecureSkipTlsVerify ? false : true,
  }
  const ca = readKubeTlsAsset(baseDir, parsedKube.cluster.caData, parsedKube.cluster.caFile)
  if (ca) tlsOpts.ca = ca
  if (parsedKube.user) {
    const cert = readKubeTlsAsset(baseDir, parsedKube.user.clientCertData, parsedKube.user.clientCertFile)
    const key = readKubeTlsAsset(baseDir, parsedKube.user.clientKeyData, parsedKube.user.clientKeyFile)
    if (cert) tlsOpts.cert = cert
    if (key) tlsOpts.key = key
  }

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

  // Always GET the live workload first to locate the exact container index and validate repo
  const existing = await fetchK8sResourceJson(resourceUrl, tlsOpts, authHeader)
  const podSpec = existing?.spec?.template?.spec
  const containers = Array.isArray(podSpec?.containers) ? podSpec.containers : []
  const initContainers = Array.isArray(podSpec?.initContainers) ? podSpec.initContainers : []

  let listKey = 'containers'
  let containerIdx = -1
  const requestedContainer = typeof opts.container === 'string' ? opts.container.trim() : ''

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
  const targetContainer = String(foundContainer.name)
  const currentImage = typeof foundContainer.image === 'string' ? foundContainer.image : ''
  const currentRef = splitImageRef(currentImage)
  const newRef = splitImageRef(opts.image)
  if (currentRef?.repo && newRef?.repo && currentRef.repo.toLowerCase() !== newRef.repo.toLowerCase()) {
    throw new Error(`Chỉ cho phép đổi tag/version cùng repository (hiện tại: ${currentRef.repo}, mới: ${newRef.repo}).`)
  }

  // Atomic RFC 6902 JSON Patch: verify container name & current image, then replace ONLY its image field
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
  )

  return {
    ok: true,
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
  try {
    return await fn(tmpPath)
  } finally {
    try {
      fs.unlinkSync(tmpPath)
    } catch {
      // ignore cleanup failure
    }
  }
}

const server = http.createServer(async (req, res) => {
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

  // Origin-verified 1-click auto-pair endpoint (browser-enforced Origin + custom preflight header)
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
    sendJson(res, 200, {
      ok: true,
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

  if (req.method === 'POST' && pathname === '/api/check-paths') {
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      sendJson(res, 400, { error: err.message })
      return
    }
    const workspaceRoot = expandHome(body.workspaceRoot || '')
    const resolvedRoot = workspaceRoot ? path.resolve(workspaceRoot) : ''
    let workspaceRootExists = false
    try {
      workspaceRootExists = Boolean(resolvedRoot) && fs.existsSync(resolvedRoot) && fs.statSync(resolvedRoot).isDirectory()
    } catch {
      workspaceRootExists = false
    }
    const relPaths = Array.isArray(body.paths) ? body.paths : []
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
    sendJson(res, 200, {
      workspaceRoot: resolvedRoot,
      workspaceRootExists,
      results,
    })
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
    const rawPath = typeof body.path === 'string' ? expandHome(body.path) : ''
    const fileContent = typeof body.fileContent === 'string' ? body.fileContent : ''
    const fileName = typeof body.fileName === 'string' && body.fileName.trim() ? body.fileName.trim() : 'uploaded-k8s-file'
    const sourceType =
      body.sourceType === 'kubeconfig' || body.sourceType === 'manifest' ? body.sourceType : 'auto'
    const context = typeof body.context === 'string' ? body.context.trim() : ''
    const namespace = typeof body.namespace === 'string' ? body.namespace.trim() : ''

    if (fileContent.trim()) {
      const detectedSourceType =
        sourceType === 'auto'
          ? (isLikelyKubeconfig(fileContent) ? 'kubeconfig' : 'manifest')
          : sourceType

      if (detectedSourceType === 'kubeconfig') {
        const parsedKube = parseKubeconfigYaml(fileContent, context)
        const contexts = Array.from(new Set([...extractKubeconfigContexts(fileContent), ...parsedKube.contextNames]))
        let directErr = null

        if (parsedKube.cluster?.server && !parsedKube.user?.hasExecPlugin) {
          try {
            const images = await collectFromKubeconfigDirectApi('', parsedKube, { context, namespace })
            sendJson(res, 200, {
              ok: true,
              detectedSourceType: 'kubeconfig',
              transport: 'direct-api',
              resolvedPath: fileName,
              contexts,
              images,
            })
            return
          } catch (err) {
            directErr = err
          }
        }

        try {
          const images = await withTempKubeconfig(fileContent, (tmpPath) =>
            collectFromKubeconfig(tmpPath, { context, namespace }),
          )
          sendJson(res, 200, {
            ok: true,
            detectedSourceType: 'kubeconfig',
            transport: 'kubectl',
            resolvedPath: fileName,
            contexts,
            images,
          })
        } catch (kubectlErr) {
          const msg = directErr
            ? `${directErr.message} | Fallback ${kubectlErr.message}`
            : kubectlErr.message
          sendJson(res, 400, {
            error: msg,
            detectedSourceType: 'kubeconfig',
            resolvedPath: fileName,
            contexts,
          })
        }
        return
      }

      const images = parseYamlImagesFromText(fileContent, fileName)
      sendJson(res, 200, {
        ok: true,
        detectedSourceType: 'manifest',
        transport: 'manifest',
        resolvedPath: fileName,
        images,
      })
      return
    }

    if (!rawPath) {
      sendJson(res, 400, { error: 'Thiếu đường dẫn hoặc file kubeconfig / manifest .yml.' })
      return
    }
    const resolvedPath = path.resolve(rawPath)
    let stat
    try {
      stat = fs.statSync(resolvedPath)
    } catch {
      sendJson(res, 400, { error: `Không tìm thấy đường dẫn: ${resolvedPath}` })
      return
    }

    if (stat.isDirectory()) {
      if (sourceType === 'kubeconfig') {
        sendJson(res, 400, {
          error: `Chế độ kubeconfig yêu cầu file, nhưng đường dẫn là thư mục: ${resolvedPath}`,
          detectedSourceType: 'manifest',
          resolvedPath,
        })
        return
      }
      const files = collectYamlFilesRecursively(resolvedPath, 4, 200)
      const images = []
      for (const file of files) {
        try {
          const text = fs.readFileSync(file, 'utf8')
          images.push(...parseYamlImagesFromText(text, path.relative(resolvedPath, file)))
        } catch {
          // skip unreadable file
        }
      }
      sendJson(res, 200, {
        ok: true,
        detectedSourceType: 'manifest',
        resolvedPath,
        images,
      })
      return
    }

    let text
    try {
      text = fs.readFileSync(resolvedPath, 'utf8')
    } catch (err) {
      sendJson(res, 400, { error: `Không đọc được file: ${err.message}` })
      return
    }

    const detectedSourceType =
      sourceType === 'auto'
        ? (isLikelyKubeconfig(text) ? 'kubeconfig' : 'manifest')
        : sourceType

    if (detectedSourceType === 'kubeconfig') {
      const parsedKube = parseKubeconfigYaml(text, context)
      const contexts = Array.from(new Set([...extractKubeconfigContexts(text), ...parsedKube.contextNames]))
      let directErr = null

      if (parsedKube.cluster?.server && !parsedKube.user?.hasExecPlugin) {
        try {
          const images = await collectFromKubeconfigDirectApi(resolvedPath, parsedKube, { context, namespace })
          sendJson(res, 200, {
            ok: true,
            detectedSourceType: 'kubeconfig',
            transport: 'direct-api',
            resolvedPath,
            contexts,
            images,
          })
          return
        } catch (err) {
          directErr = err
        }
      }

      try {
        const images = collectFromKubeconfig(resolvedPath, { context, namespace })
        sendJson(res, 200, {
          ok: true,
          detectedSourceType: 'kubeconfig',
          transport: 'kubectl',
          resolvedPath,
          contexts,
          images,
        })
      } catch (kubectlErr) {
        const msg = directErr
          ? `${directErr.message} | Fallback ${kubectlErr.message}`
          : kubectlErr.message
        sendJson(res, 400, {
          error: msg,
          detectedSourceType: 'kubeconfig',
          resolvedPath,
          contexts,
        })
      }
      return
    }

    const images = parseYamlImagesFromText(text, path.basename(resolvedPath))
    sendJson(res, 200, {
      ok: true,
      detectedSourceType: 'manifest',
      resolvedPath,
      images,
    })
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
    const rawPath = typeof body.path === 'string' ? expandHome(body.path) : ''
    const fileContent = typeof body.fileContent === 'string' ? body.fileContent : ''
    const workload = typeof body.workload === 'string' ? body.workload.trim() : ''
    const image = typeof body.image === 'string' ? body.image.trim() : ''
    const namespace = typeof body.namespace === 'string' ? body.namespace.trim() : ''
    const context = typeof body.context === 'string' ? body.context.trim() : ''
    const container = typeof body.container === 'string' ? body.container.trim() : ''

    if (!workload || !parseWorkloadSpec(workload)) {
      sendJson(res, 400, { error: `Workload không hợp lệ: ${workload}` })
      return
    }
    if (!image || /\s/.test(image)) {
      sendJson(res, 400, { error: `Image không hợp lệ: ${image}` })
      return
    }

    let resolvedPath = ''
    let text = ''
    if (fileContent.trim()) {
      text = fileContent
    } else {
      if (!rawPath) {
        sendJson(res, 400, { error: 'Thiếu đường dẫn hoặc nội dung file kubeconfig.' })
        return
      }
      resolvedPath = path.resolve(rawPath)
      try {
        text = fs.readFileSync(resolvedPath, 'utf8')
      } catch (err) {
        sendJson(res, 400, { error: `Không đọc được file kubeconfig: ${err.message}` })
        return
      }
    }

    const parsedKube = parseKubeconfigYaml(text, context)
    let directErr = null
    if (parsedKube.cluster?.server && !parsedKube.user?.hasExecPlugin) {
      try {
        const result = await updateWorkloadImageDirectApi(resolvedPath, parsedKube, {
          workload,
          namespace,
          container,
          image,
        })
        sendJson(res, 200, result)
        return
      } catch (err) {
        directErr = err
      }
    }

    try {
      const execOpts = {
        workload,
        namespace: namespace || parsedKube.activeContext?.namespace || 'default',
        context,
        container,
        image,
      }
      const result = fileContent.trim()
        ? await withTempKubeconfig(fileContent, (tmpPath) => updateWorkloadImageViaKubectl(tmpPath, execOpts))
        : updateWorkloadImageViaKubectl(resolvedPath, execOpts)
      sendJson(res, 200, result)
    } catch (kubectlErr) {
      const msg = directErr
        ? `${directErr.message} | Fallback ${kubectlErr.message}`
        : kubectlErr.message
      sendJson(res, 400, { error: msg })
    }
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
      cwd: body.cwd || '',
      shell: body.shell || 'auto',
      allowHomeFallback: true,
      env: body.env,
      steps: [{ id: 'exec', label: cmd, command: cmd }],
    })
    return
  }

  const stopMatch = pathname.match(/^\/api\/runs\/([^/]+)\/stop$/)
  if (req.method === 'POST' && stopMatch) {
    const runId = decodeURIComponent(stopMatch[1])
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

server.listen(cliOpts.port, HOST, () => {
  console.log('')
  console.log('======================================================')
  console.log(`  Tool Note Local Build Agent v${AGENT_VERSION}`)
  console.log('======================================================')
  console.log(`  URL:    http://${HOST}:${cliOpts.port}`)
  console.log(`  Pair:   ${cliOpts.strictPair ? 'manual token only (--strict-pair)' : '1-click auto-pair ENABLED (allowed origins only)'}`)
  console.log(`  Token:  ${AUTH_TOKEN}`)
  console.log(`  Config: ${CONFIG_PATH}`)
  console.log(`  Shell:  ${SHELL_INFO.defaultShell} (${SHELL_INFO.detectedShells.map((s) => s.id).join(', ')})`)
  console.log('  Bind:   loopback only (127.0.0.1)')
  console.log('======================================================')
  console.log('  Open Tool Note -> Build Tool: auto-connects in 1 click!')
  console.log('  (Use Token above only if --strict-pair is enabled.)')
  console.log('  Press Ctrl+C to stop.')
  console.log('')
})
