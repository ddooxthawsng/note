import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {
  AGENT_VERSION,
  MAX_AGENT_CONCURRENT_RUNS,
  activeTempFiles,
  buildForwardAgentArgs,
  buildWindowsRegistryCommands,
  classifyK8sSyncOutcome,
  cleanupAllTempFiles,
  computeReconnectDelayMs,
  createKubeconfigParseCache,
  createNodeWsClient,
  createOutputBatcher,
  createRunBufferStore,
  createSleepWakeDetector,
  encodeWsClientFrame,
  getDefaultInstallDir,
  hasDangerousKubeconfigPlugin,
  isAllowedOrigin,
  isBlockedPodHttpHost,
  isValidCloudApiBase,
  isValidLocalHostHeader,
  maskSecretValuesInCommand,
  normalizeMultilineCommand,
  parseArgs,
  parseCurlHttpResponse,
  parseNetstatListeningPid,
  parseWsFrames,
  sanitizeSpawnExtraEnv,
  scanWorkspaceDirs,
  updateWorkloadImageDirectApi,
  verifyPairCloudIdentity,
} from '../public/tool-build-agent.mjs'
import {
  buildUnixInstallCommand,
  buildUnixInstallerShContent,
  buildWindowsInstallCommand,
  buildWindowsInstallerBatContent,
  resolveAgentScriptUrl,
  resolveInstallerOrigin,
} from '../src/tools/build/agentInstallerScripts.ts'

test('TC-AGENT-VER: version is 2.5.0 and strict origins/host/cloud-api/env guards work', () => {
  assert.equal(AGENT_VERSION, '2.5.0')
  assert.equal(isAllowedOrigin('https://thangdo-note.pages.dev'), true)
  assert.equal(isAllowedOrigin('https://preview-123.thangdo-note.pages.dev'), false)
  assert.equal(isAllowedOrigin('tauri://localhost'), true)
  assert.equal(isAllowedOrigin('http://tauri.localhost'), true)
  assert.equal(isAllowedOrigin('https://tauri.localhost'), true)
  assert.equal(isAllowedOrigin('http://localhost:5173'), true)
  assert.equal(isAllowedOrigin('http://127.0.0.1:4173'), true)
  assert.equal(isAllowedOrigin('http://localhost:9999'), false)
  assert.equal(isAllowedOrigin('https://thangdo-note.web.app'), false)
  assert.equal(isAllowedOrigin('https://evil.web.app'), false)
  assert.equal(isAllowedOrigin('https://evil.firebaseapp.com'), false)
  assert.equal(isAllowedOrigin('https://evil.example.com'), false)

  assert.equal(isValidLocalHostHeader('127.0.0.1:17420'), true)
  assert.equal(isValidLocalHostHeader('localhost:17420'), true)
  assert.equal(isValidLocalHostHeader('[::1]:17420'), true)
  assert.equal(isValidLocalHostHeader('evil.rebind.com:17420'), false)
  assert.equal(isValidLocalHostHeader(''), false)

  assert.equal(isValidCloudApiBase('https://tool-note-api.thangdo-note.workers.dev'), true)
  assert.equal(isValidCloudApiBase('http://127.0.0.1:8787'), true)
  assert.equal(isValidCloudApiBase('https://attacker.example.com'), false)
  assert.equal(isValidCloudApiBase('http://tool-note-api.thangdo-note.workers.dev'), false)

  const sanitizedEnv = sanitizeSpawnExtraEnv({
    REGISTRY: 'cr.example.com',
    APP_TAG: '1.2.3',
    BASH_ENV: '/tmp/evil.sh',
    NODE_OPTIONS: '--require /tmp/evil.js',
    LD_PRELOAD: '/tmp/evil.so',
    PATH: '/tmp/hijack',
    GIT_SSH_COMMAND: 'id',
    'BAD-KEY': 'nope',
    bash_env: '/tmp/lower-evil.sh',
  })
  assert.deepEqual(sanitizedEnv, { REGISTRY: 'cr.example.com', APP_TAG: '1.2.3' })
})

