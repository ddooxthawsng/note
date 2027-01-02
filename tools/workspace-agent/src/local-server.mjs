import { AGENT_VERSION, ALLOWED_WEB_ORIGINS, DEFAULT_LOCAL_PORT, LOCAL_HOST, MAX_LOCAL_BODY_BYTES } from './config.mjs'
import { basename, dirname, join, resolve } from 'node:path'
import { apiOrigin, codedError, localPath, readState, writeRawAtomic, writeState } from './state.mjs'
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { existsSync, lstatSync, readdirSync, realpathSync, rmSync, statSync } from 'node:fs'
import { inspectRepoState, listLocalWorktrees, normalizeWorkspaceMode, removeGitWorktree, runGit } from './repository.mjs'
import { loadPresets, loadProviders, probeBinaryReady, registerPreset, registerProvider, removePreset, removeProvider, sanitizeCliEnv, validSlug } from './providers.mjs'
import { homedir, hostname as osHostname } from 'node:os'
import { loadCachedSkillsIndex, syncLocalSkillsCache, unwrapCliOutputText } from './prompts.mjs'
import { runDir } from './checkpoints.mjs'
import { createServer } from 'node:http'
import { client } from './client.mjs'
import { syncCapabilitiesBestEffort } from './cloud.mjs'
import { enqueueOutboxBind, getLocalOfflineQueueStatus, isTransientCloudError, removeOutboxBind } from './outbox.mjs'
import { readLiveRunStream, readLocalRunDiff } from './live.mjs'
import { executeLocalGitAction } from './git-actions.mjs'
import { spawnCliProcess } from './execution.mjs'
import { spawn } from 'node:child_process'


function getAllowedOrigins() {
  const set = new Set(ALLOWED_WEB_ORIGINS)
  const extra = process.env.FARO_ALLOWED_ORIGINS || ''
  for (const item of extra.split(',')) {
    const clean = item.trim().replace(/\/+$/, '')
    if (clean) set.add(clean)
  }
  return set
}

function isValidLocalHostHeader(hostHeader) {
  if (!hostHeader || typeof hostHeader !== 'string') return false
  const cleaned = hostHeader.trim().toLowerCase()
  return /^(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$/.test(cleaned)
}

export function localTokenPath(dir) {
  return join(dir, 'local-token.json')
}

function ensureLocalToken(dir) {
  const saved = readState(localTokenPath(dir))
  if (typeof saved?.token === 'string' && saved.token.length >= 32) return saved.token
  const token = randomBytes(32).toString('hex')
  writeState(localTokenPath(dir), { token })
  return token
}

function constantTimeEquals(a, b) {
  const ba = Buffer.from(String(a || ''))
  const bb = Buffer.from(String(b || ''))
  if (ba.length !== bb.length || ba.length === 0) return false
  return timingSafeEqual(ba, bb)
}

function decodeJwtUidUnsafe(jwt) {
  try {
    const parts = String(jwt || '').split('.')
    if (parts.length !== 3) return null
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
    return typeof payload?.uid === 'string' && payload.uid ? payload.uid : null
  } catch {
    return null
  }
}

function listLocalBindings(dir) {
  if (!existsSync(dir)) return []
  const out = []
  for (const name of readdirSync(dir)) {
    if (!name.startsWith('binding-') || !name.endsWith('.json')) continue
    const id = name.slice('binding-'.length, -'.json'.length)
    const data = readState(join(dir, name))
    if (!data || typeof data !== 'object') continue
    let currentHead = null
    let branch = ''
    let dirtyCount = 0
    let isSubmodule = false
    let hasSubmodules = false
    let submoduleCount = 0
    let repoValid = false
    if (data.root && existsSync(data.root)) {
      try {
        const info = inspectRepoState(realpathSync(data.root))
        currentHead = info.commit
        branch = info.branch || ''
        dirtyCount = info.dirtyCount
        isSubmodule = Boolean(info.isSubmodule)
        hasSubmodules = Boolean(info.hasSubmodules)
        submoduleCount = info.submoduleCount || 0
        repoValid = true
      } catch {
        repoValid = false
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
    })
  }
  return out.sort((a, b) => a.alias.localeCompare(b.alias))
}

function buildLocalStatus(dir, cloudCtrl) {
  const allProviders = loadProviders(dir)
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
  }))
  const presets = Object.values(loadPresets(dir))
  return {
    agentVersion: AGENT_VERSION,
    platform: process.platform,
    hostname: osHostname(),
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
  const normAlias = String(alias || '').trim().toLowerCase()
  for (const name of readdirSync(dir)) {
    if (!name.startsWith('binding-') || !name.endsWith('.json')) continue
    const id = name.slice('binding-'.length, -'.json'.length)
    const data = readState(join(dir, name))
    if (!data || typeof data !== 'object') continue
    if (normAlias && String(data.alias || '').trim().toLowerCase() === normAlias) return id
    if (root && data.root === root) return id
  }
  return null
}

