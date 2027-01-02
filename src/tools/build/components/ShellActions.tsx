import { useShellResult } from './useShellResult'
import {
  Copy, Loader2, Play, Save, Square, Wifi
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import {
  type CloudShellCommand,
  type OnlinePcAgent
} from '../buildApiClient'
import type { useShellDraft } from './useShellDraft'
import type { useShellTransport } from './useShellTransport'
import type { useShellCommands } from './useShellCommands'

interface Props {
  compact: boolean
  isMobileMode: boolean
  onlineAgents: OnlinePcAgent[]
  handleExecute: (targetCmd?: CloudShellCommand) => Promise<void>
  result: Pick<ReturnType<typeof useShellResult>,
    'running'
    | 'handleStopRun'
  >
  draft: Pick<ReturnType<typeof useShellDraft>,
    'selectedCmd' | 'canModifySelected' | 'draftCommand' | 'draftKind' | 'targetMode'
    | 'resolvedPodName'
    | 'podTarget'
  >
  transport: Pick<ReturnType<typeof useShellTransport>,
    'hasActiveTarget'
    | 'handleTargetClick'
  >
  actions: Pick<ReturnType<typeof useShellCommands>,
    'saving'
    | 'handleSave'
  >
}

export function ShellActions({
  compact, isMobileMode, onlineAgents, handleExecute, result, draft, transport, actions,
}: Props) {
  const {
    running, handleStopRun
  } = result
  const {
    selectedCmd, canModifySelected, draftCommand, draftKind, targetMode,
    resolvedPodName, podTarget
  } = draft
  const {
    hasActiveTarget, handleTargetClick
  } = transport
  const {
    saving, handleSave
  } = actions

  return (
    <div className={cn('flex flex-wrap items-center gap-1.5', compact ? 'justify-end' : 'w-full justify-end gap-2 sm:w-auto')}>
      {selectedCmd && !canModifySelected ? (
        <button
          type="button"
          disabled={saving || !draftCommand.trim()}
          onClick={() => void handleSave(true)}
          className={cn(
            'inline-flex items-center justify-center gap-1.5 rounded-lg border border-accent/40 bg-accent/10 font-semibold text-accent-text hover:bg-accent-hover hover:text-white disabled:opacity-45',
            compact ? 'h-8 px-2.5 text-[11px]' : 'min-h-[40px] flex-1 px-3 text-xs sm:h-9 sm:min-h-0 sm:flex-none',
          )}
          title="Lưu bản sao vào ngăn Cá nhân (Ctrl+S)"
        >
          {saving ? <Loader2 size={12} className="animate-spin" /> : <Copy size={12} />}
          <span>{compact ? 'Lưu bản sao' : 'Lưu bản sao vào Cá nhân'}</span>
        </button>
      ) : (
        <>
          {selectedCmd && !compact && (
            <button
              type="button"
              disabled={saving || !draftCommand.trim()}
              onClick={() => void handleSave(true)}
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-line bg-ground px-3 text-xs font-semibold text-ink-body hover:border-accent/40 hover:text-accent-text disabled:opacity-45 sm:h-9 sm:min-h-0"
            >
              <Copy size={13} />
              <span>Lưu thành mới</span>
            </button>
          )}
          <button
            type="button"
            disabled={saving || !draftCommand.trim()}
            onClick={() => void handleSave(false)}
            className={cn(
              'inline-flex items-center justify-center gap-1.5 rounded-lg border border-accent/40 bg-accent/10 font-semibold text-accent-text hover:bg-accent-hover hover:text-white disabled:opacity-45',
              compact ? 'h-8 px-2.5 text-[11px]' : 'min-h-[40px] flex-1 px-3 text-xs sm:h-9 sm:min-h-0 sm:flex-none',
            )}
            title="Lưu (Ctrl+S)"
          >
            {saving ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />}
            <span>{selectedCmd ? 'Cập nhật' : 'Lưu lệnh'}</span>
          </button>
        </>
      )}

      {running ? (
        <button
          type="button"
          onClick={handleStopRun}
          className={cn(
            'inline-flex items-center justify-center gap-1.5 rounded-lg bg-red-600 font-semibold text-white shadow-sm hover:bg-red-700',
            compact ? 'h-8 px-3 text-[11px]' : 'min-h-[40px] flex-1 px-4 text-xs sm:h-9 sm:min-h-0 sm:flex-none',
          )}
        >
          <Square size={11} className="fill-current" />
          <span>Dừng</span>
        </button>
      ) : !hasActiveTarget ? (
        <button
          type="button"
          onClick={handleTargetClick}
          className={cn(
            'inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-600 font-semibold text-white shadow-sm hover:bg-amber-700',
            compact ? 'h-8 px-3 text-[11px]' : 'min-h-[40px] flex-1 px-4 text-xs sm:h-9 sm:min-h-0 sm:flex-none',
          )}
        >
          <Wifi size={12} />
          <span>{isMobileMode || onlineAgents.length > 0 ? 'Chọn PC Online' : 'Kết nối Agent'}</span>
        </button>
      ) : (
        <button
          type="button"
          disabled={!draftCommand.trim()}
          onClick={() => void handleExecute()}
          title="Chạy (Ctrl+Enter)"
          className={cn(
            'inline-flex items-center justify-center gap-1.5 rounded-lg font-semibold text-white shadow-sm disabled:opacity-45',
            compact ? 'h-8 px-3 text-[11px]' : 'min-h-[40px] flex-1 px-4 text-xs sm:h-9 sm:min-h-0 sm:flex-none',
            draftKind === 'curl' && targetMode === 'pod'
              ? 'bg-sky-600 hover:bg-sky-700'
              : 'bg-emerald-600 hover:bg-emerald-700',
          )}
        >
          <Play size={12} />
          <span>
            {draftKind === 'curl' && targetMode === 'pod'
              ? compact
                ? 'Chạy Pod'
                : `Chạy trong Pod${resolvedPodName ? '' : ` (${(podTarget.envId || 'K8s').toUpperCase()})`}`
              : compact
                ? 'Chạy PC'
                : 'Chạy trên PC'}
          </span>
        </button>
      )}
    </div>
  )
}
