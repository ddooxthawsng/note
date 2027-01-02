import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { parseWsFrames } from '../public/tool-build-agent.mjs'

const AGENT_PATH = path.resolve(import.meta.dirname, '..', 'public', 'tool-build-agent.mjs')

function encodeServerWsFrame(opcode, payloadBuffer) {
  const buf = Buffer.isBuffer(payloadBuffer) ? payloadBuffer : Buffer.from(payloadBuffer || '', 'utf8')
  const len = buf.length
  const first = 0x80 | (opcode & 0x0f)
  let header
  if (len < 126) {
    header = Buffer.from([first, len])
  } else if (len < 65536) {
    header = Buffer.alloc(4)
    header[0] = first
    header[1] = 126
    header.writeUInt16BE(len, 2)
  } else {
    header = Buffer.alloc(10)
    header[0] = first
    header[1] = 127
    header.writeBigUInt64BE(BigInt(len), 2)
  }
  return Buffer.concat([header, buf])
}

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer()
    s.listen(0, '127.0.0.1', () => {
      const addr = s.address()
      s.close(() => resolve(addr.port))
    })
    s.on('error', reject)
  })
}

function createMockHubServer() {
  const server = http.createServer()
  let agentSockets = []
  let messages = []
  let nextRejectStatus = 0
  const waiters = []

  const notifyWaiters = () => {
    for (let i = waiters.length - 1; i >= 0; i -= 1) {
      const w = waiters[i]
      if (w.pred()) {
        waiters.splice(i, 1)
        clearTimeout(w.timer)
        w.resolve(w.value())
      }
    }
  }

  server.on('upgrade', (req, socket) => {
    if (nextRejectStatus > 0) {
      const code = nextRejectStatus
      nextRejectStatus = 0
      socket.write(`HTTP/1.1 ${code} Rejected\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`)
      socket.end()
      return
    }
    const key = req.headers['sec-websocket-key']
    const accept = crypto
      .createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64')
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    )
    const conn = {
      socket,
      auth: req.headers.authorization || '',
      rx: Buffer.alloc(0),
      sendJson(obj) {
        if (socket.destroyed) return
        socket.write(encodeServerWsFrame(0x1, Buffer.from(JSON.stringify(obj), 'utf8')))
      },
      close(code = 1000, reason = '') {
        if (socket.destroyed) return
        const reasonBuf = Buffer.from(reason, 'utf8')
        const payload = Buffer.alloc(2 + reasonBuf.length)
        payload.writeUInt16BE(code, 0)
        reasonBuf.copy(payload, 2)
        socket.write(encodeServerWsFrame(0x8, payload))
        socket.end()
      },
      destroy() {
        socket.destroy()
      },
    }
    agentSockets.push(conn)
    notifyWaiters()

    socket.on('data', (chunk) => {
      conn.rx = Buffer.concat([conn.rx, chunk])
      let parsed
      try {
        parsed = parseWsFrames(conn.rx)
      } catch {
        conn.destroy()
        return
      }
      conn.rx = parsed.remainder
      for (const f of parsed.frames) {
        if (f.opcode === 0x9) {
          socket.write(encodeServerWsFrame(0xa, f.payload))
        } else if (f.opcode === 0x8) {
          conn.destroy()
          return
        } else if (f.opcode === 0x1) {
          try {
            const msg = JSON.parse(f.payload.toString('utf8'))
            messages.push(msg)
            notifyWaiters()
          } catch {
            // ignore
          }
        }
      }
    })

    socket.on('close', () => {
      agentSockets = agentSockets.filter((c) => c !== conn)
      notifyWaiters()
    })
    socket.on('error', () => {
      agentSockets = agentSockets.filter((c) => c !== conn)
      notifyWaiters()
    })
  })

  return {
    async start() {
      await new Promise((r) => server.listen(0, '127.0.0.1', r))
      return server.address().port
    },
    get agentSockets() {
      return agentSockets
    },
    get latestAgent() {
      return agentSockets[agentSockets.length - 1] || null
    },
    get messages() {
      return messages
    },
    clearMessages() {
      messages = []
    },
    rejectNextUpgrade(status) {
      nextRejectStatus = status
    },
    waitFor(pred, timeoutMs = 8000, label = 'condition') {
      if (pred()) return Promise.resolve(true)
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          const idx = waiters.findIndex((w) => w.timer === timer)
          if (idx >= 0) waiters.splice(idx, 1)
          reject(new Error(`Timeout waiting for ${label} after ${timeoutMs}ms`))
        }, timeoutMs)
        waiters.push({ pred, timer, resolve, value: () => true })
      })
    },
    async close() {
      for (const c of agentSockets) c.destroy()
      await new Promise((r) => server.close(() => r()))
    },
  }
}