test('TC-SEC-250: kubeconfig plugin guard, IPv6 SSRF guard, and pair identity check work', async () => {
  assert.equal(hasDangerousKubeconfigPlugin('users:\n- user:\n    exec:\n      command: sh\n', null), true)
  assert.equal(hasDangerousKubeconfigPlugin('users:\n- user:\n    tokenFile: /etc/passwd\n', null), true)
  assert.equal(
    hasDangerousKubeconfigPlugin('users:\n- user:\n    token: eyJhbGciOiJIUzI1NiJ9\n', null),
    false,
  )

  assert.equal(isBlockedPodHttpHost('[::1]'), true)
  assert.equal(isBlockedPodHttpHost('[::ffff:169.254.169.254]'), true)
  assert.equal(isBlockedPodHttpHost('kubernetes.default.svc'), true)
  assert.equal(isBlockedPodHttpHost('127.0.0.1'), false)
  assert.equal(isBlockedPodHttpHost('be-ksg'), false)

  const missingJwt = await verifyPairCloudIdentity({
    cloudApiBase: 'http://127.0.0.1:8787',
    userJwt: '',
  })
  assert.equal(missingJwt.ok, false)

  const fakeJwt = 'hdr.payload.sig'
  const mockFetch = async (url, init) => {
    if (
      String(url) === 'http://127.0.0.1:8787/api/auth/me' &&
      init?.headers?.Authorization === `Bearer ${fakeJwt}`
    ) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          user: { uid: 'u1', status: 'approved', role: 'user', permissions: { buildTool: true } },
        }),
      }
    }
    return { ok: false, status: 401, json: async () => ({ error: 'unauthorized' }) }
  }

  const disallowedBase = await verifyPairCloudIdentity({
    cloudApiBase: 'https://evil.example.com',
    userJwt: fakeJwt,
    fetchImpl: mockFetch,
  })
  assert.equal(disallowedBase.ok, false)
  assert.equal(disallowedBase.status, 403)

  const valid = await verifyPairCloudIdentity({
    cloudApiBase: 'http://127.0.0.1:8787',
    userJwt: fakeJwt,
    fetchImpl: mockFetch,
  })
  assert.equal(valid.ok, true)
  assert.equal(valid.user.uid, 'u1')

  const mismatch = await verifyPairCloudIdentity({
    cloudApiBase: 'http://127.0.0.1:8787',
    userJwt: fakeJwt,
    pairedUid: 'other-user',
    fetchImpl: mockFetch,
  })
  assert.equal(mismatch.ok, false)
  assert.equal(mismatch.status, 403)
})

test('TC-WS-FRAME: RFC 6455 masked client frame roundtrip and fragmented reassembly', () => {
  const payload = Buffer.from('hello build relay 🚀', 'utf8')
  const maskKey = Buffer.from([1, 2, 3, 4])
  const frame = encodeWsClientFrame(0x1, payload, maskKey)
  assert.equal(frame[0], 0x81)
  assert.equal(frame[1] & 0x80, 0x80)
  const parsed = parseWsFrames(frame)
  assert.equal(parsed.frames.length, 1)
  assert.equal(parsed.frames[0].opcode, 0x1)
  assert.equal(parsed.frames[0].payload.toString('utf8'), 'hello build relay 🚀')
  assert.equal(parsed.remainder.length, 0)

  // Two unmasked server frames representing a fragmented text message
  const f1 = Buffer.concat([Buffer.from([0x01, 5]), Buffer.from('hello')])
  const f2 = Buffer.concat([Buffer.from([0x80, 6]), Buffer.from(' world')])
  const multi = parseWsFrames(Buffer.concat([f1, f2]))
  assert.equal(multi.frames.length, 2)
  assert.equal(multi.frames[0].fin, false)
  assert.equal(multi.frames[1].fin, true)
  assert.equal(multi.frames[0].payload.toString('utf8') + multi.frames[1].payload.toString('utf8'), 'hello world')
})

test('TC-CONC-03/05 & TC-SEC-10: classifyK8sSyncOutcome handles equal, ahead, patch, and repo mismatch', () => {
  assert.deepEqual(
    classifyK8sSyncOutcome('cr.example.com/sit/app:1.0.5', 'cr.example.com/sit/app:1.0.5').action,
    'already-synced',
  )
  assert.equal(
    classifyK8sSyncOutcome('cr.example.com/sit/app:1.0.6', 'cr.example.com/sit/app:1.0.5').action,
    'cluster-ahead',
  )
  assert.equal(
    classifyK8sSyncOutcome('cr.example.com/sit/app:1.0.4', 'cr.example.com/sit/app:1.0.5').action,
    'patch',
  )
  assert.equal(
    classifyK8sSyncOutcome('cr.example.com/sit/other:1.0.4', 'cr.example.com/sit/app:1.0.5').action,
    'repo-mismatch',
  )
})