function inspectDirGitFlags(dirPath, { includeTopLevel = false } = {}) {
  const dotGitPath = join(dirPath, '.git')
  const isGitRepo = existsSync(dotGitPath)
  let isSubmodule = false
  if (isGitRepo) {
    try {
      const isGitFile = lstatSync(dotGitPath).isFile()
      if (isGitFile) {
        let superRoot = ''
        try {
          superRoot = runGit(['--no-optional-locks', '-C', dirPath, 'rev-parse', '--show-superproject-working-tree'], { maxBuffer: 4096 }).toString('utf8').trim()
        } catch {
          superRoot = ''
        }
        if (superRoot) {
          isSubmodule = true
        } else {
          const gitDirRaw = runGit(['--no-optional-locks', '-C', dirPath, 'rev-parse', '--git-dir'], { maxBuffer: 4096 }).toString('utf8').trim()
          const normalized = resolve(dirPath, gitDirRaw).replace(/\\/g, '/').toLowerCase()
          isSubmodule = normalized.includes('/modules/')
        }
      }
    } catch {
      isSubmodule = false
    }
  }
  const hasSubmodules = existsSync(join(dirPath, '.gitmodules'))
  let gitTopLevel = null
  if (includeTopLevel && !isGitRepo) {
    try {
      const topRaw = runGit(['--no-optional-locks', '-C', dirPath, 'rev-parse', '--show-toplevel'], { maxBuffer: 4096 }).toString('utf8').trim()
      if (topRaw && existsSync(topRaw)) {
        gitTopLevel = realpathSync(topRaw)
      }
    } catch {
      gitTopLevel = null
    }
  }
  return { isGitRepo, isSubmodule, hasSubmodules, gitTopLevel }
}

