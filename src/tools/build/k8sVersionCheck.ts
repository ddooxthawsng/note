import {
  interpolateCommandVars,
  type BuildTemplateSchema,
  type TemplateProject,
  type TemplateProjectEnv,
} from './buildTemplateSchema.ts'

export const K8S_VERSION_LOGS_STORAGE_KEY = 'tool_build_k8s_version_logs_v1'
export const K8S_RECENT_BUILDS_STORAGE_KEY = 'tool_build_recent_builds_v1'
export const MAX_K8S_VERSION_LOGS = 80
const MAX_RECENT_BUILD_AGE_MS = 7 * 24 * 60 * 60 * 1000

export interface RecentBuildRecord {
  noteId: string
  projectId: string
  envId: string
  varKey: string
  previousValue: string
  builtValue: string
  savedValue: string
  builtAt: number
}

export interface K8sDiscoveredImage {
  image: string
  repo: string
  tag: string
  workload?: string
  namespace?: string
  container?: string
  sourceFile?: string
}

export type K8sDriftStatus =
  | 'match'
  | 'k8s-ahead'
  | 'pending-deploy'
  | 'template-ahead'
  | 'diff'
  | 'not-found'

export interface K8sDriftItem {
  projectId: string
  projectName: string
  envId: string
  envLabel: string
  varKey: string
  prefix: string
  templateValue: string
  templateFullTag: string
  k8sImage?: string
  k8sRepo?: string
  k8sTag?: string
  k8sExtractedValue?: string
  targetImage?: string
  workload?: string
  namespace?: string
  container?: string
  sourceFile?: string
  status: K8sDriftStatus
  isRevertRisk: boolean
  matchedBy?: 'repo' | 'repo-name' | 'relative-path'
  recentBuiltAt?: number
  pendingDeployTag?: string
}

export interface K8sVersionChangeRecord {
  varKey: string
  projectName: string
  envId: string
  envLabel: string
  previousValue: string
  nextValue: string
  k8sTag?: string
  wasRevertRisk: boolean
}

export interface K8sVersionLogEntry {
  id: string
  createdAt: number
  action: 'k8s-overwrite' | 'rollback-restore' | 'k8s-deploy' | 'build-cancel-revert'
  profileId: string
  profileName: string
  noteId: string
  sources: string[]
  changes: K8sVersionChangeRecord[]
}

function getBasename(input: string): string {
  const cleaned = input.trim().replace(/[\\/]+$/, '')
  if (!cleaned) return ''
  const parts = cleaned.split(/[\\/]/)
  return (parts[parts.length - 1] || '').toLowerCase()
}

function stripDigest(tag: string): string {
  const atIdx = tag.indexOf('@')
  return (atIdx >= 0 ? tag.slice(0, atIdx) : tag).trim()
}

