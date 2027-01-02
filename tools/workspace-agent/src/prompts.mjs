import { join } from 'node:path'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { runGit, validateWorkspaceRelPath } from './repository.mjs'
import { isUtf8 } from 'node:buffer'
import { codedError, readState, sha256Hex, writeRawAtomic, writeState } from './state.mjs'
import { isFileSafe, validSlug } from './providers.mjs'


export function unwrapCliOutputText(raw) {
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (!text) return ''
  try {
    const parsed = JSON.parse(text)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      if (typeof parsed.result === 'string') return parsed.result.trim()
      if (typeof parsed.response === 'string') return parsed.response.trim()
      if (typeof parsed.output === 'string') return parsed.output.trim()
      if (typeof parsed.raw === 'string') return unwrapCliOutputText(parsed.raw)
      if (typeof parsed.summary === 'string' && parsed.verdict) {
        return `[${parsed.verdict}] ${parsed.summary}`
      }
      if (parsed.ok !== undefined && (parsed.stdout || parsed.stderr)) {
        const parts = [`exit=${parsed.code ?? (parsed.ok ? 0 : 1)} passed=${parsed.passed ?? 0}/${parsed.total ?? 0}`]
        if (parsed.stdout) parts.push(`STDOUT:\n${String(parsed.stdout).trim()}`)
        if (parsed.stderr) parts.push(`STDERR:\n${String(parsed.stderr).trim()}`)
        return parts.join('\n')
      }
    }
  } catch {
    /* keep raw text */
  }
  return text
}

function readArtifactExcerpt(rDir, fileName, maxChars = 4000) {
  if (!rDir || !fileName || typeof fileName !== 'string') return ''
  if (fileName.includes('/') || fileName.includes('\\') || fileName.includes('..')) return ''
  try {
    const full = join(rDir, 'artifacts', fileName)
    if (!existsSync(full)) return ''
    const data = readFileSync(full, 'utf8')
    const unwrapped = unwrapCliOutputText(data)
    if (unwrapped.length <= maxChars) return unwrapped
    return unwrapped.slice(0, maxChars) + '\n...(truncated)'
  } catch {
    return ''
  }
}

function collectGitDiffExcerpt(workingDir, baseCommit, { isAudit = false, maxChars = 10000 } = {}) {
  if (!workingDir || !existsSync(join(workingDir, '.git'))) return ''
  const sections = []
  try {
    if (isAudit) {
      const logOut = runGit(['--no-optional-locks', '-C', workingDir, 'log', '-n', '5', '--oneline'], { maxBuffer: 8192 }).toString('utf8').trim()
      if (logOut) sections.push('### Recent Commits\n' + logOut)
      const statusOut = runGit(['--no-optional-locks', '-C', workingDir, 'status', '--short'], { maxBuffer: 16384 }).toString('utf8').trim()
      if (statusOut) sections.push('### Working Tree Status\n' + statusOut)
      const diffOut = runGit(['--no-optional-locks', '-C', workingDir, 'diff', '--no-color'], { maxBuffer: 256 * 1024 }).toString('utf8').trim()
      if (diffOut) sections.push('### Working Diff\n' + diffOut.slice(0, 8000))
    } else if (baseCommit) {
      const statOut = runGit(['--no-optional-locks', '-C', workingDir, 'diff', '--stat', baseCommit], { maxBuffer: 16384 }).toString('utf8').trim()
      if (statOut) sections.push('### Diff Stat\n' + statOut)
      const diffOut = runGit(['--no-optional-locks', '-C', workingDir, 'diff', '--no-color', baseCommit], { maxBuffer: 256 * 1024 }).toString('utf8').trim()
      if (diffOut) sections.push('### Unified Diff\n' + diffOut.slice(0, maxChars))
      const untrackedRaw = runGit(['--no-optional-locks', '-C', workingDir, 'ls-files', '--others', '--exclude-standard'], { maxBuffer: 16384 }).toString('utf8')
      const safeUntracked = untrackedRaw.split(/\r?\n/).filter(Boolean).filter(p => {
        try { validateWorkspaceRelPath(p); return true } catch { return false }
      }).slice(0, 30)
      if (safeUntracked.length) {
        const addedSnippets = []
        let remaining = Math.max(0, maxChars - diffOut.length)
        for (const rel of safeUntracked) {
          addedSnippets.push(rel)
          if (remaining > 80) {
            try {
              const full = join(workingDir, ...rel.split('/'))
              const buf = readFileSync(full)
              if (buf.length > 0 && buf.length <= 64 * 1024 && isUtf8(buf) && !buf.includes(0)) {
                const body = buf.toString('utf8').trimEnd().slice(0, Math.min(remaining, 2000))
                if (body) {
                  addedSnippets.push('```text\n' + body + '\n```')
                  remaining -= body.length
                }
              }
            } catch {
              /* skip unreadable untracked file */
            }
          }
        }
        sections.push('### Untracked Files\n' + addedSnippets.join('\n'))
      }
    }
  } catch {
    return ''
  }
  const combined = sections.join('\n\n')
  return combined.length > maxChars + 2000 ? combined.slice(0, maxChars + 2000) + '\n...(truncated)' : combined
}

