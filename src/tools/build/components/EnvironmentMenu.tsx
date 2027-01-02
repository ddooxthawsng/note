import type { EnvCtxMenuState } from './BuildEnvTab'
import {
  Copy,
  Eye,
  EyeOff, Pencil, RotateCcw, ShieldOff, Trash2
} from 'lucide-react'
import { FloatingPopover } from '@/shared/ui'
import { confirmDialog } from '@/shared/utils/dialog'
import type { BuildMachineProfile } from '../buildProfiles'


const MENU_ITEM_CLS =
  'flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-ink-body transition hover:bg-panel hover:text-ink disabled:pointer-events-none disabled:opacity-45 dark:hover:text-white'

interface Props {
  ctxMenu: EnvCtxMenuState | null
  setCtxMenu: React.Dispatch<React.SetStateAction<EnvCtxMenuState | null>>
  handleCopyPlaceholder: (key: string) => void
  handleCopyValue: (value: string, label: string) => void
  canEdit: boolean
  setRenameDraft: React.Dispatch<React.SetStateAction<string>>
  setRenamingKey: React.Dispatch<React.SetStateAction<string | null>>
  revealedKeys: Set<string>
  isAdmin: boolean
  toggleRevealKey: (rk: string) => void
  onUpsertSharedEnv: ((key: string, payload: { value: string; isSecret: boolean; description?: string; }) => Promise<void>) | undefined
  sharedInputRefs: React.MutableRefObject<Record<string, HTMLInputElement | null>>
  onDeleteSharedEnv: ((key: string) => Promise<void>) | undefined
  activeProfile: BuildMachineProfile
  pathInputRefs: React.MutableRefObject<Record<string, HTMLInputElement | null>>
  onRemovePathOverride: (projectId: string) => void
  profileInputRefs: React.MutableRefObject<Record<string, HTMLInputElement | null>>
  onUpdateProfileEnvVars: (nextEnvVars: Record<string, string>) => void
}

