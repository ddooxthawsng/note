import { codedError, writeRawAtomic } from './state.mjs'
import { killProcessTree, resolveSpawnCommand, sanitizeCliEnv } from './providers.mjs'
import { spawn } from 'node:child_process'
import { AGENT_VERSION, MAX_OUTPUT_BYTES } from './config.mjs'
import { join } from 'node:path'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'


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

export function parseReviewVerdict(raw) {
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (!text) throw codedError('SCHEMA_ERROR', 'Reviewer trả về kết quả rỗng.')
  let parsed = null
  try {
    parsed = JSON.parse(text)
  } catch {
    parsed = null
  }
  if (parsed) {
    const direct = tryExtractVerdictObject(parsed)
    if (direct) return direct
    // Unwrap Claude/Gemini JSON envelope formats.
    const nested = typeof parsed.result === 'string'
      ? parsed.result
      : typeof parsed.response === 'string'
        ? parsed.response
        : typeof parsed.output === 'string'
          ? parsed.output
          : null
    if (nested) return parseReviewVerdict(nested)
  }
  const fenceRe = /```(?:json)?\s*([\s\S]*?)```/gi
  let match
  let lastBlock = null
  while ((match = fenceRe.exec(text)) !== null) {
    lastBlock = match[1].trim()
  }
  if (lastBlock) {
    try {
      const obj = tryExtractVerdictObject(JSON.parse(lastBlock))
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

export function spawnCliProcess({ cmd, args, cwd, env, stdinText, timeoutMs = 180_000, signal, onOutput }) {
  return new Promise((resolvePromise, rejectPromise) => {
    let settled = false
    const done = (err, res) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (signal) signal.removeEventListener('abort', onAbort)
      if (err) rejectPromise(err)
      else resolvePromise(res)
    }
    const resolved = resolveSpawnCommand(cmd, args)
    const child = spawn(resolved.cmd, resolved.args, {
      cwd,
      env,
      shell: false,
      windowsHide: true,
      windowsVerbatimArguments: false,
      detached: process.platform !== 'win32',
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    const stdoutChunks = []
    const stderrChunks = []
    let stdoutBytes = 0
    let stderrBytes = 0
    let truncated = false
    child.stdout.on('data', chunk => {
      if (onOutput) onOutput('stdout', chunk.toString('utf8'))
      if (stdoutBytes >= MAX_OUTPUT_BYTES) { truncated = true; return }
      const slice = chunk.subarray(0, MAX_OUTPUT_BYTES - stdoutBytes)
      stdoutChunks.push(slice)
      stdoutBytes += slice.length
    })
    child.stderr.on('data', chunk => {
      if (onOutput) onOutput('stderr', chunk.toString('utf8'))
      if (stderrBytes >= MAX_OUTPUT_BYTES) { truncated = true; return }
      const slice = chunk.subarray(0, MAX_OUTPUT_BYTES - stderrBytes)
      stderrChunks.push(slice)
      stderrBytes += slice.length
    })
    const onAbort = () => {
      killProcessTree(child)
      done(codedError('ABORTED', 'Tiến trình CLI đã bị dừng theo yêu cầu.'))
    }
    if (signal) {
      if (signal.aborted) return onAbort()
      signal.addEventListener('abort', onAbort, { once: true })
    }
    const timer = setTimeout(() => {
      killProcessTree(child)
      done(codedError('TIMEOUT', 'Tiến trình CLI vượt quá thời gian chờ.'))
    }, timeoutMs)
    child.on('error', err => done(codedError('SPAWN_ERROR', err.message || 'Không thể chạy lệnh CLI.')))
    child.on('close', code => {
      done(null, {
        code: code ?? -1,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
        truncated,
      })
    })
    if (stdinText !== undefined && stdinText !== null) {
      child.stdin.write(stdinText)
    }
    child.stdin.end()
  })
}

function runCodexStdio({ cmd, args, cwd, env, model, mode, promptText, timeoutMs, signal, onOutput }) {
  return new Promise((resolvePromise, rejectPromise) => {
    let settled = false
    const finish = (err, val) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (signal) signal.removeEventListener('abort', onAbort)
      killProcessTree(child)
      if (err) rejectPromise(err)
      else resolvePromise(val)
    }
    const resolved = resolveSpawnCommand(cmd, args.length ? args : ['app-server'])
    const child = spawn(resolved.cmd, resolved.args, {
      cwd,
      env,
      shell: false,
      windowsHide: true,
      windowsVerbatimArguments: false,
      detached: process.platform !== 'win32',
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let lineBuf = ''
    let stderrBuf = ''
    let threadId = null
    let collected = ''
    const send = obj => {
      try {
        child.stdin.write(JSON.stringify(obj) + '\n')
      } catch { /* child closed */ }
    }
    const interruptAndFail = (code, msg) => {
      if (threadId) send({ method: 'turn/interrupt', params: { threadId } })
      finish(codedError(code, msg))
    }
    const onAbort = () => interruptAndFail('ABORTED', 'Codex CLI bị dừng theo yêu cầu.')
    if (signal) {
      if (signal.aborted) return onAbort()
      signal.addEventListener('abort', onAbort, { once: true })
    }
    const timer = setTimeout(() => interruptAndFail('TIMEOUT', 'Codex CLI vượt quá thời gian chờ.'), timeoutMs)

    child.stderr.on('data', chunk => {
      const txt = chunk.toString('utf8')
      if (onOutput) onOutput('stderr', txt)
      if (stderrBuf.length < MAX_OUTPUT_BYTES) stderrBuf += txt.slice(0, MAX_OUTPUT_BYTES - stderrBuf.length)
    })
    child.stdout.on('data', chunk => {
      lineBuf += chunk.toString('utf8')
      let nl
      while ((nl = lineBuf.indexOf('\n')) !== -1) {
        const line = lineBuf.slice(0, nl).trim()
        lineBuf = lineBuf.slice(nl + 1)
        if (!line) continue
        let msg
        try { msg = JSON.parse(line) } catch { continue }
        if (msg.id === 1) {
          if (msg.error) return finish(codedError('CLI_FAILED', msg.error.message || 'Codex initialize lỗi.'))
          send({ method: 'initialized', params: {} })
          const startParams = {
            cwd,
            ephemeral: true,
            sandbox: mode === 'write' ? 'workspace-write' : 'read-only',
            approvalPolicy: 'never',
          }
          if (model) startParams.model = model
          send({ id: 2, method: 'thread/start', params: startParams })
        } else if (msg.id === 2) {
          if (msg.error) return finish(codedError('CLI_FAILED', msg.error.message || 'Codex thread/start lỗi.'))
          threadId = msg.result?.thread?.id || msg.result?.threadId || msg.result?.id
          if (!threadId) return finish(codedError('CLI_FAILED', 'Codex không trả về threadId.'))
          send({
            id: 3,
            method: 'turn/start',
            params: { threadId, input: [{ type: 'text', text: promptText }] },
          })
        } else if (msg.id === 3 && msg.error) {
          return finish(codedError('CLI_FAILED', msg.error.message || 'Codex turn/start lỗi.'))
        } else if (msg.method === 'item/agentMessage/delta' || msg.method === 'turn/delta') {
          const delta = msg.params?.delta || msg.params?.text || ''
          if (typeof delta === 'string') {
            if (onOutput) onOutput('stdout', delta)
            if (collected.length < MAX_OUTPUT_BYTES) {
              collected += delta.slice(0, MAX_OUTPUT_BYTES - collected.length)
            }
          }
        } else if (msg.method === 'turn/completed') {
          if (msg.params?.error) return finish(codedError('CLI_FAILED', msg.params.error.message || 'Codex turn thất bại.'))
          const finalText = collected || msg.params?.output || msg.params?.lastMessage || ''
          return finish(null, { code: 0, raw: finalText, stdout: finalText, stderr: stderrBuf })
        }
      }
    })
    child.on('error', err => finish(codedError('SPAWN_ERROR', err.message || 'Không chạy được Codex CLI.')))
    child.on('close', code => {
      if (!settled) {
        if (code === 0 && collected) finish(null, { code: 0, raw: collected, stdout: collected, stderr: stderrBuf })
        else finish(codedError('CLI_FAILED', `Codex thoát với mã ${code}`))
      }
    })
    send({
      id: 1,
      method: 'initialize',
      params: { clientInfo: { name: 'faro-workspace-agent', version: AGENT_VERSION } },
    })
  })
}

export async function runProviderStep({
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
  const safeStep = String(stepId || 'step').replace(/[^a-zA-Z0-9_-]/g, '')
  const safeAttempt = Number(attempt) || 1
  const artifactsDir = join(rDir, 'artifacts')
  mkdirSync(artifactsDir, { recursive: true, mode: 0o700 })
  const promptFile = join(artifactsDir, `.prompt-${safeStep}-${safeAttempt}.md`)
  const outputFile = join(artifactsDir, `.out-${safeStep}-${safeAttempt}.txt`)
  writeRawAtomic(promptFile, promptText)
  rmSync(outputFile, { force: true })

  const env = sanitizeCliEnv()
  const timeoutMs = (provider.timeoutSec || 180) * 1000
  let res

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
    })
  } else if (provider.kind === 'claude-cli') {
    const args = [
      '-p', promptText,
      '--output-format', 'json',
      '--permission-mode', mode === 'write' ? 'acceptEdits' : 'plan',
      ...(model ? ['--model', model] : []),
      ...(provider.args || []),
    ]
    res = await spawnCliProcess({ cmd: provider.cmd, args, cwd: workingDir, env, timeoutMs, signal, onOutput })
    res.raw = res.stdout
  } else if (provider.kind === 'gemini-cli') {
    const args = [
      '-p', promptText,
      '--output-format', 'json',
      ...(model ? ['-m', model] : []),
      ...(provider.args || []),
    ]
    res = await spawnCliProcess({ cmd: provider.cmd, args, cwd: workingDir, env, timeoutMs, signal, onOutput })
    res.raw = res.stdout
  } else if (provider.kind === 'generic-cli') {
    const templateArgs = mode === 'write' && provider.writeArgs?.length
      ? provider.writeArgs
      : mode === 'read' && provider.readArgs?.length
        ? provider.readArgs
        : (provider.args || [])
    const vars = { workingDir, mode, role: role || '', promptFile, outputFile, model: model || '' }
    const args = templateArgs.map(a => expandTemplate(a, vars))
    const stdinText = provider.stdin
      ? JSON.stringify({ workingDir, mode, role, promptFile, outputFile, model: model || '', prompt: promptText })
      : null
    res = await spawnCliProcess({ cmd: provider.cmd, args, cwd: workingDir, env, stdinText, timeoutMs, signal, onOutput })
    res.raw = existsSync(outputFile) && statSync(outputFile).size > 0
      ? readFileSync(outputFile, 'utf8')
      : res.stdout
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
  }))

  if (res.code !== 0) {
    throw codedError('CLI_FAILED', `CLI '${provider.id}' thất bại (exit ${res.code}).`)
  }
  return res
}

export async function runTestPreset({ preset, workingDir, signal, onOutput }) {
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
  })
  return {
    ok: res.code === 0,
    passed: res.code === 0 ? 1 : 0,
    total: 1,
    code: res.code,
    stdout: res.stdout,
    stderr: res.stderr,
  }
}