const MAX_SKILL_CHARS = 3500

const MAX_TOTAL_SKILLS_CHARS = 10000

const MAX_SKILL_FILE_BYTES = 64 * 1024

function stripYamlFrontmatter(md) {
  const text = String(md || '')
  if (!text.startsWith('---')) return text.trim()
  const match = text.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/)
  return (match ? text.slice(match[0].length) : text).trim()
}

export function loadCachedSkillsIndex(dir) {
  if (!dir) return {}
  const idx = readState(join(dir, 'skills-cache', 'index.json'))
  if (!idx || typeof idx !== 'object' || Array.isArray(idx)) return {}
  const out = {}
  for (const [slug, hash] of Object.entries(idx)) {
    if (validSlug(slug) && typeof hash === 'string' && hash.length <= 128) {
      out[slug] = hash
    }
  }
  return out
}

export function syncLocalSkillsCache(dir, skills) {
  if (!Array.isArray(skills)) {
    throw codedError('INVALID_SKILLS', 'Danh sách skills phải là mảng.')
  }
  if (skills.length > 32) {
    throw codedError('INVALID_SKILLS', 'Tối đa 32 skill mỗi lần đồng bộ.')
  }
  const cacheRoot = join(dir, 'skills-cache')
  mkdirSync(cacheRoot, { recursive: true, mode: 0o700 })
  const index = loadCachedSkillsIndex(dir)
  const synced = []
  for (const item of skills) {
    if (!item || typeof item !== 'object') continue
    const slug = typeof item.slug === 'string' ? item.slug.trim() : ''
    const content = typeof item.content === 'string' ? item.content : ''
    const expectedHash = typeof item.sha256 === 'string' ? item.sha256.trim().toLowerCase() : ''
    if (!validSlug(slug)) {
      throw codedError('INVALID_SKILL_SLUG', `Slug skill không hợp lệ: ${slug}`)
    }
    const buf = Buffer.from(content, 'utf8')
    if (buf.length === 0 || buf.length > MAX_SKILL_FILE_BYTES) {
      throw codedError('INVALID_SKILL_SIZE', `Dung lượng skill '${slug}' vượt giới hạn 64 KiB hoặc rỗng.`)
    }
    const actualHash = sha256Hex(buf)
    if (expectedHash && actualHash !== expectedHash) {
      throw codedError('SKILL_HASH_MISMATCH', `SHA-256 của skill '${slug}' không khớp manifest.`)
    }
    writeRawAtomic(join(cacheRoot, slug, 'SKILL.md'), buf)
    index[slug] = actualHash
    synced.push(slug)
  }
  writeState(join(cacheRoot, 'index.json'), index)
  return { ok: true, synced, cachedSkills: index }
}

export function resolveSkillContent(dir, workingDir, slug) {
  if (!validSlug(slug)) return null
  const candidates = []
  if (workingDir) {
    candidates.push({ source: 'repo', path: join(workingDir, '.agents', 'skills', slug, 'SKILL.md') })
    candidates.push({ source: 'repo', path: join(workingDir, 'public', 'skills', slug, 'SKILL.md') })
  }
  if (dir) {
    candidates.push({ source: 'cache', path: join(dir, 'skills-cache', slug, 'SKILL.md') })
  }
  for (const c of candidates) {
    if (!isFileSafe(c.path)) continue
    try {
      const buf = readFileSync(c.path)
      if (buf.length === 0 || buf.length > MAX_SKILL_FILE_BYTES || !isUtf8(buf)) continue
      const body = stripYamlFrontmatter(buf.toString('utf8'))
      if (!body) continue
      const clipped = body.length > MAX_SKILL_CHARS
        ? body.slice(0, MAX_SKILL_CHARS) + '\n...(truncated)'
        : body
      return { source: c.source, body: clipped }
    } catch {
      continue
    }
  }
  return null
}

function formatRunSpecContext(run) {
  const ctx = run?.context
  if (!ctx || typeof ctx !== 'object') return ''
  const parts = []
  if (ctx.task && typeof ctx.task === 'object') {
    const t = ctx.task
    const lines = [`### Task: ${String(t.title || '').trim()}`]
    if (t.description) lines.push(String(t.description).trim())
    if (Array.isArray(t.subtasks) && t.subtasks.length > 0) {
      lines.push('Checklist:')
      for (const st of t.subtasks.slice(0, 30)) {
        const mark = st?.done ? '[x]' : '[ ]'
        lines.push(`- ${mark} ${String(st?.title || '').trim()}`)
      }
    }
    parts.push(lines.join('\n'))
  }
  if (ctx.note && typeof ctx.note === 'object') {
    const n = ctx.note
    const excerpt = String(n.excerpt || '').trim().slice(0, 6000)
    parts.push(`### Note: ${String(n.title || '').trim() || '(Untitled)'}\n${excerpt}`)
  }
  return parts.join('\n\n')
}

