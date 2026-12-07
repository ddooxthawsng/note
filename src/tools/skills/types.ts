export const SKILL_CATEGORIES = [
  'Superpowers',
  'Engineering',
  'Design',
  'AI & Agents',
  'Cloud & Framework',
  'Global Stack',
  'Marketing',
  'Custom',
] as const

export type SkillCategory = (typeof SKILL_CATEGORIES)[number]

export interface SkillItem {
  id: string
  slug: string
  name: string
  repoUrl: string
  skillMdUrl: string
  description: string
  category: string
  tags: string[]
  cachedSkillMd: string
  defaultSelected: boolean
  createdAt?: number | null
  updatedAt?: number | null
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
  category: string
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