async function startAgentHarness() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tool-note-rt-e2e-'))
  const workDir = path.join(tmpDir, 'work')
  const configFile = path.join(tmpDir, 'agent-config.json')
  const sampleFile = path.join(tmpDir, 'not-a-dir.txt')
  fs.mkdirSync(workDir, { recursive: true })
  fs.writeFileSync(sampleFile, 'hello', 'utf8')

  const hub = createMockHubServer()
  const hubPort = await hub.start()
  const agentPort = await getFreePort()
  const authToken = `test_agent_token_${crypto.randomBytes(12).toString('hex')}`
  const machineToken = `tnm_${crypto.randomBytes(16).toString('hex')}`
  const agentUrl = `http://127.0.0.1:${agentPort}`
  const hubUrl = `http://127.0.0.1:${hubPort}`

  const child = spawn(
    process.execPath,
    [
      AGENT_PATH,
      '--port',
      String(agentPort),
      '--token',
      authToken,
      '--config',
      configFile,
      '--cloud-api',
      hubUrl,
    ],
    {
      env: {
        ...process.env,
        USERPROFILE: tmpDir,
        HOME: tmpDir,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    },
  )

  const logs = []
  child.stdout.on('data', (c) => logs.push(c.toString('utf8')))
  child.stderr.on('data', (c) => logs.push(c.toString('utf8')))

  const headers = (extra = {}) => ({
    Authorization: `Bearer ${authToken}`,
    'Content-Type': 'application/json',
    ...extra,
  })

  const waitHealth = async () => {
    const deadline = Date.now() + 8000
    while (Date.now() < deadline) {
      try {
        const res = await fetch(`${agentUrl}/api/health`, {
          headers: { Authorization: `Bearer ${authToken}` },
        })
        if (res.ok) return res.json()
      } catch {
        // retry
      }
      await new Promise((r) => setTimeout(r, 80))
    }
    throw new Error(`Agent failed to start on ${agentUrl}. Logs:\n${logs.join('')}`)
  }

  await waitHealth()

  return {
    tmpDir,
    workDir,
    sampleFile,
    configFile,
    agentPort,
    agentUrl,
    hubPort,
    hubUrl,
    authToken,
    machineToken,
    hub,
    headers,
    async pair() {
      const res = await fetch(`${agentUrl}/api/cloud-pair`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({
          apiBaseUrl: hubUrl,
          machineToken,
          profileId: 'prof_e2e',
          profileName: 'E2E Laptop',
        }),
      })
      assert.equal(res.status, 200)
      return res.json()
    },
    async cleanup() {
      try {
        child.kill('SIGTERM')
      } catch {
        // ignore
      }
      await Promise.race([
        new Promise((r) => child.once('exit', r)),
        new Promise((r) => setTimeout(r, 2000)),
      ])
      if (child.exitCode === null) {
        try {
          child.kill('SIGKILL')
        } catch {
          // ignore
        }
      }
      await hub.close()
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 })
      } catch {
        // Windows may briefly keep cwd handles open after process termination
      }
    },
  }
}

async function readNdjsonResponse(res) {
  const text = await res.text()
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => JSON.parse(l))
}