test('TC-CONC-03/04/05: updateWorkloadImageDirectApi is idempotent and handles 409 race', async () => {
  let currentImage = 'cr.example.com/sit/app:1.0.5'
  let patchCount = 0
  let simulateConflictOnce = false

  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      if (req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify({
            kind: 'Deployment',
            metadata: { name: 'app', namespace: 'sit' },
            spec: {
              template: {
                spec: {
                  containers: [{ name: 'app', image: currentImage }],
                },
              },
            },
          }),
        )
        return
      }
      if (req.method === 'PATCH') {
        patchCount += 1
        if (simulateConflictOnce) {
          simulateConflictOnce = false
          currentImage = 'cr.example.com/sit/app:1.0.5'
          res.writeHead(409, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ message: 'conflict' }))
          return
        }
        const ops = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        const replaceOp = ops.find((o) => o.op === 'replace')
        currentImage = replaceOp.value
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: true }))
      }
    })
  })

  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const { port } = server.address()
  const kube = {
    cluster: { server: `http://127.0.0.1:${port}`, insecureSkipTlsVerify: true },
    user: { token: 'fake-token' },
    activeContext: { namespace: 'sit' },
  }

  try {
    // 1. Exact match -> no PATCH
    const r1 = await updateWorkloadImageDirectApi('', kube, {
      workload: 'Deployment/app',
      namespace: 'sit',
      container: 'app',
      image: 'cr.example.com/sit/app:1.0.5',
    })
    assert.equal(r1.alreadySynced, true)
    assert.equal(r1.syncState, 'already-synced')
    assert.equal(patchCount, 0)

    // 2. Cluster ahead -> no PATCH, no downgrade
    currentImage = 'cr.example.com/sit/app:1.0.6'
    const r2 = await updateWorkloadImageDirectApi('', kube, {
      workload: 'Deployment/app',
      namespace: 'sit',
      container: 'app',
      image: 'cr.example.com/sit/app:1.0.5',
    })
    assert.equal(r2.alreadySynced, true)
    assert.equal(r2.syncState, 'cluster-ahead')
    assert.equal(patchCount, 0)

    // 3. Race 409 on PATCH -> re-GET sees 1.0.5 -> already-synced
    currentImage = 'cr.example.com/sit/app:1.0.4'
    simulateConflictOnce = true
    const r3 = await updateWorkloadImageDirectApi('', kube, {
      workload: 'Deployment/app',
      namespace: 'sit',
      container: 'app',
      image: 'cr.example.com/sit/app:1.0.5',
    })
    assert.equal(r3.ok, true)
    assert.equal(r3.alreadySynced, true)
    assert.equal(r3.syncState, 'already-synced')
    assert.equal(patchCount, 1)

    // 4. Normal upgrade 1.0.4 -> 1.0.5
    currentImage = 'cr.example.com/sit/app:1.0.4'
    const r4 = await updateWorkloadImageDirectApi('', kube, {
      workload: 'Deployment/app',
      namespace: 'sit',
      container: 'app',
      image: 'cr.example.com/sit/app:1.0.5',
    })
    assert.equal(r4.ok, true)
    assert.equal(r4.alreadySynced, false)
    assert.equal(r4.syncState, 'updated')
    assert.equal(currentImage, 'cr.example.com/sit/app:1.0.5')

    // 5. Repo mismatch rejected
    await assert.rejects(
      () =>
        updateWorkloadImageDirectApi('', kube, {
          workload: 'Deployment/app',
          namespace: 'sit',
          container: 'app',
          image: 'cr.example.com/sit/other-repo:1.0.9',
        }),
      /repository/i,
    )
  } finally {
    server.close()
  }
})

test('TC-PERF-03: KubeconfigParseCache hits on same SHA-256 and evicts LRU over 16 entries', () => {
  let parseCount = 0
  const cache = createKubeconfigParseCache(16, (text, ctx) => {
    parseCount += 1
    return { textLen: text.length, ctx }
  })
  const first = cache.get('apiVersion: v1\nclusters: []', 'sit')
  const second = cache.get('apiVersion: v1\nclusters: []', 'sit')
  assert.deepEqual(first, second)
  assert.equal(parseCount, 1)
  for (let i = 0; i < 20; i += 1) {
    cache.get(`kc-${i}`, 'default')
  }
  assert.equal(cache.size(), 16)
})

