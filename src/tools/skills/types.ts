export const SKILL_CATEGORIES = [
  'Workflow & Planning',
  'Engineering & Architecture',
  'Architecture, Perf & Observability',
  'Code Review & Security',
  'Frontend & UI Craft',
  'UI Craft & Design Systems',
  'Backend, Cloud & DB',
  'Testing, Browser & AI Tools',
  'Security Audits & GitHub Ops',
  'AI SDK, Skill Authoring & Docs',
  'Custom',
] as const

export type SkillCategory = (typeof SKILL_CATEGORIES)[number]

export const SKILL_PROFILES = ['core', 'stack-specific', 'optional-style'] as const

export type SkillProfile = (typeof SKILL_PROFILES)[number]

export const CATEGORY_TO_SCOPE: Record<SkillCategory, string> = {
  'Workflow & Planning': 'workflow',
  'Engineering & Architecture': 'engineering',
  'Architecture, Perf & Observability': 'architecture-perf',
  'Code Review & Security': 'review-security',
  'Frontend & UI Craft': 'frontend',
  'UI Craft & Design Systems': 'ui-design',
  'Backend, Cloud & DB': 'backend-cloud',
  'Testing, Browser & AI Tools': 'testing-tools',
  'Security Audits & GitHub Ops': 'security-ops',
  'AI SDK, Skill Authoring & Docs': 'ai-docs',
  Custom: 'custom',
}

export function getSkillScope(category: string): string {
  return (CATEGORY_TO_SCOPE as Record<string, string>)[category] ?? 'custom'
}

export interface SkillScriptFile {
  name: string
  staticPath: string
  bytes: number
  sha256: string
}

export interface SkillItem {
  id: string
  slug: string
  scope?: string
  name: string
  repoUrl: string
  skillMdUrl: string
  description: string
  profile?: SkillProfile
  stack?: string
  triggers?: string[]
  conflictsWith?: string[]
  summary?: string
  trigger?: string
  staticPath?: string
  referenceStaticPath?: string
  referenceBytes?: number
  referenceSha256?: string
  source?: 'static' | 'custom'
  bytes?: number
  lines?: number
  sha256?: string
  category: string
  tags: string[]
  cachedSkillMd: string
  cachedReferenceMd?: string
  scripts?: SkillScriptFile[]
  cachedScripts?: Record<string, string>
  defaultSelected: boolean
  createdAt?: number | null
  updatedAt?: number | null
}

export type ExportStyleMode = 'none' | 'caveman' | 'ponytail' | 'all'

export interface ExportProfileFilter {
  includeCore: boolean
  includeCustom: boolean
  selectedStacks: string[]
  styleMode: ExportStyleMode
  /** Explicitly force-included skill slugs regardless of coarse stack/style filter. */
  includedSlugs?: string[]
  /** Explicitly excluded skill slugs. */
  excludedSlugs?: string[]
  /** Automatically prune active conflicts to 0 via Maximum-Weight Independent Set. */
  autoZeroConflict?: boolean
  /** Preferred skill slugs that receive top priority during zero-conflict resolution. */
  preferredSlugs?: string[]
  /** Fork IDs where the user intentionally allows conflicting skills to coexist. */
  allowConflictForkIds?: string[]
}

export interface StackExportOptions {
  projectName: string
  includeSystemPrompt: boolean
  includeDocs: boolean
  includeScripts: boolean
  embedSkillFiles: boolean
}

export interface GeneratedStackFile {
  path: string
  content: string
}

export interface SkillPayload {
  slug: string
  name: string
  repoUrl: string
  skillMdUrl: string
  description: string
  trigger?: string
  category: string
  stack?: string
  conflictsWith?: string[]
  tags: string[]
  cachedSkillMd: string
  defaultSelected: boolean
}

export interface GithubSkillPreview {
  slug: string
  name: string
  repoUrl: string
  skillMdUrl: string
  description: string
  category?: string
  tags: string[]
  cachedSkillMd: string
}
