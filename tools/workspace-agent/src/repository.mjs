import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { codedError, readState, sha256Hex } from './state.mjs'
import { EXCLUDED_DIRS, MAX_CHECKPOINT_BYTES, RESERVED_WIN_NAMES, SECRET_FILE_RE, VALID_WORKSPACE_MODES } from './config.mjs'
import { randomBytes } from 'node:crypto'
import { isUtf8 } from 'node:buffer'


function gitEnv() {
  const env = {
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_NO_LAZY_FETCH: '1',
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'core.autocrlf',
    GIT_CONFIG_VALUE_0: 'false',
  }
  for (const name of ['PATH', 'SystemRoot', 'WINDIR', 'HOME', 'USERPROFILE', 'PATHEXT']) {
    if (process.env[name]) env[name] = process.env[name]
  }
  return env
}

export function runGit(args, opts = {}) {
  return execFileSync('git', args, {
    env: gitEnv(),
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: opts.timeout ?? 15000,
    maxBuffer: opts.maxBuffer ?? 16 * 1024 * 1024,
    ...(opts.cwd ? { cwd: opts.cwd } : {}),
  })
}

export function listCommitTreeEntries(workingDir, commit) {
  const buf = runGit(['--no-optional-locks', '-C', workingDir, 'ls-tree', '-r', '-z', commit])
  const files = new Set()
  const submodules = new Map()
  for (const record of buf.toString('utf8').split('\0')) {
    if (!record) continue
    const tabIdx = record.indexOf('\t')
    if (tabIdx <= 0) continue
    const meta = record.slice(0, tabIdx)
    const relPath = record.slice(tabIdx + 1)
    if (!relPath) continue
    const parts = meta.split(' ')
    const mode = parts[0]
    const type = parts[1]
    const sha = parts[2] || ''
    if (mode === '160000' || type === 'commit') {
      submodules.set(relPath, sha)
    } else {
      files.add(relPath)
    }
  }
  return { files, submodules }
}

function validateSubmoduleRelPath(relPath) {
  if (typeof relPath !== 'string' || !relPath || relPath.length > 260) {
    throw codedError('INVALID_PATH', 'Đường dẫn submodule không hợp lệ.')
  }
  if (relPath.startsWith('/') || relPath.includes('\\') || relPath.includes(':') || /[\x00-\x1f]/.test(relPath)) {
    throw codedError('INVALID_PATH', 'Đường dẫn submodule chứa ký tự không hợp lệ.')
  }
  for (const part of relPath.split('/')) {
    if (!part || part === '.' || part === '..' || RESERVED_WIN_NAMES.test(part) || EXCLUDED_DIRS.has(part)) {
      throw codedError('INVALID_PATH', 'Đường dẫn submodule vi phạm quy tắc an toàn Windows/POSIX.')
    }
  }
  return relPath
}

function assertNoSymlinkAncestors(destRoot, relPath) {
  const parts = relPath.split('/')
  let cur = destRoot
  for (let i = 0; i < parts.length; i++) {
    cur = join(cur, parts[i])
    if (!existsSync(cur)) break
    if (lstatSync(cur).isSymbolicLink()) {
      throw codedError('UNSAFE_LINK', 'Phát hiện symlink/junction trên đường dẫn submodule: ' + relPath)
    }
  }
}