function browseLocalDirectory(requestedPath) {
  if (!requestedPath || typeof requestedPath !== 'string' || !requestedPath.trim()) {
    const entries = []
    if (process.platform === 'win32') {
      for (let code = 65; code <= 90; code++) {
        const drive = String.fromCharCode(code) + ':\\'
        if (existsSync(drive)) {
          entries.push({
            name: drive,
            path: drive,
            isGitRepo: existsSync(join(drive, '.git')),
            isSubmodule: false,
            hasSubmodules: false,
          })
        }
      }
    } else {
      entries.push({ name: '/', path: '/', isGitRepo: false, isSubmodule: false, hasSubmodules: false })
    }
    const home = homedir()
    if (existsSync(home)) {
      entries.unshift({
        name: 'Home (' + home + ')',
        path: home,
        isGitRepo: existsSync(join(home, '.git')),
        isSubmodule: false,
        hasSubmodules: false,
      })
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
  const target = resolve(requestedPath.trim())
  if (!existsSync(target) || !statSync(target).isDirectory()) {
    throw codedError('BAD_PATH', 'Thư mục không tồn tại hoặc không phải thư mục.')
  }
  const curFlags = inspectDirGitFlags(target, { includeTopLevel: true })
  const skip = new Set(['$recycle.bin', 'system volume information', '.git', 'node_modules', 'recovery'])
  const dirents = readdirSync(target, { withFileTypes: true })
  const entries = []
  for (const d of dirents) {
    if (!d.isDirectory()) continue
    if (skip.has(d.name.toLowerCase())) continue
    const full = join(target, d.name)
    const dotGit = join(full, '.git')
    const isGitRepo = existsSync(dotGit)
    let isSubmodule = false
    if (isGitRepo) {
      try {
        isSubmodule = lstatSync(dotGit).isFile()
      } catch {
        isSubmodule = false
      }
    }
    entries.push({
      name: d.name,
      path: full,
      isGitRepo,
      isSubmodule,
      hasSubmodules: existsSync(join(full, '.gitmodules')),
    })
  }
  entries.sort((a, b) => (a.isGitRepo === b.isGitRepo ? a.name.localeCompare(b.name) : a.isGitRepo ? -1 : 1))
  const parent = dirname(target)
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

let activePickerPromise = null

function runSpawnCapture(cmd, args, { env, timeoutMs = 180_000 } = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(cmd, args, {
      env,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      try { child.kill() } catch { /* ignore */ }
      rejectPromise(codedError('PICKER_TIMEOUT', 'Hộp thoại chọn thư mục đã hết thời gian chờ.'))
    }, timeoutMs)
    timer.unref?.()
    child.stdout?.on('data', chunk => { stdout += chunk.toString('utf8') })
    child.stderr?.on('data', chunk => { stderr += chunk.toString('utf8') })
    child.once('error', err => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      rejectPromise(err)
    })
    child.once('close', code => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolvePromise({ code: code ?? -1, stdout, stderr })
    })
  })
}

async function runNativeFolderDialog(startDir) {
  const env = { ...process.env, FARO_PICK_INIT_DIR: startDir }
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
    ].join('; ')
    const res = await runSpawnCapture('powershell.exe', ['-NoProfile', '-Sta', '-NonInteractive', '-Command', psScript], { env })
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
    ].join('\n')
    const res = await runSpawnCapture('osascript', ['-e', osaScript], { env })
    if (res.code !== 0) {
      if (res.stderr.includes('-128')) return ''
      throw codedError('PICKER_FAILED', (res.stderr || 'Không mở được Finder chọn thư mục.').trim().slice(0, 200))
    }
    return res.stdout.trim()
  }
  const startArg = startDir.endsWith('/') ? startDir : startDir + '/'
  try {
    const res = await runSpawnCapture('zenity', ['--file-selection', '--directory', '--title=Chọn thư mục dự án Git', `--filename=${startArg}`], { env })
    return res.code === 0 ? res.stdout.trim() : ''
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err
  }
  try {
    const res = await runSpawnCapture('kdialog', ['--getexistingdirectory', startDir], { env })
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
    const candidate = resolve(initialPath.trim())
    if (existsSync(candidate)) {
      try {
        if (statSync(candidate).isDirectory()) return candidate
      } catch { /* fall through to parent */ }
    }
    const parent = dirname(candidate)
    if (existsSync(parent)) {
      try {
        if (statSync(parent).isDirectory()) return parent
      } catch { /* fall through to home */ }
    }
  }
  return homedir()
}

export async function pickLocalDirectory(initialPath, { runner } = {}) {
  const execute = async () => {
    const startDir = resolvePickerStartDir(initialPath)
    const rawPicked = runner ? await runner(startDir) : await runNativeFolderDialog(startDir)
    const trimmed = typeof rawPicked === 'string' ? rawPicked.trim() : ''
    if (!trimmed) return { cancelled: true, path: '' }
    const picked = realpathSync(trimmed)
    const flags = inspectDirGitFlags(picked, { includeTopLevel: true })
    return {
      cancelled: false,
      path: picked,
      name: basename(picked) || picked,
      isGitRepo: flags.isGitRepo,
      isSubmodule: flags.isSubmodule,
      hasSubmodules: flags.hasSubmodules,
      gitTopLevel: flags.gitTopLevel,
    }
  }
  if (runner) return execute()
  if (activePickerPromise) return activePickerPromise
  activePickerPromise = execute().finally(() => {
    activePickerPromise = null
  })
  return activePickerPromise
}

