import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { codedError, readState, renameWithRetry, sha256Hex, writeRawAtomic } from './state.mjs'
import { randomUUID } from 'node:crypto'
import { MAX_CHECKPOINT_BYTES, MAX_PROJECT_BYTES } from './config.mjs'
import { createIsolatedClone, runGit, scanWorkingTree, validateWorkspaceRelPath } from './repository.mjs'


function dirSizeBytes(target) {
  if (!existsSync(target)) return 0
  let total = 0
  for (const name of readdirSync(target)) {
    const full = join(target, name)
    const st = lstatSync(full)
    if (st.isDirectory()) total += dirSizeBytes(full)
    else if (st.isFile()) total += st.size
  }
  return total
}

export function runDir(stateHome, runId) {
  if (!/^[a-zA-Z0-9-]{1,100}$/.test(runId)) throw new Error('Run ID không hợp lệ.')
  return join(stateHome, 'runs', runId)
}

export function checkpointDir(stateHome, runId, cpId) {
  if (!/^[a-zA-Z0-9-]{1,100}$/.test(cpId)) throw new Error('Checkpoint ID không hợp lệ.')
  return join(runDir(stateHome, runId), 'checkpoints', cpId)
}

export function reconcileOrphanCheckpoints(stateHome, runId) {
  const root = join(runDir(stateHome, runId), 'checkpoints')
  if (!existsSync(root)) return 0
  let removed = 0
  for (const name of readdirSync(root)) {
    const full = join(root, name)
    if (name.startsWith('.tmp-')) {
      rmSync(full, { recursive: true, force: true })
      removed++
      continue
    }
    const manifest = readState(join(full, 'manifest.json'))
    if (manifest?.status !== 'ready') {
      rmSync(full, { recursive: true, force: true })
      removed++
    }
  }
  return removed
}