export function hydrateLocalSubmodules(sourceRoot, commit, destDir, depth = 0) {
  if (depth >= 4) return
  const { submodules } = listCommitTreeEntries(sourceRoot, commit)
  if (submodules.size === 0) return

  let sourceGitDir = ''
  try {
    const rawGitDir = runGit(['--no-optional-locks', '-C', sourceRoot, 'rev-parse', '--git-dir'], { maxBuffer: 4096 }).toString('utf8').trim()
    sourceGitDir = resolve(sourceRoot, rawGitDir)
  } catch {
    sourceGitDir = ''
  }

  for (const [subRelPath, subCommit] of submodules) {
    validateSubmoduleRelPath(subRelPath)
    assertNoSymlinkAncestors(destDir, subRelPath)
    const segs = subRelPath.split('/')
    const srcCheckout = join(sourceRoot, ...segs)
    const hasSrcCheckout = existsSync(join(srcCheckout, '.git'))
    const modCandidate = sourceGitDir ? join(sourceGitDir, 'modules', ...segs) : ''
    const hasModDir = Boolean(modCandidate && existsSync(join(modCandidate, 'HEAD')))
    const localSource = hasSrcCheckout ? srcCheckout : (hasModDir ? modCandidate : '')
    if (!localSource) continue
    try {
      runGit(['--no-optional-locks', '-C', localSource, 'cat-file', '-e', subCommit + '^{commit}'], { maxBuffer: 256 })
    } catch {
      continue
    }
    const destSubDir = join(destDir, ...segs)
    rmSync(destSubDir, { recursive: true, force: true })
    mkdirSync(dirname(destSubDir), { recursive: true, mode: 0o700 })
    runGit(['clone', '--local', '--no-hardlinks', '--no-checkout', localSource, destSubDir])
    const noHooks = join(destSubDir, '.git', 'no-hooks')
    mkdirSync(noHooks, { recursive: true, mode: 0o700 })
    runGit(['-C', destSubDir, 'config', 'core.hooksPath', noHooks])
    runGit(['-C', destSubDir, 'config', 'core.autocrlf', 'false'])
    try { runGit(['-C', destSubDir, 'remote', 'remove', 'origin']) } catch { /* origin may not exist */ }
    runGit(['-C', destSubDir, 'checkout', '--force', '--detach', subCommit])
    hydrateLocalSubmodules(hasSrcCheckout ? srcCheckout : localSource, subCommit, destSubDir, depth + 1)
  }
}

export function inspectRepoState(root) {
  if (realpathSync(root) !== root || !existsSync(join(root, '.git'))) {
    throw codedError('BAD_REPO', 'Hãy chọn thư mục gốc repo Git.')
  }
  const gitDirRaw = runGit(['--no-optional-locks', '-C', root, 'rev-parse', '--git-dir'], { maxBuffer: 4096 }).toString('utf8').trim()
  const gitDir = resolve(root, gitDirRaw)
  for (const marker of ['MERGE_HEAD', 'rebase-merge', 'rebase-apply', 'CHERRY_PICK_HEAD', 'BISECT_LOG']) {
    if (existsSync(join(gitDir, marker))) {
      throw codedError('REPO_BUSY', 'Repo đang trong quá trình merge/rebase/bisect.')
    }
  }
  const commit = runGit(['--no-optional-locks', '-C', root, 'rev-parse', '--verify', 'HEAD^{commit}'], { maxBuffer: 256 }).toString('utf8').trim()
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit)) {
    throw codedError('NO_COMMIT', 'Cần repo Git đã có commit.')
  }
  let isSubmodule = false
  try {
    const superRoot = runGit(['--no-optional-locks', '-C', root, 'rev-parse', '--show-superproject-working-tree'], { maxBuffer: 4096 }).toString('utf8').trim()
    isSubmodule = Boolean(superRoot)
  } catch {
    isSubmodule = false
  }
  if (!isSubmodule) {
    try {
      const normalizedGitDir = gitDir.replace(/\\/g, '/').toLowerCase()
      if (lstatSync(join(root, '.git')).isFile() && normalizedGitDir.includes('/modules/')) {
        isSubmodule = true
      }
    } catch {
      isSubmodule = false
    }
  }
  const { submodules } = listCommitTreeEntries(root, commit)
  const submoduleCount = submodules.size
  const hasSubmodules = submoduleCount > 0 || existsSync(join(root, '.gitmodules'))
  const statusOut = runGit(['--no-optional-locks', '-C', root, 'status', '--porcelain=v1', '-uall']).toString('utf8')
  const dirtyCount = statusOut.split(/\r?\n/).filter(line => line.length > 0).length
  let branch = 'HEAD (detached)'
  try {
    const sym = runGit(['--no-optional-locks', '-C', root, 'symbolic-ref', '--short', 'HEAD'], { maxBuffer: 256 }).toString('utf8').trim()
    if (sym) branch = sym.slice(0, 80)
  } catch {
    branch = 'HEAD (detached)'
  }
  return { commit, dirtyCount, branch, isSubmodule, hasSubmodules, submoduleCount }
}

