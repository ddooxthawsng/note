import test from 'node:test'
import assert from 'node:assert/strict'
import './test-typescript.mjs'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  openJournal, nextEvent, apiOrigin, lockRunner, renameWithRetry,
  inspectRepoState, validateWorkspaceRelPath, createIsolatedClone,
  captureCheckpoint, restoreCheckpointToWorkspace, exportVerifiedPatch,
  reconcileOrphanCheckpoints, cleanWorkspaceStorage,
  registerProvider, registerPreset, loadProviders, loadPresets,
  probeMachineCapabilities, sanitizeCliEnv, snapshotOriginRepo,
  verifyOriginUntouched, parseReviewVerdict, runProviderStep, runTestPreset,
  resolveSpawnCommand, startLocalServer,
  createGitWorktree, removeGitWorktree, listLocalWorktrees,
  buildRolePrompt, readLocalRunArtifacts, tick,
  beginLiveStep, appendLiveChunk, finishLiveStep, readLiveRunStream,
  buildUnifiedDiff, readLocalRunDiff, executeLocalGitAction,
  syncLocalSkillsCache, resolveSkillContent,
  pickLocalDirectory, listCommitTreeEntries,
  flushLocalOutbox, getLocalOfflineQueueStatus, isTransientCloudError,
} from '../tools/workspace-agent/workspace-agent.mjs'
import { simulate, effectiveAccess } from '../tools/workspace-agent/scenario.mjs'

test('workspace: M0 fixtures force approvals, bounded rework and immutable action identity', () => {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/agent-workspace.json', import.meta.url)))
  assert.equal(effectiveAccess(['read','workspace-write']), 'read')
  assert.equal(effectiveAccess(['workspace-write','unknown']), 'none')
  const actions = { edit: 'r1/C0', receive: 'r1/C2/2' }
  const opts = { runId: 'r1', outcomes: ['retry','pass'], actions }
  assert.deepEqual(simulate(fixture, opts), ['C0','A1','C1/1','test','C1/2','test','review','C2/2','A2','patch'])
  assert.equal(simulate(fixture,{...opts,actions:{}}).at(-1), 'waiting_edit')
  assert.equal(simulate(fixture,{...opts,runId:'other'}).at(-1), 'waiting_edit')
  assert.equal(simulate(fixture,{...opts,outcomes:['pass']}).at(-1), 'waiting_export')
  assert.equal(simulate(fixture,{...opts,outcomes:['retry','retry','retry']}).at(-1), 'blocked')
  assert.equal(simulate(fixture,{...opts,stop:true}).at(-1), 'cancelled')
  assert.equal(simulate(fixture,{...opts,expired:true}).at(-1), 'expired')
})

function withHome(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'faro-journal-'))
  try { fn(dir) } finally { rmSync(dir, { recursive: true, force: true }) }
}

test('workspace: lock excludes another runner, recovers stale PID and releases only its own lock', () => withHome(dir => {
  const release = lockRunner(dir)
  assert.throws(() => lockRunner(dir), /đã chạy/)
  release()
  writeFileSync(join(dir,'runner.lock'), '2147483647')
  const second = lockRunner(dir)
  release()
  assert.throws(() => lockRunner(dir), /đã chạy/)
  second()
}))

test('workspace: journal replays identical unacknowledged progress, no paths, text or execution fields', () => withHome(dir => {
  const journal = openJournal(dir)
  const run = { id:'run-1', seq:1, phase:'preflight', goal:'SENSITIVE', cwd:'SENSITIVE', stdout:'SENSITIVE',
    diff:'SENSITIVE', instructions:'SENSITIVE', source:'SENSITIVE', env:{token:'SENSITIVE'} }
  const claimId = journal.claim(run.id)
  const first = journal.pending(run, nextEvent(run))
  assert.deepEqual(first, {seq:2,phase:'planning',claimId})
  assert.deepEqual(openJournal(dir).pending(run, nextEvent(run)), first)
  assert.equal(openJournal(dir).claim(run.id), claimId)
  assert.throws(() => journal.claim('../invalid'))
  assert.throws(() => journal.pending({...run,seq:0}, 'planning'))
  assert.throws(() => journal.ack(run.id, 3))
  assert.equal(journal.pending(run,'failed').phase,'failed')
  assert.deepEqual(journal.pending({...run,stop:1}, 'cancelled'), {seq:2,phase:'cancelled',claimId})
  assert.equal(nextEvent({...run,phase:'succeeded'}), null)
  assert.equal(nextEvent({...run,phase:'unknown'}), null)
  assert.equal(nextEvent({...run,stop:1}), 'cancelled')
  journal.ack(run.id, 2)
  assert.throws(() => journal.pending(run, 'planning'))
  journal.stop(run.id)
  assert.equal(openJournal(dir).pending({...run,seq:2}, 'reviewing').phase, 'cancelled')
  assert.equal(readFileSync(join(dir,'run-run-1.json'),'utf8').includes('SENSITIVE'),false)
}))

test('workspace: Build access does not grant Workspace, invalidations drop unknown payloads', async () => {
  const {resolveUserPermissions} = await import('../src/shared/utils/permissions.ts')
  const {parseRealtimeEvent} = await import('../src/shared/lib/realtimeEventParser.ts')
  assert.equal(resolveUserPermissions({role:'user',permissions:{buildTool:true}}).agentWorkspace,false)
  assert.equal(resolveUserPermissions({role:'user',permissions:{agentWorkspace:true}}).agentWorkspace,true)
  assert.deepEqual(parseRealtimeEvent('{"type":"workspace_changed","stdout":"private"}'),{type:'workspace_changed'})
})

test('workspace: renameWithRetry recovers from transient Windows file locks and fails fast on other errors', () => {
  const transient = ['EPERM', 'EBUSY']
  let attempts = 0
  let renamed = null
  renameWithRetry('src.tmp', 'dst.json', (from, to) => {
    attempts++
    if (attempts <= transient.length) {
      const err = new Error('locked')
      err.code = transient[attempts - 1]
      throw err
    }
    renamed = [from, to]
  })
  assert.equal(attempts, 3)
  assert.deepEqual(renamed, ['src.tmp', 'dst.json'])

  let hardAttempts = 0
  assert.throws(() => renameWithRetry('missing.tmp', 'dst.json', () => {
    hardAttempts++
    const err = new Error('missing')
    err.code = 'ENOENT'
    throw err
  }), { code: 'ENOENT' })
  assert.equal(hardAttempts, 1)
})

test('workspace: restrict connection origins', () => {
  assert.equal(apiOrigin('http://127.0.0.1:8787'), 'http://127.0.0.1:8787')
  for(const bad of ['http://external.invalid','https://user:pass@bad.invalid','https://fake.invalid/path','file:///tmp','https://fake.invalid?token=x']) assert.throws(()=>apiOrigin(bad))
})