function nodePrintCmd(jsCode) {
  return `"${process.execPath.replace(/\\/g, '/')}" -e "${jsCode.replace(/"/g, '\\"')}"`
}

test('E2E-1: Local POST /api/runs streams NDJSON locally AND mirrors realtime build_event + agent_status to Cloud Hub', async () => {
  const h = await startAgentHarness()
  try {
    const pairRes = await h.pair()
    assert.equal(pairRes.cloudConnected, true)
    assert.equal(pairRes.cloudError, null)
    assert.equal(h.hub.latestAgent?.auth, `Bearer ${h.machineToken}`)

    h.hub.clearMessages()
    const runRes = await fetch(`${h.agentUrl}/api/runs`, {
      method: 'POST',
      headers: h.headers(),
      body: JSON.stringify({
        originClientId: 'laptop-tab-1',
        title: 'Mirror Build E2E',
        cwd: h.workDir,
        shell: 'auto',
        steps: [
          {
            id: 's1',
            label: 'Echo 1',
            command: nodePrintCmd("console.log('local-mirror-ok')"),
            completesEnv: 'sit',
          },
        ],
      }),
    })
    assert.equal(runRes.status, 200)
    const localEvents = await readNdjsonResponse(runRes)
    const localStart = localEvents.find((e) => e.type === 'run_start')
    const localEnd = localEvents.find((e) => e.type === 'run_end')
    assert.ok(localStart)
    assert.equal(localStart.title, 'Mirror Build E2E')
    assert.equal(localStart.steps.length, 1)
    assert.equal(localEnd.ok, true)
    assert.deepEqual(localEnd.completedEnvs, ['sit'])

    await h.hub.waitFor(
      () =>
        h.hub.messages.some(
          (m) => m.type === 'build_event' && m.event?.type === 'run_end' && m.event?.runId === localStart.runId,
        ),
      5000,
      'mirrored run_end',
    )

    const mirrored = h.hub.messages.filter(
      (m) => m.type === 'build_event' && m.event?.runId === localStart.runId,
    )
    assert.ok(mirrored.every((m) => m.originClientId === 'laptop-tab-1'))
    assert.ok(mirrored.some((m) => m.event.type === 'run_start' && m.event.title === 'Mirror Build E2E' && m.event.steps?.length === 1))
    assert.ok(mirrored.some((m) => m.event.type === 'step_start' && m.event.stepId === 's1'))
    assert.ok(mirrored.some((m) => m.event.type === 'output' && m.event.data.includes('local-mirror-ok')))
    assert.ok(mirrored.some((m) => m.event.type === 'step_end' && m.event.exitCode === 0))
    assert.ok(mirrored.some((m) => m.event.type === 'run_end' && m.event.ok === true))

    const statuses = h.hub.messages.filter((m) => m.type === 'agent_status')
    assert.ok(statuses.some((s) => s.activeRuns === 1))
    assert.ok(statuses.some((s) => s.activeRuns === 0))
  } finally {
    await h.cleanup()
  }
})