test('TC-SEC-09 & TC-PERF-05: mask secrets, normalize multiline, and parse curl response', () => {
  const masked = maskSecretValuesInCommand('curl -H "Authorization: Bearer tok_123456" https://a.b', ['tok_123456'])
  assert.equal(masked.includes('tok_123456'), false)
  assert.equal(masked.includes('••••••'), true)

  assert.equal(
    normalizeMultilineCommand('curl \\\n  -X POST \\\n  https://a.b'),
    'curl -X POST https://a.b',
  )
  assert.equal(
    normalizeMultilineCommand('curl ^\r\n  -X GET ^\r\n  https://a.b'),
    'curl -X GET https://a.b',
  )

  const rawHttp = 'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nX-Req: abc\r\n\r\n{"ok":true,"n":42}'
  const parsed = parseCurlHttpResponse(rawHttp, 134)
  assert.equal(parsed.statusCode, 200)
  assert.equal(parsed.statusText, 'OK')
  assert.equal(parsed.headers['content-type'], 'application/json')
  assert.equal(parsed.isJson, true)
  assert.equal(parsed.durationMs, 134)
})

test('TC-LEAK-06: createOutputBatcher batches 50k lines under 16KB without dropping data', async () => {
  const flushed = []
  const batcher = createOutputBatcher({
    flushMs: 25,
    maxBytes: 16384,
    onFlush: (text) => flushed.push(text),
  })
  let expectedLen = 0
  for (let i = 0; i < 5000; i += 1) {
    const line = `line-${i.toString().padStart(5, '0')}: build step ok\n`
    expectedLen += Buffer.byteLength(line, 'utf8')
    batcher.push(line)
  }
  batcher.flush()
  const totalBytes = flushed.reduce((sum, s) => sum + Buffer.byteLength(s, 'utf8'), 0)
  assert.equal(totalBytes, expectedLen)
  assert.ok(flushed.every((s) => Buffer.byteLength(s, 'utf8') <= 16384))
})

test('TC-CANCEL-08 & TC-LEAK-05/08: ring buffer replay, temp file cleanup, reconnect jitter, and max runs', () => {
  assert.equal(MAX_AGENT_CONCURRENT_RUNS, 12)
  const delay0 = computeReconnectDelayMs(0, () => 0.5)
  assert.equal(delay0, 2000)
  const delayHigh = computeReconnectDelayMs(10, () => 1)
  assert.ok(delayHigh <= 36000)
  const delayLow = computeReconnectDelayMs(0, () => 0)
  assert.ok(delayLow >= 1600)

  const store = createRunBufferStore({ maxLines: 5, ttlMs: 1000, maxRuns: 2 })
  for (let i = 1; i <= 8; i += 1) {
    store.append('r1', 'stdout', `l${i}\n`, 100)
  }
  store.complete('r1', { type: 'run_end', ok: true, exitCode: 0 }, 100)
  const attached = store.get('r1', 500)
  assert.equal(attached.lines.length, 5)
  assert.equal(attached.lines[0].data, 'l4\n')
  assert.equal(attached.pendingCompletion.ok, true)
  assert.equal(store.get('r1', 1200), null)

  // Temp file registry cleanup
  const tmpFile = path.join(os.tmpdir(), `tool-note-test-${Date.now()}.kc`)
  fs.writeFileSync(tmpFile, 'temp', { mode: 0o600 })
  activeTempFiles.add(tmpFile)
  cleanupAllTempFiles()
  assert.equal(fs.existsSync(tmpFile), false)
})

