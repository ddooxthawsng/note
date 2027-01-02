import { apiOrigin, localPath, lockRunner, openJournal, readState, writeRawAtomic, writeState } from './state.mjs'
import { localTokenPath, startLocalServer } from './local-server.mjs'
import { AGENT_VERSION, DEFAULT_LOCAL_PORT, LOCAL_HOST } from './config.mjs'
import { execFileSync, spawn } from 'node:child_process'
import { join, resolve } from 'node:path'
import { copyFileSync, existsSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { createCloudController, syncCapabilitiesBestEffort } from './cloud.mjs'
import { homedir } from 'node:os'
import { createInterface } from 'node:readline/promises'
import { client } from './client.mjs'
import { loadPresets, loadProviders, probeBinaryReady, probeMachineCapabilities, registerPreset, registerProvider, removePreset, removeProvider } from './providers.mjs'
import { inspectRepoState, normalizeWorkspaceMode } from './repository.mjs'
import { randomUUID } from 'node:crypto'
import { checkpointDir, cleanWorkspaceStorage, loadCheckpointManifest, runDir } from './checkpoints.mjs'
import { pathToFileURL } from 'node:url'
import { enqueueOutboxBind, enqueueOutboxCheckpointState, isTransientCloudError, removeOutboxBind } from './outbox.mjs'

export { apiOrigin, lockRunner, nextEvent, openJournal, renameWithRetry } from './state.mjs'
export { createGitWorktree, createIsolatedClone, inspectRepoState, listCommitTreeEntries, listLocalWorktrees, removeGitWorktree, snapshotOriginRepo, validateWorkspaceRelPath, verifyOriginUntouched } from './repository.mjs'
export { captureCheckpoint, cleanWorkspaceStorage, exportVerifiedPatch, loadCheckpointManifest, reconcileOrphanCheckpoints, restoreCheckpointToWorkspace } from './checkpoints.mjs'
export { killProcessTree, loadPresets, loadProviders, probeMachineCapabilities, registerPreset, registerProvider, removePreset, removeProvider, resolveSpawnCommand, sanitizeCliEnv } from './providers.mjs'
export { parseReviewVerdict, runProviderStep, runTestPreset } from './execution.mjs'
export { appendLiveChunk, beginLiveStep, buildUnifiedDiff, finishLiveStep, readLiveRunStream, readLocalRunDiff } from './live.mjs'
export { buildRolePrompt, loadCachedSkillsIndex, resolveSkillContent, syncLocalSkillsCache } from './prompts.mjs'
export { tick } from './runs.mjs'
export { connectSocket } from './client.mjs'
export { executeLocalGitAction } from './git-actions.mjs'
export { pickLocalDirectory, readLocalRunArtifacts, startLocalServer } from './local-server.mjs'
export { createCloudController } from './cloud.mjs'
export { flushLocalOutbox, getLocalOfflineQueueStatus, isTransientCloudError } from './outbox.mjs'


async function shutdownRunningLocalDaemon(dir, port) {
  const saved = readState(localTokenPath(dir))
  if (!saved?.token) return
  try {
    await fetch(`http://${LOCAL_HOST}:${port}/local/shutdown`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + saved.token,
        'X-Faro-Workspace-Local': '1',
      },
      signal: AbortSignal.timeout(2000),
    })
    for (let i = 0; i < 15; i++) {
      await new Promise(r => setTimeout(r, 200))
      try {
        await fetch(`http://${LOCAL_HOST}:${port}/local/ping`, {
          headers: { 'X-Faro-Workspace-Local': '1' },
          signal: AbortSignal.timeout(400),
        })
      } catch {
        break
      }
    }
  } catch {
    /* daemon not running */
  }
}

async function waitForLocalPing(port, timeoutMs = 4500) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://${LOCAL_HOST}:${port}/local/ping`, {
        headers: { 'X-Faro-Workspace-Local': '1' },
        signal: AbortSignal.timeout(600),
      })
      if (res.ok) return await res.json()
    } catch {
      /* waiting for daemon boot */
    }
    await new Promise(r => setTimeout(r, 200))
  }
  return null
}