test('workspace: M3 isolated Git clone preserves dirty checkout, supports Unicode/CRLF, add/modify/delete, C1#1 restore, verified patch, tamper rejection, and retention', () => withHome(tmp => {
  const repo = join(tmp, 'repo')
  const stateHome = join(tmp, 'state')
  const git = (...args) => execFileSync('git', args, { windowsHide: true, stdio: 'pipe', encoding: 'utf8' })
  mkdirSync(join(repo, 'src'), { recursive: true })
  writeFileSync(join(repo, 'src', 'keep.txt'), 'line1\r\nline2\r\n', 'utf8')
  writeFileSync(join(repo, 'src', 'old.txt'), 'remove me\n', 'utf8')
  writeFileSync(join(repo, 'src', 'việtnam.txt'), 'Xin chào\r\n', 'utf8')
  git('init', repo)
  git('-C', repo, 'config', 'core.autocrlf', 'false')
  git('-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'add', '.')
  git('-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-m', 'init')

  // Dirty original checkout: staged + unstaged + untracked + .env secret
  writeFileSync(join(repo, 'staged.txt'), 'staged content\n')
  git('-C', repo, 'add', 'staged.txt')
  writeFileSync(join(repo, 'src', 'keep.txt'), 'dirty working copy\r\n')
  writeFileSync(join(repo, 'untracked.txt'), 'untracked\n')
  writeFileSync(join(repo, '.env'), 'SECRET_DO_NOT_LEAK=1\n')
  const statusBefore = git('-C', repo, 'status', '--porcelain=v1', '-uall')
  const headBefore = git('-C', repo, 'rev-parse', 'HEAD').trim()

  const info = inspectRepoState(repo)
  assert.equal(info.commit, headBefore)
  assert.equal(info.dirtyCount, 4)

  // Path & secret guards
  for (const bad of ['../escape', '/abs', 'a\\b', 'C:/win', 'CON.txt', '.env', '.env.local', 'src/server.key', 'node_modules/x.js']) {
    assert.throws(() => validateWorkspaceRelPath(bad))
  }

  // Run isolated clone + C0
  const workDir = join(stateHome, 'runs', 'run-m3', 'working')
  createIsolatedClone(repo, info.commit, workDir)
  assert.equal(existsSync(join(workDir, '.env')), false)
  assert.equal(existsSync(join(workDir, 'untracked.txt')), false)
  const c0 = captureCheckpoint(stateHome, { runId: 'run-m3', workingDir: workDir, baseCommit: info.commit }, {
    checkpointId: 'cp-c0', kind: 'C0', label: 'Base', stepId: 'preflight', attempt: 1,
  })
  assert.equal(c0.changedFiles, 0)

  // Attempt 1 (C1#1)
  writeFileSync(join(workDir, 'src', 'keep.txt'), 'line1\r\nattempt1\r\n', 'utf8')
  const c1a = captureCheckpoint(stateHome, { runId: 'run-m3', workingDir: workDir, baseCommit: info.commit }, {
    checkpointId: 'cp-c1-1', kind: 'C1', label: 'Attempt 1', stepId: 'edit', attempt: 1, allowedAreas: ['src'],
  })
  assert.equal(c1a.changedFiles, 1)

  // Out-of-scope file must be blocked
  writeFileSync(join(workDir, 'outside.txt'), 'nope\n')
  assert.throws(() => captureCheckpoint(stateHome, { runId: 'run-m3', workingDir: workDir, baseCommit: info.commit }, {
    checkpointId: 'cp-bad', kind: 'C1', allowedAreas: ['src'],
  }), { code: 'OUT_OF_SCOPE' })
  rmSync(join(workDir, 'outside.txt'))

  // Secret file must be blocked
  writeFileSync(join(workDir, 'src', '.env.secret'), 'nope\n')
  assert.throws(() => captureCheckpoint(stateHome, { runId: 'run-m3', workingDir: workDir, baseCommit: info.commit }, {
    checkpointId: 'cp-sec', kind: 'C1', allowedAreas: ['src'],
  }), { code: 'SECRET_PATH' })
  rmSync(join(workDir, 'src', '.env.secret'))

  // Attempt 2 (C1#2): modify + add + delete + Unicode CRLF
  writeFileSync(join(workDir, 'src', 'keep.txt'), 'line1\r\nattempt2\r\n', 'utf8')
  writeFileSync(join(workDir, 'src', 'added.txt'), 'new file\n', 'utf8')
  writeFileSync(join(workDir, 'src', 'việtnam.txt'), 'Xin chào thế giới\r\n', 'utf8')
  rmSync(join(workDir, 'src', 'old.txt'))
  const c1b = captureCheckpoint(stateHome, { runId: 'run-m3', workingDir: workDir, baseCommit: info.commit }, {
    checkpointId: 'cp-c1-2', kind: 'C1', label: 'Attempt 2', stepId: 'edit', attempt: 2, allowedAreas: ['src'],
  })
  assert.equal(c1b.changedFiles, 4)

  // C2 references C1#2 without duplicating files
  const c2 = captureCheckpoint(stateHome, { runId: 'run-m3', workingDir: workDir, baseCommit: info.commit }, {
    checkpointId: 'cp-c2', kind: 'C2', sourceC1Id: 'cp-c1-2', testEvidence: { passed: 10, total: 10 }, reviewEvidence: { verdict: 'pass' },
  })
  assert.equal(c2.digest, c1b.digest)
  assert.equal(existsSync(join(stateHome, 'runs', 'run-m3', 'checkpoints', 'cp-c2', 'changes')), false)

  // Export verified patch + idempotent re-run
  const p1 = exportVerifiedPatch(stateHome, repo, 'run-m3', 'cp-c2', 'act-export-1')
  assert.equal(p1.superseded, false)
  assert.ok(p1.bytes > 0)
  const p2 = exportVerifiedPatch(stateHome, repo, 'run-m3', 'cp-c2', 'act-export-1')
  assert.equal(p2.patchPath, p1.patchPath)

  // Independently restore C1#1 after C1#2 completed
  const restoreDir = join(tmp, 'restored-c1-1')
  restoreCheckpointToWorkspace(stateHome, repo, 'run-m3', 'cp-c1-1', restoreDir)
  assert.equal(readFileSync(join(restoreDir, 'src', 'keep.txt'), 'utf8'), 'line1\r\nattempt1\r\n')
  assert.equal(existsSync(join(restoreDir, 'src', 'added.txt')), false)
  assert.equal(existsSync(join(restoreDir, 'src', 'old.txt')), true)

  // Orphan .tmp cleanup
  mkdirSync(join(stateHome, 'runs', 'run-m3', 'checkpoints', '.tmp-crash'), { recursive: true })
  assert.equal(reconcileOrphanCheckpoints(stateHome, 'run-m3'), 1)

  // Original checkout MUST remain 100% untouched
  assert.equal(git('-C', repo, 'rev-parse', 'HEAD').trim(), headBefore)
  assert.equal(git('-C', repo, 'status', '--porcelain=v1', '-uall'), statusBefore)
  assert.equal(readFileSync(join(repo, 'src', 'keep.txt'), 'utf8'), 'dirty working copy\r\n')
  assert.equal(readFileSync(join(repo, '.env'), 'utf8'), 'SECRET_DO_NOT_LEAK=1\n')

  // Retention cleanup keeps C1#2 (referenced by C2) while removing old C0/C1#1
  const future = Date.now() + 20 * 24 * 60 * 60 * 1000
  const removed = cleanWorkspaceStorage(stateHome, {
    retentionDays: 14, now: future, protectedCheckpointIds: new Set(['cp-c2']),
  })
  assert.ok(removed.includes('cp-c0'))
  assert.ok(removed.includes('cp-c1-1'))
  assert.equal(removed.includes('cp-c1-2'), false)

  // Tamper C1#2 on disk -> patch export reports superseded
  writeFileSync(join(stateHome, 'runs', 'run-m3', 'checkpoints', 'cp-c1-2', 'changes', 'src', 'added.txt'), 'TAMPERED\n')
  const tampered = exportVerifiedPatch(stateHome, repo, 'run-m3', 'cp-c2', 'act-export-2')
  assert.equal(tampered.superseded, true)
}))

test('workspace: M5 Multi-CLI sanitizeCliEnv, parseReviewVerdict, origin guard, generic-cli provider, and test preset timeout', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'faro-m5-'))
  try {
    const dir = join(tmp, 'state')
    const repo = join(tmp, 'repo')
    const work = join(tmp, 'work')
    mkdirSync(dir, { recursive: true })
    mkdirSync(join(repo, 'src'), { recursive: true })
    mkdirSync(join(work, 'src'), { recursive: true })

    // 1. sanitizeCliEnv strips sensitive vars and forces safe git config
    const clean = sanitizeCliEnv({
      PATH: process.env.PATH,
      FARO_WORKSPACE_HOME: dir,
      NODE_OPTIONS: '--require evil.js',
      LD_PRELOAD: '/tmp/evil.so',
      GIT_SSH_COMMAND: 'evil',
      HTTP_PROXY: 'http://evil',
      AW_TOKEN: 'aw_secret_canary',
      CUSTOM_SECRET: 'nope',
    })
    assert.equal(clean.FARO_WORKSPACE_HOME, undefined)
    assert.equal(clean.NODE_OPTIONS, undefined)
    assert.equal(clean.LD_PRELOAD, undefined)
    assert.equal(clean.GIT_SSH_COMMAND, undefined)
    assert.equal(clean.HTTP_PROXY, undefined)
    assert.equal(clean.AW_TOKEN, undefined)
    assert.equal(clean.CUSTOM_SECRET, undefined)
    assert.equal(clean.GIT_CONFIG_NOSYSTEM, '1')
    assert.equal(clean.GIT_TERMINAL_PROMPT, '0')
    assert.equal(clean.CI, '1')

    // 2. parseReviewVerdict supports strict JSON, envelope, last fenced block, and rejects bad output
    assert.deepEqual(parseReviewVerdict('{"verdict":"pass","summary":"OK"}'), { verdict: 'pass', summary: 'OK' })
    assert.deepEqual(parseReviewVerdict('{"result":"```json\\n{\\"verdict\\":\\"changes_requested\\",\\"summary\\":\\"Fix\\"}\\n```"}'), { verdict: 'changes_requested', summary: 'Fix' })
    assert.deepEqual(parseReviewVerdict('notes\n```json\n{"verdict":"changes_requested"}\n```\nmore\n```json\n{"verdict":"pass","summary":"Final"}\n```'), { verdict: 'pass', summary: 'Final' })
    assert.throws(() => parseReviewVerdict('looks good to me!'), { code: 'SCHEMA_ERROR' })
    assert.throws(() => parseReviewVerdict('{"verdict":"maybe"}'), { code: 'SCHEMA_ERROR' })

    // 3. registerProvider / registerPreset / probeMachineCapabilities
    const script = join(tmp, 'mock-cli.mjs')
    writeFileSync(script, [
      "import { writeFileSync, readFileSync, mkdirSync } from 'node:fs'",
      "import { join, dirname } from 'node:path'",
      "const [mode, role, promptFile, outFile, model] = process.argv.slice(2)",
      "if (process.env.FARO_WORKSPACE_HOME || process.env.AW_TOKEN) { console.error('ENV_LEAK'); process.exit(9) }",
      "if (mode === 'write') {",
      "  const target = join(process.cwd(), 'src', 'generated.txt')",
      "  mkdirSync(dirname(target), { recursive: true })",
      "  writeFileSync(target, 'cli=' + model + '\\n')",
      "  writeFileSync(outFile, JSON.stringify({ ok: true, promptBytes: readFileSync(promptFile).length }))",
      "} else if (role === 'reviewer') {",
      "  writeFileSync(outFile, JSON.stringify({ verdict: 'pass', summary: 'clean' }))",
      "} else {",
      "  writeFileSync(outFile, JSON.stringify({ plan: 'ready' }))",
      "}",
    ].join('\n'), 'utf8')
    registerProvider(dir, {
      id: 'custom-node',
      kind: 'generic-cli',
      cmd: process.execPath,
      args: [script, '{{mode}}', '{{role}}', '{{promptFile}}', '{{outputFile}}', '{{model}}'],
      timeoutSec: 15,
      supportsWrite: true,
    })
    registerPreset(dir, {
      id: 'node-check',
      cmd: process.execPath,
      args: ['-e', "const fs=require('node:fs');process.exit(fs.existsSync('src/generated.txt')?0:1)"],
      timeoutSec: 10,
    })
    const caps = probeMachineCapabilities(dir)
    assert.ok(caps.providers.some(p => p.id === 'custom-node' && p.ready && p.supportsWrite))
    assert.ok(caps.presets.includes('node-check'))

    // 4. Execute generic-cli for write + read/review
    const provider = loadProviders(dir)['custom-node']
    const rDir = join(dir, 'runs', 'r-m5')
    const writeRes = await runProviderStep({
      runDir: rDir, provider, workingDir: work, mode: 'write', role: 'developer',
      stepId: 'edit', attempt: 1, model: 'test-model', promptText: 'Update generated.txt',
    })
    assert.equal(writeRes.code, 0)
    assert.equal(readFileSync(join(work, 'src', 'generated.txt'), 'utf8'), 'cli=test-model\n')
    const revRes = await runProviderStep({
      runDir: rDir, provider, workingDir: work, mode: 'read', role: 'reviewer',
      stepId: 'review', attempt: 1, model: 'test-model', promptText: 'Review changes',
    })
    assert.equal(parseReviewVerdict(revRes.raw).verdict, 'pass')

    // 5. Real test preset pass + fail + timeout kill
    const presetPass = await runTestPreset({ preset: loadPresets(dir)['node-check'], workingDir: work })
    assert.equal(presetPass.ok, true)
    const presetFail = await runTestPreset({
      preset: { id: 'fail', cmd: process.execPath, args: ['-e', 'process.exit(1)'], timeoutSec: 10 },
      workingDir: work,
    })
    assert.equal(presetFail.ok, false)
    await assert.rejects(() => runTestPreset({
      preset: { id: 'slow', cmd: process.execPath, args: ['-e', 'setTimeout(()=>{}, 10000)'], timeoutSec: 0.2 },
      workingDir: work,
    }), { code: 'TIMEOUT' })

    // 6. snapshotOriginRepo / verifyOriginUntouched detects mutation
    const git = (...args) => execFileSync('git', args, { windowsHide: true, stdio: 'pipe', encoding: 'utf8' })
    writeFileSync(join(repo, 'src', 'a.txt'), 'ok\n')
    git('init', repo)
    git('-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'add', '.')
    git('-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-m', 'init')
    const snap = snapshotOriginRepo(repo)
    verifyOriginUntouched(repo, snap)
    writeFileSync(join(repo, 'src', 'a.txt'), 'mutated\n')
    assert.throws(() => verifyOriginUntouched(repo, snap), { code: 'ORIGIN_MUTATED' })
  } finally {
    rmSync(tmp, { recursive: true, force: true, maxRetries: 5 })
  }
})

