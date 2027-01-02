import { inspectRepoState, listDirectChangedPaths, readCommitFile, removeGitWorktree, runGit, validateWorkspaceRelPath } from './repository.mjs'
import { codedError, localPath, openJournal, readState, sha256Hex } from './state.mjs'
import { exportVerifiedPatch, loadCheckpointManifest, runDir } from './checkpoints.mjs'
import { dirname, join } from 'node:path'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'


function sanitizeCommitMessage(raw, fallback) {
  const cleaned = String(raw ?? '')
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '')
    .trim()
    .slice(0, 200)
  return cleaned || fallback
}

function filterRunTouchedEntries(entries, c0Manifest) {
  const c0ByPath = new Map((c0Manifest?.entries || []).map(e => [e.path, e]))
  return (entries || []).filter(e => {
    const prev = c0ByPath.get(e.path)
    if (!prev) return true
    return prev.op !== e.op || prev.sha256 !== e.sha256
  })
}

function safeGitTargetPaths(entries, preExistingSet = null) {
  const paths = []
  for (const e of entries || []) {
    try {
      validateWorkspaceRelPath(e.path)
    } catch {
      continue
    }
    if (preExistingSet && preExistingSet.has(e.path)) continue
    paths.push(e.path)
  }
  return Array.from(new Set(paths))
}