test('TC-LEAK-04: createNodeWsClient sends Authorization Bearer header and exchanges frames', async () => {
  let receivedAuth = ''
  let receivedText = ''

  const server = http.createServer()
  server.on('upgrade', (req, socket) => {
    receivedAuth = req.headers.authorization || ''
    const key = req.headers['sec-websocket-key']
    const accept = crypto
      .createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64')
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    )
    socket.on('data', (chunk) => {
      const { frames } = parseWsFrames(chunk)
      for (const f of frames) {
        if (f.opcode === 0x1) {
          receivedText = f.payload.toString('utf8')
          const reply = Buffer.from('{"type":"pong-ok"}', 'utf8')
          socket.write(Buffer.concat([Buffer.from([0x81, reply.length]), reply]))
        }
      }
    })
  })

  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const { port } = server.address()

  try {
    let clientReply = ''
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('WS timeout')), 4000)
      const ws = createNodeWsClient(
        `ws://127.0.0.1:${port}/api/build/agent/ws`,
        { Authorization: 'Bearer tnm_test_secret_token_123456' },
        {
          onOpen: () => {
            ws.sendJson({ type: 'agent_status', activeRuns: 0 })
          },
          onMessage: (text) => {
            clientReply = text
            clearTimeout(timer)
            ws.close(1000)
            resolve()
          },
          onError: (err) => {
            clearTimeout(timer)
            reject(err)
          },
        },
      )
    })
    assert.equal(receivedAuth, 'Bearer tnm_test_secret_token_123456')
    assert.equal(JSON.parse(receivedText).type, 'agent_status')
    assert.equal(JSON.parse(clientReply).type, 'pong-ok')
  } finally {
    server.close()
  }
})

