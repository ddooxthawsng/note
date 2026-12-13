import {
  getSkillScope,
  type ExportProfileFilter,
  type ExportStyleMode,
  type SkillItem,
} from './types.ts'

export type ArchLayerId =
  | 'layer-workflow'
  | 'layer-style-review'
  | 'layer-frontend-ui'
  | 'layer-backend-cloud'
  | 'layer-sec-ops-docs'

export interface ArchLayerMeta {
  id: ArchLayerId
  order: number
  badge: string
  title: string
  subtitle: string
}

export const ABSTRACT_ARCH_LAYERS: ArchLayerMeta[] = [
  {
    id: 'layer-workflow',
    order: 1,
    badge: 'Tầng 1',
    title: 'Core Workflow & Thực thi Kế hoạch',
    subtitle: 'Khám phá yêu cầu -> viết plan -> điều phối subagent/tuần tự -> kiểm chứng hoàn thành',
  },
  {
    id: 'layer-style-review',
    order: 2,
    badge: 'Tầng 2',
    title: 'Triết lý Code & Chế độ Review',
    subtitle: 'Kỷ luật code (Karpathy / Caveman / Ponytail), TDD, debug & phản biện PR',
  },
  {
    id: 'layer-frontend-ui',
    order: 3,
    badge: 'Tầng 3',
    title: 'Frontend, Thẩm mỹ UI & Browser E2E',
    subtitle: 'Framework giao diện (Angular / React), Design System, A11y & kiểm thử trình duyệt',
  },
  {
    id: 'layer-backend-cloud',
    order: 4,
    badge: 'Tầng 4',
    title: 'Backend, Database & Cloud Edge',
    subtitle: 'Java / Spring, Oracle, Node.js, REST API, Auth, Postgres & Edge (Cloudflare / Vercel)',
  },
  {
    id: 'layer-sec-ops-docs',
    order: 5,
    badge: 'Tầng 5',
    title: 'GitHub Ops, Bảo mật & Tài liệu',
    subtitle: 'SAST / Threat Model, GitHub CI, DOCX / PDF, Obsidian Vault, MCP & Claude SDK',
  },
]

export type ConflictForkTopology =
  | 'mutex-pair'
  | 'clique-3'
  | 'stack-bipartite'
  | 'path-3'
  | 'general'

export interface ConflictModeOption {
  id: string
  label: string
  hint: string
  slugs: string[]
  isRecommended: boolean
  isActiveExact: boolean
}

export interface ConflictSkillLeaf {
  skill: SkillItem
  isCandidate: boolean
  isActive: boolean
  roleHint: string
  allConflictNeighbors: string[]
  activeConflictNeighbors: string[]
}

export interface ConflictEdgePair {
  a: string
  b: string
}

export interface ConflictForkNode {
  id: string
  layerId: ArchLayerId
  title: string
  question: string
  topology: ConflictForkTopology
  topologyLabel: string
  leaves: ConflictSkillLeaf[]
  allEdges: ConflictEdgePair[]
  activeEdges: ConflictEdgePair[]
  recommendedSlugs: string[]
  modes: ConflictModeOption[]
  allowCoexist: boolean
}

export interface SafeLeafNode {
  skill: SkillItem
  isCandidate: boolean
  isActive: boolean
}

export interface AbstractArchLayerNode {
  meta: ArchLayerMeta
  forks: ConflictForkNode[]
  safeLeaves: SafeLeafNode[]
  activeSkillCount: number
  totalSkillCount: number
  activeConflictEdgeCount: number
}

export interface ConflictTreeAnalysis {
  layers: AbstractArchLayerNode[]
  forks: ConflictForkNode[]
  activeEdges: ConflictEdgePair[]
  totalVaultConflictEdges: number
  activeSkillCount: number
  totalSkillCount: number
  conflictingSkillCount: number
  resolvedForkCount: number
  conflictedForkCount: number
  inactiveForkCount: number
  harmonyPercent: number
}