export function normalizeWorkspaceMode(mode) {
  return VALID_WORKSPACE_MODES.has(mode) ? mode : 'isolated-clone'
}

export function createGitWorktree(root, commit, destDir, branchName, { hydrateSubmodules = true } = {}) {
  runGit(['--no-optional-locks', '-C', root, 'cat-file', '-e', commit + '^{commit}'], { maxBuffer: 256 })
  if (existsSync(destDir)) {
    try {
      runGit(['-C', root, 'worktree', 'remove', '--force', '--force', destDir])
    } catch {
      rmSync(destDir, { recursive: true, force: true, maxRetries: 5 })
    }
  }
  try { runGit(['-C', root, 'worktree', 'prune']) } catch { /* ignore prune warning */ }
  mkdirSync(dirname(destDir), { recursive: true, mode: 0o700 })
  const safeBase = String(branchName || 'faro/run').replace(/[^a-zA-Z0-9/_-]/g, '-')
  let finalBranch = safeBase.startsWith('faro/') ? safeBase : 'faro/' + safeBase
  try {
    runGit(['-C', root, 'worktree', 'add', '-b', finalBranch, destDir, commit])
  } catch {
    finalBranch = finalBranch + '-' + randomBytes(2).toString('hex')
    runGit(['-C', root, 'worktree', 'add', '-b', finalBranch, destDir, commit])
  }
  if (hydrateSubmodules !== false) {
    hydrateLocalSubmodules(root, commit, destDir)
  }
  return { workDir: destDir, branch: finalBranch }
}

export function removeGitWorktree(root, workDir, branchName, { deleteBranch = false } = {}) {
  if (workDir && existsSync(root)) {
    try {
      runGit(['-C', root, 'worktree', 'remove', '--force', '--force', workDir])
    } catch {
      rmSync(workDir, { recursive: true, force: true, maxRetries: 5 })
    }
    try { runGit(['-C', root, 'worktree', 'prune']) } catch { /* ignore prune warning */ }
  } else if (workDir && existsSync(workDir)) {
    rmSync(workDir, { recursive: true, force: true, maxRetries: 5 })
  }
  if (deleteBranch && typeof branchName === 'string' && branchName.startsWith('faro/') && existsSync(root)) {
    try { runGit(['-C', root, 'branch', '-D', branchName]) } catch { /* branch may already be deleted */ }
  }
}

export function listLocalWorktrees(dir) {
  const runsRoot = join(dir, 'runs')
  if (!existsSync(runsRoot)) return []
  const out = []
  for (const rId of readdirSync(runsRoot)) {
    const meta = readState(join(runsRoot, rId, 'worktree-meta.json'))
    if (!meta || !meta.workDir || !meta.branch) continue
    out.push({
      runId: rId,
      alias: meta.alias || rId.slice(0, 8),
      root: meta.root || '',
      workDir: meta.workDir,
      branch: meta.branch,
      exists: existsSync(meta.workDir),
      createdAt: meta.createdAt || 0,
    })
  }
  return out.sort((a, b) => b.createdAt - a.createdAt)
}

export function head(root) {
  return inspectRepoState(root).commit
}