test('scanWorkspaceDirs discovers nested FE/BE markers and hintName while skipping node_modules and .git', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tool-note-ws-scan-'))
  try {
    const feDir = path.join(root, 'apps', 'fe-portal')
    const beDir = path.join(root, 'services', 'orders')
    const ignoredDir = path.join(feDir, 'node_modules', 'ignored-pkg')
    const gitDir = path.join(root, '.git', 'hooks')
    fs.mkdirSync(feDir, { recursive: true })
    fs.mkdirSync(beDir, { recursive: true })
    fs.mkdirSync(ignoredDir, { recursive: true })
    fs.mkdirSync(gitDir, { recursive: true })

    fs.writeFileSync(
      path.join(feDir, 'package.json'),
      JSON.stringify({ name: '@acme/fe-admin', version: '1.0.0' }),
    )
    fs.writeFileSync(path.join(feDir, 'vite.config.ts'), 'export default {}')
    fs.writeFileSync(path.join(feDir, 'Dockerfile'), 'FROM node:20')

    fs.writeFileSync(
      path.join(beDir, 'pom.xml'),
      `<project>
        <parent>
          <groupId>com.acme</groupId>
          <artifactId>parent-pom</artifactId>
          <version>1.0.0</version>
        </parent>
        <artifactId>order-service</artifactId>
      </project>`,
    )
    fs.writeFileSync(path.join(beDir, 'Dockerfile'), 'FROM eclipse-temurin:21')

    fs.writeFileSync(
      path.join(ignoredDir, 'package.json'),
      JSON.stringify({ name: 'ignored-pkg' }),
    )

    const dirs = scanWorkspaceDirs(root, { maxDepth: 3, maxDirs: 200 })
    const fe = dirs.find((d) => d.relPath === 'apps/fe-portal')
    const be = dirs.find((d) => d.relPath === 'services/orders')
    const ignored = dirs.find((d) => d.relPath.includes('node_modules'))
    const git = dirs.find((d) => d.relPath.includes('.git'))

    assert.ok(fe, 'should find apps/fe-portal')
    assert.equal(fe.hintName, '@acme/fe-admin')
    assert.ok(fe.markers.includes('package.json'))
    assert.ok(fe.markers.includes('vite.config.ts'))
    assert.ok(fe.markers.includes('Dockerfile'))

    assert.ok(be, 'should find services/orders')
    assert.equal(be.hintName, 'order-service')
    assert.ok(be.markers.includes('pom.xml'))
    assert.ok(be.markers.includes('Dockerfile'))

    assert.equal(ignored, undefined, 'must skip node_modules')
    assert.equal(git, undefined, 'must skip .git')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('createRunBufferStore tracks metadata via start/complete/list and prunes expired runs', () => {
  const store = createRunBufferStore({ maxLines: 5, ttlMs: 1000, maxRuns: 10 })
  store.start('r1', { title: 'FE Core · SIT', cwd: 'C:\\Work\\fe', shell: 'git-bash', isExec: false, startedAt: 100 }, 100)
  store.append('r1', 'stdout', 'line 1\n', 110)
  store.start('r2', { title: 'BE API · UAT', cwd: 'C:\\Work\\be', shell: 'git-bash', isExec: false, startedAt: 200 }, 200)
  store.append('r2', 'stdout', 'building...\n', 210)
  store.complete('r1', { type: 'run_end', runId: 'r1', ok: true, aborted: false, durationMs: 500 }, 600)

  const list = store.list(700)
  assert.equal(list.length, 2)
  assert.equal(list[0].runId, 'r2')
  assert.equal(list[0].active, true)
  assert.equal(list[0].title, 'BE API · UAT')
  assert.equal(list[0].status, 'running')
  assert.equal(list[1].runId, 'r1')
  assert.equal(list[1].active, false)
  assert.equal(list[1].status, 'success')
  assert.equal(list[1].durationMs, 500)

  // After TTL expires, completed r1 is pruned while active r2 stays
  const afterTtl = store.list(1700)
  assert.equal(afterTtl.length, 1)
  assert.equal(afterTtl[0].runId, 'r2')
})

test('createSleepWakeDetector fires on wall-clock jump and ignores normal ticks', () => {
  let fakeNow = 1000
  const jumps = []
  const detector = createSleepWakeDetector({
    intervalMs: 60000,
    jumpThresholdMs: 15000,
    nowFn: () => fakeNow,
    onWake: (elapsed) => jumps.push(elapsed),
  })
  try {
    fakeNow += 5000
    assert.equal(detector.checkNow(), false)
    assert.equal(jumps.length, 0)

    fakeNow += 25000
    assert.equal(detector.checkNow(), true)
    assert.deepEqual(jumps, [25000])

    fakeNow += 4000
    assert.equal(detector.checkNow(), false)
    assert.equal(jumps.length, 1)
  } finally {
    detector.stop()
  }
})

test('createRunBufferStore tracks steps and getAttachPayload caps serialized line bytes', () => {
  const store = createRunBufferStore({ maxLines: 500, ttlMs: 10000, maxRuns: 5 })
  store.start('r-cap', { title: 'Big Output', cwd: '/work', shell: 'bash', isExec: false, startedAt: 100 }, 100)
  store.setSteps('r-cap', [
    { id: 's1', label: 'Build', status: 'pending' },
    { id: 's2', label: 'Push', status: 'pending' },
  ], 100)
  store.updateStep('r-cap', 's1', { status: 'success', durationMs: 250 }, 350)
  store.updateStep('r-cap', 's2', { status: 'running' }, 360)

  for (let i = 0; i < 100; i += 1) {
    store.append('r-cap', 'stdout', `LINE-${String(i).padStart(3, '0')}: ${'x'.repeat(120)}\n`, 400 + i)
  }
  const attached = store.getAttachPayload('r-cap', { maxBytes: 2000, now: 600 })
  assert.ok(attached)
  assert.equal(attached.linesTruncated, true)
  assert.ok(attached.lines.length > 0 && attached.lines.length < 100)
  assert.ok(attached.lines[attached.lines.length - 1].data.startsWith('LINE-099:'))
  const totalBytes = attached.lines.reduce((s, l) => s + Buffer.byteLength(JSON.stringify(l), 'utf8') + 1, 0)
  assert.ok(totalBytes <= 2000)
  assert.deepEqual(attached.steps, [
    { id: 's1', label: 'Build', status: 'success', durationMs: 250 },
    { id: 's2', label: 'Push', status: 'running' },
  ])
})

test('createNodeWsClient handles fragmented UTF-8 with interleaved ping, bundled 101+frame, immediate close in onOpen, and pingNow timeout', async () => {
  const encodeServerFrame = (fin, opcode, buf) => {
    const first = (fin ? 0x80 : 0x00) | (opcode & 0x0f)
    const len = buf.length
    if (len < 126) return Buffer.concat([Buffer.from([first, len]), buf])
    const hdr = Buffer.alloc(4)
    hdr[0] = first
    hdr[1] = 126
    hdr.writeUInt16BE(len, 2)
    return Buffer.concat([hdr, buf])
  }

  let mode = 'bundled-frag'
  let receivedPong = false
  const server = http.createServer()
  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key']
    const accept = crypto
      .createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64')
    const headers = `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`

    if (mode === 'bundled-frag') {
      // Bundle HTTP 101 + fragmented UTF-8 message interrupted by server Ping
      const part1 = Buffer.from('xin chào ', 'utf8')
      const part2 = Buffer.from('realtime 🚀', 'utf8')
      const combined = Buffer.concat([
        Buffer.from(headers, 'utf8'),
        encodeServerFrame(false, 0x1, part1),
        encodeServerFrame(true, 0x9, Buffer.from('p1')),
        encodeServerFrame(true, 0x0, part2),
      ])
      socket.write(combined)
      socket.on('data', (chunk) => {
        const { frames } = parseWsFrames(chunk)
        for (const f of frames) {
          if (f.opcode === 0xa && f.payload.toString('utf8') === 'p1') {
            receivedPong = true
          }
        }
      })
      return
    }

    socket.write(headers)
  })

  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const { port } = server.address()

  try {
    // 1. Bundled 101 + fragmented UTF-8 + interleaved ping
    const gotText = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('frag timeout')), 3000)
      const ws = createNodeWsClient(`ws://127.0.0.1:${port}/ws`, {}, {
        onMessage: (text) => {
          clearTimeout(timer)
          ws.close(1000)
          resolve(text)
        },
        onError: (err) => {
          clearTimeout(timer)
          reject(err)
        },
      })
    })
    await new Promise((r) => setTimeout(r, 30))
    assert.equal(gotText, 'xin chào realtime 🚀')
    assert.equal(receivedPong, true)

    // 2. Closing immediately inside onOpen does not throw or leak timers
    mode = 'immediate-close'
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('immediate-close timeout')), 3000)
      const ws = createNodeWsClient(`ws://127.0.0.1:${port}/ws`, {}, {
        pingMs: 20,
        onOpen: () => {
          ws.close(1000, 'bye')
        },
        onClose: (code) => {
          clearTimeout(timer)
          assert.equal(code, 1000)
          resolve()
        },
      })
    })

    // 3. pingNow() times out and closes dead socket when peer never sends Pong
    mode = 'no-pong'
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('pingNow timeout test hung')), 3000)
      let sawTimeoutErr = false
      const ws = createNodeWsClient(`ws://127.0.0.1:${port}/ws`, {}, {
        pingMs: 60000,
        onOpen: () => {
          assert.equal(ws.pingNow(60), true)
        },
        onError: (err) => {
          if (/pong timeout/i.test(err.message)) sawTimeoutErr = true
        },
        onClose: (code) => {
          clearTimeout(timer)
          assert.equal(code, 1006)
          assert.equal(sawTimeoutErr, true)
          resolve()
        },
      })
    })
  } finally {
    server.close()
  }
})