interface KnownForkSpec {
  id: string
  matchSlug: string
  layerId: ArchLayerId
  title: string
  question: string
  customModes?: Array<{ id: string; label: string; hint: string; slugs: string[] }>
}

const KNOWN_FORK_SPECS: KnownForkSpec[] = [
  {
    id: 'fork-discovery',
    matchSlug: 'grill-me',
    layerId: 'layer-workflow',
    title: 'Khám phá Yêu cầu (Spec Discovery)',
    question: 'Chọn cách Agent đào sâu yêu cầu trước khi lập kế hoạch',
  },
  {
    id: 'fork-plan-exec',
    matchSlug: 'subagent-driven-development',
    layerId: 'layer-workflow',
    title: 'Chiến lược Thực thi Kế hoạch',
    question: 'Chạy song song qua Subagents hay chạy tuần tự trong 1 phiên',
  },
  {
    id: 'fork-code-style',
    matchSlug: 'karpathy-guidelines',
    layerId: 'layer-style-review',
    title: 'Kỷ luật Viết Code & Độ Ngắn Gọn',
    question: 'Karpathy thuần, Karpathy + nén giao tiếp Caveman, hay Ponytail YAGNI tối giản',
    customModes: [
      {
        id: 'mode-karpathy',
        label: 'Karpathy Core',
        hint: 'Chuẩn Core: suy nghĩ trước, sửa đúng chỗ, không suy đoán',
        slugs: ['karpathy-guidelines'],
      },
      {
        id: 'mode-karpathy-caveman',
        label: 'Karpathy + Caveman',
        hint: 'Giữ chuẩn code Karpathy + nén lời thoại ~75% (0 xung đột)',
        slugs: ['karpathy-guidelines', 'caveman'],
      },
      {
        id: 'mode-ponytail',
        label: 'Ponytail YAGNI',
        hint: 'Ưu tiên stdlib, cắt bỏ mọi abstraction thừa (thay thế cả 2)',
        slugs: ['ponytail'],
      },
    ],
  },
  {
    id: 'fork-review-style',
    matchSlug: 'requesting-code-review',
    layerId: 'layer-style-review',
    title: 'Chế độ Review PR / Diff',
    question: 'Định dạng và trọng tâm khi Agent review code',
  },
  {
    id: 'fork-pr-feedback',
    matchSlug: 'receiving-code-review',
    layerId: 'layer-style-review',
    title: 'Xử lý Phản biện & Comment trên PR',
    question: 'Xác minh kỹ thuật độc lập trước khi sửa hay kéo comment xử lý nhanh qua gh CLI',
  },
  {
    id: 'fork-frontend-fw',
    matchSlug: 'angular-developer',
    layerId: 'layer-frontend-ui',
    title: 'Kiến trúc Frontend Framework',
    question: 'Chọn 1 hệ sinh thái Frontend chính để tránh nhiễu quy tắc component/state',
  },
  {
    id: 'fork-ui-aesthetic',
    matchSlug: 'anthropic-frontend-design',
    layerId: 'layer-frontend-ui',
    title: 'Định hướng Thẩm mỹ Giao diện (stack:ui)',
    question: 'Chọn 1 bộ tiêu chuẩn thẩm mỹ UI chủ đạo',
  },
  {
    id: 'fork-browser-e2e',
    matchSlug: 'anthropic-webapp-testing',
    layerId: 'layer-frontend-ui',
    title: 'Công cụ Kiểm thử Trình duyệt / E2E (stack:browser)',
    question: 'Chọn Playwright đầy đủ hay CLI agent-browser gọn nhẹ',
  },
  {
    id: 'fork-edge-perf',
    matchSlug: 'cloudflare-web-perf',
    layerId: 'layer-backend-cloud',
    title: 'Nền tảng Tối ưu Edge & Web Perf',
    question: 'Tối ưu CWV theo Cloudflare, Vercel, hoặc tắt khi chạy On-Prem / Spring Boot',
  },
  {
    id: 'fork-sec-methodology',
    matchSlug: 'openai-security-threat-model',
    layerId: 'layer-sec-ops-docs',
    title: 'Phương pháp Phân tích Bảo mật (stack:security)',
    question: 'Threat Modeling kiến trúc từ góc nhìn kẻ tấn công hay đọc sâu từng dòng code',
  },
]