export function EnvironmentMenu({
  ctxMenu,
  setCtxMenu,
  handleCopyPlaceholder,
  handleCopyValue,
  canEdit,
  setRenameDraft,
  setRenamingKey,
  revealedKeys,
  isAdmin,
  toggleRevealKey,
  onUpsertSharedEnv,
  sharedInputRefs,
  onDeleteSharedEnv,
  activeProfile,
  pathInputRefs,
  onRemovePathOverride,
  profileInputRefs,
  onUpdateProfileEnvVars,
}: Props) {
  return (
    <FloatingPopover
      open={Boolean(ctxMenu)}
      onOpenChange={(open) => {
        if (!open) setCtxMenu(null)
      }}
      point={ctxMenu ? { x: ctxMenu.x, y: ctxMenu.y } : null}
      align={ctxMenu?.align ?? 'start'}
      className="w-56 select-none p-1.5"
      modal={false}
    >
      {ctxMenu?.section === 'template' && (
        <div className="flex flex-col gap-0.5 text-xs">
          <button
            type="button"
            onClick={() => {
              const key = ctxMenu.item.key
              setCtxMenu(null)
              handleCopyPlaceholder(key)
            }}
            className={MENU_ITEM_CLS}
          >
            <Copy size={13} className="shrink-0 text-accent-text" />
            <span className="truncate font-mono text-[11px]">{`Copy {{${ctxMenu.item.key}}}`}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const { item, currentVal } = ctxMenu
              setCtxMenu(null)
              handleCopyValue(currentVal, item.key)
            }}
            className={MENU_ITEM_CLS}
          >
            <Copy size={13} className="shrink-0 text-ink-muted" />
            <span>Copy giá trị</span>
          </button>
          {canEdit && (
            <button
              type="button"
              onClick={() => {
                const key = ctxMenu.item.key
                setCtxMenu(null)
                setRenameDraft(key)
                setRenamingKey(key)
              }}
              className={MENU_ITEM_CLS}
            >
              <Pencil size={13} className="shrink-0 text-ink-muted" />
              <span>Sửa tên biến</span>
            </button>
          )}
        </div>
      )}

      {ctxMenu?.section === 'shared' && (() => {
        const { item, currentVal } = ctxMenu
        const rk = `shared:${item.envKey}`
        const revealed = revealedKeys.has(rk)
        const canReadValue = !item.isSecret || isAdmin
        return (
          <div className="flex flex-col gap-0.5 text-xs">
            <button
              type="button"
              onClick={() => {
                setCtxMenu(null)
                handleCopyPlaceholder(item.envKey)
              }}
              className={MENU_ITEM_CLS}
            >
              <Copy size={13} className="shrink-0 text-accent-text" />
              <span className="truncate font-mono text-[11px]">{`Copy {{${item.envKey}}}`}</span>
            </button>
            {canReadValue && (
              <button
                type="button"
                onClick={() => {
                  setCtxMenu(null)
                  handleCopyValue(currentVal, item.envKey)
                }}
                className={MENU_ITEM_CLS}
              >
                <Copy size={13} className="shrink-0 text-ink-muted" />
                <span>Copy giá trị{item.isSecret ? ' (Secret)' : ''}</span>
              </button>
            )}
            {isAdmin && item.isSecret && (
              <button
                type="button"
                onClick={() => {
                  setCtxMenu(null)
                  toggleRevealKey(rk)
                }}
                className={MENU_ITEM_CLS}
              >
                {revealed ? (
                  <EyeOff size={13} className="shrink-0 text-ink-muted" />
                ) : (
                  <Eye size={13} className="shrink-0 text-ink-muted" />
                )}
                <span>{revealed ? 'Ẩn giá trị' : 'Hiện giá trị'}</span>
              </button>
            )}
            {isAdmin && onUpsertSharedEnv && (
              <button
                type="button"
                onClick={() => {
                  const key = item.envKey
                  setCtxMenu(null)
                  sharedInputRefs.current[key]?.focus()
                }}
                className={MENU_ITEM_CLS}
              >
                <Pencil size={13} className="shrink-0 text-ink-muted" />
                <span>Sửa</span>
              </button>
            )}
            {isAdmin && item.isSecret && onUpsertSharedEnv && (
              <button
                type="button"
                onClick={() => {
                  setCtxMenu(null)
                  void onUpsertSharedEnv(item.envKey, {
                    value: item.envValue,
                    isSecret: false,
                    description: item.description,
                  })
                }}
                className={MENU_ITEM_CLS}
              >
                <ShieldOff size={13} className="shrink-0 text-amber-500" />
                <span>Bỏ đánh dấu Secret</span>
              </button>
            )}
            {isAdmin && onDeleteSharedEnv && (
              <>
                <div className="my-1 h-px bg-line dark:bg-gray-800" />
                <button
                  type="button"
                  onClick={() => {
                    const key = item.envKey
                    setCtxMenu(null)
                    void onDeleteSharedEnv(key)
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-status-err transition hover:bg-status-err/10"
                >
                  <Trash2 size={13} className="shrink-0" />
                  <span>Xoá</span>
                </button>
              </>
            )}
          </div>
        )
      })()}

      {ctxMenu?.section === 'path' && (() => {
        const { entry, isRoot, hasCustomOverride } = ctxMenu
        const copyVal =
          entry.resolvedPath || (isRoot ? activeProfile.workspaceRoot : entry.overrideValue)
        return (
          <div className="flex flex-col gap-0.5 text-xs">
            <button
              type="button"
              onClick={() => {
                setCtxMenu(null)
                handleCopyPlaceholder(entry.key)
              }}
              className={MENU_ITEM_CLS}
            >
              <Copy size={13} className="shrink-0 text-accent-text" />
              <span className="truncate font-mono text-[11px]">{`Copy {{${entry.key}}}`}</span>
            </button>
            {copyVal && (
              <button
                type="button"
                onClick={() => {
                  setCtxMenu(null)
                  handleCopyValue(copyVal, entry.key)
                }}
                className={MENU_ITEM_CLS}
              >
                <Copy size={13} className="shrink-0 text-ink-muted" />
                <span>Copy giá trị</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                const key = entry.key
                setCtxMenu(null)
                pathInputRefs.current[key]?.focus()
              }}
              className={MENU_ITEM_CLS}
            >
              <Pencil size={13} className="shrink-0 text-ink-muted" />
              <span>Sửa</span>
            </button>
            {hasCustomOverride && entry.projectId && (
              <>
                <div className="my-1 h-px bg-line dark:bg-gray-800" />
                <button
                  type="button"
                  onClick={() => {
                    const projectId = entry.projectId!
                    const key = entry.key
                    setCtxMenu(null)
                    void confirmDialog(
                      'Xoá ghi đè đường dẫn?',
                      `Đưa ${key} về đường dẫn mặc định của template?`,
                      'Xoá override',
                    ).then((ok) => {
                      if (ok) onRemovePathOverride(projectId)
                    })
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-status-err transition hover:bg-status-err/10"
                >
                  <RotateCcw size={13} className="shrink-0" />
                  <span>Xoá override</span>
                </button>
              </>
            )}
          </div>
        )
      })()}

      {ctxMenu?.section === 'profile' && (() => {
        const { key, value, isSecret } = ctxMenu
        const revealed = revealedKeys.has(key)
        return (
          <div className="flex flex-col gap-0.5 text-xs">
            <button
              type="button"
              onClick={() => {
                setCtxMenu(null)
                handleCopyPlaceholder(key)
              }}
              className={MENU_ITEM_CLS}
            >
              <Copy size={13} className="shrink-0 text-accent-text" />
              <span className="truncate font-mono text-[11px]">{`Copy {{${key}}}`}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setCtxMenu(null)
                handleCopyValue(value, key)
              }}
              className={MENU_ITEM_CLS}
            >
              <Copy size={13} className="shrink-0 text-ink-muted" />
              <span>Copy giá trị</span>
            </button>
            {isSecret && (
              <button
                type="button"
                onClick={() => {
                  setCtxMenu(null)
                  toggleRevealKey(key)
                }}
                className={MENU_ITEM_CLS}
              >
                {revealed ? (
                  <EyeOff size={13} className="shrink-0 text-ink-muted" />
                ) : (
                  <Eye size={13} className="shrink-0 text-ink-muted" />
                )}
                <span>{revealed ? 'Ẩn giá trị' : 'Hiện giá trị'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setCtxMenu(null)
                profileInputRefs.current[key]?.focus()
              }}
              className={MENU_ITEM_CLS}
            >
              <Pencil size={13} className="shrink-0 text-ink-muted" />
              <span>Sửa</span>
            </button>
            <div className="my-1 h-px bg-line dark:bg-gray-800" />
            <button
              type="button"
              onClick={() => {
                setCtxMenu(null)
                void confirmDialog(
                  'Xoá biến môi trường?',
                  `Xoá biến ${key} khỏi profile "${activeProfile.name}"?`,
                  'Xoá',
                ).then((ok) => {
                  if (!ok) return
                  const next = { ...(activeProfile.envVars ?? {}) }
                  delete next[key]
                  onUpdateProfileEnvVars(next)
                })
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-status-err transition hover:bg-status-err/10"
            >
              <Trash2 size={13} className="shrink-0" />
              <span>Xoá</span>
            </button>
          </div>
        )
      })()}
    </FloatingPopover>
  )
}