export function captureCheckpoint(stateHome, runCtx, opts) {
  const { runId, workingDir, baseCommit } = runCtx
  const {
    checkpointId = 'cp-' + randomUUID(),
    kind,
    label = '',
    stepId = kind.toLowerCase(),
    attempt = 1,
    allowedAreas = [],
    maxCheckpointBytes = MAX_CHECKPOINT_BYTES,
    maxProjectBytes = MAX_PROJECT_BYTES,
    sourceC1Id = null,
    testEvidence = null,
    reviewEvidence = null,
    directMode = false,
    preExistingPaths = [],
  } = opts
  const scan1 = scanWorkingTree(workingDir, baseCommit, { allowedAreas, maxCheckpointBytes, directMode, preExistingPaths })
  const scan2 = scanWorkingTree(workingDir, baseCommit, { allowedAreas, maxCheckpointBytes, directMode, preExistingPaths })
  if (scan1.treeDigest !== scan2.treeDigest) {
    throw codedError('UNSTABLE_TREE', 'Thư mục làm việc đang thay đổi trong khi chụp mốc.')
  }
  const projectUsed = dirSizeBytes(join(stateHome, 'runs'))
  if (projectUsed + scan1.totalBytes > maxProjectBytes) {
    throw codedError('QUOTA_EXCEEDED', 'Kho checkpoint vượt hạn mức 1 GiB.')
  }

  const cpRoot = join(runDir(stateHome, runId), 'checkpoints')
  const tmpDir = join(cpRoot, '.tmp-' + randomUUID())
  const finalDir = checkpointDir(stateHome, runId, checkpointId)
  mkdirSync(tmpDir, { recursive: true, mode: 0o700 })
  try {
    let manifest
    if (kind === 'C2') {
      const c1Manifest = readState(join(checkpointDir(stateHome, runId, sourceC1Id), 'manifest.json'))
      if (!c1Manifest || c1Manifest.status !== 'ready' || c1Manifest.treeDigest !== scan1.treeDigest) {
        throw codedError('TAMPERED_C1', 'Bản C1 đã bị thay đổi sau kiểm thử.')
      }
      manifest = {
        id: checkpointId, runId, kind, label, stepId, attempt, baseCommit,
        status: 'ready', pinned: false, availability: 'ready',
        sourceC1Id, testEvidence, reviewEvidence,
        changedFiles: scan1.changedFiles, additions: scan1.additions, deletions: scan1.deletions,
        entries: scan1.entries, treeDigest: scan1.treeDigest, createdAt: Date.now(),
      }
    } else {
      const changesDir = join(tmpDir, 'changes')
      mkdirSync(changesDir, { recursive: true, mode: 0o700 })
      for (const entry of scan1.entries) {
        if (entry.op === 'delete') continue
        const src = join(workingDir, ...entry.path.split('/'))
        const dst = join(changesDir, ...entry.path.split('/'))
        mkdirSync(dirname(dst), { recursive: true, mode: 0o700 })
        copyFileSync(src, dst)
        if (sha256Hex(readFileSync(dst)) !== entry.sha256) {
          throw codedError('VERIFY_FAILED', 'Nội dung sao chép không khớp SHA-256.')
        }
      }
      manifest = {
        id: checkpointId, runId, kind, label, stepId, attempt, baseCommit,
        status: 'ready', pinned: false, availability: 'ready',
        changedFiles: scan1.changedFiles, additions: scan1.additions, deletions: scan1.deletions,
        entries: scan1.entries, treeDigest: scan1.treeDigest, createdAt: Date.now(),
      }
    }
    writeRawAtomic(join(tmpDir, 'manifest.json'), JSON.stringify(manifest, null, 2))
    renameWithRetry(tmpDir, finalDir)
    return {
      id: checkpointId, kind, label, stepId, attempt,
      changedFiles: manifest.changedFiles, additions: manifest.additions, deletions: manifest.deletions,
      testsPassed: testEvidence?.passed ?? null, testsTotal: testEvidence?.total ?? null,
      reviewVerdict: reviewEvidence?.verdict ?? null, digest: manifest.treeDigest,
    }
  } catch (error) {
    rmSync(tmpDir, { recursive: true, force: true })
    throw error
  }
}

export function loadCheckpointManifest(stateHome, runId, checkpointId) {
  const manifest = readState(join(checkpointDir(stateHome, runId, checkpointId), 'manifest.json'))
  if (!manifest || manifest.status !== 'ready') {
    throw codedError('CHECKPOINT_MISSING', 'Không tìm thấy checkpoint hợp lệ.')
  }
  const sourceId = manifest.kind === 'C2' && manifest.sourceC1Id ? manifest.sourceC1Id : checkpointId
  const changesDir = join(checkpointDir(stateHome, runId, sourceId), 'changes')
  return { manifest, changesDir }
}

export function restoreCheckpointToWorkspace(stateHome, root, runId, checkpointId, destWorkingDir, { hydrateSubmodules = true } = {}) {
  const { manifest, changesDir } = loadCheckpointManifest(stateHome, runId, checkpointId)
  createIsolatedClone(root, manifest.baseCommit, destWorkingDir, { hydrateSubmodules })
  for (const entry of manifest.entries) {
    validateWorkspaceRelPath(entry.path)
    const dst = join(destWorkingDir, ...entry.path.split('/'))
    if (entry.op === 'delete') {
      rmSync(dst, { force: true })
    } else {
      const src = join(changesDir, ...entry.path.split('/'))
      const data = readFileSync(src)
      if (sha256Hex(data) !== entry.sha256) {
        throw codedError('TAMPERED_CHECKPOINT', 'Tệp checkpoint bị hỏng hoặc đã thay đổi.')
      }
      mkdirSync(dirname(dst), { recursive: true, mode: 0o700 })
      writeFileSync(dst, data)
    }
  }
  const verify = scanWorkingTree(destWorkingDir, manifest.baseCommit, { maxCheckpointBytes: MAX_CHECKPOINT_BYTES })
  if (verify.treeDigest !== manifest.treeDigest) {
    throw codedError('VERIFY_FAILED', 'Digest sau khôi phục không khớp manifest.')
  }
  return manifest
}