test('workspace: M5.1 resolveSpawnCommand unwraps Windows npm .cmd shims, .mjs, and .ps1 without shell', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'faro-shim-'))
  try {
    const pkgDir = join(tmp, 'node_modules', 'demo-cli')
    mkdirSync(pkgDir, { recursive: true })
    const entryJs = join(pkgDir, 'bin.js')
    writeFileSync(entryJs, 'console.log("ok")\n')
    const cmdShim = join(tmp, 'demo-cli.cmd')
    writeFileSync(cmdShim, '@ECHO off\r\n"%_prog%" "%dp0%\\node_modules\\demo-cli\\bin.js" %*\r\n')
    const rCmd = resolveSpawnCommand('demo-cli', ['--help'], { platform: 'win32', resolvedPath: cmdShim })
    assert.equal(rCmd.cmd, process.execPath)
    assert.deepEqual(rCmd.args, [entryJs, '--help'])

    const mjsFile = join(tmp, 'tool.mjs')
    writeFileSync(mjsFile, '')
    const rMjs = resolveSpawnCommand('tool', ['-v'], { platform: 'win32', resolvedPath: mjsFile })
    assert.equal(rMjs.cmd, process.execPath)
    assert.deepEqual(rMjs.args, [mjsFile, '-v'])

    const ps1File = join(tmp, 'tool.ps1')
    writeFileSync(ps1File, '')
    const rPs1 = resolveSpawnCommand('tool', ['-x'], { platform: 'win32', resolvedPath: ps1File })
    assert.equal(rPs1.cmd, 'powershell.exe')
    assert.deepEqual(rPs1.args, ['-NoProfile', '-NonInteractive', '-File', ps1File, '-x'])
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('workspace: M5.1 loopback server enforces Origin/Header/Token guards and supports UI RPCs', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'faro-loopback-'))
  const stateDir = join(tmp, 'state')
  const reposRoot = join(tmp, 'repos')
  const sampleRepo = join(reposRoot, 'my-git-app')
  mkdirSync(stateDir, { recursive: true })
  mkdirSync(join(sampleRepo, '.git'), { recursive: true })
  mkdirSync(join(reposRoot, 'plain-dir'), { recursive: true })

  const started = await startLocalServer(stateDir, null, { port: 0 })
  const base = `http://127.0.0.1:${started.port}`
  const tok = started.localToken
  try {
    assert.equal((await fetch(base + '/local/ping')).status, 403)
    assert.equal((await fetch(base + '/local/ping', {
      headers: { Origin: 'https://evil.example', 'X-Faro-Workspace-Local': '1' },
    })).status, 403)
    const pingRes = await fetch(base + '/local/ping', {
      headers: { Origin: 'http://localhost:5173', 'X-Faro-Workspace-Local': '1' },
    })
    assert.equal(pingRes.status, 200)
    assert.equal((await pingRes.json()).service, 'faro-workspace-agent')
    assert.equal((await fetch(base + '/local/status', {
      headers: { 'X-Faro-Workspace-Local': '1' },
    })).status, 401)

    const authHeaders = {
      Authorization: 'Bearer ' + tok,
      'Content-Type': 'application/json',
      'X-Faro-Workspace-Local': '1',
    }
    const addProv = await fetch(base + '/local/providers', {
      method: 'POST', headers: authHeaders,
      body: JSON.stringify({ id: 'ui-node-cli', kind: 'generic-cli', cmd: process.execPath, args: ['--version'], supportsWrite: true }),
    })
    assert.equal(addProv.status, 200)
    assert.ok((await addProv.json()).providers.some(p => p.id === 'ui-node-cli' && p.ready))

    const testProv = await fetch(base + '/local/providers/test', {
      method: 'POST', headers: authHeaders, body: JSON.stringify({ id: 'ui-node-cli' }),
    })
    const testJson = await testProv.json()
    assert.equal(testJson.ready, true)
    assert.match(testJson.versionOutput, /^v\d+\./)

    const rmProv = await fetch(base + '/local/providers/remove', {
      method: 'POST', headers: authHeaders, body: JSON.stringify({ id: 'ui-node-cli' }),
    })
    assert.equal((await rmProv.json()).providers.some(p => p.id === 'ui-node-cli'), false)

    const addPreset = await fetch(base + '/local/presets', {
      method: 'POST', headers: authHeaders,
      body: JSON.stringify({ id: 'ui-test', cmd: process.execPath, args: ['--test'], timeoutSec: 60 }),
    })
    assert.ok((await addPreset.json()).presets.some(p => p.id === 'ui-test'))
    const rmPreset = await fetch(base + '/local/presets/remove', {
      method: 'POST', headers: authHeaders, body: JSON.stringify({ id: 'ui-test' }),
    })
    assert.equal((await rmPreset.json()).presets.some(p => p.id === 'ui-test'), false)

    const browse = await fetch(base + '/local/fs/browse', {
      method: 'POST', headers: authHeaders, body: JSON.stringify({ path: reposRoot }),
    })
    const browseJson = await browse.json()
    assert.equal(browseJson.entries[0].name, 'my-git-app')
    assert.equal(browseJson.entries[0].isGitRepo, true)
    assert.equal(browseJson.entries[0].isSubmodule, false)
    assert.equal(browseJson.entries[0].hasSubmodules, false)
    assert.equal(browseJson.currentIsGitRepo, false)
    assert.equal(browseJson.entries[1].isGitRepo, false)

    // /local/fs/pick enforces Bearer token
    assert.equal((await fetch(base + '/local/fs/pick', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Faro-Workspace-Local': '1' },
      body: JSON.stringify({ initialPath: reposRoot }),
    })).status, 401)
  } finally {
    await new Promise(r => started.server.close(r))
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('workspace: M6.1 pickLocalDirectory handles cancel, valid repo/submodule/subfolder flags', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'faro-pick-'))
  try {
    const repo = join(tmp, 'super')
    const subDir = join(repo, 'src', 'nested')
    const git = (...args) => execFileSync('git', args, { windowsHide: true, stdio: 'pipe', encoding: 'utf8' })
    mkdirSync(subDir, { recursive: true })
    writeFileSync(join(subDir, 'a.txt'), 'ok\n', 'utf8')
    git('init', repo)
    git('-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'add', '.')
    git('-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-m', 'init')

    const cancelled = await pickLocalDirectory(repo, { runner: async () => '' })
    assert.deepEqual(cancelled, { cancelled: true, path: '' })

    const pickedRepo = await pickLocalDirectory(repo, { runner: async () => repo })
    assert.equal(pickedRepo.cancelled, false)
    assert.equal(pickedRepo.isGitRepo, true)
    assert.equal(pickedRepo.isSubmodule, false)
    assert.equal(pickedRepo.gitTopLevel, null)

    const pickedNested = await pickLocalDirectory(subDir, { runner: async () => subDir })
    assert.equal(pickedNested.cancelled, false)
    assert.equal(pickedNested.isGitRepo, false)
    assert.ok(pickedNested.gitTopLevel && pickedNested.gitTopLevel.toLowerCase() === repo.toLowerCase())
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('workspace: M6.1 Git submodules work offline for both superproject and direct submodule binding', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'faro-m61-sub-'))
  const stateDir = join(tmp, 'state')
  const subOrigin = join(tmp, 'sub-origin')
  const sup = join(tmp, 'super')
  const git = (...args) => execFileSync('git', args, { windowsHide: true, stdio: 'pipe', encoding: 'utf8' })
  try {
    mkdirSync(stateDir, { recursive: true })
    mkdirSync(subOrigin, { recursive: true })
    writeFileSync(join(subOrigin, 'lib.js'), 'export const v = 1\n', 'utf8')
    git('init', subOrigin)
    git('-C', subOrigin, 'config', 'core.autocrlf', 'false')
    git('-C', subOrigin, 'config', 'user.name', 'Test User')
    git('-C', subOrigin, 'config', 'user.email', 'test@example.invalid')
    git('-C', subOrigin, 'add', '.')
    git('-C', subOrigin, 'commit', '-m', 'sub init')

    mkdirSync(join(sup, 'src'), { recursive: true })
    writeFileSync(join(sup, 'src', 'app.js'), 'export const app = 1\n', 'utf8')
    git('init', sup)
    git('-C', sup, 'config', 'core.autocrlf', 'false')
    git('-C', sup, 'config', 'user.name', 'Test User')
    git('-C', sup, 'config', 'user.email', 'test@example.invalid')
    git('-C', sup, '-c', 'protocol.file.allow=always', 'submodule', 'add', subOrigin, 'libs/sub')
    git('-C', sup, 'add', '.')
    git('-C', sup, 'commit', '-m', 'super init')

    // Delete original submodule remote completely to prove 100% offline hydration!
    rmSync(subOrigin, { recursive: true, force: true })

    // A) Superproject inspection & listCommitTreeEntries
    const supInfo = inspectRepoState(sup)
    assert.equal(supInfo.isSubmodule, false)
    assert.equal(supInfo.hasSubmodules, true)
    assert.equal(supInfo.submoduleCount, 1)
    const tree = listCommitTreeEntries(sup, supInfo.commit)
    assert.equal(tree.submodules.has('libs/sub'), true)
    assert.equal(tree.files.has('libs/sub'), false)
    assert.equal(tree.files.has('src/app.js'), true)

    // Loopback /local/fs/browse reports submodule flags and gitTopLevel
    const started = await startLocalServer(stateDir, null, { port: 0 })
    const headers = { Authorization: 'Bearer ' + started.localToken, 'Content-Type': 'application/json', 'X-Faro-Workspace-Local': '1' }
    try {
      const topBrowse = await (await fetch(`http://127.0.0.1:${started.port}/local/fs/browse`, {
        method: 'POST', headers, body: JSON.stringify({ path: tmp }),
      })).json()
      const supEntry = topBrowse.entries.find(e => e.name === 'super')
      assert.equal(supEntry.isGitRepo, true)
      assert.equal(supEntry.hasSubmodules, true)

      const libsBrowse = await (await fetch(`http://127.0.0.1:${started.port}/local/fs/browse`, {
        method: 'POST', headers, body: JSON.stringify({ path: join(sup, 'libs') }),
      })).json()
      assert.equal(libsBrowse.currentIsGitRepo, false)
      assert.ok(libsBrowse.gitTopLevel && libsBrowse.gitTopLevel.toLowerCase() === sup.toLowerCase())
      const subEntry = libsBrowse.entries.find(e => e.name === 'sub')
      assert.equal(subEntry.isGitRepo, true)
      assert.equal(subEntry.isSubmodule, true)
    } finally {
      await new Promise(r => started.server.close(r))
    }

    // Isolated clone hydrates submodule offline, supports C0/C1/C2/patch export
    const isoDir = join(stateDir, 'runs', 'run-sup-iso', 'working')
    createIsolatedClone(sup, supInfo.commit, isoDir)
    assert.equal(readFileSync(join(isoDir, 'libs', 'sub', 'lib.js'), 'utf8'), 'export const v = 1\n')
    const c0 = captureCheckpoint(stateDir, { runId: 'run-sup-iso', workingDir: isoDir, baseCommit: supInfo.commit }, {
      checkpointId: 'cp-s0', kind: 'C0',
    })
    assert.equal(c0.changedFiles, 0)

    writeFileSync(join(isoDir, 'src', 'app.js'), 'export const app = 2\n', 'utf8')
    const c1 = captureCheckpoint(stateDir, { runId: 'run-sup-iso', workingDir: isoDir, baseCommit: supInfo.commit }, {
      checkpointId: 'cp-s1', kind: 'C1', allowedAreas: ['src'],
    })
    assert.equal(c1.changedFiles, 1)
    const c2 = captureCheckpoint(stateDir, { runId: 'run-sup-iso', workingDir: isoDir, baseCommit: supInfo.commit }, {
      checkpointId: 'cp-s2', kind: 'C2', sourceC1Id: 'cp-s1', allowedAreas: ['src'],
      testEvidence: { passed: 1, total: 1 }, reviewEvidence: { verdict: 'pass' },
    })
    const exported = exportVerifiedPatch(stateDir, sup, 'run-sup-iso', c2.id, 'act-sup-1')
    assert.equal(exported.superseded, false)
    assert.ok(exported.bytes > 0)

    // Mutating inside submodule in isolated-clone MUST throw SUBMODULE_MODIFIED
    writeFileSync(join(isoDir, 'libs', 'sub', 'lib.js'), 'export const v = 999\n', 'utf8')
    assert.throws(() => captureCheckpoint(stateDir, { runId: 'run-sup-iso', workingDir: isoDir, baseCommit: supInfo.commit }, {
      checkpointId: 'cp-sub-bad', kind: 'C1', allowedAreas: ['src', 'libs'],
    }), { code: 'SUBMODULE_MODIFIED' })

    // Worktree hydrates submodule offline, squash merges & removes cleanly with --force --force
    const wtDir = join(stateDir, 'runs', 'run-sup-wt', 'worktree')
    const wt = createGitWorktree(sup, supInfo.commit, wtDir, 'faro/sup-wt')
    assert.equal(readFileSync(join(wt.workDir, 'libs', 'sub', 'lib.js'), 'utf8'), 'export const v = 1\n')
    writeFileSync(join(wt.workDir, 'src', 'app.js'), 'export const app = 3\n', 'utf8')
    const wtC1 = captureCheckpoint(stateDir, { runId: 'run-sup-wt', workingDir: wt.workDir, baseCommit: supInfo.commit }, {
      checkpointId: 'cp-swt-1', kind: 'C1', allowedAreas: ['src'],
    })
    mkdirSync(join(stateDir, 'runs', 'run-sup-wt'), { recursive: true })
    writeFileSync(join(stateDir, 'runs', 'run-sup-wt', 'worktree-meta.json'), JSON.stringify({
      runId: 'run-sup-wt', alias: 'Super', root: sup, workDir: wt.workDir, branch: wt.branch, createdAt: Date.now(),
    }))
    writeFileSync(join(stateDir, 'run-run-sup-wt.json'), JSON.stringify({
      claimId: 'cs1', seq: 4, pending: null,
      v2: { c1Id: wtC1.id, baseCommit: supInfo.commit, root: sup, workspaceMode: 'worktree', c0Paths: [] },
    }))
    const mergeRes = executeLocalGitAction(stateDir, {
      runId: 'run-sup-wt', action: 'merge-worktree', strategy: 'squash', cleanupWorktree: true, message: 'feat: sup wt',
    })
    assert.equal(mergeRes.ok, true)
    assert.equal(existsSync(wt.workDir), false)
    assert.equal(readFileSync(join(sup, 'src', 'app.js'), 'utf8'), 'export const app = 3\n')

    // Reset superproject src/app.js for direct-mode dirty-submodule check
    git('-C', sup, 'checkout', 'HEAD', '--', 'src/app.js')
    const subCheckout = join(sup, 'libs', 'sub')
    writeFileSync(join(subCheckout, 'lib.js'), 'export const v = 42\n', 'utf8')
    const directC0 = captureCheckpoint(stateDir, { runId: 'run-sup-dir', workingDir: sup, baseCommit: supInfo.commit }, {
      checkpointId: 'cp-sd0', kind: 'C0', directMode: true, preExistingPaths: ['libs/sub'],
    })
    assert.equal(directC0.changedFiles, 0) // pre-existing dirty submodule safely ignored!
    writeFileSync(join(sup, 'src', 'app.js'), 'export const app = 4\n', 'utf8')
    const directC1 = captureCheckpoint(stateDir, { runId: 'run-sup-dir', workingDir: sup, baseCommit: supInfo.commit }, {
      checkpointId: 'cp-sd1', kind: 'C1', allowedAreas: ['src'], directMode: true, preExistingPaths: ['libs/sub'],
    })
    assert.equal(directC1.changedFiles, 1)

    // B) Direct binding of the submodule directory itself (where .git is a gitfile)
    const subInfo = inspectRepoState(subCheckout)
    assert.equal(subInfo.isSubmodule, true)
    assert.equal(subInfo.dirtyCount, 1)
    const subIso = join(stateDir, 'runs', 'run-sub-iso', 'working')
    createIsolatedClone(subCheckout, subInfo.commit, subIso)
    assert.equal(readFileSync(join(subIso, 'lib.js'), 'utf8'), 'export const v = 1\n')
    const subWt = createGitWorktree(subCheckout, subInfo.commit, join(stateDir, 'runs', 'run-sub-wt', 'worktree'), 'faro/sub-wt')
    assert.equal(readFileSync(join(subWt.workDir, 'lib.js'), 'utf8'), 'export const v = 1\n')
    removeGitWorktree(subCheckout, subWt.workDir, subWt.branch, { deleteBranch: true })

    // Direct mode rollback-c0 + commit-scoped inside submodule
    git('-C', subCheckout, 'config', 'core.autocrlf', 'false')
    git('-C', subCheckout, 'checkout', 'HEAD', '--', 'lib.js')
    const sC0 = captureCheckpoint(stateDir, { runId: 'run-sub-dir', workingDir: subCheckout, baseCommit: subInfo.commit }, {
      checkpointId: 'cp-sub-d0', kind: 'C0', directMode: true, preExistingPaths: [],
    })
    writeFileSync(join(subCheckout, 'lib.js'), 'export const v = 9\n', 'utf8')
    const sC1 = captureCheckpoint(stateDir, { runId: 'run-sub-dir', workingDir: subCheckout, baseCommit: subInfo.commit }, {
      checkpointId: 'cp-sub-d1', kind: 'C1', allowedAreas: [], directMode: true, preExistingPaths: [],
    })
    writeFileSync(join(stateDir, 'run-run-sub-dir.json'), JSON.stringify({
      claimId: 'csub1', seq: 4, pending: null,
      v2: { c0Id: sC0.id, c1Id: sC1.id, baseCommit: subInfo.commit, root: subCheckout, workspaceMode: 'direct', c0Paths: [] },
    }))
    assert.equal(executeLocalGitAction(stateDir, { runId: 'run-sub-dir', action: 'rollback-c0' }).ok, true)
    assert.equal(readFileSync(join(subCheckout, 'lib.js'), 'utf8'), 'export const v = 1\n')
    writeFileSync(join(subCheckout, 'lib.js'), 'export const v = 10\n', 'utf8')
    assert.equal(executeLocalGitAction(stateDir, { runId: 'run-sub-dir', action: 'commit-scoped', message: 'feat: sub edit' }).ok, true)
    assert.equal(readFileSync(join(subCheckout, 'lib.js'), 'utf8'), 'export const v = 10\n')
  } finally {
    rmSync(tmp, { recursive: true, force: true, maxRetries: 5 })
  }
})

