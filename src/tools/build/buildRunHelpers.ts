import type { BuildCommandStep } from './buildNoteParser'
import type { BuildMachineProfile } from './localBuildAgentClient'
import { MAX_TERMINAL_LINES, type TerminalRunSession } from './components/AnsiTerminalPanel'
import type { BuildCardDensity, BuildLayoutMode } from './components/BuildTopControlStrip'

export const UI_PREFS_STORAGE_KEY = 'tool_build_ui_prefs_v2'

export type BuildCardColumns = 1 | 2 | 3 | 4 | 5

export function isValidCardColumns(value: unknown): value is BuildCardColumns {
  return value === 1 || value === 2 || value === 3 || value === 4 || value === 5
}

export function loadUiPrefsLocal(): {
  layoutMode: BuildLayoutMode
  cardDensity: BuildCardDensity
  cardColumns: BuildCardColumns
  checkK8sBeforeBuild: boolean
} {
  try {
    const raw = localStorage.getItem(UI_PREFS_STORAGE_KEY)
    if (!raw) {
      return {
        layoutMode: 'vertical',
        cardDensity: 'full',
        cardColumns: 4,
        checkK8sBeforeBuild: false,
      }
    }
    const p = JSON.parse(raw) as Partial<{
      layoutMode: BuildLayoutMode
      cardDensity: BuildCardDensity
      cardColumns: BuildCardColumns
      checkK8sBeforeBuild: boolean
    }>
    return {
      layoutMode: p.layoutMode === 'horizontal' ? 'horizontal' : 'vertical',
      cardDensity: p.cardDensity === 'compact' ? 'compact' : 'full',
      cardColumns: isValidCardColumns(p.cardColumns) ? p.cardColumns : 4,
      checkK8sBeforeBuild: p.checkK8sBeforeBuild === true,
    }
  } catch {
    return {
      layoutMode: 'vertical',
      cardDensity: 'full',
      cardColumns: 4,
      checkK8sBeforeBuild: false,
    }
  }
}

export function saveCheckK8sBeforeBuildLocal(checked: boolean): void {
  try {
    const current = loadUiPrefsLocal()
    localStorage.setItem(
      UI_PREFS_STORAGE_KEY,
      JSON.stringify({ ...current, checkK8sBeforeBuild: checked }),
    )
  } catch {
    // ignore
  }
}

export function appendLinesWithCap(
  existing: TerminalRunSession['lines'],
  next: TerminalRunSession['lines'],
): TerminalRunSession['lines'] {
  const combined = [...existing, ...next]
  if (combined.length <= MAX_TERMINAL_LINES) return combined
  return combined.slice(combined.length - MAX_TERMINAL_LINES)
}

export interface QueuedRunJob {
  sessionId: string
  kind: 'steps' | 'exec'
  title: string
  cwd: string
  allowHomeFallback?: boolean
  steps?: BuildCommandStep[]
  command?: string
  waitedInQueue: boolean
  projectId?: string
  envId?: string
  versionValue?: string
  machineName?: string
  profileSnapshot: BuildMachineProfile
  onCompletedEnvs?: (envs: string[]) => Promise<string | null>
}

export interface RunRetryMeta {
  baseTitle: string
  cwd: string
  allowHomeFallback?: boolean
  steps: BuildCommandStep[]
  templateNoteId?: string
  projectId?: string
  envId?: string
  versionValue?: string
  onCompletedEnvs?: (envs: string[]) => Promise<string | null>
}

export function appendSessionWithCap(
  existing: TerminalRunSession[],
  next: TerminalRunSession,
  onDrop?: (droppedIds: string[]) => void,
): TerminalRunSession[] {
  const maxFinished = 10
  const finished = existing.filter((r) => r.status !== 'running' && r.status !== 'queued')
  const dropCount = Math.max(0, finished.length - maxFinished + 1)
  const dropped = finished.slice(0, dropCount).map((r) => r.id)
  if (dropped.length > 0 && onDrop) onDrop(dropped)
  const dropIds = new Set(dropped)
  return [...existing.filter((r) => !dropIds.has(r.id)), next]
}
