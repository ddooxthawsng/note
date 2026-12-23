export interface ScannedWorkspaceDir {
  relPath: string
  markers: string[]
  hintName?: string
}

export interface ProjectPathMatchInput {
  id: string
  name: string
  kind: string
  group: string
  defaultRelativePath: string
  sampleCommand?: string
}

export interface PathMatchSuggestion {
  projectId: string
  relPath: string
  confidence: 'high' | 'medium' | 'low'
  reason: string
  source: 'ai' | 'heuristic'
  markers: string[]
}

export interface DetectWorkspacePathsResult {
  suggestions: PathMatchSuggestion[]
  usedAi: boolean
  aiError?: string
}

const FE_MARKERS = new Set(['package.json', 'angular.json', 'vite.config.ts', 'vite.config.js', 'next.config.mjs', 'next.config.js'])
const BE_MARKERS = new Set(['pom.xml', 'build.gradle', 'build.gradle.kts', 'go.mod', 'Cargo.toml', 'pyproject.toml', 'requirements.txt'])
const STOP_TOKENS = new Set(['app', 'apps', 'src', 'service', 'services', 'svc', 'project', 'backend', 'frontend', 'web', 'api', 'build', 'docker'])

function normalizeRelPath(raw: string): string {
  return raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/\/+$/, '')
}

function tokenize(input: string): string[] {
  return input
    .toLowerCase()
    .replace(/[@/._-]+/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2)
}

function prioritizeScannedDirs(scannedDirs: ScannedWorkspaceDir[], maxCount = 120): ScannedWorkspaceDir[] {
  const withMarkers = scannedDirs.filter((d) => d.markers.length > 0)
  const withoutMarkers = scannedDirs.filter((d) => d.markers.length === 0)
  return [...withMarkers, ...withoutMarkers].slice(0, maxCount)
}

export function buildAiPathPrompt(
  projects: ProjectPathMatchInput[],
  scannedDirs: ScannedWorkspaceDir[],
): { systemPrompt: string; userContent: string } {
  const dirs = prioritizeScannedDirs(scannedDirs, 120)
  const systemPrompt = [
    'You match build-tool projects to real subdirectories scanned from a developer workspace.',
    'STRICT RULES:',
    '1. Only pick relPath values that exist EXACTLY in the provided directories list.',
    '2. Never invent or modify a path.',
    '3. Prefer directories with matching build markers (FE: package.json/angular.json/vite.config.*; BE: pom.xml/build.gradle/go.mod/Cargo.toml/Dockerfile).',
    '4. Consider package.json "name" / pom.xml "artifactId" (hintName), project name, kind, group, and defaultRelativePath.',
    '5. Return ONLY raw JSON object (no markdown fences): {"matches":[{"projectId":"...","relPath":"...","confidence":"high|medium|low","reason":"short Vietnamese reason"}]}',
  ].join('\n')

  const userContent = JSON.stringify(
    {
      projects: projects.map((p) => ({
        projectId: p.id,
        name: p.name,
        kind: p.kind,
        group: p.group,
        defaultRelativePath: p.defaultRelativePath,
        ...(p.sampleCommand ? { sampleCommand: p.sampleCommand.slice(0, 120) } : {}),
      })),
      directories: dirs.map((d) => ({
        relPath: d.relPath,
        markers: d.markers,
        ...(d.hintName ? { hintName: d.hintName } : {}),
      })),
    },
    null,
    0,
  )

  return { systemPrompt, userContent }
}