test('workspace: GitHub agent team catalog presets satisfy FARO invariants', async () => {
  const { GITHUB_AGENT_TEAM_CATALOG, buildCustomGithubTeamPreset } = await import('../src/tools/agent-workspace/githubAgentTeams.ts')
  const slugRe = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
  assert.ok(GITHUB_AGENT_TEAM_CATALOG.length >= 6)

  const checkPreset = (preset) => {
    assert.match(preset.teamId, slugRe)
    assert.ok(preset.sourceUrl.startsWith('https://github.com/'))
    assert.equal(preset.roles.length, 3)
    const [planner, dev, reviewer] = preset.roles
    assert.equal(planner.role, 'planner')
    assert.equal(planner.maxAccess, 'read')
    assert.equal(dev.role, 'developer')
    assert.equal(dev.maxAccess, 'workspace-write')
    assert.equal(reviewer.role, 'reviewer')
    assert.equal(reviewer.maxAccess, 'read')
    assert.notEqual(reviewer.agentId, dev.agentId)
    for (const role of preset.roles) {
      assert.match(role.agentId, slugRe)
      assert.ok(role.skills.length <= 8)
    }
  }

  for (const preset of GITHUB_AGENT_TEAM_CATALOG) checkPreset(preset)
  const custom = buildCustomGithubTeamPreset({
    id: 1,
    full_name: 'acme/Super_Agent_Team.2027',
    html_url: 'https://github.com/acme/Super_Agent_Team.2027',
    description: 'Custom squad',
    stargazers_count: 100,
    language: 'Java',
  })
  checkPreset(custom)
  assert.ok(custom.roles[1].skills.includes('java-springboot'))
})