export function validateWorkspaceRelPath(relPath) {
  if (typeof relPath !== 'string' || !relPath || relPath.length > 260) {
    throw codedError('INVALID_PATH', 'Đường dẫn tương đối không hợp lệ.')
  }
  if (relPath.startsWith('/') || relPath.includes('\\') || relPath.includes(':') || /[\x00-\x1f]/.test(relPath)) {
    throw codedError('INVALID_PATH', 'Đường dẫn chứa ký tự không hợp lệ.')
  }
  const parts = relPath.split('/')
  for (const part of parts) {
    if (!part || part === '.' || part === '..' || RESERVED_WIN_NAMES.test(part)) {
      throw codedError('INVALID_PATH', 'Đường dẫn vi phạm quy tắc an toàn Windows/POSIX.')
    }
    if (EXCLUDED_DIRS.has(part)) {
      throw codedError('EXCLUDED_PATH', 'Không lưu thư mục hệ thống hoặc dependency trong checkpoint.')
    }
  }
  const base = parts[parts.length - 1]
  if (SECRET_FILE_RE.test(base)) {
    throw codedError('SECRET_PATH', 'Từ chối lưu tệp bí mật trong checkpoint.')
  }
  return relPath
}

export function createIsolatedClone(root, commit, destDir, { hydrateSubmodules = true } = {}) {
  runGit(['--no-optional-locks', '-C', root, 'cat-file', '-e', commit + '^{commit}'], { maxBuffer: 256 })
  rmSync(destDir, { recursive: true, force: true })
  mkdirSync(dirname(destDir), { recursive: true, mode: 0o700 })
  runGit(['clone', '--local', '--no-hardlinks', '--no-checkout', root, destDir])
  const emptyHooks = join(destDir, '.git', 'no-hooks')
  mkdirSync(emptyHooks, { recursive: true, mode: 0o700 })
  runGit(['-C', destDir, 'config', 'core.hooksPath', emptyHooks])
  runGit(['-C', destDir, 'config', 'core.autocrlf', 'false'])
  try { runGit(['-C', destDir, 'remote', 'remove', 'origin']) } catch { /* origin may not exist */ }
  runGit(['-C', destDir, 'checkout', '--force', '--detach', commit])
  if (hydrateSubmodules !== false) {
    hydrateLocalSubmodules(root, commit, destDir)
  }
}

export function readCommitFile(workingDir, commit, rel) {
  try {
    return runGit(['--no-optional-locks', '-C', workingDir, 'show', commit + ':' + rel])
  } catch {
    return null
  }
}

function walkWorkingFiles(rootDir, prefix = '', out = [], submoduleSet = new Set()) {
  for (const name of readdirSync(rootDir)) {
    if (EXCLUDED_DIRS.has(name)) continue
    const full = join(rootDir, name)
    const rel = prefix ? prefix + '/' + name : name
    const st = lstatSync(full)
    if (st.isSymbolicLink()) throw codedError('UNSAFE_LINK', 'Phát hiện symlink/junction không được phép: ' + rel)
    if (st.isDirectory()) {
      if (submoduleSet.has(rel) || (prefix !== '' && existsSync(join(full, '.git')))) continue
      walkWorkingFiles(full, rel, out, submoduleSet)
    } else if (st.isFile()) {
      out.push(rel)
    } else {
      throw codedError('UNSUPPORTED_FILE', 'Loại tệp không được hỗ trợ: ' + rel)
    }
  }
  return out
}

export function countLineDelta(prevBuf, nextBuf) {
  if (!prevBuf) return { additions: nextBuf.toString('utf8').split(/\r?\n/).length, deletions: 0 }
  if (!nextBuf) return { additions: 0, deletions: prevBuf.toString('utf8').split(/\r?\n/).length }
  const prevLines = prevBuf.toString('utf8').split(/\r?\n/)
  const nextLines = nextBuf.toString('utf8').split(/\r?\n/)
  let prefix = 0
  while (prefix < prevLines.length && prefix < nextLines.length && prevLines[prefix] === nextLines[prefix]) prefix++
  let suffix = 0
  while (
    suffix < prevLines.length - prefix &&
    suffix < nextLines.length - prefix &&
    prevLines[prevLines.length - 1 - suffix] === nextLines[nextLines.length - 1 - suffix]
  ) suffix++
  return {
    additions: nextLines.length - prefix - suffix,
    deletions: prevLines.length - prefix - suffix,
  }
}

