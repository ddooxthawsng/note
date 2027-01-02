import {
  ABSTRACT_ARCH_LAYERS,
  analyzeConflictTree,
  applyConflictResolution,
  buildSymmetricConflictMap,
  classifySkillArchLayer,
  enumerateMaximalZeroConflictSets,
  findConflictComponents,
  listConflictEdges,
  solveComponentZeroConflict,
  type AbstractArchLayerNode,
  type ArchLayerId,
  type ConflictEdgePair,
  type ConflictForkNode,
  type ConflictModeOption,
  type ConflictSkillLeaf,
  type ConflictTreeAnalysis,
} from './conflictTree.ts'
import {
  type ExportStyleMode
} from './types.ts'


export const STACK_DISPLAY_LABELS: Record<string, string> = {
  angular: 'Angular (Signals)',
  react: 'React / Next.js',
  typescript: 'TypeScript Strict',
  java: 'Java 21 / Spring Boot',
  oracle: 'Oracle DB & Liquibase',
  architecture: 'Architecture (API / Hexagonal)',
  security: 'AppSec Security Review',
}

export interface StackGroupDefinition {
  id: string
  label: string
  stacks: string[]
}

export const STACK_GROUPS: StackGroupDefinition[] = [
  {
    id: 'frontend-frameworks',
    label: 'Frontend (Chọn 1 + TS)',
    stacks: ['angular', 'react', 'typescript'],
  },
  {
    id: 'backend-java',
    label: 'Backend Java & DB',
    stacks: ['java', 'oracle'],
  },
  {
    id: 'arch-security',
    label: 'Kiến trúc & Bảo mật',
    stacks: ['architecture', 'security'],
  },
]

export {
  ABSTRACT_ARCH_LAYERS,
  analyzeConflictTree,
  applyConflictResolution,
  buildSymmetricConflictMap,
  classifySkillArchLayer,
  enumerateMaximalZeroConflictSets,
  findConflictComponents,
  listConflictEdges,
  solveComponentZeroConflict,
  type AbstractArchLayerNode,
  type ArchLayerId,
  type ConflictEdgePair,
  type ConflictForkNode,
  type ConflictModeOption,
  type ConflictSkillLeaf,
  type ConflictTreeAnalysis,
}

export interface StackPresetDefinition {
  id: string
  label: string
  hint: string
  stacks: string[] | 'all'
  styleMode?: ExportStyleMode
  zeroConflict?: boolean
  /** Fork IDs kept active together so the Agent auto-selects 1 at runtime (e.g. fork-plan-exec). */
  allowConflictForkIds?: string[]
  /** Skill slugs excluded when applying this preset (e.g. backend-only skills in FE-only presets). */
  excludedSlugs?: string[]
}

export const EXPORT_STACK_PRESETS: StackPresetDefinition[] = [
  {
    id: 'java-angular',
    label: 'Java + Angular',
    hint: 'Khuyên dùng: Core + Superpowers + Angular/TS + Spring Boot/Oracle + Kiến trúc & AppSec',
    stacks: ['angular', 'typescript', 'java', 'oracle', 'architecture', 'security'],
    styleMode: 'none',
    zeroConflict: true,
    allowConflictForkIds: ['fork-plan-exec'],
  },
  {
    id: 'java-react',
    label: 'Java + React',
    hint: 'Core + Superpowers + React/RTL/TS + Spring Boot/Oracle + Kiến trúc & AppSec',
    stacks: ['react', 'typescript', 'java', 'oracle', 'architecture', 'security'],
    styleMode: 'none',
    zeroConflict: true,
    allowConflictForkIds: ['fork-plan-exec'],
  },
  {
    id: 'java-only',
    label: 'Java Backend',
    hint: 'Core + Superpowers + Spring Boot/Oracle + Kiến trúc & AppSec (không kèm Frontend)',
    stacks: ['java', 'oracle', 'architecture', 'security'],
    styleMode: 'none',
    zeroConflict: true,
    allowConflictForkIds: ['fork-plan-exec'],
  },
  {
    id: 'angular-only',
    label: 'Angular Frontend',
    hint: 'Core + Superpowers + Angular/TS + Contract-First & AppSec (không kèm Backend/API Design)',
    stacks: ['angular', 'typescript', 'architecture', 'security'],
    styleMode: 'none',
    zeroConflict: true,
    allowConflictForkIds: ['fork-plan-exec'],
    excludedSlugs: ['api-design', 'hexagonal-architecture'],
  },
  {
    id: 'react-only',
    label: 'React Frontend',
    hint: 'Core + Superpowers + React/RTL/TS + Contract-First & AppSec (không kèm Backend/API Design)',
    stacks: ['react', 'typescript', 'architecture', 'security'],
    styleMode: 'none',
    zeroConflict: true,
    allowConflictForkIds: ['fork-plan-exec'],
    excludedSlugs: ['api-design', 'hexagonal-architecture'],
  },
  {
    id: 'core-minimal',
    label: 'Core + Superpowers',
    hint: 'Tối giản: Chỉ giữ Karpathy/Caveman/Deslop/Spec Kit + Obsidian + Superpowers',
    stacks: [],
    styleMode: 'none',
    zeroConflict: true,
    allowConflictForkIds: ['fork-plan-exec'],
  },
  {
    id: 'all',
    label: 'Tất cả (Raw)',
    hint: 'Toàn bộ vault gốc (giữ cả executing-plans & subagent-driven-development để Agent chọn lúc chạy)',
    stacks: 'all',
    styleMode: 'all',
    zeroConflict: false,
    allowConflictForkIds: ['fork-plan-exec'],
  },
]
