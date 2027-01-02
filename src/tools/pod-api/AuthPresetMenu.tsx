import type { PresetContextMenuState } from './PodAuthConfigTab'
import {
  Copy, Link2, Trash2, Zap
} from 'lucide-react'
import {
  FloatingPopover
} from '@/shared/ui'
import { type CloudApiTokenPreset } from '@/tools/build/buildApiClient'


interface Props {
  presetCtxMenu: PresetContextMenuState | null
  setPresetCtxMenu: React.Dispatch<React.SetStateAction<PresetContextMenuState | null>>
  ctxMenuPreset: CloudApiTokenPreset | null
  testing: boolean
  handleTestGetToken: (overridePreset?: CloudApiTokenPreset) => Promise<void>
  handleDuplicatePreset: (sourcePreset?: CloudApiTokenPreset) => void
  ctxMenuLinkedCount: number
  openLinkedApisForPreset: (preset: CloudApiTokenPreset) => void
  ctxMenuCanModify: boolean
  handleDeletePreset: (target: CloudApiTokenPreset) => Promise<void>
}

export function AuthPresetMenu({
  presetCtxMenu,
  setPresetCtxMenu,
  ctxMenuPreset,
  testing,
  handleTestGetToken,
  handleDuplicatePreset,
  ctxMenuLinkedCount,
  openLinkedApisForPreset,
  ctxMenuCanModify,
  handleDeletePreset,
}: Props) {
  return (
    <FloatingPopover
      open={Boolean(presetCtxMenu)}
      onOpenChange={(open) => {
        if (!open) setPresetCtxMenu(null)
      }}
      point={presetCtxMenu ? { x: presetCtxMenu.x, y: presetCtxMenu.y } : null}
      align={presetCtxMenu?.align ?? 'start'}
      className="w-56 select-none p-1.5"
      modal={false}
    >
      {ctxMenuPreset && (
        <div className="flex flex-col gap-0.5 text-xs">
          <button
            type="button"
            disabled={testing}
            onClick={() => {
              const target = ctxMenuPreset
              setPresetCtxMenu(null)
              void handleTestGetToken(target)
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink disabled:opacity-45"
          >
            <Zap size={13} className="text-accent-text" />
            <span>Test lấy Token</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const target = ctxMenuPreset
              setPresetCtxMenu(null)
              handleDuplicatePreset(target)
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
          >
            <Copy size={13} className="text-ink-muted" />
            <span>Nhân bản vào Cá nhân</span>
          </button>
          {ctxMenuLinkedCount > 0 && (
            <button
              type="button"
              onClick={() => {
                const target = ctxMenuPreset
                setPresetCtxMenu(null)
                openLinkedApisForPreset(target)
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
            >
              <Link2 size={13} className="text-sky-500" />
              <span>Lọc API liên kết ({ctxMenuLinkedCount})</span>
            </button>
          )}
          <div className="my-1 h-px bg-line dark:bg-gray-800" />
          {ctxMenuCanModify ? (
            <button
              type="button"
              onClick={() => {
                const target = ctxMenuPreset
                setPresetCtxMenu(null)
                void handleDeletePreset(target)
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-red-600 transition hover:bg-red-500/10 dark:text-red-400"
            >
              <Trash2 size={13} />
              <span>Xoá Preset...</span>
            </button>
          ) : (
            <p className="px-2.5 py-1.5 text-[10.5px] leading-snug text-ink-muted">
              Chỉ xem — cần chủ sở hữu hoặc Admin để xoá.
            </p>
          )}
        </div>
      )}
    </FloatingPopover>
  )
}