test('E2E-2: Remote build_run streams live output and build_stop kills active process cleanly', async () => {
  const h = await startAgentHarness()
  try {
    await h.pair()
    await h.hub.waitFor(() => Boolean(h.hub.latestAgent), 5000, 'agent connected')
    h.hub.clearMessages()

    const runId = 'remote-stop-1'
    h.hub.latestAgent.sendJson({
      type: 'build_run',
      originClientId: 'mobile-tab-1',
      runId,
      title: 'Long Build',
      cwd: h.workDir,
      shell: 'auto',
      steps: [
        {
          id: 'sleep',
          label: 'Long step',
          command: nodePrintCmd("console.log('STARTED_LONG'); setInterval(()=>{}, 1000)"),
        },
      ],
    })

    await h.hub.waitFor(
      () =>
        h.hub.messages.some(
          (m) => m.type === 'build_event' && m.event?.runId === runId && m.event?.type === 'output' && m.event.data.includes('STARTED_LONG'),
        ),
      6000,
      'STARTED_LONG output',
    )

    h.hub.latestAgent.sendJson({ type: 'build_stop', runId })

    await h.hub.waitFor(
      () =>
        h.hub.messages.some(
          (m) => m.type === 'build_event' && m.event?.runId === runId && m.event?.type === 'run_end',
        ),
      6000,
      'aborted run_end',
    )
    const endMsg = h.hub.messages.find(
      (m) => m.type === 'build_event' && m.event?.runId === runId && m.event?.type === 'run_end',
    )
    assert.equal(endMsg.event.aborted, true)
    assert.equal(endMsg.event.ok, false)

    await h.hub.waitFor(
      () => h.hub.messages.filter((m) => m.type === 'agent_status').slice(-1)[0]?.activeRuns === 0,
      5000,
      'activeRuns back to 0',
    )
  } finally {
    await h.cleanup()
  }
})

test('E2E-3: Disconnect mid-build completes offline, reconnects, and recovers missed output via list_runs + run_attach', async () => {
  const h = await startAgentHarness()
  try {
    await h.pair()
    await h.hub.waitFor(() => Boolean(h.hub.latestAgent), 5000, 'agent connected')
    h.hub.clearMessages()

    const runId = 'mid-drop-run'
    h.hub.latestAgent.sendJson({
      type: 'build_run',
      originClientId: 'mobile-tab-2',
      runId,
      title: 'Survive Drop',
      cwd: h.workDir,
      shell: 'auto',
      steps: [
        {
          id: 's1',
          label: 'Delayed finish',
          command: nodePrintCmd("console.log('BEFORE_DROP'); setTimeout(()=>{console.log('WHILE_OFFLINE'); process.exit(0)}, 600)"),
        },
      ],
    })

    await h.hub.waitFor(
      () =>
        h.hub.messages.some(
          (m) => m.type === 'build_event' && m.event?.runId === runId && m.event?.type === 'output' && m.event.data.includes('BEFORE_DROP'),
        ),
      5000,
      'BEFORE_DROP output',
    )

    // Force-drop the Cloud WS (1006)
    const oldConn = h.hub.latestAgent
    oldConn.destroy()

    // Wait for agent to auto-reconnect on a NEW socket
    await h.hub.waitFor(
      () => h.hub.latestAgent && h.hub.latestAgent !== oldConn,
      8000,
      'agent reconnect',
    )
    // Give the offline build time to finish if still running
    await new Promise((r) => setTimeout(r, 900))
    h.hub.clearMessages()

    // Call list_runs
    h.hub.latestAgent.sendJson({ type: 'list_runs', reqId: 'req-list-1' })
    await h.hub.waitFor(
      () => h.hub.messages.some((m) => m.type === 'rpc_result' && m.reqId === 'req-list-1'),
      5000,
      'list_runs reply',
    )
    const listReply = h.hub.messages.find((m) => m.type === 'rpc_result' && m.reqId === 'req-list-1')
    assert.equal(listReply.ok, true)
    assert.ok(listReply.data.runs.some((r) => r.runId === runId && r.title === 'Survive Drop'))

    // Call run_attach
    h.hub.latestAgent.sendJson({ type: 'run_attach', reqId: 'req-attach-1', runId })
    await h.hub.waitFor(
      () => h.hub.messages.some((m) => m.type === 'rpc_result' && m.reqId === 'req-attach-1'),
      5000,
      'run_attach reply',
    )
    const attach = h.hub.messages.find((m) => m.type === 'rpc_result' && m.reqId === 'req-attach-1')
    assert.equal(attach.ok, true)
    const combined = attach.data.lines.map((l) => l.data).join('')
    assert.ok(combined.includes('BEFORE_DROP'))
    assert.ok(combined.includes('WHILE_OFFLINE'))
    assert.equal(attach.data.steps[0].status, 'success')
    assert.equal(attach.data.pendingCompletion?.ok, true)
  } finally {
    await h.cleanup()
  }
})

