import type { PersonalCtxMenuState } from './PodEnvManagerTab'
import {
  Copy, Pencil, Trash2
} from 'lucide-react'
import {
  FloatingPopover
} from '@/shared/ui'


interface Props {
  personalCtxMenu: PersonalCtxMenuState | null
  setPersonalCtxMenu: React.Dispatch<React.SetStateAction<PersonalCtxMenuState | null>>
  handleCopy: (text: string, id: string, label: string) => Promise<void>
  setEditingPersonalKey: React.Dispatch<React.SetStateAction<string | null>>
  setEditingPersonalVal: React.Dispatch<React.SetStateAction<string>>
  handleDeletePersonalVar: (key: string) => Promise<void>
}

export function PersonalVariableMenu({
  personalCtxMenu,
  setPersonalCtxMenu,
  handleCopy,
  setEditingPersonalKey,
  setEditingPersonalVal,
  handleDeletePersonalVar,
}: Props) {
  return (
    <FloatingPopover
      open={Boolean(personalCtxMenu)}
      onOpenChange={(open) => {
        if (!open) setPersonalCtxMenu(null)
      }}
      point={personalCtxMenu ? { x: personalCtxMenu.x, y: personalCtxMenu.y } : null}
      align={personalCtxMenu?.align ?? 'start'}
      className="w-56 select-none p-1.5"
      modal={false}
    >
      {personalCtxMenu && (
        <div className="flex flex-col gap-0.5 text-xs">
          <button
            type="button"
            onClick={() => {
              const k = personalCtxMenu.envKey
              setPersonalCtxMenu(null)
              void handleCopy(`{{${k}}}`, `pk-${k}`, `{{${k}}}`)
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
          >
            <Copy size={13} className="text-accent-text" />
            <span className="truncate font-mono text-[11px]">{`Copy {{${personalCtxMenu.envKey}}}`}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const { envKey, value } = personalCtxMenu
              setPersonalCtxMenu(null)
              void handleCopy(value, `pv-${envKey}`, `giá trị ${envKey}`)
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
          >
            <Copy size={13} className="text-ink-muted" />
            <span>Copy giá trị</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const { envKey, value } = personalCtxMenu
              setPersonalCtxMenu(null)
              setEditingPersonalKey(envKey)
              setEditingPersonalVal(value)
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
          >
            <Pencil size={13} className="text-ink-muted" />
            <span>Sửa giá trị</span>
          </button>
          <div className="my-1 h-px bg-line dark:bg-gray-800" />
          <button
            type="button"
            onClick={() => {
              const k = personalCtxMenu.envKey
              setPersonalCtxMenu(null)
              void handleDeletePersonalVar(k)
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-red-600 transition hover:bg-red-500/10 dark:text-red-400"
          >
            <Trash2 size={13} />
            <span>Xoá biến...</span>
          </button>
        </div>
      )}
    </FloatingPopover>
  )
}