test('clean Windows installer CLI flags, registry commands, netstat PID parsing, and script safety', () => {
  const parsed = parseArgs(['--install', '--daemon', '--uninstall', '--port', '18000', 'toolnote-agent://start'])
  assert.equal(parsed.install, true)
  assert.equal(parsed.daemon, true)
  assert.equal(parsed.uninstall, true)
  assert.equal(parsed.port, 18000)

  const forwarded = buildForwardAgentArgs(['--install', '--port', '18000', '--daemon', 'toolnote-agent://start', '--strict-pair'])
  assert.deepEqual(forwarded, ['--port', '18000', '--strict-pair'])

  assert.equal(getDefaultInstallDir('C:\\Users\\Alice'), path.join('C:\\Users\\Alice', '.tool-note'))

  const regCmds = buildWindowsRegistryCommands('C:\\Program Files\\nodejs\\node.exe', 'C:\\Users\\Alice\\.tool-note\\tool-build-agent.mjs')
  assert.equal(regCmds.length, 4)
  for (const argv of regCmds) {
    assert.ok(Array.isArray(argv))
    const joined = argv.join(' ')
    assert.ok(!/\.vbs/i.test(joined))
    assert.ok(!/wscript\.exe/i.test(joined))
  }
  assert.ok(regCmds[2].includes('"C:\\Program Files\\nodejs\\node.exe" "C:\\Users\\Alice\\.tool-note\\tool-build-agent.mjs" --daemon'))
  assert.ok(regCmds[3].includes('"C:\\Program Files\\nodejs\\node.exe" "C:\\Users\\Alice\\.tool-note\\tool-build-agent.mjs" --daemon'))

  const netstatSample = [
    '  TCP    127.0.0.1:17420        0.0.0.0:0              LISTENING       14320',
    '  TCP    127.0.0.1:17420        127.0.0.1:51234        ESTABLISHED     14320',
    '  TCP    127.0.0.1:17421        0.0.0.0:0              LISTENING       99999',
    '  TCP    0.0.0.0:18080          0.0.0.0:0              LISTENING       5555',
    '  TCP    [::1]:19000            [::]:0                 LISTENING       7777',
  ].join('\r\n')
  assert.equal(parseNetstatListeningPid(netstatSample, 17420), 14320)
  assert.equal(parseNetstatListeningPid(netstatSample, 18080), 5555)
  assert.equal(parseNetstatListeningPid(netstatSample, 19000), 7777)
  assert.equal(parseNetstatListeningPid(netstatSample, 51234), null)
  assert.equal(parseNetstatListeningPid(netstatSample, 12345), null)

  // Origin sanitization
  assert.equal(resolveAgentScriptUrl('https://thangdo-note.pages.dev/'), 'https://thangdo-note.pages.dev/tool-build-agent.mjs')
  assert.equal(resolveAgentScriptUrl('http://localhost:5173'), 'http://localhost:5173/tool-build-agent.mjs')
  assert.equal(resolveAgentScriptUrl('https://evil.example.com" & calc'), 'https://thangdo-note.pages.dev/tool-build-agent.mjs')
  assert.equal(resolveAgentScriptUrl('tauri://localhost'), 'https://thangdo-note.pages.dev/tool-build-agent.mjs')

  // Clean .bat content: no AV-flagged dropper patterns
  const bat = buildWindowsInstallerBatContent('https://thangdo-note.pages.dev')
  for (const forbidden of [
    /powershell/i,
    /ExecutionPolicy/i,
    /FromBase64String/i,
    /WScript\.Shell/i,
    /wscript\.exe/i,
    /\.vbs/i,
    /reg\s+add/i,
    /Stop-Process/i,
    /Get-CimInstance/i,
    /___PAYLOAD/i,
  ]) {
    assert.ok(!forbidden.test(bat), `Installer .bat must not match ${forbidden}`)
  }
  assert.ok(bat.includes('curl.exe -fsSL "https://thangdo-note.pages.dev/tool-build-agent.mjs" -o "%DIR%\\tool-build-agent.mjs"'))
  assert.ok(bat.includes('node "%DIR%\\tool-build-agent.mjs" --install'))
  assert.ok(bat.includes('\r\n'))

  // Short web-hosted install commands (no .bat/.sh download needed)
  assert.equal(resolveInstallerOrigin('https://thangdo-note.pages.dev/'), 'https://thangdo-note.pages.dev')
  assert.equal(
    buildWindowsInstallCommand('https://thangdo-note.pages.dev'),
    'irm https://thangdo-note.pages.dev/install.ps1 | iex',
  )
  assert.equal(
    buildWindowsInstallCommand('http://localhost:5173'),
    "$env:TOOL_NOTE_BASE_URL='http://localhost:5173'; irm http://localhost:5173/install.ps1 | iex",
  )
  assert.equal(
    buildWindowsInstallCommand('https://evil.example.com";id'),
    'irm https://thangdo-note.pages.dev/install.ps1 | iex',
  )
  assert.equal(
    buildUnixInstallCommand('https://thangdo-note.pages.dev'),
    'curl -fsSL https://thangdo-note.pages.dev/install.sh | bash',
  )
  assert.equal(
    buildUnixInstallCommand('http://localhost:5173'),
    "TOOL_NOTE_BASE_URL='http://localhost:5173' curl -fsSL http://localhost:5173/install.sh | bash",
  )

  // Verify hosted public/install.ps1 and public/install.sh are clean and delegate to --install
  const rootDir = path.resolve(import.meta.dirname, '..')
  const ps1 = fs.readFileSync(path.join(rootDir, 'public', 'install.ps1'), 'utf8')
  const publicSh = fs.readFileSync(path.join(rootDir, 'public', 'install.sh'), 'utf8')
  for (const scriptContent of [ps1, publicSh]) {
    assert.ok(scriptContent.includes('--install'))
    for (const forbidden of [
      /ExecutionPolicy/i,
      /\bBypass\b/i,
      /FromBase64String/i,
      /WScript\.Shell/i,
      /wscript\.exe/i,
      /\.vbs/i,
      /reg\s+add/i,
      /Stop-Process/i,
    ]) {
      assert.ok(!forbidden.test(scriptContent), `Hosted installer must not match ${forbidden}`)
    }
  }

  // Clean Unix .sh installer
  const sh = buildUnixInstallerShContent('https://thangdo-note.pages.dev')
  assert.ok(sh.includes('curl -fsSL "https://thangdo-note.pages.dev/tool-build-agent.mjs" -o "$DIR/tool-build-agent.mjs"'))
  assert.ok(sh.includes('node "$DIR/tool-build-agent.mjs" --install'))
})