test('workspace: M5.2 direct mode safely skips .env and worktree isolates dirty origin repo', () => withHome(tmp => {
  const repo = join(tmp, 'repo')
  const stateHome = join(tmp, 'state')
  const git = (...args) => execFileSync('git', args, { windowsHide: true, stdio: 'pipe', encoding: 'utf8' })
  mkdirSync(join(repo, 'src'), { recursive: true })
  writeFileSync(join(repo, 'src', 'app.txt'), 'v1\n', 'utf8')
  git('init', repo)
  git('-C', repo, 'config', 'core.autocrlf', 'false')
  git('-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'add', '.')
  git('-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-m', 'init')

  // Direct mode: repo contains .env and a pre-existing dirty file outside src
  writeFileSync(join(repo, '.env'), 'SECRET=1\n', 'utf8')
  writeFileSync(join(repo, 'notes.txt'), 'pre-existing dirty\n', 'utf8')
  const info = inspectRepoState(repo)
  assert.ok(typeof info.branch === 'string' && info.branch.length > 0)

  const c0 = captureCheckpoint(stateHome, { runId: 'run-direct', workingDir: repo, baseCommit: info.commit }, {
    checkpointId: 'cp-d0', kind: 'C0', directMode: true, preExistingPaths: ['notes.txt'],
  })
  assert.equal(c0.changedFiles, 1) // notes.txt only; .env is safely skipped!

  writeFileSync(join(repo, 'src', 'app.txt'), 'v2\n', 'utf8')
  const c1 = captureCheckpoint(stateHome, { runId: 'run-direct', workingDir: repo, baseCommit: info.commit }, {
    checkpointId: 'cp-d1', kind: 'C1', allowedAreas: ['src'], directMode: true, preExistingPaths: ['notes.txt'],
  })
  assert.equal(c1.changedFiles, 2)
  const c2 = captureCheckpoint(stateHome, { runId: 'run-direct', workingDir: repo, baseCommit: info.commit }, {
    checkpointId: 'cp-d2', kind: 'C2', sourceC1Id: 'cp-d1', allowedAreas: ['src'], directMode: true, preExistingPaths: ['notes.txt'],
    testEvidence: { passed: 1, total: 1 }, reviewEvidence: { verdict: 'pass' },
  })
  assert.equal(c2.digest, c1.digest)

  // Worktree mode: separate directory & branch leaves origin working copy untouched
  const wtDest = join(stateHome, 'runs', 'run-wt', 'worktree')
  const wt = createGitWorktree(repo, info.commit, wtDest, 'faro/run-wt')
  assert.ok(wt.branch.startsWith('faro/'))
  assert.equal(readFileSync(join(wt.workDir, 'src', 'app.txt'), 'utf8'), 'v1\n')
  writeFileSync(join(wt.workDir, 'src', 'app.txt'), 'wt-change\n', 'utf8')
  assert.equal(readFileSync(join(repo, 'src', 'app.txt'), 'utf8'), 'v2\n')
  assert.equal(readFileSync(join(repo, 'notes.txt'), 'utf8'), 'pre-existing dirty\n')
  writeFileSync(join(stateHome, 'runs', 'run-wt', 'worktree-meta.json'), JSON.stringify({
    runId: 'run-wt', alias: 'Demo', root: repo, workDir: wt.workDir, branch: wt.branch, createdAt: Date.now(),
  }))
  assert.equal(listLocalWorktrees(stateHome).length, 1)
  removeGitWorktree(repo, wt.workDir, wt.branch, { deleteBranch: true })
  assert.equal(existsSync(wt.workDir), false)
}))

// The D1 migration, indexes and phase constraints run against Miniflare in workspace-smoke.mjs.

test('workspace: M5.3 buildRolePrompt passes goal, role instructions, skills, step instruction, plan, rework diagnostics, and reviewer git diff', () => withHome(tmp => {
  const repo = join(tmp, 'repo')
  const rDir = join(tmp, 'run-prompt')
  const git = (...args) => execFileSync('git', args, { windowsHide: true, stdio: 'pipe', encoding: 'utf8' })
  mkdirSync(join(repo, 'src'), { recursive: true })
  mkdirSync(join(rDir, 'artifacts'), { recursive: true })
  writeFileSync(join(repo, 'src', 'app.js'), 'export const a = 1\n', 'utf8')
  git('init', repo)
  git('-C', repo, 'config', 'core.autocrlf', 'false')
  git('-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'add', '.')
  git('-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-m', 'init')
  const baseCommit = git('-C', repo, 'rev-parse', 'HEAD').trim()
  writeFileSync(join(repo, 'src', 'app.js'), 'export const a = 2\n', 'utf8')
  writeFileSync(join(rDir, 'artifacts', 'plan-1.json'), JSON.stringify({ result: 'Sửa src/app.js để a = 2' }), 'utf8')
  writeFileSync(join(rDir, 'artifacts', 'test-1.json'), JSON.stringify({ ok: false, passed: 0, total: 1, code: 1, stderr: 'AssertionError: expected 2' }), 'utf8')

  const manifest = {
    workflowId: 'bugfix',
    workflowVersion: 1,
    description: 'Root-cause bugfix flow',
    workspaceMode: 'worktree',
    roles: [
      { role: 'planner', agentId: 'analyst', agentVersion: 1, effectiveAccess: 'read', promptSummary: 'Phân tích nguyên nhân gốc', skills: ['karpathy-guidelines'], allowedAreas: [] },
      { role: 'developer', agentId: 'dev', agentVersion: 1, effectiveAccess: 'workspace-write', promptSummary: 'Vá lỗi tối thiểu', skills: ['java-springboot'], allowedAreas: ['src'] },
      { role: 'reviewer', agentId: 'rev', agentVersion: 1, effectiveAccess: 'read', promptSummary: 'Kiểm tra bảo mật độc lập', skills: ['security-review'], allowedAreas: [] },
    ],
  }
  const run = { goal: 'Fix bug tính tổng sai' }
  const state = {
    attempt: 2,
    baseCommit,
    worktreeBranch: 'faro/run-1',
    c1Id: 'cp-c1',
    lastPlanFile: 'plan-1.json',
    lastTestOutputFile: 'test-1.json',
    lastTestFailure: 'exit=1 AssertionError: expected 2',
    lastReviewFeedback: 'Cần thêm regression test',
    ownerFeedback: 'need_more_tests: Kiểm tra biên âm',
  }

  const devPrompt = buildRolePrompt({
    roleMeta: manifest.roles[1],
    step: { id: 'fix', role: 'developer', out: 'candidate', instruction: 'Sửa tối thiểu kèm test' },
    run, state, manifest, workingDir: repo, runDir: rDir,
  })
  assert.match(devPrompt, /Fix bug tính tổng sai/)
  assert.match(devPrompt, /Vá lỗi tối thiểu/)
  assert.match(devPrompt, /java-springboot/)
  assert.match(devPrompt, /Sửa tối thiểu kèm test/)
  assert.match(devPrompt, /Sửa src\/app\.js để a = 2/)
  assert.match(devPrompt, /AssertionError: expected 2/)
  assert.match(devPrompt, /Cần thêm regression test/)
  assert.match(devPrompt, /need_more_tests/)

  const revPrompt = buildRolePrompt({
    roleMeta: manifest.roles[2],
    step: { id: 'review', role: 'reviewer', out: 'verdict', instruction: 'Review độc lập' },
    run, state, manifest, workingDir: repo, runDir: rDir,
  })
  assert.match(revPrompt, /Kiểm tra bảo mật độc lập/)
  assert.match(revPrompt, /export const a = 2/)
  assert.match(revPrompt, /AssertionError: expected 2/)
  assert.match(revPrompt, /"verdict":"pass"\|"changes_requested"/)
}))

test('workspace: M5.3 read-only verdict workflow succeeds without C1/C2 crash, A2 request_changes jumps to dev, budget blocks, and real CLI rejects missing unit preset', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'faro-m53-tick-'))
  try {
    const dir = join(tmp, 'state')
    const repo = join(tmp, 'repo')
    mkdirSync(dir, { recursive: true })
    mkdirSync(join(repo, 'src'), { recursive: true })
    writeFileSync(join(repo, 'src', 'x.txt'), 'ok\n')
    const git = (...args) => execFileSync('git', args, { windowsHide: true, stdio: 'pipe', encoding: 'utf8' })
    git('init', repo)
    git('-C', repo, 'config', 'core.autocrlf', 'false')
    git('-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'add', '.')
    git('-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-m', 'init')
    const headCommit = git('-C', repo, 'rev-parse', 'HEAD').trim()

    const makeMockApi = (initialRun) => {
      let current = structuredClone(initialRun)
      const events = []
      const api = async (path, body) => {
        if (path === 'inbox') return { run: structuredClone(current) }
        if (path.endsWith('/events')) {
          events.push(body)
          current.seq = body.seq
          current.phase = body.phase
          return { seq: body.seq, phase: body.phase }
        }
        if (path.endsWith('/approvals')) {
          current.activeApproval = { id: 'ap-1', actionId: body.actionId, status: 'pending' }
          current.seq = body.seq
          current.phase = 'waiting_approval'
          return { id: 'ap-1', status: 'pending', seq: body.seq }
        }
        if (path.endsWith('/claim')) {
          current.phase = 'preflight'
          current.seq = 1
          return { phase: 'preflight', seq: 1 }
        }
        return { ok: true }
      }
      return { api, events, getRun: () => current, setApproval: (ap) => { current.activeApproval = ap } }
    }

    // 1. Read-only verdict workflow completes without C1/C2 crash
    writeFileSync(join(dir, 'binding-b1.json'), JSON.stringify({ alias: 'Demo', root: repo, head: headCommit, presets: ['unit'], allowWrite: false }))
    const auditMock = makeMockApi({
      id: 'run-audit-1', schemaVersion: 1, bindingId: 'b1', revisionId: 'rev-1',
      workflow: 'code-review-audit:v1', phase: 'preflight', seq: 1, stop: 0, goal: 'Audit code',
      spec: {
        stepId: 'preflight', attempt: 1, maxReworks: 0,
        manifest: {
          teamId: 'analysis-only', teamVersion: 1, workflowId: 'code-review-audit', workflowVersion: 1,
          maxReworks: 0, maxActiveMinutes: 20, workspaceMode: 'isolated-clone', testPresets: [], hasWriteStep: false,
          roles: [{ role: 'planner', agentId: 'analyst', agentVersion: 1, cli: 'sim', effectiveAccess: 'read', promptSummary: '', skills: [], allowedAreas: [] }],
          steps: [{ id: 'review', kind: 'agent', role: 'planner', out: 'verdict' }],
        },
      },
    })
    const phases = []
    for (let i = 0; i < 6; i++) {
      const ph = await tick(dir, auditMock.api, { review: () => ({ verdict: 'changes_requested', summary: 'Thiếu validate input' }) })
      phases.push(ph)
      if (ph === 'succeeded' || ph === 'blocked') break
    }
    assert.equal(phases.at(-1), 'succeeded')
    assert.ok(auditMock.events.some(e => e.entry?.status === 'findings' && e.entry.summary.includes('Thiếu validate input')))

    // 2. A2 changes_requested jumps directly to Developer write step (not step 0 plan)
    const runIdA2 = 'run-a2-rework'
    const a2Manifest = {
      teamId: 't', teamVersion: 1, workflowId: 'bugfix', workflowVersion: 1,
      maxReworks: 2, maxActiveMinutes: 30, workspaceMode: 'isolated-clone', testPresets: ['unit'], hasWriteStep: true,
      roles: [
        { role: 'planner', agentId: 'p', agentVersion: 1, cli: 'sim', effectiveAccess: 'read', promptSummary: '', skills: [], allowedAreas: [] },
        { role: 'developer', agentId: 'd', agentVersion: 1, cli: 'sim', effectiveAccess: 'workspace-write', promptSummary: '', skills: [], allowedAreas: ['src'] },
        { role: 'reviewer', agentId: 'r', agentVersion: 1, cli: 'sim', effectiveAccess: 'read', promptSummary: '', skills: [], allowedAreas: [] },
      ],
      steps: [
        { id: 'diagnose', kind: 'agent', role: 'planner', out: 'plan' },
        { id: 'allow-edit', kind: 'approval', action: 'edit_workspace' },
        { id: 'fix', kind: 'agent', role: 'developer', out: 'candidate' },
        { id: 'test', kind: 'test', presetId: 'unit', onFail: 'fix' },
        { id: 'review', kind: 'agent', role: 'reviewer', out: 'verdict', onReject: 'fix' },
        { id: 'accept', kind: 'approval', action: 'export_patch' },
        { id: 'export', kind: 'exportPatch' },
      ],
    }
    writeFileSync(join(dir, `run-${runIdA2}.json`), JSON.stringify({
      claimId: 'claim-a2-1234', seq: 6, pending: null,
      v2: {
        stepIdx: 5, attempt: 1, reworks: 0, activeMs: 0,
        c0Id: 'cp-0', c1Id: 'cp-1', c2Id: 'cp-2', c2Digest: 'd'.repeat(64),
        actionId: 'act-a2-1', baseCommit: headCommit, workingDir: repo, c0Paths: [],
      },
    }))
    const a2Mock = makeMockApi({
      id: runIdA2, schemaVersion: 1, bindingId: 'b1', revisionId: 'rev-1',
      workflow: 'bugfix:v1', phase: 'waiting_approval', seq: 6, stop: 0, goal: 'Fix',
      spec: { stepId: 'accept', attempt: 1, maxReworks: 2, manifest: a2Manifest },
      activeApproval: { id: 'ap-2', actionId: 'act-a2-1', status: 'changes_requested', reasonCode: 'need_more_tests' },
    })
    await tick(dir, a2Mock.api)
    const a2Saved = JSON.parse(readFileSync(join(dir, `run-${runIdA2}.json`), 'utf8'))
    assert.equal(a2Saved.v2.stepIdx, 2) // Jumped straight to 'fix' (index 2)!
    assert.equal(a2Saved.v2.ownerFeedback, 'need_more_tests')
    assert.equal(a2Saved.v2.c2Id, null)

    // 3. maxActiveMinutes budget exceeded blocks Run
    const runIdBudget = 'run-budget-1'
    writeFileSync(join(dir, `run-${runIdBudget}.json`), JSON.stringify({
      claimId: 'claim-b-1234', seq: 2, pending: null,
      v2: { stepIdx: 0, attempt: 1, reworks: 0, activeMs: 10 * 60_000, baseCommit: headCommit, workingDir: repo, c0Paths: [] },
    }))
    const budgetMock = makeMockApi({
      id: runIdBudget, schemaVersion: 1, bindingId: 'b1', revisionId: 'rev-1',
      workflow: 'analyze-only:v1', phase: 'running', seq: 2, stop: 0, goal: 'Budget check',
      spec: {
        stepId: 'plan', attempt: 1, maxReworks: 0,
        manifest: {
          ...a2Manifest, maxActiveMinutes: 5,
          steps: [{ id: 'plan', kind: 'agent', role: 'planner', out: 'plan' }],
        },
      },
    })
    const budgetPhase = await tick(dir, budgetMock.api)
    assert.equal(budgetPhase, 'blocked')
    assert.match(budgetMock.events[0].entry.summary, /TIMEOUT_BUDGET/)

    // 4. Real CLI without real 'unit' preset blocks with PRESET_MISSING (never silently fakes pass!)
    const runIdRealUnit = 'run-real-unit'
    writeFileSync(join(dir, `run-${runIdRealUnit}.json`), JSON.stringify({
      claimId: 'claim-u-1234', seq: 3, pending: null,
      v2: { stepIdx: 3, attempt: 1, reworks: 0, activeMs: 0, c1Id: 'cp-1', baseCommit: headCommit, workingDir: repo, c0Paths: [] },
    }))
    const realCliManifest = structuredClone(a2Manifest)
    realCliManifest.roles[1].cli = 'codex'
    realCliManifest.workspaceMode = 'direct'
    const unitMock = makeMockApi({
      id: runIdRealUnit, schemaVersion: 1, bindingId: 'b1', revisionId: 'rev-1',
      workflow: 'bugfix:v1', phase: 'running', seq: 3, stop: 0, goal: 'Real test check',
      spec: { stepId: 'test', attempt: 1, maxReworks: 2, manifest: realCliManifest },
    })
    const unitPhase = await tick(dir, unitMock.api)
    assert.equal(unitPhase, 'blocked')
    assert.equal(unitMock.events[0].entry.summary, 'PRESET_MISSING')
  } finally {
    rmSync(tmp, { recursive: true, force: true, maxRetries: 5 })
  }
})

