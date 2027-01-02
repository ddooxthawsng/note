import { useMemo, useState } from 'react'
import {
  Check,
  ChevronDown
} from 'lucide-react'
import {
  Popover,
  PopoverContent,
  PopoverTrigger
} from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import type { LogEntry, LogLevel } from '../types'

const LEVEL_OPTIONS: LogLevel[] = ['FATAL', 'ERROR', 'WARN', 'INFO', 'DEBUG']

const ALL_LOG_LEVELS: LogLevel[] = ['FATAL', 'ERROR', 'WARN', 'INFO', 'DEBUG', 'TRACE', 'UNKNOWN']

const LEVEL_DOT_CLASS: Record<LogLevel, string> = {
  FATAL: 'bg-rose-500',
  ERROR: 'bg-red-500',
  WARN: 'bg-amber-500',
  INFO: 'bg-sky-500',
  DEBUG: 'bg-gray-400',
  TRACE: 'bg-gray-400/70',
  UNKNOWN: 'bg-gray-400/70',
}

interface Props {
  entries: LogEntry[]
  activeLevels: Set<LogLevel>
  onSetLevels: ((levels: LogLevel[]) => void) | undefined
  onToggleLevel: (level: LogLevel) => void
}

export function LogLevelMenu({ entries, activeLevels, onSetLevels, onToggleLevel }: Props) {
  const [levelsOpen, setLevelsOpen] = useState(false)

  const levelCounts = useMemo(() => {
    const counts: Partial<Record<LogLevel, number>> = {}
    for (const e of entries) {
      counts[e.level] = (counts[e.level] ?? 0) + 1
    }
    return counts
  }, [entries])

  const activeLevelList = useMemo(
    () => LEVEL_OPTIONS.filter((lvl) => activeLevels.has(lvl)),
    [activeLevels],
  )

  const levelSummaryLabel = useMemo(() => {
    if (activeLevelList.length === LEVEL_OPTIONS.length) return 'Tất cả mức'
    if (activeLevelList.length === 0) return '0 mức'
    if (activeLevelList.length <= 2) return activeLevelList.join(', ')
    return `${activeLevelList.length} mức`
  }, [activeLevelList])

  const levelSummaryDot = useMemo(() => {
    if (activeLevelList.length === 0) return 'bg-gray-400/60'
    if (activeLevelList.every((l) => l === 'FATAL' || l === 'ERROR')) return 'bg-red-500'
    if (activeLevelList.length < LEVEL_OPTIONS.length) return 'bg-amber-500'
    return 'bg-emerald-500'
  }, [activeLevelList])

  function applyLevelPreset(targetLevels: LogLevel[]) {
    if (onSetLevels) {
      onSetLevels(targetLevels)
      return
    }
    const targetSet = new Set(targetLevels)
    for (const lvl of ALL_LOG_LEVELS) {
      if (activeLevels.has(lvl) !== targetSet.has(lvl)) {
        onToggleLevel(lvl)
      }
    }
  }
  return (
    <Popover open={levelsOpen} onOpenChange={setLevelsOpen} modal={false}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-line bg-ground px-2.5 py-1.5 text-xs font-medium text-ink transition hover:border-accent/40"
          title="Chọn mức log hiển thị"
        >
          <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', levelSummaryDot)} />
          <span>{levelSummaryLabel}</span>
          <ChevronDown size={12} className="text-ink-muted" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={6} className="w-56 p-2.5 shadow-2xl">
        <div className="mb-2 flex items-center justify-between gap-1.5">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            Mức log
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => applyLevelPreset(['FATAL', 'ERROR'])}
              className="rounded-md border border-red-500/30 bg-red-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-red-700 transition hover:bg-red-500/20 dark:text-red-300"
            >
              Chỉ lỗi
            </button>
            <button
              type="button"
              onClick={() => applyLevelPreset(ALL_LOG_LEVELS)}
              className="rounded-md border border-line bg-panel px-1.5 py-0.5 text-[10px] font-medium text-ink-body transition hover:text-ink"
            >
              Tất cả
            </button>
          </div>
        </div>
        <div className="flex flex-col gap-0.5">
          {LEVEL_OPTIONS.map((lvl) => {
            const on = activeLevels.has(lvl)
            const cnt = levelCounts[lvl] ?? 0
            return (
              <button
                key={lvl}
                type="button"
                onClick={() => onToggleLevel(lvl)}
                className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-xs transition hover:bg-panel"
              >
                <span className="inline-flex items-center gap-2">
                  <span
                    className={cn(
                      'inline-flex h-4 w-4 items-center justify-center rounded border transition',
                      on
                        ? 'border-accent bg-accent text-white'
                        : 'border-line bg-ground dark:border-gray-600',
                    )}
                  >
                    {on && <Check size={11} />}
                  </span>
                  <span className={cn('h-1.5 w-1.5 rounded-full', LEVEL_DOT_CLASS[lvl])} />
                  <span className="font-mono text-[11px] font-semibold text-ink">
                    {lvl}
                  </span>
                </span>
                <span className="font-mono text-[10px] text-ink-muted">{cnt}</span>
              </button>
            )
          })}
        </div>
      </PopoverContent>
    </Popover>
  )
}