const SKILL_ROLE_HINTS: Record<string, string> = {
  'grill-me': 'Phỏng vấn chốt quyết định thiết kế chặt, không lan man (Khuyên dùng)',
  brainstorming: 'Khám phá ý tưởng mở đa phương án + khung visual companion',
  'subagent-driven-development': 'Chia task độc lập cho Subagent song song + review 2 chặng (Khuyên dùng)',
  'executing-plans': 'Thực thi tuần tự từng bước trong 1 phiên đơn lẻ kèm checkpoint',
  'karpathy-guidelines': 'Core: Suy nghĩ trước · Sửa phẫu thuật đúng chỗ · Không đoán mò',
  caveman: 'Nén lời giải thích ~75% token, vẫn hợp tác tốt với Karpathy Core',
  ponytail: 'Kỹ sư tối giản YAGNI: ưu tiên stdlib, cắt bỏ boilerplate (xung đột Karpathy & Caveman)',
  'requesting-code-review': 'Checklist review toàn diện chuẩn Core trước khi merge (Khuyên dùng)',
  'caveman-review': 'Review siêu gọn 1 dòng/lỗi: vị trí · vấn đề · cách sửa',
  'ponytail-review': 'Chỉ săn lùng over-engineering, abstraction & dependency thừa để xóa',
  'receiving-code-review': 'Phản biện kỹ thuật độc lập từng góp ý trước khi áp dụng (Khuyên dùng)',
  'gh-address-comments': 'Tự động tải & xử lý review threads trên PR bằng gh CLI',
  'angular-developer': 'Angular v20+ chính chủ: Standalone, Signals, OnPush, @if/@for, Typed Forms',
  'vercel-react-best-practices': 'Tối ưu render, waterfall & bundle cho React / Next.js',
  'vercel-composition-patterns': 'Mẫu thiết kế Compound Components & React 19 APIs',
  'anthropic-frontend-design': 'Thiết kế giao diện sắc nét, có cá tính, chống rập khuôn AI (Khuyên dùng)',
  'taste-skill': 'Design Engineering nâng cao kèm 8 script kiểm định motion/copy/perf',
  'anthropic-webapp-testing': 'Tự động hóa E2E toàn diện bằng Playwright + quản lý vòng đời dev server (Khuyên dùng)',
  'vercel-agent-browser': 'Điều khiển & chụp kiểm tra UI nhanh qua agent-browser CLI',
  'cloudflare-web-perf': 'Đo & tối ưu Core Web Vitals, caching trên hạ tầng Cloudflare',
  'vercel-optimize': 'Bộ 15 script đo ngân sách & tối ưu hiệu năng hệ sinh thái Vercel',
  'openai-security-threat-model': 'Mô hình hóa bề mặt tấn công & luồng tin cậy toàn hệ thống (Khuyên dùng)',
  'audit-context-building': 'Đào sâu từng hàm/dòng code xây dựng mental model cho kiểm toán sâu',
}

/** Default architectural preference bonus so deterministic tie-breaking favors clean daily workflows. */
const DEFAULT_PRIORITY_WEIGHTS: Record<string, number> = {
  'grill-me': 25,
  'subagent-driven-development': 25,
  'karpathy-guidelines': 40,
  'requesting-code-review': 40,
  'receiving-code-review': 20,
  'angular-developer': 130,
  'anthropic-frontend-design': 20,
  'anthropic-webapp-testing': 20,
  'cloudflare-web-perf': 15,
  'openai-security-threat-model': 20,
}