test('workspace: M5.3 loopback /local/runs/artifacts returns sanitized local outputs and enforces auth/validation', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'faro-m53-art-'))
  const stateDir = join(tmp, 'state')
  const rDir = join(stateDir, 'runs', 'run-demo-1')
  mkdirSync(join(rDir, 'artifacts'), { recursive: true })
  mkdirSync(join(rDir, 'exports'), { recursive: true })
  writeFileSync(join(rDir, 'artifacts', '.prompt-plan-1.md'), 'HIDDEN_PROMPT')
  writeFileSync(join(rDir, 'artifacts', 'plan-1.json'), JSON.stringify({ stepId: 'plan', role: 'planner', attempt: 1, provider: 'sim', raw: JSON.stringify({ result: 'Plan OK' }), finishedAt: 100 }))
  writeFileSync(join(rDir, 'artifacts', 'test-1.json'), JSON.stringify({ stepId: 'test', role: 'test', mode: 'test', attempt: 1, presetId: 'node-check', ok: true, exitCode: 0, stdout: 'all green', stderr: '', finishedAt: 200 }))
  writeFileSync(join(rDir, 'exports', 'act-1.patch'), 'diff --git a/x b/x\n')

  const localRes = readLocalRunArtifacts(stateDir, 'run-demo-1')
  assert.equal(localRes.artifacts.length, 2)
  assert.equal(localRes.artifacts[0].content, 'Plan OK')
  assert.equal(localRes.artifacts[1].content, 'all green')
  assert.deepEqual(localRes.patches, ['act-1.patch'])
  assert.throws(() => readLocalRunArtifacts(stateDir, '../escape'), { code: 'INVALID_PATH' })

  const started = await startLocalServer(stateDir, null, { port: 0 })
  const base = `http://127.0.0.1:${started.port}`
  try {
    assert.equal((await fetch(base + '/local/runs/artifacts', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Faro-Workspace-Local': '1' },
      body: JSON.stringify({ runId: 'run-demo-1' }),
    })).status, 401)
    const okRes = await fetch(base + '/local/runs/artifacts', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + started.localToken, 'Content-Type': 'application/json', 'X-Faro-Workspace-Local': '1' },
      body: JSON.stringify({ runId: 'run-demo-1' }),
    })
    assert.equal(okRes.status, 200)
    const data = await okRes.json()
    assert.equal(data.artifacts.length, 2)
    assert.equal(data.patches[0], 'act-1.patch')
  } finally {
    await new Promise(r => started.server.close(r))
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('workspace: M5.3 workflowUtils templates and compatibility check satisfy invariants', async () => {
  const { WORKFLOW_TEMPLATES, checkTeamWorkflowCompatibility, isWorkflowReadOnly } = await import('../src/tools/agent-workspace/workflowUtils.ts')
  assert.equal(WORKFLOW_TEMPLATES.length, 7)
  const defs = [
    { kind: 'agent', id: 'analyst', version: 1, name: 'A', state: 'published', builtIn: true, updatedAt: 0, spec: { cli: 'sim', maxAccess: 'read', promptSummary: '', skills: [], allowedAreas: [] } },
    { kind: 'agent', id: 'dev', version: 1, name: 'D', state: 'published', builtIn: true, updatedAt: 0, spec: { cli: 'sim', maxAccess: 'workspace-write', promptSummary: '', skills: [], allowedAreas: ['src'] } },
    { kind: 'agent', id: 'rev', version: 1, name: 'R', state: 'published', builtIn: true, updatedAt: 0, spec: { cli: 'sim', maxAccess: 'read', promptSummary: '', skills: [], allowedAreas: [] } },
  ]
  const team3 = {
    lead: 'planner',
    members: [
      { role: 'planner', agentId: 'analyst', agentVersion: 1, maxAccess: 'read' },
      { role: 'developer', agentId: 'dev', agentVersion: 1, maxAccess: 'workspace-write' },
      { role: 'reviewer', agentId: 'rev', agentVersion: 1, maxAccess: 'read' },
    ],
  }
  const team1 = {
    lead: 'planner',
    members: [{ role: 'planner', agentId: 'analyst', agentVersion: 1, maxAccess: 'read' }],
  }
  for (const tpl of WORKFLOW_TEMPLATES) {
    const wfSpec = { description: tpl.description, maxReworks: tpl.defaultMaxReworks, maxActiveMinutes: tpl.defaultMaxActiveMinutes, steps: tpl.buildSteps('unit') }
    assert.equal(checkTeamWorkflowCompatibility(team3, wfSpec, defs).compatible, true, `${tpl.id} must work with 3-role team`)
    assert.equal(isWorkflowReadOnly(wfSpec), tpl.readOnly)
  }
  const featureSpec = { maxReworks: 2, maxActiveMinutes: 60, steps: WORKFLOW_TEMPLATES.find(t => t.id === 'feature').buildSteps('unit') }
  const badCompat = checkTeamWorkflowCompatibility(team1, featureSpec, defs)
  assert.equal(badCompat.compatible, false)
  assert.ok(badCompat.issues.length >= 2)
  const reviewOnlySpec = { maxReworks: 0, maxActiveMinutes: 20, steps: WORKFLOW_TEMPLATES.find(t => t.id === 'code-review-audit').buildSteps('unit') }
  assert.equal(checkTeamWorkflowCompatibility(team1, reviewOnlySpec, defs).compatible, true)
})

test('workspace: M6.1 live ring buffer cursor/cap and unified diff engine work over loopback', async () => {
  const rId = 'run-live-m61'
  beginLiveStep(rId, { stepId: 'edit', role: 'developer', mode: 'write', provider: 'codex', attempt: 1 })
  appendLiveChunk(rId, 'stdout', 'line-1\n')
  appendLiveChunk(rId, 'stderr', 'warn-1\n')
  const first = readLiveRunStream(rId, 0)
  assert.equal(first.active, true)
  assert.equal(first.chunks.length, 2)
  assert.equal(readLiveRunStream(rId, first.nextSeq).chunks.length, 0)
  // Overflow ring buffer (>400 chunks)
  for (let i = 0; i < 420; i++) appendLiveChunk(rId, 'stdout', `chunk-${i}\n`)
  const capped = readLiveRunStream(rId, 1)
  assert.equal(capped.truncated, true)
  assert.equal(capped.reset, true)
  assert.ok(capped.chunks.length <= 400)
  finishLiveStep(rId, '[done]')
  assert.equal(readLiveRunStream(rId, 0).active, false)

  // buildUnifiedDiff handles modify, add, delete
  const modDiff = buildUnifiedDiff('a\nb\nc\n', 'a\nb2\nc\n', 'src/app.ts')
  assert.match(modDiff, /--- a\/src\/app\.ts/)
  assert.match(modDiff, /\+\+\+ b\/src\/app\.ts/)
  assert.match(modDiff, /-b\n\+b2/)
  const addDiff = buildUnifiedDiff(null, 'hello\n', 'src/new.ts')
  assert.match(addDiff, /--- \/dev\/null/)
  assert.match(addDiff, /\+hello/)
  const delDiff = buildUnifiedDiff('bye\n', null, 'src/old.ts')
  assert.match(delDiff, /\+\+\+ \/dev\/null/)
  assert.match(delDiff, /-bye/)

  // Loopback /local/runs/live & /local/runs/diff
  const tmp = mkdtempSync(join(tmpdir(), 'faro-m61-'))
  const stateDir = join(tmp, 'state')
  const repo = join(tmp, 'repo')
  const git = (...args) => execFileSync('git', args, { windowsHide: true, stdio: 'pipe', encoding: 'utf8' })
  mkdirSync(stateDir, { recursive: true })
  mkdirSync(join(repo, 'src'), { recursive: true })
  writeFileSync(join(repo, 'src', 'a.txt'), 'old-1\nold-2\n', 'utf8')
  git('init', repo)
  git('-C', repo, 'config', 'core.autocrlf', 'false')
  git('-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'add', '.')
  git('-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-m', 'init')
  const baseCommit = git('-C', repo, 'rev-parse', 'HEAD').trim()
  const work = join(tmp, 'work')
  createIsolatedClone(repo, baseCommit, work)
  writeFileSync(join(work, 'src', 'a.txt'), 'old-1\nnew-2\n', 'utf8')
  writeFileSync(join(work, 'src', 'b.txt'), 'added\n', 'utf8')
  const c1 = captureCheckpoint(stateDir, { runId: rId, workingDir: work, baseCommit }, {
    checkpointId: 'cp-m61-c1', kind: 'C1', stepId: 'edit', attempt: 1, allowedAreas: ['src'],
  })
  writeFileSync(join(stateDir, `run-${rId}.json`), JSON.stringify({
    claimId: 'claim-m61', seq: 4, pending: null,
    v2: { c1Id: c1.id, baseCommit, root: repo, workspaceMode: 'isolated-clone', c0Paths: [] },
  }))
  const diffLocal = readLocalRunDiff(stateDir, rId)
  assert.equal(diffLocal.files.length, 2)
  assert.match(diffLocal.files.find(f => f.path === 'src/a.txt').diff, /\+new-2/)
  assert.match(diffLocal.files.find(f => f.path === 'src/b.txt').diff, /\+added/)

  const started = await startLocalServer(stateDir, null, { port: 0 })
  const base = `http://127.0.0.1:${started.port}`
  const headers = { Authorization: 'Bearer ' + started.localToken, 'Content-Type': 'application/json', 'X-Faro-Workspace-Local': '1' }
  try {
    const liveResp = await fetch(base + '/local/runs/live', { method: 'POST', headers, body: JSON.stringify({ runId: rId, afterSeq: 0 }) })
    assert.equal(liveResp.status, 200)
    const diffResp = await fetch(base + '/local/runs/diff', { method: 'POST', headers, body: JSON.stringify({ runId: rId }) })
    assert.equal(diffResp.status, 200)
    assert.equal((await diffResp.json()).files.length, 2)
  } finally {
    await new Promise(r => started.server.close(r))
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('workspace: M6.2 git actions support rollback-c0 (preserving WIP & force guard), commit-scoped, apply-patch, and merge-worktree squash', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'faro-m62-'))
  const stateDir = join(tmp, 'state')
  const repo = join(tmp, 'repo')
  const git = (...args) => execFileSync('git', args, { windowsHide: true, stdio: 'pipe', encoding: 'utf8' })
  try {
    mkdirSync(stateDir, { recursive: true })
    mkdirSync(join(repo, 'src'), { recursive: true })
    writeFileSync(join(repo, 'src', 'app.txt'), 'base\n', 'utf8')
    git('init', repo)
    git('-C', repo, 'config', 'core.autocrlf', 'false')
    git('-C', repo, 'config', 'user.name', 'Test User')
    git('-C', repo, 'config', 'user.email', 'test@example.invalid')
    git('-C', repo, 'add', '.')
    git('-C', repo, 'commit', '-m', 'init')
    const baseCommit = git('-C', repo, 'rev-parse', 'HEAD').trim()

    // Pre-existing dirty WIP + secret .env must NEVER be touched by rollback-c0 or commit-scoped
    writeFileSync(join(repo, 'notes.txt'), 'user wip\n', 'utf8')
    writeFileSync(join(repo, '.env'), 'SECRET=1\n', 'utf8')
    const c0 = captureCheckpoint(stateDir, { runId: 'run-direct-m62', workingDir: repo, baseCommit }, {
      checkpointId: 'cp-d-c0', kind: 'C0', directMode: true, preExistingPaths: ['notes.txt'],
    })
    // AI modifies src/app.txt and adds src/new.txt
    writeFileSync(join(repo, 'src', 'app.txt'), 'ai-change\n', 'utf8')
    writeFileSync(join(repo, 'src', 'new.txt'), 'ai-new\n', 'utf8')
    const c1 = captureCheckpoint(stateDir, { runId: 'run-direct-m62', workingDir: repo, baseCommit }, {
      checkpointId: 'cp-d-c1', kind: 'C1', allowedAreas: ['src'], directMode: true, preExistingPaths: ['notes.txt'],
    })
    writeFileSync(join(stateDir, 'run-run-direct-m62.json'), JSON.stringify({
      claimId: 'c1', seq: 4, pending: null,
      v2: { c0Id: c0.id, c1Id: c1.id, baseCommit, root: repo, workspaceMode: 'direct', c0Paths: ['notes.txt'] },
    }))

    // External IDE edit triggers needsForce on rollback-c0
    writeFileSync(join(repo, 'src', 'app.txt'), 'ide-manual-edit\n', 'utf8')
    const dryRb = executeLocalGitAction(stateDir, { runId: 'run-direct-m62', action: 'rollback-c0', dryRun: true })
    assert.equal(dryRb.modifiedExternally.includes('src/app.txt'), true)
    assert.equal(dryRb.files.some(f => f.path === 'notes.txt'), false)
    const blockedRb = executeLocalGitAction(stateDir, { runId: 'run-direct-m62', action: 'rollback-c0' })
    assert.equal(blockedRb.ok, false)
    assert.equal(blockedRb.needsForce, true)
    // With force: true, restores src/app.txt, deletes src/new.txt, leaves notes.txt & .env untouched
    const okRb = executeLocalGitAction(stateDir, { runId: 'run-direct-m62', action: 'rollback-c0', force: true })
    assert.equal(okRb.ok, true)
    assert.equal(readFileSync(join(repo, 'src', 'app.txt'), 'utf8'), 'base\n')
    assert.equal(existsSync(join(repo, 'src', 'new.txt')), false)
    assert.equal(readFileSync(join(repo, 'notes.txt'), 'utf8'), 'user wip\n')
    assert.equal(readFileSync(join(repo, '.env'), 'utf8'), 'SECRET=1\n')

    // commit-scoped commits ONLY AI-touched files (never notes.txt or .env)
    writeFileSync(join(repo, 'src', 'app.txt'), 'ai-change\n', 'utf8')
    writeFileSync(join(repo, 'src', 'new.txt'), 'ai-new\n', 'utf8')
    const okCommit = executeLocalGitAction(stateDir, { runId: 'run-direct-m62', action: 'commit-scoped', message: 'feat: scoped' })
    assert.equal(okCommit.ok, true)
    const committedFiles = git('-C', repo, 'show', '--name-only', '--pretty=format:', 'HEAD').trim().split(/\r?\n/)
    assert.deepEqual(committedFiles.sort(), ['src/app.txt', 'src/new.txt'])
    assert.equal(readFileSync(join(repo, 'notes.txt'), 'utf8'), 'user wip\n')

    // apply-patch clean test on isolated-clone
    const head2 = git('-C', repo, 'rev-parse', 'HEAD').trim()
    const cloneDir = join(tmp, 'iso')
    createIsolatedClone(repo, head2, cloneDir)
    writeFileSync(join(cloneDir, 'src', 'patch.txt'), 'from-patch\n', 'utf8')
    const isoC1 = captureCheckpoint(stateDir, { runId: 'run-iso-m62', workingDir: cloneDir, baseCommit: head2 }, {
      checkpointId: 'cp-i-c1', kind: 'C1', allowedAreas: ['src'],
    })
    const isoC2 = captureCheckpoint(stateDir, { runId: 'run-iso-m62', workingDir: cloneDir, baseCommit: head2 }, {
      checkpointId: 'cp-i-c2', kind: 'C2', sourceC1Id: isoC1.id, allowedAreas: ['src'],
      testEvidence: { passed: 1, total: 1 }, reviewEvidence: { verdict: 'pass' },
    })
    exportVerifiedPatch(stateDir, repo, 'run-iso-m62', isoC2.id, 'act-patch-1')
    writeFileSync(join(stateDir, 'run-run-iso-m62.json'), JSON.stringify({
      claimId: 'c2', seq: 5, pending: null,
      v2: { c1Id: isoC1.id, c2Id: isoC2.id, baseCommit: head2, root: repo, workspaceMode: 'isolated-clone', c0Paths: [] },
    }))
    assert.equal(executeLocalGitAction(stateDir, { runId: 'run-iso-m62', action: 'apply-patch', dryRun: true }).clean, true)
    assert.equal(executeLocalGitAction(stateDir, { runId: 'run-iso-m62', action: 'apply-patch' }).ok, true)
    assert.equal(readFileSync(join(repo, 'src', 'patch.txt'), 'utf8'), 'from-patch\n')

    // merge-worktree squash + cleanup
    const wtDir = join(stateDir, 'runs', 'run-wt-m62', 'worktree')
    const wt = createGitWorktree(repo, head2, wtDir, 'faro/m62-wt')
    writeFileSync(join(wt.workDir, 'src', 'wt-file.txt'), 'from-worktree\n', 'utf8')
    const wtC1 = captureCheckpoint(stateDir, { runId: 'run-wt-m62', workingDir: wt.workDir, baseCommit: head2 }, {
      checkpointId: 'cp-w-c1', kind: 'C1', allowedAreas: ['src'],
    })
    mkdirSync(join(stateDir, 'runs', 'run-wt-m62'), { recursive: true })
    writeFileSync(join(stateDir, 'runs', 'run-wt-m62', 'worktree-meta.json'), JSON.stringify({
      runId: 'run-wt-m62', alias: 'Demo', root: repo, workDir: wt.workDir, branch: wt.branch, createdAt: Date.now(),
    }))
    writeFileSync(join(stateDir, 'run-run-wt-m62.json'), JSON.stringify({
      claimId: 'c3', seq: 5, pending: null,
      v2: { c1Id: wtC1.id, baseCommit: head2, root: repo, workspaceMode: 'worktree', c0Paths: [] },
    }))
    const mergeRes = executeLocalGitAction(stateDir, {
      runId: 'run-wt-m62', action: 'merge-worktree', strategy: 'squash', cleanupWorktree: true, message: 'feat: wt',
    })
    assert.equal(mergeRes.ok, true)
    assert.equal(readFileSync(join(repo, 'src', 'wt-file.txt'), 'utf8'), 'from-worktree\n')
    assert.equal(existsSync(wt.workDir), false)
  } finally {
    rmSync(tmp, { recursive: true, force: true, maxRetries: 5 })
  }
})

test('workspace: M6.3 3-layer SKILL.md resolution, SHA-256 sync cache, and prompt injection with task/note context', async () => {
  const { createHash } = await import('node:crypto')
  const tmp = mkdtempSync(join(tmpdir(), 'faro-m63-'))
  try {
    const stateDir = join(tmp, 'state')
    const workDir = join(tmp, 'work')
    mkdirSync(stateDir, { recursive: true })
    mkdirSync(join(workDir, '.agents', 'skills', 'custom-rule'), { recursive: true })

    const cachedContent = '---\nname: karpathy-guidelines\n---\n# Karpathy\nKeep diffs surgical.\n'
    const cachedHash = createHash('sha256').update(Buffer.from(cachedContent, 'utf8')).digest('hex')
    assert.throws(() => syncLocalSkillsCache(stateDir, [{ slug: 'karpathy-guidelines', sha256: 'deadbeef', content: cachedContent }]), { code: 'SKILL_HASH_MISMATCH' })
    const synced = syncLocalSkillsCache(stateDir, [{ slug: 'karpathy-guidelines', sha256: cachedHash, content: cachedContent }])
    assert.deepEqual(synced.synced, ['karpathy-guidelines'])
    assert.equal(synced.cachedSkills['karpathy-guidelines'], cachedHash)

    // Repo override beats cache
    writeFileSync(join(workDir, '.agents', 'skills', 'custom-rule', 'SKILL.md'), '---\nname: custom-rule\n---\nREPO_OVERRIDE_RULE\n', 'utf8')
    assert.equal(resolveSkillContent(stateDir, workDir, 'custom-rule').source, 'repo')
    assert.equal(resolveSkillContent(stateDir, workDir, 'custom-rule').body, 'REPO_OVERRIDE_RULE')
    assert.equal(resolveSkillContent(stateDir, workDir, 'karpathy-guidelines').source, 'cache')
    assert.match(resolveSkillContent(stateDir, workDir, 'karpathy-guidelines').body, /Keep diffs surgical/)

    const prompt = buildRolePrompt({
      dir: stateDir,
      workingDir: workDir,
      roleMeta: { role: 'developer', agentId: 'dev', agentVersion: 1, effectiveAccess: 'workspace-write', promptSummary: 'Dev role', skills: ['custom-rule', 'karpathy-guidelines', 'missing-skill'], allowedAreas: ['src'] },
      step: { id: 'edit', role: 'developer', out: 'candidate', instruction: 'Follow spec' },
      run: {
        goal: 'Build payment check',
        context: {
          task: { title: 'Payment Task', description: 'Validate amounts', subtasks: [{ title: 'Check negative', done: false }, { title: 'Add unit test', done: true }] },
          note: { title: 'Payment Spec', excerpt: 'SPEC_BODY_CONTENT_123' },
        },
      },
      state: { attempt: 1 },
      manifest: { workflowId: 'feature', workflowVersion: 1, workspaceMode: 'isolated-clone' },
    })
    assert.match(prompt, /## Linked Specification & Checklist/)
    assert.match(prompt, /\[ \] Check negative/)
    assert.match(prompt, /\[x\] Add unit test/)
    assert.match(prompt, /SPEC_BODY_CONTENT_123/)
    assert.match(prompt, /REPO_OVERRIDE_RULE/)
    assert.match(prompt, /Keep diffs surgical/)
    assert.match(prompt, /missing-skill/)

    // Loopback /local/skills/sync
    const started = await startLocalServer(stateDir, null, { port: 0 })
    const headers = { Authorization: 'Bearer ' + started.localToken, 'Content-Type': 'application/json', 'X-Faro-Workspace-Local': '1' }
    try {
      const resp = await fetch(`http://127.0.0.1:${started.port}/local/skills/sync`, {
        method: 'POST', headers, body: JSON.stringify({ skills: [{ slug: 'karpathy-guidelines', sha256: cachedHash, content: cachedContent }] }),
      })
      assert.equal(resp.status, 200)
      assert.equal((await resp.json()).ok, true)
    } finally {
      await new Promise(r => started.server.close(r))
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('workspace: M6.2 local agent outbox queues offline binds, continues V2 run offline, replays FIFO on reconnect, and recovers from 409', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'faro-m62-off-'))
  const stateDir = join(tmp, 'state')
  const repo = join(tmp, 'repo')
  const git = (...args) => execFileSync('git', args, { windowsHide: true, stdio: 'pipe', encoding: 'utf8' })
  try {
    mkdirSync(stateDir, { recursive: true })
    mkdirSync(join(repo, 'src'), { recursive: true })
    writeFileSync(join(repo, 'src', 'a.txt'), 'v1\n', 'utf8')
    git('init', repo)
    git('-C', repo, 'config', 'core.autocrlf', 'false')
    git('-C', repo, 'config', 'user.name', 'Test User')
    git('-C', repo, 'config', 'user.email', 'test@example.invalid')
    git('-C', repo, 'add', '.')
    git('-C', repo, 'commit', '-m', 'init')
    const headCommit = git('-C', repo, 'rev-parse', 'HEAD').trim()

    // 1. Offline /local/bindings saves provisional local-* binding + queues outbox
    let fakeCloudOnline = false
    const cloudCalls = []
    const cloudOrigin = 'http://127.0.0.1:65530' // unreachable loopback port simulates offline Cloud
    const mockCloudCtrl = {
      getIdentity: () => ({ origin: cloudOrigin, token: 'aw_' + 'a'.repeat(72), machineId: 'm1', uid: 'u1' }),
      getStatus: () => ({ paired: true, connected: fakeCloudOnline, revoked: false, origin: cloudOrigin, machineId: 'm1', uid: 'u1' }),
      syncNow: async () => mockCloudCtrl.getStatus(),
      startCloud: () => undefined,
      stopCloud: () => undefined,
      clearIdentity: () => undefined,
    }
    const started = await startLocalServer(stateDir, mockCloudCtrl, { port: 0 })
    const headers = { Authorization: 'Bearer ' + started.localToken, 'Content-Type': 'application/json', 'X-Faro-Workspace-Local': '1' }
    let localBindingId = ''
    try {
      const bindRes = await fetch(`http://127.0.0.1:${started.port}/local/bindings`, {
        method: 'POST', headers,
        body: JSON.stringify({ alias: 'OfflineDemo', root: repo, presets: ['unit'], allowWrite: false, workspaceMode: 'isolated-clone' }),
      })
      assert.equal(bindRes.status, 200)
      const bindJson = await bindRes.json()
      assert.equal(bindJson.queuedOffline, true)
      assert.ok(bindJson.bindingId.startsWith('local-'))
      assert.equal(bindJson.status.offlineQueue.pendingOutbox >= 1, true)
      assert.equal(bindJson.status.bindings.find(b => b.id === bindJson.bindingId).pendingSync, true)
      localBindingId = bindJson.bindingId
    } finally {
      await new Promise(r => started.server.close(r))
    }

    // 2. Reconnect: flushLocalOutbox migrates binding-local-*.json -> binding-<cloudId>.json + syncs capabilities
    assert.equal(isTransientCloudError(new TypeError('fetch failed')), true)
    assert.equal(isTransientCloudError(Object.assign(new Error('401'), { status: 401 })), false)
    assert.equal(isTransientCloudError(Object.assign(new Error('409'), { status: 409 })), false)
    assert.equal(isTransientCloudError(Object.assign(new Error('503'), { status: 503 })), true)

    const outboxApi = async (path, body) => {
      cloudCalls.push({ path, body })
      if (path === 'bindings') return { id: 'cloud-bind-1' }
      return { ok: true }
    }
    const flushed = await flushLocalOutbox(stateDir, outboxApi)
    assert.equal(flushed.ok, true)
    assert.equal(existsSync(join(stateDir, `binding-${localBindingId}.json`)), false)
    assert.equal(existsSync(join(stateDir, 'binding-cloud-bind-1.json')), true)
    assert.equal(JSON.parse(readFileSync(join(stateDir, 'binding-cloud-bind-1.json'), 'utf8')).pendingSync, false)
    assert.ok(cloudCalls.some(c => c.path === 'bindings' && c.body.alias === 'OfflineDemo'))
    assert.ok(cloudCalls.some(c => c.path === 'capabilities'))
    assert.equal(getLocalOfflineQueueStatus(stateDir).pendingOutbox, 0)

    // 3. Autonomous V2 run continuation while offline + ordered FIFO replay on reconnect
    let online = true
    const serverSeqLog = []
    let serverRun = {
      id: 'run-off-1', schemaVersion: 1, bindingId: 'cloud-bind-1', revisionId: 'rev-1',
      workflow: 'feature:v1', phase: 'preflight', seq: 1, stop: 0, goal: 'Offline feature run',
      spec: {
        stepId: 'preflight', attempt: 1, maxReworks: 1,
        manifest: {
          teamId: 't', teamVersion: 1, workflowId: 'feature', workflowVersion: 1,
          maxReworks: 1, maxActiveMinutes: 30, workspaceMode: 'isolated-clone', testPresets: ['unit'], hasWriteStep: true,
          roles: [
            { role: 'planner', agentId: 'p', agentVersion: 1, cli: 'sim', effectiveAccess: 'read', promptSummary: '', skills: [], allowedAreas: [] },
            { role: 'developer', agentId: 'd', agentVersion: 1, cli: 'sim', effectiveAccess: 'workspace-write', promptSummary: '', skills: [], allowedAreas: ['src'] },
            { role: 'reviewer', agentId: 'r', agentVersion: 1, cli: 'sim', effectiveAccess: 'read', promptSummary: '', skills: [], allowedAreas: [] },
          ],
          steps: [
            { id: 'plan', kind: 'agent', role: 'planner', out: 'plan' },
            { id: 'allow-edit', kind: 'approval', action: 'edit_workspace' },
            { id: 'edit', kind: 'agent', role: 'developer', out: 'candidate' },
            { id: 'test', kind: 'test', presetId: 'unit', onFail: 'edit' },
            { id: 'review', kind: 'agent', role: 'reviewer', out: 'verdict', onReject: 'edit' },
            { id: 'accept', kind: 'approval', action: 'export_patch' },
            { id: 'export', kind: 'exportPatch' },
          ],
        },
      },
      activeApproval: null,
    }
    const simApi = async (path, body) => {
      if (!online) throw new TypeError('fetch failed')
      if (path === 'inbox') return { run: structuredClone(serverRun) }
      if (path.endsWith('/events')) {
        serverSeqLog.push(body.seq)
        serverRun.seq = body.seq
        serverRun.phase = body.phase
        return { seq: body.seq, phase: body.phase }
      }
      if (path.endsWith('/approvals')) {
        serverSeqLog.push(body.seq)
        serverRun.seq = body.seq
        serverRun.phase = 'waiting_approval'
        serverRun.activeApproval = { id: 'ap-off-1', actionId: body.actionId, status: 'pending' }
        return { id: 'ap-off-1', status: 'pending', seq: body.seq }
      }
      return { ok: true }
    }

    // Online preflight creates C0 (seq 2) and caches run locally
    assert.equal(await tick(stateDir, simApi), 'running')
    // Cut network mid-run: Planner + A1 approval queue offline without losing progress!
    online = false
    assert.equal(await tick(stateDir, simApi), 'running') // Planner done offline (seq 3)
    assert.equal(await tick(stateDir, simApi), 'waiting_approval') // A1 queued offline (seq 4)
    assert.equal(getLocalOfflineQueueStatus(stateDir).pendingRunRpcs, 2)

    // Restore network: next tick replays seq 3 then seq 4 in exact order!
    online = true
    assert.equal(await tick(stateDir, simApi), null) // A1 now pending on Cloud
    assert.deepEqual(serverSeqLog, [2, 3, 4])
    assert.equal(serverRun.phase, 'waiting_approval')
    assert.equal(getLocalOfflineQueueStatus(stateDir).pendingRunRpcs, 0)

    // 4. Remote 409 conflict on queued RPC clears stale queue so agent never wedges
    writeFileSync(join(stateDir, 'run-run-conflict.json'), JSON.stringify({
      claimId: 'claim-c1', seq: 2, pending: null,
      v2RpcQueue: [{ kind: 'event', path: 'runs/run-conflict/events', body: { claimId: 'claim-c1', seq: 3, phase: 'running' } }],
      cachedRun: { id: 'run-conflict', workflow: 'feature:v1', phase: 'running', seq: 3 },
    }))
    const conflictApi = async (path) => {
      if (path === 'inbox') return { run: null }
      const err = new Error('Conflict')
      err.status = 409
      throw err
    }
    assert.equal(await tick(stateDir, conflictApi), null)
    assert.equal(getLocalOfflineQueueStatus(stateDir).pendingRunRpcs, 0)
  } finally {
    rmSync(tmp, { recursive: true, force: true, maxRetries: 5 })
  }
})

test('workspace: M6.2 browser offline helpers compute versions, overlay pending ops, and cancel queued ops', async () => {
  const { createServer } = await import('vite')
  const { resolve } = await import('node:path')
  const server = await createServer({
    configFile: false, appType: 'custom', envFile: false,
    resolve: { alias: { '@': resolve('src') } },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  try {
    const {
      nextDefinitionVersion,
      applyPendingWorkspaceOps,
      describePendingWorkspaceOp,
      WORKSPACE_CHANNEL,
    } = await server.ssrLoadModule('/src/tools/agent-workspace/workspaceOffline.ts')
    const {
      enqueueOp,
      listPendingOps,
      cancelPendingOp,
      clearAllLocalCache,
    } = await server.ssrLoadModule('/src/shared/lib/localCache.ts')

    await clearAllLocalCache()
    const baseSnapshot = {
      machines: [{ id: 'm1', alias: 'Office' }],
      bindings: [{ id: 'b1', machineId: 'm1', alias: 'Demo', revisionId: 'rev-1' }],
      online: ['m1'],
      runs: [{
        id: 'run-1', machineId: 'm1', machine: 'Office', project: 'Demo', bindingId: 'b1',
        goal: 'Existing', phase: 'running', stop: 0, seq: 3, createdAt: 1, updatedAt: 1,
      }],
      definitions: [{
        kind: 'agent', id: 'analyst', version: 1, name: 'Analyst', state: 'published',
        builtIn: true, spec: { cli: 'sim', maxAccess: 'read', promptSummary: '', skills: [], allowedAreas: [] }, updatedAt: 0,
      }],
      approvals: [{
        id: 'ap-1', runId: 'run-1', machineId: 'm1', bindingId: 'b1', machine: 'Office', project: 'Demo',
        runGoal: 'Existing', stepId: 'allow-edit', attempt: 1, actionKind: 'edit_workspace', actionId: 'act-1',
        checkpointId: 'cp-0', checkpointDigest: 'abc12345', scope: {}, status: 'pending', version: 1,
        expiresAt: Date.now() + 60_000, createdAt: 1, updatedAt: 1,
      }],
      checkpoints: [],
      capabilities: [],
    }

    assert.equal(nextDefinitionVersion(baseSnapshot, 'agent', 'analyst'), 2)
    assert.equal(nextDefinitionVersion(baseSnapshot, 'team', 'new-team'), 1)

    const opDef = await enqueueOp({
      channel: WORKSPACE_CHANNEL,
      method: 'POST',
      path: '/api/workspace/definitions',
      body: { kind: 'agent', id: 'analyst', version: 2, name: 'Analyst v2', spec: {} },
    })
    await enqueueOp({
      channel: WORKSPACE_CHANNEL,
      method: 'POST',
      path: '/api/workspace/definitions/publish',
      body: { kind: 'agent', id: 'analyst', version: 2 },
    })
    await enqueueOp({
      channel: WORKSPACE_CHANNEL,
      method: 'POST',
      path: '/api/workspace/runs',
      body: { bindingId: 'b1', goal: 'Queued goal', clientRequestId: 'req-offline-1234', team: { id: 't', version: 1 }, workflow: { id: 'w', version: 1 } },
    })
    await enqueueOp({
      channel: WORKSPACE_CHANNEL,
      method: 'POST',
      path: '/api/workspace/runs/run-1/stop',
      body: {},
    })
    await enqueueOp({
      channel: WORKSPACE_CHANNEL,
      method: 'POST',
      path: '/api/workspace/approvals/ap-1/decision',
      body: { decision: 'approve', expectedVersion: 1, actionId: 'act-1', clientRequestId: 'ap-req-1' },
    })

    const ops = await listPendingOps(WORKSPACE_CHANNEL)
    assert.equal(ops.length, 5)
    assert.match(describePendingWorkspaceOp(ops[2]), /Queued goal/)

    const overlaid = applyPendingWorkspaceOps(baseSnapshot, ops)
    assert.equal(overlaid.definitions.find(d => d.id === 'analyst' && d.version === 2).state, 'published')
    assert.equal(overlaid.runs[0].goal, 'Queued goal')
    assert.ok(overlaid.runs[0].pendingOfflineOpId !== undefined)
    assert.equal(overlaid.runs.find(r => r.id === 'run-1').stop, 1)
    assert.equal(overlaid.approvals[0].status, 'approved')
    assert.equal(overlaid.approvals[0].pendingOfflineDecision, 'approve')

    await cancelPendingOp(opDef, WORKSPACE_CHANNEL)
    assert.equal((await listPendingOps(WORKSPACE_CHANNEL)).length, 4)
    await clearAllLocalCache()
  } finally {
    await server.close()
  }
})
