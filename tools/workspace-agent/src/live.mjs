import { MAX_DIFF_FILES, MAX_DIFF_TOTAL_BYTES, MAX_LCS_LINES, MAX_LIVE_BYTES, MAX_LIVE_CHUNKS, MAX_LIVE_RUN_STREAMS, liveRunStreams } from './config.mjs'
import { codedError, localPath, openJournal, readState } from './state.mjs'
import { loadCheckpointManifest } from './checkpoints.mjs'
import { countLineDelta, readCommitFile, validateWorkspaceRelPath } from './repository.mjs'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isUtf8 } from 'node:buffer'


function evictOldestInactiveStream() {
  if (liveRunStreams.size < MAX_LIVE_RUN_STREAMS) return
  for (const [k, s] of liveRunStreams) {
    if (!s.active) {
      if (s.cleanupTimer) clearTimeout(s.cleanupTimer)
      liveRunStreams.delete(k)
      return
    }
  }
  const firstKey = liveRunStreams.keys().next().value
  if (firstKey) {
    const old = liveRunStreams.get(firstKey)
    if (old?.cleanupTimer) clearTimeout(old.cleanupTimer)
    liveRunStreams.delete(firstKey)
  }
}

export function beginLiveStep(runId, meta = {}) {
  if (!runId || typeof runId !== 'string') return
  const existing = liveRunStreams.get(runId)
  if (existing?.cleanupTimer) clearTimeout(existing.cleanupTimer)
  if (!existing) evictOldestInactiveStream()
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
  })
}

export function appendLiveChunk(runId, stream, rawText) {
  const s = liveRunStreams.get(runId)
  if (!s) return
  const text = String(rawText || '')
  if (!text) return
  const normalized = text.length > 16384 ? text.slice(text.length - 16384) : text
  const bytes = Buffer.byteLength(normalized, 'utf8')
  s.seq += 1
  s.chunks.push({ seq: s.seq, ts: Date.now(), stream: stream === 'stderr' ? 'stderr' : (stream === 'system' ? 'system' : 'stdout'), text: normalized, bytes })
  s.totalBytes += bytes
  while (s.chunks.length > MAX_LIVE_CHUNKS || s.totalBytes > MAX_LIVE_BYTES) {
    const dropped = s.chunks.shift()
    if (!dropped) break
    s.totalBytes -= dropped.bytes
    s.truncated = true
  }
}

export function finishLiveStep(runId, summaryLine = '') {
  const s = liveRunStreams.get(runId)
  if (!s) return
  if (summaryLine) appendLiveChunk(runId, 'system', summaryLine)
  s.active = false
  if (s.cleanupTimer) clearTimeout(s.cleanupTimer)
  s.cleanupTimer = setTimeout(() => {
    const cur = liveRunStreams.get(runId)
    if (cur && !cur.active && cur.cleanupTimer) {
      liveRunStreams.delete(runId)
    }
  }, 60_000)
  s.cleanupTimer.unref?.()
}