/** Build symmetric undirected conflict adjacency map across a list of skills. */
export function buildSymmetricConflictMap(skills: SkillItem[]): Map<string, Set<string>> {
  const bySlug = new Set(skills.map((s) => s.slug))
  const adj = new Map<string, Set<string>>()
  for (const s of skills) {
    adj.set(s.slug, new Set())
  }
  for (const s of skills) {
    for (const rawTarget of s.conflictsWith ?? []) {
      const target = rawTarget.trim()
      if (!target || target === s.slug || !bySlug.has(target)) continue
      adj.get(s.slug)!.add(target)
      adj.get(target)!.add(s.slug)
    }
  }
  return adj
}

/** List unique undirected conflict edges (a < b lexicographically) within a skill set. */
export function listConflictEdges(
  skills: SkillItem[],
  adj?: Map<string, Set<string>>,
): ConflictEdgePair[] {
  const map = adj ?? buildSymmetricConflictMap(skills)
  const present = new Set(skills.map((s) => s.slug))
  const edges: ConflictEdgePair[] = []
  const seen = new Set<string>()
  for (const s of skills) {
    for (const nb of map.get(s.slug) ?? []) {
      if (!present.has(nb)) continue
      const a = s.slug < nb ? s.slug : nb
      const b = s.slug < nb ? nb : s.slug
      const key = `${a}::${b}`
      if (!seen.has(key)) {
        seen.add(key)
        edges.push({ a, b })
      }
    }
  }
  return edges
}

/** Partition skills into connected components under the symmetric conflict graph. */
export function findConflictComponents(
  skills: SkillItem[],
  adj?: Map<string, Set<string>>,
): SkillItem[][] {
  const map = adj ?? buildSymmetricConflictMap(skills)
  const bySlug = new Map(skills.map((s) => [s.slug, s]))
  const visited = new Set<string>()
  const components: SkillItem[][] = []

  for (const skill of skills) {
    if (visited.has(skill.slug)) continue
    const queue = [skill.slug]
    visited.add(skill.slug)
    const comp: SkillItem[] = []
    while (queue.length > 0) {
      const curr = queue.shift()!
      const item = bySlug.get(curr)
      if (item) comp.push(item)
      for (const nb of map.get(curr) ?? []) {
        if (!visited.has(nb) && bySlug.has(nb)) {
          visited.add(nb)
          queue.push(nb)
        }
      }
    }
    components.push(comp)
  }

  return components
}

function computeSkillWeight(
  skill: SkillItem,
  preferredSet: Set<string>,
  styleMode: ExportStyleMode,
): number {
  let weight = 100 + (DEFAULT_PRIORITY_WEIGHTS[skill.slug] ?? 0)
  if (styleMode === 'ponytail' && skill.slug.includes('ponytail')) {
    weight += 260
  } else if (styleMode === 'caveman' && skill.slug.includes('caveman')) {
    weight += 260
  }
  if (preferredSet.has(skill.slug)) {
    weight += 1_000
  }
  return weight
}

/**
 * Exact Maximum-Weight Independent Set (MWIS) solver for a conflict component.
 * Guarantees 0 internal conflict edges while maximizing total architectural weight.
 */