function isAreaAllowed(rel, allowedAreas) {
  if (!allowedAreas || allowedAreas.length === 0) return true
  return allowedAreas.some(area => rel === area || rel.startsWith(area.replace(/\/+$/, '') + '/'))
}

export function listDirectChangedPaths(workingDir) {
  const out = runGit(['--no-optional-locks', '-C', workingDir, 'status', '--porcelain=v1', '-uall', '-z'])
  const tokens = out.toString('utf8').split('\0')
  const paths = new Set()
  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i]
    if (entry.length < 4) continue
    const xy = entry.slice(0, 2)
    const filePath = entry.slice(3)
    if (filePath) paths.add(filePath)
    if (xy.includes('R') || xy.includes('C')) i++
  }
  return Array.from(paths).sort()
}

export function scanWorkingTree(
  workingDir,
  baseCommit,
  { allowedAreas = [], maxCheckpointBytes = MAX_CHECKPOINT_BYTES, directMode = false, preExistingPaths = [] } = {},
) {
  const { files: baseFiles, submodules } = listCommitTreeEntries(workingDir, baseCommit)
  const submoduleSet = new Set(submodules.keys())
  const preExistingSet = new Set(preExistingPaths || [])
  let allPaths
  if (directMode) {
    allPaths = listDirectChangedPaths(workingDir)
  } else {
    for (const [subRelPath, expectedSubCommit] of submodules) {
      const subDir = join(workingDir, ...subRelPath.split('/'))
      if (!existsSync(join(subDir, '.git'))) continue
      const subHead = runGit(['--no-optional-locks', '-C', subDir, 'rev-parse', '--verify', 'HEAD^{commit}'], { maxBuffer: 256 }).toString('utf8').trim()
      const subStatus = runGit(['--no-optional-locks', '-C', subDir, 'status', '--porcelain=v1', '-uall']).toString('utf8').trim()
      if (subHead !== expectedSubCommit || subStatus.length > 0) {
        throw codedError(
          'SUBMODULE_MODIFIED',
          "Phát hiện thay đổi bên trong submodule '" + subRelPath + "'. Hãy đăng ký trực tiếp thư mục submodule này làm dự án nếu cần sửa code bên trong.",
        )
      }
    }
    const curFiles = new Set(walkWorkingFiles(workingDir, '', [], submoduleSet))
    allPaths = Array.from(new Set([...baseFiles, ...curFiles])).sort()
  }
  const entries = []
  let additions = 0
  let deletions = 0
  let totalBytes = 0

  for (const rel of allPaths) {
    const fullPath = join(workingDir, ...rel.split('/'))
    const isSubPath = submoduleSet.has(rel) || (existsSync(fullPath) && existsSync(join(fullPath, '.git')))
    if (isSubPath) {
      if (directMode && !preExistingSet.has(rel)) {
        throw codedError(
          'SUBMODULE_MODIFIED',
          "Phát hiện thay đổi bên trong submodule '" + rel + "'. Hãy đăng ký trực tiếp thư mục submodule này làm dự án nếu cần sửa code bên trong.",
        )
      }
      continue
    }
    const inBase = baseFiles.has(rel)
    const inCur = existsSync(fullPath)
    if (directMode) {
      if (inCur) {
        try {
          if (lstatSync(fullPath).isSymbolicLink() || !lstatSync(fullPath).isFile()) continue
        } catch {
          continue
        }
      }
      try {
        validateWorkspaceRelPath(rel)
      } catch {
        // Direct mode safely skips .env, secrets, node_modules, etc. instead of aborting.
        continue
      }
    }
    const skipScopeCheck = directMode && preExistingSet.has(rel)
    if (inBase && inCur) {
      const baseBuf = readCommitFile(workingDir, baseCommit, rel)
      const curBuf = readFileSync(fullPath)
      if (baseBuf && curBuf.equals(baseBuf)) continue
      if (!directMode) validateWorkspaceRelPath(rel)
      if (!skipScopeCheck && !isAreaAllowed(rel, allowedAreas)) throw codedError('OUT_OF_SCOPE', 'Sửa tệp ngoài phạm vi đã duyệt.')
      if (!isUtf8(curBuf) || curBuf.includes(0)) {
        if (directMode) continue
        throw codedError('UNSUPPORTED_BINARY', 'Tệp nhị phân không được hỗ trợ.')
      }
      const delta = countLineDelta(baseBuf, curBuf)
      additions += delta.additions
      deletions += delta.deletions
      totalBytes += curBuf.length
      entries.push({ path: rel, op: 'modify', size: curBuf.length, sha256: sha256Hex(curBuf) })
    } else if (inCur && !inBase) {
      if (!directMode) {
        if (SECRET_FILE_RE.test(rel.split('/').pop())) {
          throw codedError('SECRET_PATH', 'Từ chối lưu tệp bí mật trong checkpoint.')
        }
        validateWorkspaceRelPath(rel)
      }
      if (!skipScopeCheck && !isAreaAllowed(rel, allowedAreas)) throw codedError('OUT_OF_SCOPE', 'Tạo tệp ngoài phạm vi đã duyệt.')
      const curBuf = readFileSync(fullPath)
      if (!isUtf8(curBuf) || curBuf.includes(0)) {
        if (directMode) continue
        throw codedError('UNSUPPORTED_BINARY', 'Tệp nhị phân không được hỗ trợ.')
      }
      const delta = countLineDelta(null, curBuf)
      additions += delta.additions
      deletions += delta.deletions
      totalBytes += curBuf.length
      entries.push({ path: rel, op: 'add', size: curBuf.length, sha256: sha256Hex(curBuf) })
    } else if (inBase && !inCur) {
      if (!directMode) validateWorkspaceRelPath(rel)
      if (!skipScopeCheck && !isAreaAllowed(rel, allowedAreas)) throw codedError('OUT_OF_SCOPE', 'Xóa tệp ngoài phạm vi đã duyệt.')
      const baseBuf = readCommitFile(workingDir, baseCommit, rel)
      const delta = countLineDelta(baseBuf, null)
      deletions += delta.deletions
      entries.push({ path: rel, op: 'delete', size: 0, sha256: '' })
    }
    if (totalBytes > maxCheckpointBytes) {
      throw codedError('QUOTA_EXCEEDED', 'Dung lượng thay đổi vượt giới hạn 10 MiB/mốc.')
    }
  }

  const canonical = entries.map(e => `${e.path}\0${e.op}\0${e.sha256}`).join('\n')
  const treeDigest = sha256Hex(baseCommit + '\n' + canonical)
  return { entries, changedFiles: entries.length, additions, deletions, totalBytes, treeDigest }
}

export function snapshotOriginRepo(root) {
  const commit = runGit(['--no-optional-locks', '-C', root, 'rev-parse', '--verify', 'HEAD^{commit}'], { maxBuffer: 256 }).toString('utf8').trim()
  const statusOut = runGit(['--no-optional-locks', '-C', root, 'status', '--porcelain=v1', '-uall']).toString('utf8')
  return { commit, statusHash: sha256Hex(statusOut) }
}

export function verifyOriginUntouched(root, snap) {
  const after = snapshotOriginRepo(root)
  if (after.commit !== snap.commit || after.statusHash !== snap.statusHash) {
    throw codedError('ORIGIN_MUTATED', 'Repo gốc đã bị thay đổi trong khi agent chạy.')
  }
}