export function readLiveRunStream(runId, afterSeq = 0) {
  if (typeof runId !== 'string' || !/^[a-zA-Z0-9-]{1,100}$/.test(runId)) {
    throw codedError('INVALID_PATH', 'runId không hợp lệ.')
  }
  const s = liveRunStreams.get(runId)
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
  const cursor = Math.max(0, Number(afterSeq) || 0)
  const oldestSeq = s.chunks.length ? s.chunks[0].seq : s.seq + 1
  const reset = cursor > s.seq || (cursor > 0 && cursor < oldestSeq - 1)
  const effectiveCursor = reset ? 0 : cursor
  const chunks = s.chunks
    .filter(c => c.seq > effectiveCursor)
    .map(({ seq, ts, stream, text }) => ({ seq, ts, stream, text }))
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

export function buildUnifiedDiff(oldText, newText, relPath, contextLines = 3) {
  const safePath = String(relPath || 'file').replace(/\\/g, '/')
  const oldLines = oldText === null || oldText === undefined ? [] : String(oldText).split(/\r?\n/)
  const newLines = newText === null || newText === undefined ? [] : String(newText).split(/\r?\n/)
  const header = [
    `--- ${oldText === null || oldText === undefined ? '/dev/null' : 'a/' + safePath}`,
    `+++ ${newText === null || newText === undefined ? '/dev/null' : 'b/' + safePath}`,
  ]
  if (oldLines.length === newLines.length && oldLines.every((l, i) => l === newLines[i])) {
    return header.join('\n')
  }
  let prefix = 0
  while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) prefix++
  let suffix = 0
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) suffix++

  const midOld = oldLines.slice(prefix, oldLines.length - suffix)
  const midNew = newLines.slice(prefix, newLines.length - suffix)

  if (midOld.length * midNew.length > MAX_LCS_LINES * 400 || midOld.length > MAX_LCS_LINES || midNew.length > MAX_LCS_LINES) {
    const startOld = Math.max(1, prefix + 1)
    const startNew = Math.max(1, prefix + 1)
    const body = [
      `@@ -${startOld},${midOld.length} +${startNew},${midNew.length} @@ (compact diff)`,
      ...midOld.slice(0, 120).map(l => '-' + l),
      ...(midOld.length > 120 ? [`-... (${midOld.length - 120} more removed lines)`] : []),
      ...midNew.slice(0, 120).map(l => '+' + l),
      ...(midNew.length > 120 ? [`+... (${midNew.length - 120} more added lines)`] : []),
    ]
    return [...header, ...body].join('\n')
  }

  const m = midOld.length
  const n = midNew.length
  const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1))
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (midOld[i] === midNew[j]) dp[i][j] = dp[i + 1][j + 1] + 1
      else dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1]
    }
  }
  const ops = []
  for (let k = Math.max(0, prefix - contextLines); k < prefix; k++) {
    ops.push({ type: ' ', oldNo: k + 1, newNo: k + 1, text: oldLines[k] })
  }
  let i = 0
  let j = 0
  while (i < m && j < n) {
    if (midOld[i] === midNew[j]) {
      ops.push({ type: ' ', oldNo: prefix + i + 1, newNo: prefix + j + 1, text: midOld[i] })
      i++; j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: '-', oldNo: prefix + i + 1, newNo: prefix + j + 1, text: midOld[i] })
      i++
    } else {
      ops.push({ type: '+', oldNo: prefix + i + 1, newNo: prefix + j + 1, text: midNew[j] })
      j++
    }
  }
  while (i < m) { ops.push({ type: '-', oldNo: prefix + i + 1, newNo: prefix + j + 1, text: midOld[i] }); i++ }
  while (j < n) { ops.push({ type: '+', oldNo: prefix + i + 1, newNo: prefix + j + 1, text: midNew[j] }); j++ }
  for (let k = 0; k < Math.min(contextLines, suffix); k++) {
    const oIdx = oldLines.length - suffix + k
    const nIdx = newLines.length - suffix + k
    ops.push({ type: ' ', oldNo: oIdx + 1, newNo: nIdx + 1, text: oldLines[oIdx] })
  }

  const hunks = []
  let idx = 0
  while (idx < ops.length) {
    if (ops[idx].type === ' ') { idx++; continue }
    const start = Math.max(0, idx - contextLines)
    let end = idx
    while (end < ops.length) {
      if (ops[end].type !== ' ') { end++; continue }
      let nextChange = end
      while (nextChange < ops.length && ops[nextChange].type === ' ') nextChange++
      if (nextChange < ops.length && nextChange - end <= contextLines * 2) {
        end = nextChange
      } else {
        end = Math.min(ops.length, end + contextLines)
        break
      }
    }
    const slice = ops.slice(start, end)
    const oldStart = slice.length ? slice[0].oldNo : 1
    const newStart = slice.length ? slice[0].newNo : 1
    const oldCount = slice.filter(x => x.type !== '+').length
    const newCount = slice.filter(x => x.type !== '-').length
    hunks.push([
      `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`,
      ...slice.map(x => x.type + x.text),
    ].join('\n'))
    idx = end
  }
  return [...header, ...hunks].join('\n')
}

export function readLocalRunDiff(dir, runId, { checkpointId } = {}) {
  if (typeof runId !== 'string' || !/^[a-zA-Z0-9-]{1,100}$/.test(runId)) {
    throw codedError('INVALID_PATH', 'runId không hợp lệ.')
  }
  const saved = openJournal(dir).get(runId)?.v2 || null
  const targetCpId = checkpointId || saved?.c2Id || saved?.c1Id || null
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
  const { manifest, changesDir } = loadCheckpointManifest(dir, runId, targetCpId)
  const binding = saved?.bindingId ? readState(localPath(dir, 'binding', saved.bindingId)) : null
  const root = binding?.root || saved?.root || ''
  const files = []
  let totalBytes = 0
  let truncated = false

  for (const entry of (manifest.entries || [])) {
    if (files.length >= MAX_DIFF_FILES || totalBytes >= MAX_DIFF_TOTAL_BYTES) {
      truncated = true
      break
    }
    try {
      validateWorkspaceRelPath(entry.path)
    } catch {
      continue
    }
    const oldBuf = entry.op === 'add' || !root
      ? null
      : readCommitFile(root, manifest.baseCommit, entry.path)
    const newBuf = entry.op === 'delete'
      ? null
      : (existsSync(join(changesDir, ...entry.path.split('/')))
        ? readFileSync(join(changesDir, ...entry.path.split('/')))
        : null)
    const oldText = oldBuf === null ? null : (isUtf8(oldBuf) && !oldBuf.includes(0) ? oldBuf.toString('utf8') : null)
    const newText = newBuf === null ? null : (isUtf8(newBuf) && !newBuf.includes(0) ? newBuf.toString('utf8') : null)
    const delta = countLineDelta(oldBuf, newBuf)
    let diffText = ''
    if ((oldBuf && (!isUtf8(oldBuf) || oldBuf.includes(0))) || (newBuf && (!isUtf8(newBuf) || newBuf.includes(0)))) {
      diffText = `Binary file (${entry.op})`
    } else {
      diffText = buildUnifiedDiff(oldText, newText, entry.path)
    }
    const remain = MAX_DIFF_TOTAL_BYTES - totalBytes
    if (Buffer.byteLength(diffText, 'utf8') > remain) {
      diffText = diffText.slice(0, Math.max(0, remain)) + '\n...(truncated)'
      truncated = true
    }
    totalBytes += Buffer.byteLength(diffText, 'utf8')
    files.push({
      path: entry.path,
      op: entry.op,
      additions: delta.additions,
      deletions: delta.deletions,
      diff: diffText,
    })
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