export function solveComponentZeroConflict(
  component: SkillItem[],
  adj: Map<string, Set<string>>,
  options?: {
    preferredSlugs?: Iterable<string>
    styleMode?: ExportStyleMode
  },
): SkillItem[] {
  if (component.length <= 1) return component
  const preferredSet = new Set(options?.preferredSlugs ?? [])
  const styleMode = options?.styleMode ?? 'none'
  const weights = component.map((s) => computeSkillWeight(s, preferredSet, styleMode))

  // Greedy fallback only if a custom conflict component exceeds 16 nodes
  if (component.length > 16) {
    const order = component
      .map((s, idx) => ({ s, w: weights[idx] }))
      .sort((a, b) => b.w - a.w || a.s.slug.localeCompare(b.s.slug))
    const chosen: SkillItem[] = []
    const blocked = new Set<string>()
    for (const { s } of order) {
      if (blocked.has(s.slug)) continue
      chosen.push(s)
      for (const nb of adj.get(s.slug) ?? []) blocked.add(nb)
    }
    return chosen
  }

  const n = component.length
  const conflictMask = new Array<number>(n).fill(0)
  for (let i = 0; i < n; i += 1) {
    const neighbors = adj.get(component[i].slug)
    if (!neighbors) continue
    for (let j = 0; j < n; j += 1) {
      if (i !== j && neighbors.has(component[j].slug)) {
        conflictMask[i] |= 1 << j
      }
    }
  }

  let bestMask = 0
  let bestWeight = -1
  let bestCount = -1
  const totalMasks = 1 << n

  for (let mask = 1; mask < totalMasks; mask += 1) {
    let valid = true
    let w = 0
    let count = 0
    for (let i = 0; i < n; i += 1) {
      if ((mask & (1 << i)) === 0) continue
      if ((mask & conflictMask[i]) !== 0) {
        valid = false
        break
      }
      w += weights[i]
      count += 1
    }
    if (!valid) continue
    if (w > bestWeight || (w === bestWeight && count > bestCount)) {
      bestWeight = w
      bestCount = count
      bestMask = mask
    }
  }

  return component.filter((_, i) => (bestMask & (1 << i)) !== 0)
}

/** Enumerate all maximal zero-conflict subsets (Maximal Independent Sets) of a fork component. */
export function enumerateMaximalZeroConflictSets(
  component: SkillItem[],
  adj: Map<string, Set<string>>,
): string[][] {
  const n = component.length
  if (n === 0) return []
  if (n > 12) {
    return component.map((s) => [s.slug])
  }

  const conflictMask = new Array<number>(n).fill(0)
  for (let i = 0; i < n; i += 1) {
    const neighbors = adj.get(component[i].slug)
    for (let j = 0; j < n; j += 1) {
      if (i !== j && neighbors?.has(component[j].slug)) {
        conflictMask[i] |= 1 << j
      }
    }
  }

  const independentMasks: number[] = []
  const limit = 1 << n
  for (let mask = 1; mask < limit; mask += 1) {
    let ok = true
    for (let i = 0; i < n; i += 1) {
      if ((mask & (1 << i)) !== 0 && (mask & conflictMask[i]) !== 0) {
        ok = false
        break
      }
    }
    if (ok) independentMasks.push(mask)
  }

  const maximalMasks = independentMasks.filter(
    (m) => !independentMasks.some((other) => other !== m && (other & m) === m),
  )

  return maximalMasks.map((mask) =>
    component.filter((_, i) => (mask & (1 << i)) !== 0).map((s) => s.slug),
  )
}

export function classifySkillArchLayer(skill: SkillItem): ArchLayerId {
  const stack = (skill.stack ?? '').toLowerCase()
  const scope = skill.scope || getSkillScope(skill.category)

  if (scope === 'workflow') return 'layer-workflow'
  if (
    skill.profile === 'optional-style' ||
    scope === 'review-security' && !stack ||
    ['karpathy-guidelines', 'mattpocock-tdd', 'systematic-debugging', 'codebase-design'].includes(
      skill.slug,
    )
  ) {
    return 'layer-style-review'
  }
  if (['angular', 'react', 'ui', 'browser'].includes(stack) || scope === 'frontend' || scope === 'ui-design') {
    return 'layer-frontend-ui'
  }
  if (
    [
      'java',
      'oracle',
      'nodejs',
      'rest-api',
      'auth',
      'python',
      'rust',
      'postgres',
      'cloudflare',
      'vercel',
      'observability',
    ].includes(stack) ||
    scope === 'backend-cloud' ||
    scope === 'architecture-perf'
  ) {
    return 'layer-backend-cloud'
  }
  return 'layer-sec-ops-docs'
}