export function buildRolePrompt({ dir, roleMeta, step, run, state, manifest, workingDir, runDir: rDir }) {
  const isWriter = roleMeta?.effectiveAccess === 'workspace-write'
  const lines = [
    `# FARO Workspace Task`,
    `- Role: ${step.role} (${roleMeta?.agentId || 'agent'} v${roleMeta?.agentVersion || 1})`,
    `- Mode: ${isWriter ? 'write' : 'read'}`,
    `- Attempt: ${state.attempt}`,
    `- Workspace mode: ${manifest.workspaceMode || 'isolated-clone'}${state.worktreeBranch || state.branch ? ` (branch: ${state.worktreeBranch || state.branch})` : ''}`,
    `- Allowed areas: ${(roleMeta?.allowedAreas || []).join(', ') || '(none)'}`,
    `- Workflow: ${manifest.workflowId} v${manifest.workflowVersion}`,
  ]
  if (manifest.description) lines.push(`- Workflow summary: ${manifest.description}`)
  if (run?.goal) lines.push(`- Goal: ${run.goal}`)
  if (roleMeta?.promptSummary) {
    lines.push('', '## Role Instructions', roleMeta.promptSummary)
  }
  const specCtx = formatRunSpecContext(run)
  if (specCtx) {
    lines.push('', '## Linked Specification & Checklist', specCtx)
  }
  if (Array.isArray(roleMeta?.skills) && roleMeta.skills.length > 0) {
    const loadedSections = []
    const uncachedSlugs = []
    let usedChars = 0
    for (const slug of roleMeta.skills) {
      const resolved = resolveSkillContent(dir, workingDir, slug)
      if (resolved && usedChars + resolved.body.length <= MAX_TOTAL_SKILLS_CHARS) {
        loadedSections.push(`### Skill: ${slug} (${resolved.source})\n${resolved.body}`)
        usedChars += resolved.body.length
      } else {
        uncachedSlugs.push(slug)
      }
    }
    if (loadedSections.length > 0) {
      lines.push('', '## Loaded Skills', ...loadedSections)
    }
    if (uncachedSlugs.length > 0) {
      lines.push('', `## Skills (slugs only / uncached)`, uncachedSlugs.join(', '))
    }
  }
  lines.push('', `## Step Objective (${step.id})`)
  if (step.instruction) lines.push(step.instruction)
  else lines.push(`Execute workflow step '${step.id}' cleanly within the assigned role scope.`)

  if (!isWriter && step.out !== 'verdict') {
    if (state.ownerFeedback) {
      lines.push('', '## Owner Feedback (Request Changes)', state.ownerFeedback)
    }
  } else if (isWriter) {
    const planExcerpt = state.lastPlanFile ? readArtifactExcerpt(rDir, state.lastPlanFile, 6000) : ''
    if (planExcerpt) {
      lines.push('', '## Approved Plan', planExcerpt)
    }
    if ((state.attempt || 1) > 1) {
      const reworkParts = []
      if (state.lastTestFailure) reworkParts.push(`### Last Test Failure\n${state.lastTestFailure.slice(0, 4000)}`)
      if (state.lastReviewFeedback) reworkParts.push(`### Last Reviewer Feedback\n${state.lastReviewFeedback.slice(0, 2500)}`)
      if (state.ownerFeedback) reworkParts.push(`### Owner Feedback\n${state.ownerFeedback.slice(0, 1000)}`)
      if (reworkParts.length) {
        lines.push('', '## Rework Diagnostics', ...reworkParts)
      }
    }
  } else if (step.out === 'verdict') {
    const planExcerpt = state.lastPlanFile ? readArtifactExcerpt(rDir, state.lastPlanFile, 4000) : ''
    if (planExcerpt) {
      lines.push('', '## Plan / Scope Context', planExcerpt)
    }
    const diffExcerpt = collectGitDiffExcerpt(workingDir, state.baseCommit, { isAudit: !state.c1Id })
    if (diffExcerpt) {
      lines.push('', '## Repository & Diff Context', diffExcerpt)
    }
    const testExcerpt = state.lastTestOutputFile ? readArtifactExcerpt(rDir, state.lastTestOutputFile, 2500) : ''
    if (testExcerpt) {
      lines.push('', '## Test Evidence', testExcerpt)
    }
    lines.push(
      '',
      'Respond strictly with JSON (no prose outside JSON or inside the last ```json fence):',
      '{"verdict":"pass"|"changes_requested","summary":"concise Vietnamese summary"}',
    )
  }
  return lines.join('\n')
}
