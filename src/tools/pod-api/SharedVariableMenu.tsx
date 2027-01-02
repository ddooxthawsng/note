import type { SharedCtxMenuState } from './PodEnvManagerTab'
import {
  Copy,
  Eye,
  EyeOff, Link2, Pencil, Trash2
} from 'lucide-react'
import {
  FloatingPopover
} from '@/shared/ui'
import {
  type CloudSharedEnvItem,
  type CloudShellCommand
} from '@/tools/build/buildApiClient'


interface Props {
  sharedCtxMenu: SharedCtxMenuState | null
  setSharedCtxMenu: React.Dispatch<React.SetStateAction<SharedCtxMenuState | null>>
  revealedKeys: Record<string, boolean>
  handleCopy: (text: string, id: string, label: string) => Promise<void>
  handleCopySharedValue: (item: CloudSharedEnvItem) => Promise<void>
  setRevealedKeys: React.Dispatch<React.SetStateAction<Record<string, boolean>>>
  setRefsDialog: React.Dispatch<React.SetStateAction<{ varLabel: string; cmds: CloudShellCommand[]; } | null>>
  isAdmin: boolean
  startInlineEdit: (item: CloudSharedEnvItem) => void
  handleDeleteEnv: (envKey: string) => Promise<void>
}

export function SharedVariableMenu({
  sharedCtxMenu,
  setSharedCtxMenu,
  revealedKeys,
  handleCopy,
  handleCopySharedValue,
  setRevealedKeys,
  setRefsDialog,
  isAdmin,
  startInlineEdit,
  handleDeleteEnv,
}: Props) {
  return (
    <FloatingPopover
      open={Boolean(sharedCtxMenu)}
      onOpenChange={(open) => {
        if (!open) setSharedCtxMenu(null)
      }}
      point={sharedCtxMenu ? { x: sharedCtxMenu.x, y: sharedCtxMenu.y } : null}
      align={sharedCtxMenu?.align ?? 'start'}
      className="w-60 select-none p-1.5"
      modal={false}
    >
      {sharedCtxMenu && (() => {
        const { item, baseKey, refCmds } = sharedCtxMenu
        const isRev = Boolean(revealedKeys[item.envKey])
        return (
          <div className="flex flex-col gap-0.5 text-xs">
            <button
              type="button"
              onClick={() => {
                setSharedCtxMenu(null)
                void handleCopy(`{{${baseKey}}}`, `alias-${item.envKey}`, `{{${baseKey}}}`)
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
            >
              <Copy size={13} className="text-accent-text" />
              <span className="truncate font-mono text-[11px]">{`Copy {{${baseKey}}}`}</span>
            </button>
            {baseKey !== item.envKey && (
              <button
                type="button"
                onClick={() => {
                  setSharedCtxMenu(null)
                  void handleCopy(
                    `{{${item.envKey}}}`,
                    `exact-${item.envKey}`,
                    `{{${item.envKey}}}`,
                  )
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
              >
                <Copy size={13} className="text-ink-muted" />
                <span className="truncate font-mono text-[11px]">{`Copy {{${item.envKey}}}`}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setSharedCtxMenu(null)
                void handleCopySharedValue(item)
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
            >
              <Copy size={13} className="text-ink-muted" />
              <span>Copy giá trị{item.isSecret ? ' (Secret)' : ''}</span>
            </button>
            {item.isSecret && (
              <button
                type="button"
                onClick={() => {
                  setSharedCtxMenu(null)
                  setRevealedKeys((prev) => ({ ...prev, [item.envKey]: !isRev }))
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
              >
                {isRev ? (
                  <EyeOff size={13} className="text-ink-muted" />
                ) : (
                  <Eye size={13} className="text-ink-muted" />
                )}
                <span>{isRev ? 'Ẩn giá trị' : 'Hiện giá trị'}</span>
              </button>
            )}
            {refCmds.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSharedCtxMenu(null)
                  setRefsDialog({ varLabel: `{{${baseKey}}}`, cmds: refCmds })
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
              >
                <Link2 size={13} className="text-sky-500" />
                <span>Xem API đang dùng biến ({refCmds.length})</span>
              </button>
            )}
            {isAdmin && (
              <>
                <div className="my-1 h-px bg-line dark:bg-gray-800" />
                <button
                  type="button"
                  onClick={() => {
                    setSharedCtxMenu(null)
                    startInlineEdit(item)
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
                >
                  <Pencil size={13} className="text-ink-muted" />
                  <span>Sửa giá trị</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const targetKey = item.envKey
                    setSharedCtxMenu(null)
                    void handleDeleteEnv(targetKey)
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-red-600 transition hover:bg-red-500/10 dark:text-red-400"
                >
                  <Trash2 size={13} />
                  <span>Xoá biến...</span>
                </button>
              </>
            )}
          </div>
        )
      })()}
    </FloatingPopover>
  )
}