function identifyForkMeta(component: SkillItem[]): {
  id: string
  layerId: ArchLayerId
  title: string
  question: string
  customModes?: KnownForkSpec['customModes']
} {
  const slugSet = new Set(component.map((s) => s.slug))
  for (const spec of KNOWN_FORK_SPECS) {
    if (slugSet.has(spec.matchSlug)) {
      return {
        id: spec.id,
        layerId: spec.layerId,
        title: spec.title,
        question: spec.question,
        customModes: spec.customModes,
      }
    }
  }
  const sorted = [...component].sort((a, b) => a.slug.localeCompare(b.slug))
  return {
    id: `fork-${sorted[0].slug}`,
    layerId: classifySkillArchLayer(sorted[0]),
    title: `Nhánh xung đột: ${sorted.map((s) => s.name).join(' vs ')}`,
    question: 'Chọn tổ hợp không xung đột cho nhóm skill này',
  }
}

function detectTopology(
  component: SkillItem[],
  edges: ConflictEdgePair[],
): { topology: ConflictForkTopology; label: string } {
  const n = component.length
  const m = edges.length
  if (n === 2 && m === 1) {
    const stacks = new Set(component.map((s) => s.stack).filter(Boolean))
    return stacks.size === 2
      ? { topology: 'mutex-pair', label: `Stack ${Array.from(stacks).join(' vs ')}` }
      : { topology: 'mutex-pair', label: 'Đối kháng 1-1' }
  }
  if (n === 3 && m === 3) {
    return { topology: 'clique-3', label: 'Tam giác 1-trong-3' }
  }
  const stacks = Array.from(new Set(component.map((s) => s.stack).filter(Boolean)))
  if (stacks.length === 2 && n >= 3) {
    return { topology: 'stack-bipartite', label: `Stack ${stacks[0]} vs ${stacks[1]}` }
  }
  if (n === 3 && m === 2) {
    return { topology: 'path-3', label: 'Tổ hợp 2-vs-1' }
  }
  return { topology: 'general', label: `${n} skills · ${m} cạnh` }
}

/**
 * Resolve final exported skills after applying fine-grained inclusions/exclusions
 * and optional MWIS Zero-Conflict resolution.
 */
export function applyConflictResolution(
  allSkills: SkillItem[],
  coarseCandidates: SkillItem[],
  filter: ExportProfileFilter,
): SkillItem[] {
  const excluded = new Set(filter.excludedSlugs ?? [])
  const included = new Set(filter.includedSlugs ?? [])
  const candidateSlugSet = new Set(coarseCandidates.map((s) => s.slug))

  const pool = allSkills.filter(
    (s) => !excluded.has(s.slug) && (candidateSlugSet.has(s.slug) || included.has(s.slug)),
  )

  if (!filter.autoZeroConflict) {
    return pool
  }

  const fullAdj = buildSymmetricConflictMap(allSkills)
  const fullComponents = findConflictComponents(allSkills, fullAdj)
  const forkIdBySlug = new Map<string, string>()
  for (const comp of fullComponents) {
    if (comp.length < 2) continue
    const meta = identifyForkMeta(comp)
    for (const s of comp) forkIdBySlug.set(s.slug, meta.id)
  }

  const allowForks = new Set(filter.allowConflictForkIds ?? [])
  const poolAdj = buildSymmetricConflictMap(pool)
  const poolComponents = findConflictComponents(pool, poolAdj)
  const keepSlugs = new Set<string>()

  for (const comp of poolComponents) {
    if (comp.length <= 1) {
      keepSlugs.add(comp[0].slug)
      continue
    }
    const forkId = forkIdBySlug.get(comp[0].slug) ?? identifyForkMeta(comp).id
    if (allowForks.has(forkId)) {
      for (const s of comp) keepSlugs.add(s.slug)
      continue
    }
    const winners = solveComponentZeroConflict(comp, poolAdj, {
      preferredSlugs: filter.preferredSlugs,
      styleMode: filter.styleMode,
    })
    for (const w of winners) keepSlugs.add(w.slug)
  }

  return pool.filter((s) => keepSlugs.has(s.slug))
}

/**
 * Build the complete 5-layer Abstract Architecture & Conflict Decision Tree
 * comparing the full vault, current coarse candidates, and active exported skills.
 */