test('E2E-4: Heavy output (>250 KB) with secrets is masked and run_attach caps serialized payload safely', async () => {
  const h = await startAgentHarness()
  try {
    await h.pair()
    await h.hub.waitFor(() => Boolean(h.hub.latestAgent), 5000, 'agent connected')
    h.hub.clearMessages()

    const secret = 'ULTRA_SECRET_TOKEN_XYZ_987654'
    const runId = 'heavy-output-run'
    h.hub.latestAgent.sendJson({
      type: 'build_run',
      originClientId: 'mobile-tab-3',
      runId,
      title: 'Heavy Masked',
      cwd: h.workDir,
      shell: 'auto',
      maskedValues: [secret],
      steps: [
        {
          id: 'spam',
          label: 'Print 600 long lines',
          command: nodePrintCmd(`for (let i=0;i<600;i++) console.log('L'+i+' ${secret} '+'A'.repeat(450))`),
        },
      ],
    })

    await h.hub.waitFor(
      () => h.hub.messages.some((m) => m.type === 'build_event' && m.event?.runId === runId && m.event?.type === 'run_end'),
      10000,
      'heavy run_end',
    )
    const outputs = h.hub.messages.filter((m) => m.type === 'build_event' && m.event?.runId === runId && m.event?.type === 'output')
    const joined = outputs.map((o) => o.event.data).join('')
    assert.ok(joined.length > 250_000)
    assert.equal(joined.includes(secret), false)
    assert.ok(joined.includes('••••••'))

    h.hub.clearMessages()
    h.hub.latestAgent.sendJson({ type: 'run_attach', reqId: 'req-heavy-attach', runId })
    await h.hub.waitFor(
      () => h.hub.messages.some((m) => m.type === 'rpc_result' && m.reqId === 'req-heavy-attach'),
      5000,
      'heavy run_attach',
    )
    const attach = h.hub.messages.find((m) => m.type === 'rpc_result' && m.reqId === 'req-heavy-attach')
    assert.equal(attach.ok, true)
    assert.equal(attach.data.linesTruncated, true)
    const serializedBytes = Buffer.byteLength(JSON.stringify(attach), 'utf8')
    assert.ok(serializedBytes <= 220_000, `Expected <= 220KB, got ${serializedBytes}`)
    assert.equal(JSON.stringify(attach).includes(secret), false)
  } finally {
    await h.cleanup()
  }
})