export function parseAiPathMatchResponse(
  rawText: string,
  validProjectIds: Set<string>,
  scannedDirs: ScannedWorkspaceDir[],
): PathMatchSuggestion[] {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/, '')
    .replace(/\s*```$/, '')
    .trim()

  if (!cleaned) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(cleaned)
  } catch {
    // Attempt extracting the first JSON object if wrapped in prose
    const firstBrace = cleaned.indexOf('{')
    const lastBrace = cleaned.lastIndexOf('}')
    if (firstBrace < 0 || lastBrace <= firstBrace) return []
    try {
      parsed = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1))
    } catch {
      return []
    }
  }

  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray((parsed as { matches?: unknown })?.matches)
      ? ((parsed as { matches: unknown[] }).matches)
      : []

  const dirByRel = new Map<string, ScannedWorkspaceDir>()
  for (const d of scannedDirs) {
    dirByRel.set(normalizeRelPath(d.relPath), d)
  }

  const seenProjects = new Set<string>()
  const out: PathMatchSuggestion[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const projectId = typeof rec.projectId === 'string' ? rec.projectId.trim() : ''
    const rawPath = typeof rec.relPath === 'string' ? normalizeRelPath(rec.relPath) : ''
    if (!projectId || !validProjectIds.has(projectId) || seenProjects.has(projectId)) continue
    const matchedDir = dirByRel.get(rawPath)
    if (!matchedDir) continue
    const rawConf = typeof rec.confidence === 'string' ? rec.confidence.toLowerCase() : 'medium'
    const confidence: PathMatchSuggestion['confidence'] =
      rawConf === 'high' || rawConf === 'low' ? rawConf : 'medium'
    const reason =
      typeof rec.reason === 'string' && rec.reason.trim()
        ? rec.reason.trim().slice(0, 140)
        : 'AI đề xuất dựa trên cấu trúc thư mục.'
    seenProjects.add(projectId)
    out.push({
      projectId,
      relPath: matchedDir.relPath,
      confidence,
      reason,
      source: 'ai',
      markers: matchedDir.markers,
    })
  }
  return out
}

export function matchWorkspacePathsHeuristic(
  projects: ProjectPathMatchInput[],
  scannedDirs: ScannedWorkspaceDir[],
): PathMatchSuggestion[] {
  const out: PathMatchSuggestion[] = []
  for (const project of projects) {
    const pNameTokens = tokenize(project.name)
    const pDefNorm = normalizeRelPath(project.defaultRelativePath).toLowerCase()
    const pDefLeaf = pDefNorm.split('/').pop() || ''
    const pTokens = new Set([...pNameTokens, ...tokenize(project.defaultRelativePath)])
    const kind = project.kind.toLowerCase()

    let best: { dir: ScannedWorkspaceDir; score: number; reason: string } | null = null
    for (const dir of scannedDirs) {
      const relNorm = normalizeRelPath(dir.relPath).toLowerCase()
      const leaf = relNorm.split('/').pop() || ''
      const dirTokens = new Set([...tokenize(dir.relPath), ...tokenize(dir.hintName || '')])
      let score = 0
      const reasons: string[] = []

      if (pDefNorm && relNorm === pDefNorm) {
        score += 120
        reasons.push('khớp đường dẫn mặc định')
      } else if (pDefLeaf && leaf === pDefLeaf && pDefLeaf.length >= 2) {
        score += 55
        reasons.push(`trùng tên thư mục "${leaf}"`)
      }

      const hintLower = (dir.hintName || '').toLowerCase()
      let overlap = 0
      let strongOverlap = 0
      for (const t of pTokens) {
        if (dirTokens.has(t)) {
          overlap += 1
          if (!STOP_TOKENS.has(t)) strongOverlap += 1
        }
      }
      if (strongOverlap > 0) {
        score += strongOverlap * 28
        reasons.push(`khớp ${strongOverlap} từ khoá`)
      } else if (overlap > 0) {
        score += overlap * 8
      }

      if (hintLower && pNameTokens.some((t) => !STOP_TOKENS.has(t) && hintLower.includes(t))) {
        score += 22
        reasons.push(`hint: ${dir.hintName}`)
      }

      const hasFe = dir.markers.some((m) => FE_MARKERS.has(m))
      const hasBe = dir.markers.some((m) => BE_MARKERS.has(m))
      const hasDocker = dir.markers.includes('Dockerfile')
      if (kind === 'fe' && hasFe) {
        score += 18
        reasons.push('có marker FE')
      } else if (kind === 'fe' && hasBe && !hasFe) {
        score -= 14
      }
      if (kind === 'be' && hasBe) {
        score += 18
        reasons.push('có marker BE')
      } else if (kind === 'be' && hasFe && !hasBe) {
        score -= 14
      }
      if (hasDocker) score += 6

      if (!best || score > best.score) {
        best = {
          dir,
          score,
          reason: reasons.length > 0 ? reasons.slice(0, 3).join(', ') : 'khớp cấu trúc gần nhất',
        }
      }
    }

    if (best && best.score >= 22) {
      const confidence: PathMatchSuggestion['confidence'] =
        best.score >= 70 ? 'high' : best.score >= 40 ? 'medium' : 'low'
      out.push({
        projectId: project.id,
        relPath: best.dir.relPath,
        confidence,
        reason: `Nhận diện nhanh: ${best.reason}`,
        source: 'heuristic',
        markers: best.dir.markers,
      })
    }
  }
  return out
}

export async function detectWorkspacePathsWithAi(
  projects: ProjectPathMatchInput[],
  scannedDirs: ScannedWorkspaceDir[],
  aiCaller: (systemPrompt: string, userContent: string) => Promise<string>,
): Promise<DetectWorkspacePathsResult> {
  if (projects.length === 0 || scannedDirs.length === 0) {
    return { suggestions: [], usedAi: false }
  }
  const validProjectIds = new Set(projects.map((p) => p.id))
  const { systemPrompt, userContent } = buildAiPathPrompt(projects, scannedDirs)

  let aiMatches: PathMatchSuggestion[] = []
  let usedAi = false
  let aiError: string | undefined

  try {
    const raw = await aiCaller(systemPrompt, userContent)
    aiMatches = parseAiPathMatchResponse(raw, validProjectIds, scannedDirs)
    usedAi = true
  } catch (err) {
    aiError = err instanceof Error ? err.message : 'AI unavailable'
  }

  const matchedIds = new Set(aiMatches.map((m) => m.projectId))
  const remaining = projects.filter((p) => !matchedIds.has(p.id))
  const heuristicFallback = remaining.length > 0 ? matchWorkspacePathsHeuristic(remaining, scannedDirs) : []

  return {
    suggestions: [...aiMatches, ...heuristicFallback],
    usedAi,
    ...(aiError ? { aiError } : {}),
  }
}