export function analyzeConflictTree(
  allSkills: SkillItem[],
  candidateSkills: SkillItem[],
  activeSkills: SkillItem[],
  options?: {
    preferredSlugs?: Iterable<string>
    allowConflictForkIds?: Iterable<string>
    styleMode?: ExportStyleMode
  },
): ConflictTreeAnalysis {
  const fullAdj = buildSymmetricConflictMap(allSkills)
  const allVaultEdges = listConflictEdges(allSkills, fullAdj)
  const activeEdges = listConflictEdges(activeSkills, fullAdj)

  const candidateSet = new Set(candidateSkills.map((s) => s.slug))
  const activeSet = new Set(activeSkills.map((s) => s.slug))
  const allowForks = new Set(options?.allowConflictForkIds ?? [])

  const components = findConflictComponents(allSkills, fullAdj)
  const forksByLayer = new Map<ArchLayerId, ConflictForkNode[]>()
  const safeByLayer = new Map<ArchLayerId, SafeLeafNode[]>()

  for (const layer of ABSTRACT_ARCH_LAYERS) {
    forksByLayer.set(layer.id, [])
    safeByLayer.set(layer.id, [])
  }

  const forkOrderIndex = new Map(KNOWN_FORK_SPECS.map((sp, i) => [sp.id, i]))
  const allForks: ConflictForkNode[] = []

  for (const comp of components) {
    if (comp.length === 1) {
      const skill = comp[0]
      const layerId = classifySkillArchLayer(skill)
      safeByLayer.get(layerId)!.push({
        skill,
        isCandidate: candidateSet.has(skill.slug),
        isActive: activeSet.has(skill.slug),
      })
      continue
    }

    const meta = identifyForkMeta(comp)
    const compEdges = listConflictEdges(comp, fullAdj)
    const compActiveSkills = comp.filter((s) => activeSet.has(s.slug))
    const compActiveEdges = listConflictEdges(compActiveSkills, fullAdj)
    const { topology, label: topologyLabel } = detectTopology(comp, compEdges)

    // Recommended zero-conflict subset on the entire fork (or active/candidate pool if subset)
    const basis = comp.filter((s) => candidateSet.has(s.slug))
    const recPool = basis.length > 0 ? basis : comp
    const recommended = solveComponentZeroConflict(recPool, fullAdj, {
      preferredSlugs: options?.preferredSlugs,
      styleMode: options?.styleMode,
    }).map((s) => s.slug)
    const recommendedSet = new Set(recommended)

    const rawModeSpecs =
      meta.customModes ??
      enumerateMaximalZeroConflictSets(comp, fullAdj).map((slugs) => {
        const items = slugs
          .map((sl) => comp.find((x) => x.slug === sl))
          .filter((x): x is SkillItem => Boolean(x))
        const stacks = Array.from(new Set(items.map((x) => x.stack).filter(Boolean)))
        const label =
          items.length === 1
            ? items[0].slug
            : stacks.length === 1
              ? `Bộ ${stacks[0]} (${items.length} skills)`
              : items.map((x) => x.slug).join(' + ')
        const hint =
          items.length === 1
            ? SKILL_ROLE_HINTS[items[0].slug] || items[0].summary || items[0].description
            : items.map((x) => x.name).join(' + ')
        return {
          id: `mode-${slugs.join('+')}`,
          label,
          hint,
          slugs,
        }
      })

    const activeCompSlugs = comp.filter((s) => activeSet.has(s.slug)).map((s) => s.slug)
    const modes: ConflictModeOption[] = rawModeSpecs.map((m) => {
      const isRecommended =
        m.slugs.length === recommendedSet.size && m.slugs.every((sl) => recommendedSet.has(sl))
      const isActiveExact =
        m.slugs.length === activeCompSlugs.length &&
        m.slugs.every((sl) => activeSet.has(sl))
      return {
        id: m.id,
        label: m.label,
        hint: m.hint,
        slugs: m.slugs,
        isRecommended,
        isActiveExact,
      }
    })

    const leaves: ConflictSkillLeaf[] = [...comp]
      .sort((a, b) => {
        const wa = DEFAULT_PRIORITY_WEIGHTS[a.slug] ?? 0
        const wb = DEFAULT_PRIORITY_WEIGHTS[b.slug] ?? 0
        return wb - wa || a.slug.localeCompare(b.slug)
      })
      .map((skill) => {
        const neighbors = Array.from(fullAdj.get(skill.slug) ?? []).sort()
        const activeConflictNeighbors = activeSet.has(skill.slug)
          ? neighbors.filter((nb) => activeSet.has(nb))
          : []
        return {
          skill,
          isCandidate: candidateSet.has(skill.slug),
          isActive: activeSet.has(skill.slug),
          roleHint:
            SKILL_ROLE_HINTS[skill.slug] ||
            skill.summary ||
            skill.trigger ||
            skill.description,
          allConflictNeighbors: neighbors,
          activeConflictNeighbors,
        }
      })

    const forkNode: ConflictForkNode = {
      id: meta.id,
      layerId: meta.layerId,
      title: meta.title,
      question: meta.question,
      topology,
      topologyLabel,
      leaves,
      allEdges: compEdges,
      activeEdges: compActiveEdges,
      recommendedSlugs: recommended,
      modes,
      allowCoexist: allowForks.has(meta.id),
    }

    forksByLayer.get(meta.layerId)!.push(forkNode)
    allForks.push(forkNode)
  }

  for (const list of forksByLayer.values()) {
    list.sort(
      (a, b) =>
        (forkOrderIndex.get(a.id) ?? 999) - (forkOrderIndex.get(b.id) ?? 999) ||
        a.id.localeCompare(b.id),
    )
  }

  const layers: AbstractArchLayerNode[] = ABSTRACT_ARCH_LAYERS.map((meta) => {
    const forks = forksByLayer.get(meta.id) ?? []
    const safeLeaves = (safeByLayer.get(meta.id) ?? []).sort((a, b) =>
      a.skill.slug.localeCompare(b.skill.slug),
    )
    const forkLeaves = forks.flatMap((f) => f.leaves)
    const activeSkillCount =
      forkLeaves.filter((l) => l.isActive).length + safeLeaves.filter((l) => l.isActive).length
    const totalSkillCount = forkLeaves.length + safeLeaves.length
    const activeConflictEdgeCount = forks.reduce((acc, f) => acc + f.activeEdges.length, 0)
    return {
      meta,
      forks,
      safeLeaves,
      activeSkillCount,
      totalSkillCount,
      activeConflictEdgeCount,
    }
  })

  const conflictingSlugs = new Set<string>()
  for (const edge of activeEdges) {
    conflictingSlugs.add(edge.a)
    conflictingSlugs.add(edge.b)
  }

  let resolvedForkCount = 0
  let conflictedForkCount = 0
  let inactiveForkCount = 0
  for (const f of allForks) {
    const activeInFork = f.leaves.filter((l) => l.isActive).length
    if (activeInFork === 0) inactiveForkCount += 1
    else if (f.activeEdges.length > 0) conflictedForkCount += 1
    else resolvedForkCount += 1
  }

  const harmonyPercent =
    activeSkills.length === 0
      ? 100
      : Math.max(
          0,
          Math.round(100 * (1 - conflictingSlugs.size / Math.max(1, activeSkills.length))),
        )

  allForks.sort(
    (a, b) =>
      (forkOrderIndex.get(a.id) ?? 999) - (forkOrderIndex.get(b.id) ?? 999) ||
      a.id.localeCompare(b.id),
  )

  return {
    layers,
    forks: allForks,
    activeEdges,
    totalVaultConflictEdges: allVaultEdges.length,
    activeSkillCount: activeSkills.length,
    totalSkillCount: allSkills.length,
    conflictingSkillCount: conflictingSlugs.size,
    resolvedForkCount,
    conflictedForkCount,
    inactiveForkCount,
    harmonyPercent,
  }
}