function registerWindowsStartup(nodeExe, scriptPath, port) {
  const runCmd = `"${nodeExe}" "${scriptPath}" --daemon --port ${port}`
  const regCmds = [
    ['add', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', 'FaroWorkspaceAgent', '/t', 'REG_SZ', '/d', runCmd, '/f'],
    ['add', 'HKCU\\Software\\Classes\\faro-workspace', '/ve', '/d', 'URL:FARO Workspace Agent Protocol', '/f'],
    ['add', 'HKCU\\Software\\Classes\\faro-workspace', '/v', 'URL Protocol', '/d', '', '/f'],
    ['add', 'HKCU\\Software\\Classes\\faro-workspace\\shell\\open\\command', '/ve', '/d', runCmd, '/f'],
  ]
  for (const args of regCmds) {
    execFileSync('reg.exe', args, { stdio: 'ignore', windowsHide: true })
  }
}

async function runWorkspaceInstall(dir, scriptFilePath, port) {
  const installedScript = join(dir, 'workspace-agent.mjs')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const src = resolve(scriptFilePath)
  const dst = resolve(installedScript)
  if (src.toLowerCase() !== dst.toLowerCase()) {
    copyFileSync(src, dst)
  }
  await shutdownRunningLocalDaemon(dir, port)
  if (process.platform === 'win32') {
    writeRawAtomic(join(dir, 'start-workspace-agent.cmd'), `@echo off\r\n"${process.execPath}" "%~dp0workspace-agent.mjs" --daemon --port ${port}\r\n`)
    registerWindowsStartup(process.execPath, dst, port)
  } else {
    const shPath = join(dir, 'start-workspace-agent.sh')
    writeFileSync(shPath, `#!/usr/bin/env bash\nnohup "${process.execPath}" "${dst}" --daemon --port ${port} > "${join(dir, 'agent.log')}" 2>&1 &\n`, { encoding: 'utf8', mode: 0o755 })
  }
  const child = spawn(process.execPath, [dst, '--daemon', '--port', String(port)], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  })
  child.unref()
  const ping = await waitForLocalPing(port, 4500)
  if (!ping) {
    throw new Error(`Không thấy Workspace Agent phản hồi tại http://${LOCAL_HOST}:${port}/local/ping.`)
  }
  console.log(`[OK] FARO Workspace Agent (${ping.agentVersion}) đang chạy tại http://${LOCAL_HOST}:${port}`)
}

async function runWorkspaceUninstall(dir, port) {
  await shutdownRunningLocalDaemon(dir, port)
  if (process.platform === 'win32') {
    for (const args of [
      ['delete', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', 'FaroWorkspaceAgent', '/f'],
      ['delete', 'HKCU\\Software\\Classes\\faro-workspace', '/f'],
    ]) {
      try {
        execFileSync('reg.exe', args, { stdio: 'ignore', windowsHide: true })
      } catch {
        /* already removed */
      }
    }
  }
  console.log('[OK] Đã gỡ đăng ký khởi động cùng hệ thống và dừng Workspace Agent.')
}

function serve(dir, identity) {
  const ctrl = createCloudController(dir, { exitOnRevoke: true })
  ctrl.startCloud(identity)
  process.once('SIGINT', () => { ctrl.stopCloud(); process.exitCode = 0 })
  process.once('SIGTERM', () => { ctrl.stopCloud(); process.exitCode = 0 })
  return ctrl
}

function stateDir() {
  return process.env.FARO_WORKSPACE_HOME || join(homedir(), '.faro', 'workspace')
}

function parseFlags(tokens) {
  const positional = []
  const flags = {}
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (!t.startsWith('--')) {
      positional.push(t)
      continue
    }
    const key = t.slice(2)
    const next = tokens[i + 1]
    if (next === undefined || next.startsWith('--')) {
      flags[key] = true
    } else {
      flags[key] = next
      i++
    }
  }
  return { positional, flags }
}

function parseJsonStringArray(raw, flagName) {
  if (raw === undefined || raw === true) return []
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error(`--${flagName} phải là JSON array chuỗi hợp lệ.`)
  }
  if (!Array.isArray(parsed) || !parsed.every(x => typeof x === 'string')) {
    throw new Error(`--${flagName} phải là JSON array chuỗi hợp lệ.`)
  }
  return parsed
}