test('E2E-5: Security, duplicate runId, empty exec, bad cwd, 4001/4002 close, /api/health wake, and /api/cloud-unpair', async () => {
  const h = await startAgentHarness()
  try {
    // Bad Host header rejected (403) using raw http.request
    const badHostStatus = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port: h.agentPort,
          path: '/api/health',
          headers: { Host: 'evil.rebind.example:17420', Authorization: `Bearer ${h.authToken}` },
        },
        (res) => {
          res.resume()
          resolve(res.statusCode)
        },
      )
      req.on('error', reject)
      req.end()
    })
    assert.equal(badHostStatus, 403)

    // Bad Origin rejected (403)
    const badOriginRes = await fetch(`${h.agentUrl}/api/health`, {
      headers: h.headers({ Origin: 'https://evil.example.com' }),
    })
    assert.equal(badOriginRes.status, 403)

    // Missing/wrong token rejected (401)
    const noAuthRes = await fetch(`${h.agentUrl}/api/health`)
    assert.equal(noAuthRes.status, 401)

    // Non-existent cwd & file-as-cwd return 400 without crashing agent
    const badCwdRes = await fetch(`${h.agentUrl}/api/runs`, {
      method: 'POST',
      headers: h.headers(),
      body: JSON.stringify({
        cwd: path.join(h.tmpDir, 'does-not-exist'),
        steps: [{ id: 's1', command: 'echo hi' }],
      }),
    })
    assert.equal(badCwdRes.status, 400)

    const fileCwdRes = await fetch(`${h.agentUrl}/api/runs`, {
      method: 'POST',
      headers: h.headers(),
      body: JSON.stringify({
        cwd: h.sampleFile,
        steps: [{ id: 's1', command: 'echo hi' }],
      }),
    })
    assert.equal(fileCwdRes.status, 400)

    // Pair successfully
    const pairOk = await h.pair()
    assert.equal(pairOk.cloudConnected, true)
    await h.hub.waitFor(() => Boolean(h.hub.latestAgent), 5000, 'agent connected')
    h.hub.clearMessages()

    // Duplicate runId rejected without clobbering active job
    h.hub.latestAgent.sendJson({
      type: 'build_run',
      runId: 'dup-id',
      cwd: h.workDir,
      steps: [{ id: 's1', command: nodePrintCmd("console.log('DUP_FIRST'); setTimeout(()=>console.log('DUP_DONE'), 400)") }],
    })
    await h.hub.waitFor(
      () => h.hub.messages.some((m) => m.type === 'build_event' && m.event?.runId === 'dup-id' && m.event?.type === 'output'),
      5000,
      'first dup output',
    )
    h.hub.latestAgent.sendJson({
      type: 'build_run',
      runId: 'dup-id',
      cwd: h.workDir,
      steps: [{ id: 's1', command: nodePrintCmd("console.log('DUP_SECOND')") }],
    })
    await h.hub.waitFor(
      () => h.hub.messages.some((m) => m.type === 'build_event' && m.event?.runId === 'dup-id' && m.event?.type === 'run_end' && /đang chạy/i.test(m.event?.error || '')),
      5000,
      'duplicate runId rejection',
    )
    // First job still finishes cleanly
    await h.hub.waitFor(
      () => h.hub.messages.some((m) => m.type === 'build_event' && m.event?.runId === 'dup-id' && m.event?.type === 'run_end' && m.event?.ok === true),
      5000,
      'first dup job completion',
    )

    // Empty build_exec rejected cleanly
    h.hub.latestAgent.sendJson({ type: 'build_exec', runId: 'empty-exec', cwd: h.workDir, command: '   ' })
    await h.hub.waitFor(
      () => h.hub.messages.some((m) => m.type === 'build_event' && m.event?.runId === 'empty-exec' && m.event?.type === 'run_end' && m.event?.ok === false),
      5000,
      'empty build_exec error',
    )

    // Close 4001 (revoked) stops reconnect & sets cloudError
    h.hub.latestAgent.close(4001, 'token_revoked')
    await new Promise((r) => setTimeout(r, 300))
    const healthAfter4001 = await (await fetch(`${h.agentUrl}/api/health`, { headers: h.headers() })).json()
    assert.equal(healthAfter4001.cloudConnected, false)
    assert.match(healthAfter4001.cloudError || '', /thu hồi/i)

    // Re-pair and test 4002 (replaced) stops old client
    await h.pair()
    h.hub.latestAgent.close(4002, 'replaced_by_new_connection')
    await new Promise((r) => setTimeout(r, 300))
    const healthAfter4002 = await (await fetch(`${h.agentUrl}/api/health`, { headers: h.headers() })).json()
    assert.equal(healthAfter4002.cloudConnected, false)
    assert.match(healthAfter4002.cloudError || '', /thay thế/i)

    // Re-pair, drop with 1006, verify /api/health wakes reconnect immediately
    await h.pair()
    const beforeWake = h.hub.latestAgent
    h.hub.rejectNextUpgrade(502)
    beforeWake.destroy()
    await new Promise((r) => setTimeout(r, 2500))
    // /api/health wakes any pending backoff timer
    await fetch(`${h.agentUrl}/api/health`, { headers: h.headers() })
    await h.hub.waitFor(() => h.hub.latestAgent && h.hub.latestAgent !== beforeWake, 6000, 'health wake reconnect')

    // /api/cloud-unpair cleanly closes WS
    const unpairRes = await fetch(`${h.agentUrl}/api/cloud-unpair`, { method: 'POST', headers: h.headers() })
    assert.equal(unpairRes.status, 200)
    await h.hub.waitFor(() => h.hub.agentSockets.length === 0, 4000, 'socket closed after unpair')
  } finally {
    await h.cleanup()
  }
})