export function exportVerifiedPatch(stateHome, root, runId, c2Id, actionId) {
  if (!/^[a-zA-Z0-9-]{1,100}$/.test(actionId)) throw codedError('INVALID_PATH', 'actionId không hợp lệ.')
  const { manifest } = loadCheckpointManifest(stateHome, runId, c2Id)
  const exportsDir = join(runDir(stateHome, runId), 'exports')
  const patchPath = join(exportsDir, actionId + '.patch')
  const scratchA = join(runDir(stateHome, runId), '.patch-gen-' + randomUUID())
  const scratchB = join(runDir(stateHome, runId), '.patch-verify-' + randomUUID())
  try {
    if (!existsSync(patchPath)) {
      try {
        restoreCheckpointToWorkspace(stateHome, root, runId, c2Id, scratchA, { hydrateSubmodules: false })
      } catch (err) {
        if (err.code === 'TAMPERED_CHECKPOINT' || err.code === 'CHECKPOINT_MISSING') {
          return { superseded: true, error: err.message }
        }
        throw err
      }
      runGit(['-C', scratchA, 'add', '-A'])
      const diffBuf = runGit(['-C', scratchA, 'diff', '--cached', '--no-color', manifest.baseCommit])
      writeRawAtomic(patchPath, diffBuf)
    }
    createIsolatedClone(root, manifest.baseCommit, scratchB, { hydrateSubmodules: false })
    const patchBytes = statSync(patchPath).size
    if (patchBytes > 0) {
      runGit(['-C', scratchB, 'apply', '--check', patchPath])
      runGit(['-C', scratchB, 'apply', '--whitespace=nowarn', patchPath])
    }
    const verify = scanWorkingTree(scratchB, manifest.baseCommit, { maxCheckpointBytes: MAX_CHECKPOINT_BYTES })
    if (verify.treeDigest !== manifest.treeDigest) {
      return { superseded: true, error: 'Patch không khớp C2.' }
    }
    return {
      superseded: false,
      patchPath,
      bytes: patchBytes,
      digest: manifest.treeDigest,
    }
  } finally {
    rmSync(scratchA, { recursive: true, force: true })
    rmSync(scratchB, { recursive: true, force: true })
  }
}

export function cleanWorkspaceStorage(stateHome, opts = {}) {
  const retentionMs = (opts.retentionDays ?? 14) * 24 * 60 * 60 * 1000
  const now = opts.now ?? Date.now()
  const protectedRuns = opts.protectedRunIds ?? new Set()
  const protectedCps = new Set(opts.protectedCheckpointIds ?? [])
  const runsRoot = join(stateHome, 'runs')
  if (!existsSync(runsRoot)) return []

  const removed = []
  for (const rId of readdirSync(runsRoot)) {
    if (protectedRuns.has(rId)) continue
    const cpRoot = join(runsRoot, rId, 'checkpoints')
    if (!existsSync(cpRoot)) continue
    const manifests = []
    for (const cpId of readdirSync(cpRoot)) {
      const m = readState(join(cpRoot, cpId, 'manifest.json'))
      if (m) manifests.push({ cpId, m })
    }
    // Keep any C1 referenced by a kept C2 or pinned checkpoint.
    const keepIds = new Set()
    for (const { cpId, m } of manifests) {
      const age = now - (m.createdAt ?? now)
      if (m.pinned || protectedCps.has(cpId) || age < retentionMs) {
        keepIds.add(cpId)
        if (m.sourceC1Id) keepIds.add(m.sourceC1Id)
      }
    }
    for (const { cpId } of manifests) {
      if (keepIds.has(cpId)) continue
      rmSync(join(cpRoot, cpId), { recursive: true, force: true })
      removed.push(cpId)
    }
  }
  return removed
}