function unquoteYamlValue(raw: string): string {
  if (!raw) return ''
  let v = raw.trim()
  if ((v.startsWith('"') && v.includes('"', 1)) || (v.startsWith("'") && v.includes("'", 1))) {
    const q = v[0]
    return v.slice(1, v.indexOf(q, 1)).trim()
  }
  const hashIdx = v.indexOf(' #')
  if (hashIdx >= 0) v = v.slice(0, hashIdx).trim()
  return v.replace(/^['"]|['"]$/g, '').trim()
}

export function splitImageRef(raw: string): { image: string; repo: string; tag: string } | null {
  if (!raw || typeof raw !== 'string') return null
  const cleaned = unquoteYamlValue(raw)
  if (!cleaned || cleaned.includes('{{') || cleaned.includes('}}') || /\s/.test(cleaned)) {
    return null
  }
  const withoutDigest = stripDigest(cleaned)
  if (!withoutDigest) return null
  const lastSlash = withoutDigest.lastIndexOf('/')
  const lastColon = withoutDigest.lastIndexOf(':')
  let repo = withoutDigest
  let tag = ''
  if (lastColon > lastSlash && lastColon > 0) {
    repo = withoutDigest.slice(0, lastColon)
    tag = withoutDigest.slice(lastColon + 1)
  }
  if (!repo) return null
  return {
    image: tag ? `${repo}:${tag}` : repo,
    repo,
    tag,
  }
}

export function parseYamlImagesFromText(text: string, sourceFile?: string): K8sDiscoveredImage[] {
  if (!text || typeof text !== 'string') return []
  const lines = text.split(/\r?\n/)
  const out: K8sDiscoveredImage[] = []
  const seen = new Set<string>()

  let docKind = ''
  let workload = ''
  let namespace = ''
  let inMetadata = false
  let metadataIndent = -1
  let containerName = ''
  let pendingRepo: string | null = null
  let pendingRepoIndent = -1

  const pushImage = (ref: { image: string; repo: string; tag: string } | null, extraContainer: string) => {
    if (!ref) return
    const key = `${ref.image}|${workload}|${namespace}|${sourceFile || ''}`
    if (seen.has(key)) return
    seen.add(key)
    const entry: K8sDiscoveredImage = {
      image: ref.image,
      repo: ref.repo,
      tag: ref.tag,
      ...(workload ? { workload } : {}),
      ...(namespace ? { namespace } : {}),
      ...(extraContainer ? { container: extraContainer } : {}),
      ...(sourceFile ? { sourceFile } : {}),
    }
    out.push(entry)
  }

  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (!trimmed || trimmed.startsWith('#')) continue

    if (trimmed === '---') {
      if (pendingRepo) {
        pushImage(splitImageRef(pendingRepo), containerName)
        pendingRepo = null
        pendingRepoIndent = -1
      }
      docKind = ''
      workload = ''
      namespace = ''
      inMetadata = false
      metadataIndent = -1
      containerName = ''
      continue
    }

    const indent = rawLine.length - rawLine.trimStart().length

    if (pendingRepo && indent < pendingRepoIndent) {
      pushImage(splitImageRef(pendingRepo), containerName)
      pendingRepo = null
      pendingRepoIndent = -1
    }

    if (inMetadata && indent <= metadataIndent) {
      inMetadata = false
      metadataIndent = -1
    }

    const kindMatch = rawLine.match(/^\s*kind\s*:\s*(.+)$/)
    if (kindMatch && indent === 0) {
      docKind = unquoteYamlValue(kindMatch[1])
      continue
    }

    const metaMatch = rawLine.match(/^(\s*)metadata\s*:\s*$/)
    if (metaMatch) {
      inMetadata = true
      metadataIndent = indent
      continue
    }

    if (inMetadata && indent > metadataIndent) {
      const nameMatch = rawLine.match(/^\s*name\s*:\s*(.+)$/)
      if (nameMatch && !workload) {
        const val = unquoteYamlValue(nameMatch[1])
        if (val && !val.includes('{{')) workload = docKind ? `${docKind}/${val}` : val
        continue
      }
      const nsMatch = rawLine.match(/^\s*namespace\s*:\s*(.+)$/)
      if (nsMatch && !namespace) {
        const val = unquoteYamlValue(nsMatch[1])
        if (val && !val.includes('{{')) namespace = val
        continue
      }
    }

    const containerMatch = rawLine.match(/^\s*-\s*name\s*:\s*(.+)$/)
    if (containerMatch) {
      const val = unquoteYamlValue(containerMatch[1])
      if (val && !val.includes('{{')) containerName = val
    }

    const imageMatch = rawLine.match(/^\s*(?:-\s*)?image\s*:\s*(.+)$/)
    if (imageMatch) {
      const rawVal = imageMatch[1].trim()
      if (rawVal && rawVal !== '|' && rawVal !== '>') {
        pushImage(splitImageRef(rawVal), containerName)
      }
      continue
    }

    const repoMatch = rawLine.match(/^\s*(?:-\s*)?repository\s*:\s*(.+)$/)
    if (repoMatch) {
      if (pendingRepo) {
        pushImage(splitImageRef(pendingRepo), containerName)
      }
      const val = unquoteYamlValue(repoMatch[1])
      if (val && !val.includes('{{') && !/\s/.test(val)) {
        pendingRepo = val
        pendingRepoIndent = indent
      } else {
        pendingRepo = null
        pendingRepoIndent = -1
      }
      continue
    }

    const tagMatch = rawLine.match(/^\s*tag\s*:\s*(.+)$/)
    if (tagMatch && pendingRepo && indent >= pendingRepoIndent) {
      const tagVal = unquoteYamlValue(tagMatch[1])
      const combined = tagVal && !tagVal.includes('{{') ? `${pendingRepo}:${tagVal}` : pendingRepo
      pushImage(splitImageRef(combined), containerName)
      pendingRepo = null
      pendingRepoIndent = -1
    }
  }

  if (pendingRepo) {
    pushImage(splitImageRef(pendingRepo), containerName)
  }
  return out
}

export function isLikelyKubeconfigContent(text: string): boolean {
  if (!text || typeof text !== 'string') return false
  return /^\s*apiVersion\s*:/m.test(text) && /^\s*(?:clusters|contexts|current-context)\s*:/m.test(text)
}

export function extractVersionFromTag(tag: string, prefix = ''): string {
  const cleaned = stripDigest(tag || '')
  if (!cleaned) return ''
  if (prefix) {
    if (cleaned.startsWith(prefix)) {
      return cleaned.slice(prefix.length)
    }
    const withV = `v${prefix}`
    if (cleaned.startsWith(withV)) {
      return cleaned.slice(withV.length)
    }
    const lowerClean = cleaned.toLowerCase()
    const lowerPrefix = prefix.toLowerCase()
    if (lowerClean.startsWith(lowerPrefix)) {
      return cleaned.slice(prefix.length)
    }
    if (lowerClean.startsWith(`v${lowerPrefix}`)) {
      return cleaned.slice(prefix.length + 1)
    }
  }
  return cleaned
}

export function compareVersions(a: string, b: string): number | null {
  const left = (a || '').trim()
  const right = (b || '').trim()
  if (!left || !right) return null
  if (!/^\d+(?:\.\d+)*$/.test(left) || !/^\d+(?:\.\d+)*$/.test(right)) {
    return null
  }
  const pa = left.split('.').map((n) => Number.parseInt(n, 10))
  const pb = right.split('.').map((n) => Number.parseInt(n, 10))
  const maxLen = Math.max(pa.length, pb.length)
  for (let i = 0; i < maxLen; i += 1) {
    const na = pa[i] ?? 0
    const nb = pb[i] ?? 0
    if (na > nb) return 1
    if (na < nb) return -1
  }
  return 0
}

function extractReposFromCommands(commands: string[], resolvedVars: Record<string, string>): string[] {
  const repos = new Set<string>()
  for (const rawCmd of commands) {
    const interpolated = interpolateCommandVars(rawCmd, resolvedVars)
    const tokens = interpolated.split(/\s+/)
    for (let i = 0; i < tokens.length; i += 1) {
      let candidate = ''
      const tok = tokens[i]
      if ((tok === '-t' || tok === '--tag') && tokens[i + 1]) {
        candidate = tokens[i + 1]
        i += 1
      } else if (tok.startsWith('--tag=')) {
        candidate = tok.slice(6)
      } else if (tok === 'push' && tokens[i + 1] && !tokens[i + 1].startsWith('-')) {
        candidate = tokens[i + 1]
      }
      if (!candidate) continue
      candidate = candidate.replace(/^['"]|['"]$/g, '').trim()
      if (!candidate || candidate.includes('{{') || !candidate.includes('/')) continue
      const withoutDigest = stripDigest(candidate)
      const lastSlash = withoutDigest.lastIndexOf('/')
      const lastColon = withoutDigest.lastIndexOf(':')
      const repo = lastColon > lastSlash ? withoutDigest.slice(0, lastColon) : withoutDigest
      if (repo) repos.add(repo.toLowerCase())
    }
  }
  return Array.from(repos)
}

function pickBestCandidate(
  images: K8sDiscoveredImage[],
  prefix: string,
): K8sDiscoveredImage | null {
  if (images.length === 0) return null
  if (images.length === 1) return images[0]
  const sorted = [...images].sort((a, b) => {
    const aHasTag = Boolean(a.tag && a.tag.trim())
    const bHasTag = Boolean(b.tag && b.tag.trim())
    if (aHasTag !== bHasTag) return aHasTag ? -1 : 1
    const va = extractVersionFromTag(a.tag, prefix)
    const vb = extractVersionFromTag(b.tag, prefix)
    const cmp = compareVersions(va, vb)
    if (cmp !== null && cmp !== 0) return cmp > 0 ? -1 : 1
    return 0
  })
  return sorted[0]
}

function findMatchingImage(
  project: TemplateProject,
  envSpec: TemplateProjectEnv,
  schema: BuildTemplateSchema,
  resolvedVars: Record<string, string>,
  images: K8sDiscoveredImage[],
  prefix: string,
): { image: K8sDiscoveredImage; matchedBy: 'repo' | 'repo-name' | 'relative-path' } | null {
  if (images.length === 0) return null

  const comboCmds = project.combos
    .filter((c) => c.envIds.includes(envSpec.envId))
    .flatMap((c) => c.steps.map((s) => s.command))
  const expectedRepos = extractReposFromCommands([...envSpec.commands, ...comboCmds], resolvedVars)

  // Priority 1: exact full repository match
  if (expectedRepos.length > 0) {
    const repoSet = new Set(expectedRepos)
    const exactMatches = images.filter((img) => repoSet.has(img.repo.toLowerCase()))
    const best = pickBestCandidate(exactMatches, prefix)
    if (best) return { image: best, matchedBy: 'repo' }

    // Priority 2: image basename extracted from expected repo
    const repoNames = new Set(expectedRepos.map((r) => getBasename(r)).filter(Boolean))
    if (repoNames.size > 0) {
      const nameMatches = images.filter((img) => repoNames.has(getBasename(img.repo)))
      const bestName = pickBestCandidate(nameMatches, prefix)
      if (bestName) return { image: bestName, matchedBy: 'repo-name' }
    }
  }

  // Priority 3: project.relativePath basename or `${relBase}-service`
  const relBase = getBasename(project.relativePath)
  if (relBase) {
    const candidates = new Set([relBase, `${relBase}-service`])
    const relMatches = images.filter((img) => {
      const imgBase = getBasename(img.repo)
      if (candidates.has(imgBase)) return true
      if (img.workload) {
        const wlBase = getBasename(img.workload)
        if (candidates.has(wlBase)) return true
      }
      return false
    })
    const bestRel = pickBestCandidate(relMatches, prefix)
    if (bestRel) return { image: bestRel, matchedBy: 'relative-path' }
  }

  // Suppress unused param warning while keeping signature flexible
  void schema
  return null
}

export function compareSchemaWithK8sImages(
  schema: BuildTemplateSchema,
  resolvedVars: Record<string, string>,
  imagesByEnv: Record<string, K8sDiscoveredImage[]>,
  options?: { recentBuilds?: Record<string, RecentBuildRecord> },
): K8sDriftItem[] {
  const envMap = new Map(schema.environments.map((e) => [e.id, e]))
  const varMap = new Map(schema.variables.map((v) => [v.key, v]))
  const items: K8sDriftItem[] = []

  for (const project of schema.projects) {
    for (const pe of project.envs) {
      if (!(pe.envId in imagesByEnv)) continue
      if (!pe.versionVarKey) continue
      const varSpec = varMap.get(pe.versionVarKey)
      if (!varSpec) continue

      const prefix = varSpec.prefix || ''
      const templateValue = resolvedVars[varSpec.key] !== undefined ? resolvedVars[varSpec.key] : varSpec.value
      const templateFullTag = `${prefix}${templateValue}`
      const envMeta = envMap.get(pe.envId)
      const envLabel = envMeta?.label || pe.envId.toUpperCase()
      const envImages = imagesByEnv[pe.envId] || []

      const matched = findMatchingImage(project, pe, schema, resolvedVars, envImages, prefix)
      if (!matched) {
        items.push({
          projectId: project.id,
          projectName: project.name,
          envId: pe.envId,
          envLabel,
          varKey: varSpec.key,
          prefix,
          templateValue,
          templateFullTag,
          status: 'not-found',
          isRevertRisk: false,
        })
        continue
      }

      const img = matched.image
      const k8sTag = stripDigest(img.tag || '')
      const k8sExtractedValue = extractVersionFromTag(k8sTag, prefix)

      let status: K8sDriftStatus = 'diff'
      let isRevertRisk = false
      let recentBuiltAt: number | undefined
      let pendingDeployTag: string | undefined
      let targetImage = img.repo ? `${img.repo}:${templateFullTag}` : undefined

      const classifyTemplateAhead = () => {
        const recent = options?.recentBuilds?.[varSpec.key]
        if (recent && recent.savedValue === templateValue) {
          const cmpBuilt = compareVersions(k8sExtractedValue, recent.builtValue)
          if (cmpBuilt === 0) {
            status = 'match'
            isRevertRisk = false
            return
          }
          if (cmpBuilt !== null && cmpBuilt < 0) {
            const cmpPrev = compareVersions(k8sExtractedValue, recent.previousValue)
            if (cmpPrev === null || cmpPrev >= 0) {
              status = 'pending-deploy'
              isRevertRisk = false
              recentBuiltAt = recent.builtAt
              pendingDeployTag = `${prefix}${recent.builtValue}`
              targetImage = img.repo ? `${img.repo}:${pendingDeployTag}` : undefined
              return
            }
          }
        }
        status = 'template-ahead'
        isRevertRisk = true
      }

      if (!k8sTag) {
        status = 'diff'
      } else if (k8sTag === templateFullTag || k8sExtractedValue === templateValue) {
        status = 'match'
      } else {
        const cmp = compareVersions(k8sExtractedValue, templateValue)
        if (cmp === 0) {
          status = 'match'
        } else if (cmp !== null && cmp > 0) {
          status = 'k8s-ahead'
        } else if (cmp !== null && cmp < 0) {
          classifyTemplateAhead()
        } else {
          // Fallback: compare full tag strings if both are numeric-dotted
          const fullCmp = compareVersions(k8sTag, templateFullTag)
          if (fullCmp === 0) {
            status = 'match'
          } else if (fullCmp !== null && fullCmp > 0) {
            status = 'k8s-ahead'
          } else if (fullCmp !== null && fullCmp < 0) {
            classifyTemplateAhead()
          } else {
            status = 'diff'
          }
        }
      }

      items.push({
        projectId: project.id,
        projectName: project.name,
        envId: pe.envId,
        envLabel,
        varKey: varSpec.key,
        prefix,
        templateValue,
        templateFullTag,
        k8sImage: img.image,
        k8sRepo: img.repo,
        k8sTag,
        k8sExtractedValue,
        targetImage,
        workload: img.workload,
        namespace: img.namespace,
        container: img.container,
        sourceFile: img.sourceFile,
        status,
        isRevertRisk,
        matchedBy: matched.matchedBy,
        ...(recentBuiltAt !== undefined ? { recentBuiltAt } : {}),
        ...(pendingDeployTag !== undefined ? { pendingDeployTag } : {}),
      })
    }
  }

  return items
}

function generateLogId(): string {
  const rand =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10)
  return `k8s_log_${Date.now()}_${rand}`
}

export function buildPreOverwriteLogEntry(params: {
  action?: 'k8s-overwrite' | 'rollback-restore' | 'k8s-deploy' | 'build-cancel-revert'
  profileId: string
  profileName: string
  noteId: string
  sources: string[]
  items?: K8sDriftItem[]
  changes?: K8sVersionChangeRecord[]
  createdAt?: number
}): K8sVersionLogEntry {
  const changes: K8sVersionChangeRecord[] = params.changes
    ? params.changes
    : (params.items || []).map((item) => ({
        varKey: item.varKey,
        projectName: item.projectName,
        envId: item.envId,
        envLabel: item.envLabel,
        previousValue: item.templateValue,
        nextValue: item.k8sExtractedValue || item.k8sTag || item.templateValue,
        ...(item.k8sTag ? { k8sTag: item.k8sTag } : {}),
        wasRevertRisk: Boolean(item.isRevertRisk),
      }))

  return {
    id: generateLogId(),
    createdAt: params.createdAt ?? Date.now(),
    action: params.action ?? 'k8s-overwrite',
    profileId: params.profileId,
    profileName: params.profileName,
    noteId: params.noteId,
    sources: Array.from(new Set(params.sources.filter(Boolean))),
    changes,
  }
}

export function buildRollbackPatchFromLog(entry: K8sVersionLogEntry): Record<string, string> {
  const patch: Record<string, string> = {}
  for (const change of entry.changes) {
    if (change.varKey && change.previousValue !== undefined) {
      patch[change.varKey] = change.previousValue
    }
  }
  return patch
}

export function buildKubectlSetImageCommand(opts: {
  workload: string
  container?: string
  image: string
  namespace?: string
  kubeconfigPath?: string
  context?: string
}): string {
  const parts = ['kubectl']
  if (opts.kubeconfigPath && opts.kubeconfigPath.trim()) {
    const cleanPath = opts.kubeconfigPath.trim().replace(/^["']|["']$/g, '')
    parts.push(`--kubeconfig "${cleanPath}"`)
  }
  if (opts.context && opts.context.trim()) {
    parts.push(`--context ${opts.context.trim()}`)
  }
  if (opts.namespace && opts.namespace.trim()) {
    parts.push(`-n ${opts.namespace.trim()}`)
  }
  const container = opts.container && opts.container.trim() ? opts.container.trim() : '*'
  parts.push('set', 'image', opts.workload.trim(), `${container}=${opts.image.trim()}`)
  return parts.join(' ')
}

export function loadK8sVersionLogs(): K8sVersionLogEntry[] {
  if (typeof globalThis.localStorage === 'undefined') return []
  try {
    const raw = globalThis.localStorage.getItem(K8S_VERSION_LOGS_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (entry): entry is K8sVersionLogEntry =>
        Boolean(entry && typeof entry === 'object' && typeof (entry as K8sVersionLogEntry).id === 'string' && Array.isArray((entry as K8sVersionLogEntry).changes)),
    )
  } catch {
    return []
  }
}

export function appendK8sVersionLog(entry: K8sVersionLogEntry): K8sVersionLogEntry[] {
  const existing = loadK8sVersionLogs()
  const next = [entry, ...existing.filter((e) => e.id !== entry.id)].slice(0, MAX_K8S_VERSION_LOGS)
  if (typeof globalThis.localStorage !== 'undefined') {
    try {
      globalThis.localStorage.setItem(K8S_VERSION_LOGS_STORAGE_KEY, JSON.stringify(next))
    } catch {
      // ignore storage quota / private mode
    }
  }
  return next
}

export function clearK8sVersionLogs(): void {
  if (typeof globalThis.localStorage === 'undefined') return
  try {
    globalThis.localStorage.removeItem(K8S_VERSION_LOGS_STORAGE_KEY)
  } catch {
    // ignore storage errors
  }
}

function readAllRecentBuildsRaw(): Record<string, RecentBuildRecord> {
  if (typeof globalThis.localStorage === 'undefined') return {}
  try {
    const raw = globalThis.localStorage.getItem(K8S_RECENT_BUILDS_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const now = Date.now()
    const out: Record<string, RecentBuildRecord> = {}
    for (const [k, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== 'object') continue
      const r = value as Partial<RecentBuildRecord>
      if (
        typeof r.noteId !== 'string' ||
        typeof r.varKey !== 'string' ||
        typeof r.previousValue !== 'string' ||
        typeof r.builtValue !== 'string' ||
        typeof r.savedValue !== 'string' ||
        typeof r.builtAt !== 'number'
      ) {
        continue
      }
      if (now - r.builtAt > MAX_RECENT_BUILD_AGE_MS) continue
      out[k] = r as RecentBuildRecord
    }
    return out
  } catch {
    return {}
  }
}

function writeAllRecentBuildsRaw(map: Record<string, RecentBuildRecord>): void {
  if (typeof globalThis.localStorage === 'undefined') return
  try {
    globalThis.localStorage.setItem(K8S_RECENT_BUILDS_STORAGE_KEY, JSON.stringify(map))
  } catch {
    // ignore storage quota / private mode
  }
}

export function loadRecentBuilds(noteId?: string): Record<string, RecentBuildRecord> {
  const all = readAllRecentBuildsRaw()
  if (!noteId) return all
  const out: Record<string, RecentBuildRecord> = {}
  for (const r of Object.values(all)) {
    if (r.noteId === noteId) {
      out[r.varKey] = r
    }
  }
  return out
}

export function recordRecentBuilds(records: RecentBuildRecord[]): void {
  if (!records.length) return
  const all = readAllRecentBuildsRaw()
  for (const r of records) {
    if (!r.noteId || !r.varKey) continue
    all[`${r.noteId}::${r.varKey}`] = r
  }
  writeAllRecentBuildsRaw(all)
}

export function clearRecentBuild(noteId: string, varKey: string): void {
  const key = `${noteId}::${varKey}`
  const all = readAllRecentBuildsRaw()
  if (!(key in all)) return
  delete all[key]
  writeAllRecentBuildsRaw(all)
}

export function applyOptimisticK8sImageUpdate(
  images: K8sDiscoveredImage[],
  target: {
    workload: string
    namespace?: string
    container?: string
    image: string
  },
): K8sDiscoveredImage[] {
  const ref = splitImageRef(target.image)
  if (!ref || !target.workload) return images
  const targetWorkload = target.workload.trim().toLowerCase()
  const targetNs = (target.namespace || '').trim().toLowerCase()
  const targetContainer = (target.container || '').trim().toLowerCase()

  let updated = false
  const next = images.map((img) => {
    const sameWorkload = (img.workload || '').trim().toLowerCase() === targetWorkload
    if (!sameWorkload) return img
    if (targetNs && img.namespace && img.namespace.trim().toLowerCase() !== targetNs) {
      return img
    }
    if (targetContainer && img.container && img.container.trim().toLowerCase() !== targetContainer) {
      return img
    }
    updated = true
    return {
      ...img,
      image: ref.image,
      repo: ref.repo,
      tag: ref.tag,
    }
  })

  if (updated) return next
  return [
    ...images,
    {
      image: ref.image,
      repo: ref.repo,
      tag: ref.tag,
      workload: target.workload.trim(),
      ...(target.namespace?.trim() ? { namespace: target.namespace.trim() } : {}),
      ...(target.container?.trim() ? { container: target.container.trim() } : {}),
    },
  ]
}