async function main(argv) {
  const [command, ...rest] = argv
  const { positional, flags } = parseFlags(rest)
  const [arg, folder] = positional
  const allFlags = parseFlags(argv).flags
  const rawPort = allFlags.port ?? process.env.FARO_WORKSPACE_PORT
  const parsedPort = rawPort !== undefined ? Number(rawPort) : DEFAULT_LOCAL_PORT
  const localPort = Number.isInteger(parsedPort) && parsedPort >= 0 && parsedPort < 65536 ? parsedPort : DEFAULT_LOCAL_PORT

  process.umask(0o077)
  const dir = stateDir()
  mkdirSync(dir, { recursive: true, mode: 0o700 })

  if (allFlags.install) {
    await runWorkspaceInstall(dir, process.argv[1], localPort || DEFAULT_LOCAL_PORT)
    return
  }
  if (allFlags.uninstall) {
    await runWorkspaceUninstall(dir, localPort || DEFAULT_LOCAL_PORT)
    return
  }
  if (allFlags.daemon) {
    process.once('exit', lockRunner(dir))
    const ctrl = createCloudController(dir, { exitOnRevoke: false })
    if (ctrl.getIdentity()) ctrl.startCloud()
    const srv = await startLocalServer(dir, ctrl, {
      port: localPort,
      onShutdown: code => { process.exitCode = code; process.exit(code) },
    })
    console.log(`Workspace Agent (${AGENT_VERSION}) · loopback http://${LOCAL_HOST}:${srv.port}`)
    process.once('SIGINT', () => { ctrl.stopCloud(); srv.server.close(); process.exitCode = 0 })
    process.once('SIGTERM', () => { ctrl.stopCloud(); srv.server.close(); process.exitCode = 0 })
    return
  }

  if (command === 'pair' || command === 'start') process.once('exit', lockRunner(dir))
  const identityPath = join(dir, 'identity.json')
  const identity = readState(identityPath)
  if (command === 'pair') {
    const origin = apiOrigin(arg)
    const reader = createInterface({ input: process.stdin, output: process.stdout })
    console.log('Ghép máy với', origin, '· thay thế kết nối Workspace hiện tại.')
    const code = (await reader.question('Nhập mã một lần từ FARO để xác nhận: ')).trim()
    reader.close()
    const { token } = await client(origin)('enroll', { code })
    if (!/^aw_[a-zA-Z0-9-]{72}$/.test(token)) throw new Error('Token không hợp lệ.')
    writeState(identityPath, { origin, token })
    await syncCapabilitiesBestEffort(dir, { origin, token })
    console.log('Đã ghép máy. Dùng bind để đăng ký dự án.')
  } else if (command === 'provider') {
    const sub = arg
    if (sub === 'list') {
      const caps = probeMachineCapabilities(dir)
      const all = loadProviders(dir)
      const rows = caps.providers.map(p => ({ ...p, cmd: all[p.id]?.cmd || '', builtin: Boolean(all[p.id]?.builtin) }))
      console.log(JSON.stringify({ providers: rows }, null, 2))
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
      })
      await syncCapabilitiesBestEffort(dir, identity)
      console.log('Đã đăng ký provider:', entry.id, `(${entry.kind}, write=${entry.supportsWrite})`)
    } else if (sub === 'remove' && folder) {
      const removed = removeProvider(dir, folder)
      await syncCapabilitiesBestEffort(dir, identity)
      console.log(removed ? `Đã xóa provider ${folder}.` : `Không tìm thấy cấu hình tùy chỉnh ${folder}.`)
    } else if (sub === 'test' && folder) {
      const all = loadProviders(dir)
      const p = all[folder]
      if (!p) throw new Error('Không tìm thấy provider: ' + folder)
      const ready = p.kind === 'sim' ? true : probeBinaryReady(p.cmd)
      console.log(JSON.stringify({ id: p.id, kind: p.kind, cmd: p.cmd, ready, supportsWrite: p.supportsWrite !== false }))
      if (!ready) process.exitCode = 1
    } else {
      throw new Error('Cú pháp: provider list | add <slug> --kind <kind> --cmd <bin> [--args <json>] [--read-args <json>] [--write-args <json>] [--timeout <sec>] [--stdin] [--read-only] | remove <slug> | test <slug>')
    }
  } else if (command === 'preset') {
    const sub = arg
    if (sub === 'list') {
      console.log(JSON.stringify({ presets: loadPresets(dir) }, null, 2))
    } else if (sub === 'add' && folder) {
      const entry = registerPreset(dir, {
        id: folder,
        cmd: typeof flags.cmd === 'string' ? flags.cmd : '',
        args: parseJsonStringArray(flags.args, 'args'),
        timeoutSec: flags.timeout !== undefined ? Number(flags.timeout) : 120,
      })
      await syncCapabilitiesBestEffort(dir, identity)
      console.log('Đã đăng ký test preset:', entry.id)
    } else if (sub === 'remove' && folder) {
      const removed = removePreset(dir, folder)
      await syncCapabilitiesBestEffort(dir, identity)
      console.log(removed ? `Đã xóa preset ${folder}.` : `Không tìm thấy preset ${folder}.`)
    } else {
      throw new Error('Cú pháp: preset list | add <slug> --cmd <bin> --args <json> [--timeout <sec>] | remove <slug>')
    }
  } else if (!identity) {
    throw new Error('Chạy node workspace-agent.mjs pair <API origin> trước.')
  } else if (command === 'bind' && arg && folder) {
    const root = realpathSync(folder)
    const info = inspectRepoState(root)
    const presets = typeof flags.presets === 'string'
      ? flags.presets.split(',').map(s => s.trim()).filter(Boolean)
      : ['unit']
    const allowWrite = flags['allow-write'] === true
    const workspaceMode = normalizeWorkspaceMode(typeof flags.mode === 'string' ? flags.mode : 'isolated-clone')
    const revisionId = randomUUID()
    let queuedOffline = false
    try {
      const { id } = await client(identity.origin, identity.token)('bindings', {
        alias: arg, revisionId, dirtyCount: info.dirtyCount, cliReady: true, presets,
        workspaceMode, branch: info.branch || '',
      })
      removeOutboxBind(dir, arg)
      writeState(localPath(dir, 'binding', id), {
        alias: arg, revision: revisionId, root, head: info.commit, presets, allowWrite, workspaceMode,
        branch: info.branch || '', pendingSync: false,
      })
      await syncCapabilitiesBestEffort(dir, identity)
    } catch (err) {
      if (!isTransientCloudError(err)) throw err
      const localId = 'local-' + randomUUID()
      writeState(localPath(dir, 'binding', localId), {
        alias: arg, revision: revisionId, root, head: info.commit, presets, allowWrite, workspaceMode,
        branch: info.branch || '', pendingSync: true,
      })
      enqueueOutboxBind(dir, { localBindingId: localId, alias: arg })
      queuedOffline = true
    }
    console.log(
      queuedOffline ? 'Đã lưu cục bộ (chờ đồng bộ Cloud)' : 'Đã đăng ký',
      arg,
      `[mode=${workspaceMode}]`,
      allowWrite ? '(quyền ghi CLI: BẬT)' : '(quyền ghi CLI: TẮT — dùng --allow-write để bật)',
      info.dirtyCount ? `(cảnh báo: ${info.dirtyCount} file sửa dở bị loại khỏi đầu vào)` : '(checkout sạch)',
    )
  } else if (command === 'start') {
    const ctrl = serve(dir, identity)
    if (localPort > 0) {
      startLocalServer(dir, ctrl, { port: localPort }).then(srv => {
        console.log(`Workspace loopback · http://${LOCAL_HOST}:${srv.port}`)
      }).catch(err => {
        if (allFlags.port !== undefined) console.error('Không mở được loopback port:', err.message)
      })
    }
  } else if (command === 'stop') {
    const { run } = await client(identity.origin, identity.token)('inbox')
    if (!run) return console.log('Không có Run đang hoạt động.')
    openJournal(dir).stop(run.id)
    console.log('Đã đánh dấu dừng. Tiến trình start sẽ xác nhận ở lần đồng bộ tiếp theo.')
  } else if (command === 'inspect' && arg) {
    const rDir = runDir(dir, arg)
    if (folder) {
      const { manifest } = loadCheckpointManifest(dir, arg, folder)
      console.log(JSON.stringify(manifest, null, 2))
    } else {
      const cpRoot = join(rDir, 'checkpoints')
      const exportsDir = join(rDir, 'exports')
      const cps = existsSync(cpRoot) ? readdirSync(cpRoot).filter(n => !n.startsWith('.tmp-')) : []
      const patches = existsSync(exportsDir) ? readdirSync(exportsDir).filter(n => n.endsWith('.patch')) : []
      console.log(JSON.stringify({ runId: arg, checkpoints: cps, patches }, null, 2))
    }
  } else if ((command === 'pin' || command === 'unpin') && arg && folder) {
    const pinned = command === 'pin'
    const mPath = join(checkpointDir(dir, arg, folder), 'manifest.json')
    const manifest = readState(mPath)
    if (!manifest) throw new Error('Không tìm thấy checkpoint.')
    writeState(mPath, { ...manifest, pinned })
    try {
      await client(identity.origin, identity.token)('checkpoints/' + folder + '/state', { pinned })
      console.log(pinned ? 'Đã ghim checkpoint.' : 'Đã bỏ ghim checkpoint.')
    } catch (err) {
      if (!isTransientCloudError(err)) throw err
      enqueueOutboxCheckpointState(dir, folder, { pinned })
      console.log(pinned ? 'Đã ghim cục bộ (chờ đồng bộ Cloud).' : 'Đã bỏ ghim cục bộ (chờ đồng bộ Cloud).')
    }
  } else if (command === 'clean') {
    const days = flags.days !== undefined ? Number(flags.days) || 14 : 14
    const removed = cleanWorkspaceStorage(dir, { retentionDays: days })
    for (const cpId of removed) {
      try {
        await client(identity.origin, identity.token)('checkpoints/' + cpId + '/state', { availability: 'unavailable' })
      } catch (err) {
        if (isTransientCloudError(err)) enqueueOutboxCheckpointState(dir, cpId, { availability: 'unavailable' })
      }
    }
    console.log('Đã dọn', removed.length, 'checkpoint hết hạn.')
  } else {
    throw new Error('Cú pháp: pair <origin> | bind <alias> <repo> [--presets unit] [--allow-write] | provider list|add|remove|test | preset list|add|remove | start | stop | inspect <runId> [cpId] | pin|unpin <runId> <cpId> | clean [--days 14]')
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.code ? 'Workspace Agent: ' + error.code + ' ' + error.message : error.message)
    process.exitCode = 1
  })
}