test('E2E-6: Different tags run in parallel while duplicate/overlapping tag is rejected with BUILD_TAG_BUSY', async () => {
  const h = await startAgentHarness()
  try {
    const pairOk = await h.pair()
    assert.equal(pairOk.cloudConnected, true)
    await h.hub.waitFor(() => Boolean(h.hub.latestAgent), 5000, 'agent connected')
    h.hub.clearMessages()

    // Start fe-dmtc / sit (#1)
    h.hub.latestAgent.sendJson({
      type: 'build_run',
      runId: 'e2e-parallel-1',
      title: 'FE DMTC · SIT',
      templateNoteId: 'tpl-1',
      projectId: 'fe-dmtc',
      envId: 'sit',
      cwd: h.workDir,
      steps: [{ id: 's1', label: 'Wait 1', command: nodePrintCmd("console.log('PARALLEL_1_START'); setTimeout(()=>console.log('PARALLEL_1_END'), 8000)") }],
    })
    await h.hub.waitFor(
      () => h.hub.messages.some((m) => m.type === 'build_event' && m.event?.runId === 'e2e-parallel-1' && m.event?.type === 'output' && m.event.data.includes('PARALLEL_1_START')),
      5000,
      'build 1 started',
    )

    // Start be-dmtc / sit (#2) and fe-dmtc / uat (#3) concurrently -> ALL 3 run in parallel
    h.hub.latestAgent.sendJson({
      type: 'build_run',
      runId: 'e2e-parallel-2',
      title: 'BE DMTC · SIT',
      templateNoteId: 'tpl-1',
      projectId: 'be-dmtc',
      envId: 'sit',
      cwd: h.workDir,
      steps: [{ id: 's1', label: 'Wait 2', command: nodePrintCmd("console.log('PARALLEL_2_START'); setTimeout(()=>console.log('PARALLEL_2_END'), 8000)") }],
    })
    h.hub.latestAgent.sendJson({
      type: 'build_run',
      runId: 'e2e-parallel-3',
      title: 'FE DMTC · UAT',
      templateNoteId: 'tpl-1',
      projectId: 'fe-dmtc',
      envId: 'uat',
      cwd: h.workDir,
      steps: [{ id: 's1', label: 'Wait 3', command: nodePrintCmd("console.log('PARALLEL_3_START'); setTimeout(()=>console.log('PARALLEL_3_END'), 8000)") }],
    })
    await h.hub.waitFor(
      () =>
        h.hub.messages.some((m) => m.type === 'build_event' && m.event?.runId === 'e2e-parallel-2' && m.event?.type === 'output' && m.event.data.includes('PARALLEL_2_START')) &&
        h.hub.messages.some((m) => m.type === 'build_event' && m.event?.runId === 'e2e-parallel-3' && m.event?.type === 'output' && m.event.data.includes('PARALLEL_3_START')),
      5000,
      'builds 2 and 3 started concurrently',
    )

    // Overlapping combo fe-dmtc / sit+uat must be rejected with BUILD_TAG_BUSY
    h.hub.latestAgent.sendJson({
      type: 'build_run',
      runId: 'e2e-conflict-combo',
      title: 'FE DMTC · Build SIT + UAT',
      templateNoteId: 'tpl-1',
      projectId: 'fe-dmtc',
      envId: 'sit+uat',
      cwd: h.workDir,
      steps: [{ id: 's1', label: 'Should not start', command: nodePrintCmd("console.log('SHOULD_NOT_RUN')") }],
    })
    await h.hub.waitFor(
      () => h.hub.messages.some((m) => m.type === 'build_event' && m.event?.runId === 'e2e-conflict-combo' && m.event?.type === 'run_end'),
      5000,
      'overlapping combo rejected with BUILD_TAG_BUSY',
    )
    const busyEvt = h.hub.messages.find((m) => m.type === 'build_event' && m.event?.runId === 'e2e-conflict-combo' && m.event?.type === 'run_end')
    assert.ok(busyEvt)
    assert.equal(busyEvt.event.ok, false)
    assert.equal(busyEvt.event.code, 'BUILD_TAG_BUSY')
    assert.equal(busyEvt.event.activeRunId, 'e2e-parallel-1')

    // Concurrent quick build_exec still succeeds
    h.hub.latestAgent.sendJson({
      type: 'build_exec',
      runId: 'e2e-exec-concurrent',
      cwd: h.workDir,
      command: nodePrintCmd("console.log('EXEC_OK_WHILE_BUILDING')"),
    })
    await h.hub.waitFor(
      () => h.hub.messages.some((m) => m.type === 'build_event' && m.event?.runId === 'e2e-exec-concurrent' && m.event?.type === 'run_end'),
      5000,
      'concurrent build_exec finished',
    )
    const execEnd = h.hub.messages.find((m) => m.type === 'build_event' && m.event?.runId === 'e2e-exec-concurrent' && m.event?.type === 'run_end')
    assert.ok(execEnd)
    assert.equal(execEnd.event.ok, true)

    // Local HTTP GET /api/runs and GET /api/runs/:id reflect all 3 active parallel builds
    const runsRes = await fetch(`${h.agentUrl}/api/runs`, { headers: h.headers() })
    assert.equal(runsRes.status, 200)
    const runsJson = await runsRes.json()
    assert.equal(runsJson.activeBuilds, 3)
    assert.ok(Array.isArray(runsJson.activeBuildRunIds))
    assert.ok(runsJson.activeBuildRunIds.includes('e2e-parallel-1'))
    assert.ok(runsJson.activeBuildRunIds.includes('e2e-parallel-2'))
    assert.ok(runsJson.activeBuildRunIds.includes('e2e-parallel-3'))

    const attachRes = await fetch(`${h.agentUrl}/api/runs/e2e-parallel-1`, { headers: h.headers() })
    assert.equal(attachRes.status, 200)
    const attachJson = await attachRes.json()
    assert.equal(attachJson.runId, 'e2e-parallel-1')
    assert.equal(attachJson.active, true)
    assert.ok(Array.isArray(attachJson.lines) && attachJson.lines.some((l) => l.data.includes('PARALLEL_1_START')))

    // Stop all 3 builds and confirm activeBuilds resets to 0
    h.hub.latestAgent.sendJson({ type: 'build_stop', runId: 'e2e-parallel-1' })
    h.hub.latestAgent.sendJson({ type: 'build_stop', runId: 'e2e-parallel-2' })
    h.hub.latestAgent.sendJson({ type: 'build_stop', runId: 'e2e-parallel-3' })
    await h.hub.waitFor(
      () =>
        h.hub.messages.some((m) => m.type === 'build_event' && m.event?.runId === 'e2e-parallel-1' && m.event?.type === 'run_end') &&
        h.hub.messages.some((m) => m.type === 'build_event' && m.event?.runId === 'e2e-parallel-2' && m.event?.type === 'run_end') &&
        h.hub.messages.some((m) => m.type === 'build_event' && m.event?.runId === 'e2e-parallel-3' && m.event?.type === 'run_end'),
      5000,
      'all 3 builds stopped',
    )
    const runsAfterRes = await fetch(`${h.agentUrl}/api/runs`, { headers: h.headers() })
    const runsAfter = await runsAfterRes.json()
    assert.equal(runsAfter.activeBuilds, 0)
    assert.equal(runsAfter.activeBuildRunId, null)
    assert.deepEqual(runsAfter.activeBuildRunIds, [])
  } finally {
    await h.cleanup()
  }
})