export function readLocalRunArtifacts(dir, runId) {
  if (typeof runId !== 'string' || !/^[a-zA-Z0-9-]{1,100}$/.test(runId)) {
    throw codedError('INVALID_PATH', 'runId không hợp lệ.')
  }
  const rDir = runDir(dir, runId)
  const artifactsDir = join(rDir, 'artifacts')
  const artifacts = []
  if (existsSync(artifactsDir)) {
    for (const name of readdirSync(artifactsDir)) {
      if (name.startsWith('.') || !name.endsWith('.json')) continue
      const data = readState(join(artifactsDir, name))
      if (!data || typeof data !== 'object') continue
      const rawContent = data.raw !== undefined
        ? unwrapCliOutputText(String(data.raw))
        : (data.stdout !== undefined ? String(data.stdout) : (data.summary !== undefined ? String(data.summary) : JSON.stringify(data, null, 2)))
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
      })
    }
    artifacts.sort((a, b) => a.finishedAt - b.finishedAt || a.file.localeCompare(b.file))
  }
  const exportsDir = join(rDir, 'exports')
  const patches = existsSync(exportsDir)
    ? readdirSync(exportsDir).filter(n => n.endsWith('.patch')).sort()
    : []
  const worktreeMeta = readState(join(rDir, 'worktree-meta.json'))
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
    const chunks = []
    let bytes = 0
    req.on('data', chunk => {
      bytes += chunk.length
      if (bytes > MAX_LOCAL_BODY_BYTES) {
        req.destroy()
        rejectPromise(codedError('PAYLOAD_TOO_LARGE', 'Dữ liệu gửi lên vượt quá 512 KiB.'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (bytes === 0) return resolvePromise({})
      try {
        resolvePromise(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        rejectPromise(codedError('BAD_JSON', 'JSON không hợp lệ.'))
      }
    })
    req.on('error', err => rejectPromise(err))
  })
}

export function startLocalServer(dir, cloudCtrl, { port = DEFAULT_LOCAL_PORT, onShutdown } = {}) {
  const localToken = ensureLocalToken(dir)
  const allowedOrigins = getAllowedOrigins()

  const sendJson = (res, status, data, origin) => {
    const headers = {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    }
    if (origin && allowedOrigins.has(origin)) {
      headers['Access-Control-Allow-Origin'] = origin
      headers['Access-Control-Allow-Credentials'] = 'true'
      headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type, X-Faro-Workspace-Local'
      headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS'
      headers['Vary'] = 'Origin'
    }
    res.writeHead(status, headers)
    res.end(JSON.stringify(data))
  }

  const server = createServer(async (req, res) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim().replace(/\/+$/, '') : ''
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
        })
        return res.end()
      }
      if (req.headers['x-faro-workspace-local'] !== '1') {
        return sendJson(res, 403, { error: 'Thiếu header X-Faro-Workspace-Local: 1.' }, origin)
      }

      const urlObj = new URL(req.url || '/', `http://${LOCAL_HOST}`)
      const path = urlObj.pathname

      if (req.method === 'GET' && path === '/local/ping') {
        const st = cloudCtrl?.getStatus()
        return sendJson(res, 200, {
          ok: true,
          service: 'faro-workspace-agent',
          agentVersion: AGENT_VERSION,
          paired: Boolean(st?.paired),
        }, origin)
      }

      if (req.method === 'POST' && path === '/local/session') {
        const body = await readJsonBody(req)
        const cloudOrigin = apiOrigin(body.cloudOrigin)
        const userJwt = typeof body.userJwt === 'string' ? body.userJwt.trim() : ''
        if (!userJwt || userJwt.split('.').length !== 3) {
          return sendJson(res, 401, { error: 'Thiếu JWT tài khoản FARO.' }, origin)
        }
        const verifyResp = await fetch(cloudOrigin + '/api/workspace/overview', {
          method: 'GET',
          headers: { Authorization: 'Bearer ' + userJwt },
          redirect: 'error',
          signal: AbortSignal.timeout(10_000),
        })
        if (!verifyResp.ok) {
          return sendJson(res, 401, { error: 'Không xác thực được phiên FARO.' }, origin)
        }
        const uid = decodeJwtUidUnsafe(userJwt)
        const existing = cloudCtrl?.getIdentity()
        if (existing?.uid && existing.origin === cloudOrigin && uid && existing.uid !== uid) {
          return sendJson(res, 403, { error: 'Máy này đang ghép với tài khoản khác.' }, origin)
        }
        return sendJson(res, 200, {
          ok: true,
          localToken,
          status: buildLocalStatus(dir, cloudCtrl),
        }, origin)
      }

      const authHeader = String(req.headers.authorization || '')
      const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : ''
      if (!constantTimeEquals(bearer, localToken)) {
        return sendJson(res, 401, { error: 'Token điều khiển local không hợp lệ.' }, origin)
      }

      if (req.method === 'GET' && path === '/local/status') {
        return sendJson(res, 200, buildLocalStatus(dir, cloudCtrl), origin)
      }

      if (req.method === 'POST' && path === '/local/cloud-pair') {
        const body = await readJsonBody(req)
        const originUrl = apiOrigin(body.cloudOrigin)
        const code = typeof body.code === 'string' ? body.code.trim() : ''
        const uid = typeof body.uid === 'string' ? body.uid.trim() : null
        if (!code) return sendJson(res, 400, { error: 'Thiếu mã ghép máy.' }, origin)
        const { machineId, token } = await client(originUrl)('enroll', { code })
        if (!/^aw_[a-zA-Z0-9-]{72}$/.test(token)) {
          return sendJson(res, 502, { error: 'Token máy từ Cloud không hợp lệ.' }, origin)
        }
        const nextIdentity = { origin: originUrl, token, machineId: machineId || null, uid }
        writeState(join(dir, 'identity.json'), nextIdentity)
        cloudCtrl?.startCloud(nextIdentity)
        await syncCapabilitiesBestEffort(dir, nextIdentity)
        return sendJson(res, 200, buildLocalStatus(dir, cloudCtrl), origin)
      }

      if (req.method === 'POST' && path === '/local/cloud-unpair') {
        cloudCtrl?.clearIdentity()
        return sendJson(res, 200, buildLocalStatus(dir, cloudCtrl), origin)
      }

      if (req.method === 'POST' && path === '/local/fs/browse') {
        const body = await readJsonBody(req)
        return sendJson(res, 200, browseLocalDirectory(body.path), origin)
      }

      if (req.method === 'POST' && path === '/local/fs/pick') {
        const body = await readJsonBody(req)
        return sendJson(res, 200, await pickLocalDirectory(body.initialPath), origin)
      }

      if (req.method === 'POST' && path === '/local/sync') {
        await cloudCtrl?.syncNow?.()
        return sendJson(res, 200, buildLocalStatus(dir, cloudCtrl), origin)
      }

      if (req.method === 'POST' && path === '/local/bindings') {
        const identity = cloudCtrl?.getIdentity()
        if (!identity) return sendJson(res, 400, { error: 'Hãy ghép máy với FARO trước.' }, origin)
        const body = await readJsonBody(req)
        const alias = typeof body.alias === 'string' ? body.alias.trim() : ''
        const rawRoot = typeof body.root === 'string' ? body.root.trim() : ''
        if (!alias || !rawRoot) return sendJson(res, 400, { error: 'Cần tên dự án và thư mục Git.' }, origin)
        const root = realpathSync(rawRoot)
        const info = inspectRepoState(root)
        const presets = Array.isArray(body.presets)
          ? body.presets.filter(p => typeof p === 'string' && validSlug(p)).slice(0, 8)
          : ['unit']
        if (presets.length === 0) presets.push('unit')
        const allowWrite = body.allowWrite === true
        const workspaceMode = normalizeWorkspaceMode(body.workspaceMode || 'direct')
        const revisionId = randomUUID()
        const payload = {
          alias, revisionId, dirtyCount: info.dirtyCount, cliReady: true, presets,
          workspaceMode, branch: info.branch || '',
        }
        try {
          const { id } = await client(identity.origin, identity.token)('bindings', payload)
          removeOutboxBind(dir, alias)
          writeState(localPath(dir, 'binding', id), {
            alias, revision: revisionId, root, head: info.commit, presets, allowWrite, workspaceMode,
            branch: info.branch || '', pendingSync: false,
          })
          await syncCapabilitiesBestEffort(dir, identity)
          return sendJson(res, 200, { bindingId: id, queuedOffline: false, status: buildLocalStatus(dir, cloudCtrl) }, origin)
        } catch (err) {
          if (!isTransientCloudError(err)) throw err
          const localId = findExistingBindingId(dir, alias, root) || ('local-' + randomUUID())
          writeState(localPath(dir, 'binding', localId), {
            alias, revision: revisionId, root, head: info.commit, presets, allowWrite, workspaceMode,
            branch: info.branch || '', pendingSync: true,
          })
          enqueueOutboxBind(dir, { localBindingId: localId, alias })
          return sendJson(res, 200, { bindingId: localId, queuedOffline: true, status: buildLocalStatus(dir, cloudCtrl) }, origin)
        }
      }

      if (req.method === 'POST' && path === '/local/runs/artifacts') {
        const body = await readJsonBody(req)
        const rId = typeof body.runId === 'string' ? body.runId.trim() : ''
        return sendJson(res, 200, readLocalRunArtifacts(dir, rId), origin)
      }

      if (req.method === 'POST' && path === '/local/runs/live') {
        const body = await readJsonBody(req)
        const rId = typeof body.runId === 'string' ? body.runId.trim() : ''
        return sendJson(res, 200, readLiveRunStream(rId, body.afterSeq), origin)
      }

      if (req.method === 'POST' && path === '/local/runs/diff') {
        const body = await readJsonBody(req)
        const rId = typeof body.runId === 'string' ? body.runId.trim() : ''
        const cpId = typeof body.checkpointId === 'string' && body.checkpointId.trim() ? body.checkpointId.trim() : undefined
        return sendJson(res, 200, readLocalRunDiff(dir, rId, { checkpointId: cpId }), origin)
      }

      if (req.method === 'POST' && path === '/local/runs/git-action') {
        const body = await readJsonBody(req)
        const result = executeLocalGitAction(dir, body)
        return sendJson(res, result.ok === false ? 409 : 200, result, origin)
      }

      if (req.method === 'POST' && path === '/local/skills/sync') {
        const body = await readJsonBody(req)
        return sendJson(res, 200, syncLocalSkillsCache(dir, body.skills), origin)
      }

      if (req.method === 'POST' && path === '/local/worktrees/remove') {
        const body = await readJsonBody(req)
        const rId = typeof body.runId === 'string' ? body.runId.trim() : ''
        if (!/^[a-zA-Z0-9-]{1,100}$/.test(rId)) {
          return sendJson(res, 400, { error: 'runId không hợp lệ.' }, origin)
        }
        const metaPath = join(runDir(dir, rId), 'worktree-meta.json')
        const meta = readState(metaPath)
        if (!meta) return sendJson(res, 404, { error: 'Không tìm thấy worktree.' }, origin)
        removeGitWorktree(meta.root, meta.workDir, meta.branch, { deleteBranch: body.deleteBranch === true })
        rmSync(metaPath, { force: true })
        return sendJson(res, 200, buildLocalStatus(dir, cloudCtrl), origin)
      }

      if (req.method === 'POST' && path === '/local/bindings/remove') {
        const body = await readJsonBody(req)
        const id = typeof body.id === 'string' ? body.id.trim() : ''
        const saved = readState(localPath(dir, 'binding', id))
        rmSync(localPath(dir, 'binding', id), { force: true })
        removeOutboxBind(dir, id)
        if (saved?.alias) removeOutboxBind(dir, saved.alias)
        await syncCapabilitiesBestEffort(dir, cloudCtrl?.getIdentity())
        return sendJson(res, 200, buildLocalStatus(dir, cloudCtrl), origin)
      }

      if (req.method === 'POST' && path === '/local/providers') {
        const body = await readJsonBody(req)
        registerProvider(dir, body)
        await syncCapabilitiesBestEffort(dir, cloudCtrl?.getIdentity())
        return sendJson(res, 200, buildLocalStatus(dir, cloudCtrl), origin)
      }

      if (req.method === 'POST' && path === '/local/providers/remove') {
        const body = await readJsonBody(req)
        removeProvider(dir, body.id)
        await syncCapabilitiesBestEffort(dir, cloudCtrl?.getIdentity())
        return sendJson(res, 200, buildLocalStatus(dir, cloudCtrl), origin)
      }

      if (req.method === 'POST' && path === '/local/providers/test') {
        const body = await readJsonBody(req)
        const all = loadProviders(dir)
        const p = all[body.id]
        if (!p) return sendJson(res, 404, { error: 'Không tìm thấy CLI provider.' }, origin)
        if (p.kind === 'sim') {
          return sendJson(res, 200, { ok: true, ready: true, exitCode: 0, versionOutput: 'built-in simulator' }, origin)
        }
        const ready = probeBinaryReady(p.cmd)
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
          })
          const firstLine = (probeRes.stdout || probeRes.stderr || '').split(/\r?\n/).find(l => l.trim()) || ''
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
        const body = await readJsonBody(req)
        registerPreset(dir, body)
        await syncCapabilitiesBestEffort(dir, cloudCtrl?.getIdentity())
        return sendJson(res, 200, buildLocalStatus(dir, cloudCtrl), origin)
      }

      if (req.method === 'POST' && path === '/local/presets/remove') {
        const body = await readJsonBody(req)
        removePreset(dir, body.id)
        await syncCapabilitiesBestEffort(dir, cloudCtrl?.getIdentity())
        return sendJson(res, 200, buildLocalStatus(dir, cloudCtrl), origin)
      }

      if (req.method === 'POST' && path === '/local/self-update') {
        const body = await readJsonBody(req)
        const source = typeof body.source === 'string' ? body.source : ''
        if (!source.includes('FARO Workspace Agent') || source.length < 5000 || source.length > 512000) {
          return sendJson(res, 400, { error: 'Mã nguồn cập nhật không hợp lệ.' }, origin)
        }
        const scriptPath = process.argv[1] ? realpathSync(process.argv[1]) : join(dir, 'workspace-agent.mjs')
        writeRawAtomic(scriptPath, source)
        sendJson(res, 200, { ok: true }, origin)
        setTimeout(() => {
          cloudCtrl?.stopCloud()
          server.close(() => {
            const addr = server.address()
            const activePort = (addr && typeof addr === 'object' ? addr.port : port) || DEFAULT_LOCAL_PORT
            const child = spawn(process.execPath, [scriptPath, '--daemon', '--port', String(activePort)], {
              detached: true,
              stdio: 'ignore',
              windowsHide: true,
            })
            child.unref()
            if (onShutdown) onShutdown(0)
            else process.exit(0)
          })
        }, 250)
        return
      }

      if (req.method === 'POST' && path === '/local/shutdown') {
        sendJson(res, 200, { ok: true }, origin)
        setTimeout(() => {
          cloudCtrl?.stopCloud()
          server.close(() => {
            if (onShutdown) onShutdown(0)
            else process.exit(0)
          })
        }, 120)
        return
      }

      return sendJson(res, 404, { error: 'Không tìm thấy endpoint.' }, origin)
    } catch (error) {
      const msg = error?.code ? `${error.code}: ${error.message}` : (error?.message || 'Lỗi local agent.')
      sendJson(res, error?.status || 400, { error: msg, code: error?.code || undefined }, origin)
    }
  })

  return new Promise((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise)
    server.listen(port, LOCAL_HOST, () => {
      server.removeListener('error', rejectPromise)
      const addr = server.address()
      resolvePromise({ server, port: typeof addr === 'object' && addr ? addr.port : port, localToken })
    })
  })
}