export function executeLocalGitAction(dir, payload = {}) {
  const runId = typeof payload.runId === 'string' ? payload.runId.trim() : ''
  const action = typeof payload.action === 'string' ? payload.action.trim() : ''
  const dryRun = Boolean(payload.dryRun)
  const force = Boolean(payload.force)
  if (!/^[a-zA-Z0-9-]{1,100}$/.test(runId)) {
    throw codedError('INVALID_PATH', 'runId không hợp lệ.')
  }
  if (!['rollback-c0', 'apply-patch', 'merge-worktree', 'commit-scoped'].includes(action)) {
    throw codedError('BAD_ACTION', 'Hành động Git không hợp lệ.')
  }
  const rDir = runDir(dir, runId)
  const saved = openJournal(dir).get(runId)?.v2 || null
  const binding = saved?.bindingId ? readState(localPath(dir, 'binding', saved.bindingId)) : null
  const wtMeta = readState(join(rDir, 'worktree-meta.json'))
  const root = binding?.root || saved?.root || wtMeta?.root || ''
  if (!root || !existsSync(join(root, '.git'))) {
    throw codedError('BAD_REPO', 'Không tìm thấy thư mục gốc Git hợp lệ của phiên này.')
  }
  const repoInfo = inspectRepoState(root)
  const targetBranch = repoInfo.branch || 'HEAD'

  if (action === 'rollback-c0') {
    if (saved?.workspaceMode && saved.workspaceMode !== 'direct') {
      throw codedError('MODE_MISMATCH', 'Rollback C0 chỉ áp dụng cho chế độ Trực tiếp.')
    }
    const c1Id = saved?.c1Id
    if (!c1Id) {
      throw codedError('CHECKPOINT_MISSING', 'Chưa có mốc C1 để đối chiếu hoàn tác.')
    }
    const c1 = loadCheckpointManifest(dir, runId, c1Id)
    const c0 = saved?.c0Id ? loadCheckpointManifest(dir, runId, saved.c0Id) : null
    const c0ByPath = new Map((c0?.manifest.entries || []).map(e => [e.path, e]))

    const targetEntries = filterRunTouchedEntries(c1.manifest.entries, c0?.manifest)
    const modifiedExternally = []
    for (const entry of targetEntries) {
      try { validateWorkspaceRelPath(entry.path) } catch { continue }
      const dst = join(root, ...entry.path.split('/'))
      if (entry.op === 'delete') {
        if (existsSync(dst)) modifiedExternally.push(entry.path)
      } else {
        if (!existsSync(dst)) {
          modifiedExternally.push(entry.path)
        } else {
          const curHash = sha256Hex(readFileSync(dst))
          if (curHash !== entry.sha256) modifiedExternally.push(entry.path)
        }
      }
    }

    if (dryRun) {
      return {
        ok: true,
        dryRun: true,
        action,
        branch: targetBranch,
        files: targetEntries.map(e => ({ path: e.path, op: e.op })),
        modifiedExternally,
      }
    }
    if (modifiedExternally.length > 0 && !force) {
      return {
        ok: false,
        needsForce: true,
        action,
        branch: targetBranch,
        modifiedExternally,
        error: 'Phát hiện tệp đã bị sửa thêm bên ngoài sau mốc C1. Xác nhận ghi đè để hoàn tác.',
      }
    }

    let restoredCount = 0
    for (const entry of targetEntries) {
      try { validateWorkspaceRelPath(entry.path) } catch { continue }
      const dst = join(root, ...entry.path.split('/'))
      const c0Entry = c0ByPath.get(entry.path)
      if (c0Entry && c0) {
        if (c0Entry.op === 'delete') {
          rmSync(dst, { force: true })
        } else {
          const src = join(c0.changesDir, ...c0Entry.path.split('/'))
          const data = readFileSync(src)
          if (sha256Hex(data) !== c0Entry.sha256) {
            throw codedError('TAMPERED_CHECKPOINT', 'Tệp mốc C0 không khớp SHA-256.')
          }
          mkdirSync(dirname(dst), { recursive: true })
          writeFileSync(dst, data)
        }
        restoredCount++
      } else if (entry.op === 'add') {
        rmSync(dst, { force: true })
        restoredCount++
      } else {
        const baseData = readCommitFile(root, c1.manifest.baseCommit, entry.path)
        if (baseData !== null) {
          mkdirSync(dirname(dst), { recursive: true })
          writeFileSync(dst, baseData)
          restoredCount++
        }
      }
    }
    return {
      ok: true,
      action,
      branch: targetBranch,
      restoredCount,
      message: `Đã hoàn tác ${restoredCount} tệp về trạng thái C0 (giữ nguyên file sửa dở không liên quan).`,
    }
  }

  if (action === 'apply-patch') {
    const exportsDir = join(rDir, 'exports')
    let patchFiles = existsSync(exportsDir)
      ? readdirSync(exportsDir).filter(n => n.endsWith('.patch')).sort()
      : []
    if (patchFiles.length === 0 && saved?.c2Id) {
      const exported = exportVerifiedPatch(dir, root, runId, saved.c2Id, 'manual-' + randomUUID().slice(0, 8))
      if (!exported.superseded && exported.patchPath) {
        patchFiles = [exported.patchPath.split(/[\\/]/).pop()]
      }
    }
    if (patchFiles.length === 0) {
      throw codedError('PATCH_MISSING', 'Chưa tìm thấy tệp .patch để áp dụng (cần duyệt A2 trước).')
    }
    const patchFile = patchFiles[patchFiles.length - 1]
    const patchPath = join(exportsDir, patchFile)
    const cpRefId = saved?.c2Id || saved?.c1Id
    const files = cpRefId
      ? (loadCheckpointManifest(dir, runId, cpRefId).manifest.entries || []).map(e => ({ path: e.path, op: e.op }))
      : []
    try {
      runGit(['-C', root, 'apply', '--check', patchPath])
    } catch (err) {
      const msg = err?.stderr ? err.stderr.toString('utf8').trim().slice(0, 300) : 'Patch xung đột với working tree hiện tại.'
      return { ok: false, action, patchFile, clean: false, error: msg }
    }
    if (dryRun) {
      return { ok: true, dryRun: true, action, branch: targetBranch, patchFile, clean: true, files }
    }
    runGit(['-C', root, 'apply', '--whitespace=nowarn', patchPath])
    return {
      ok: true,
      action,
      branch: targetBranch,
      patchFile,
      message: `Đã áp patch ${patchFile} vào repo gốc (chưa commit).`,
    }
  }

  if (action === 'merge-worktree') {
    if (!wtMeta || !wtMeta.workDir || !wtMeta.branch || !wtMeta.branch.startsWith('faro/')) {
      throw codedError('WORKTREE_MISSING', 'Không tìm thấy Git Worktree hợp lệ cho phiên này.')
    }
    if (!existsSync(wtMeta.workDir)) {
      throw codedError('WORKTREE_MISSING', 'Thư mục worktree không còn tồn tại trên đĩa.')
    }
    const strategy = payload.strategy === 'merge' ? 'merge' : 'squash'
    const commitMsg = sanitizeCommitMessage(payload.message, `feat(faro): ${runId.slice(0, 8)}`)
    const cpRefId = saved?.c2Id || saved?.c1Id
    const cpEntries = cpRefId ? (loadCheckpointManifest(dir, runId, cpRefId).manifest.entries || []) : []
    const files = cpEntries.map(e => ({ path: e.path, op: e.op }))

    if (dryRun) {
      return {
        ok: true,
        dryRun: true,
        action,
        strategy,
        sourceBranch: wtMeta.branch,
        targetBranch,
        files,
      }
    }

    // Commit pending verified changes inside the worktree branch (never blind `git add -A`).
    const wtDirty = listDirectChangedPaths(wtMeta.workDir)
    const wtPaths = safeGitTargetPaths(wtDirty.map(p => ({ path: p })))
    if (wtPaths.length > 0) {
      runGit(['-C', wtMeta.workDir, 'add', '--', ...wtPaths])
      runGit(['-C', wtMeta.workDir, '-c', 'user.name=FARO Agent', '-c', 'user.email=faro@local.invalid', 'commit', '-m', commitMsg])
    }

    try {
      if (strategy === 'squash') {
        runGit(['-C', root, 'merge', '--squash', wtMeta.branch])
      } else {
        runGit(['-C', root, 'merge', '--no-ff', '-m', commitMsg, wtMeta.branch])
      }
    } catch (err) {
      const detail = err?.stderr ? err.stderr.toString('utf8').trim().slice(0, 300) : 'Merge xung đột với nhánh hiện tại.'
      return { ok: false, action, strategy, sourceBranch: wtMeta.branch, targetBranch, error: detail }
    }

    if (payload.cleanupWorktree === true) {
      removeGitWorktree(root, wtMeta.workDir, wtMeta.branch, { deleteBranch: strategy === 'merge' })
      rmSync(join(rDir, 'worktree-meta.json'), { force: true })
    }
    return {
      ok: true,
      action,
      strategy,
      sourceBranch: wtMeta.branch,
      targetBranch,
      message: strategy === 'squash'
        ? `Đã squash nhánh ${wtMeta.branch} vào ${targetBranch} (chờ bạn kiểm tra & commit).`
        : `Đã merge nhánh ${wtMeta.branch} vào ${targetBranch}.`,
    }
  }

  // commit-scoped: stage ONLY verified files touched by this Run (never `git add -A` or untouched pre-existing WIP).
  const cpRefId = saved?.c2Id || saved?.c1Id
  if (!cpRefId) {
    throw codedError('CHECKPOINT_MISSING', 'Chưa có mốc C1/C2 để xác định danh sách file cần commit.')
  }
  const { manifest } = loadCheckpointManifest(dir, runId, cpRefId)
  const c0 = saved?.c0Id ? loadCheckpointManifest(dir, runId, saved.c0Id) : null
  const touchedEntries = filterRunTouchedEntries(manifest.entries, c0?.manifest)
  const paths = safeGitTargetPaths(touchedEntries)
  if (paths.length === 0) {
    throw codedError('NOTHING_TO_COMMIT', 'Không có tệp hợp lệ nào để commit.')
  }
  const commitMsg = sanitizeCommitMessage(payload.message, `feat(faro): ${runId.slice(0, 8)}`)
  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      action,
      branch: targetBranch,
      files: paths.map(p => ({ path: p })),
    }
  }
  runGit(['-C', root, 'add', '--', ...paths])
  runGit(['-C', root, 'commit', '-m', commitMsg])
  const newHead = runGit(['--no-optional-locks', '-C', root, 'rev-parse', '--short', 'HEAD'], { maxBuffer: 128 }).toString('utf8').trim()
  return {
    ok: true,
    action,
    branch: targetBranch,
    commit: newHead,
    filesCount: paths.length,
    message: `Đã commit ${paths.length} tệp (${newHead}) trên nhánh ${targetBranch}.`,
  }
}
