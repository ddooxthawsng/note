import {
  CheckSquare, Copy,
  Edit3, Eye, Square, Trash2
} from 'lucide-react'
import {
  FloatingPopover
} from '@/shared/ui'
import {
  type ConflictForkNode
} from './vaultGenerator'
import {
  type SkillItem
} from './types'

interface Props {
  skillCtxMenu: { skill: SkillItem; x: number; y: number; } | null
  setSkillCtxMenu: React.Dispatch<React.SetStateAction<{ skill: SkillItem; x: number; y: number; } | null>>
  exportedSkills: SkillItem[]
  handleInspectSkillInFiles: (skill: SkillItem, openReference?: boolean) => void
  handleCopyText: (text: string, label: string) => Promise<void>
  handleToggleSkillLeaf: (skill: SkillItem, fork?: ConflictForkNode) => void
  setEditingSkill: React.Dispatch<React.SetStateAction<SkillItem | null>>
  setModalOpen: React.Dispatch<React.SetStateAction<boolean>>
  handleDeleteCustomSkill: (skill: SkillItem) => Promise<void>
}

export function SkillMenu({
  skillCtxMenu, setSkillCtxMenu, exportedSkills, handleInspectSkillInFiles, handleCopyText,
  handleToggleSkillLeaf, setEditingSkill, setModalOpen, handleDeleteCustomSkill,
}: Props) {
  return (
    <FloatingPopover
      open={skillCtxMenu !== null}
      onOpenChange={(open) => {
        if (!open) setSkillCtxMenu(null)
      }}
      point={skillCtxMenu ? { x: skillCtxMenu.x, y: skillCtxMenu.y } : null}
      modal={false}
      className="w-56"
    >
      {skillCtxMenu && (() => {
        const targetSkill = skillCtxMenu.skill
        const isExported = exportedSkills.some((s) => s.slug === targetSkill.slug)
        return (
          <div className="flex flex-col gap-0.5">
            <div className="border-b border-line px-2.5 py-1.5">
              <div className="truncate text-xs font-semibold text-ink">
                {targetSkill.name}
              </div>
              <div className="truncate font-mono text-[10px] text-ink-muted">
                {targetSkill.slug}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setSkillCtxMenu(null)
                handleInspectSkillInFiles(targetSkill, false)
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-ink-body transition hover:bg-panel hover:text-ink"
            >
              <Eye size={13} className="text-ink-muted" />
              <span>Xem SKILL.md</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSkillCtxMenu(null)
                void handleCopyText(targetSkill.slug, `slug "${targetSkill.slug}"`)
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-ink-body transition hover:bg-panel hover:text-ink"
            >
              <Copy size={13} className="text-ink-muted" />
              <span>Copy slug</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSkillCtxMenu(null)
                handleToggleSkillLeaf(targetSkill)
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-ink-body transition hover:bg-panel hover:text-ink"
            >
              {isExported ? (
                <Square size={13} className="text-ink-muted" />
              ) : (
                <CheckSquare size={13} className="text-accent-text" />
              )}
              <span>{isExported ? 'Bỏ chọn export' : 'Chọn export'}</span>
            </button>
            {targetSkill.source === 'custom' && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setSkillCtxMenu(null)
                    setEditingSkill(targetSkill)
                    setModalOpen(true)
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-ink-body transition hover:bg-panel hover:text-ink"
                >
                  <Edit3 size={13} className="text-ink-muted" />
                  <span>Sửa skill tuỳ chỉnh</span>
                </button>
                <div className="my-1 h-px bg-line dark:bg-gray-800/80" />
                <button
                  type="button"
                  onClick={() => {
                    // Close context menu synchronously BEFORE confirmDialog
                    setSkillCtxMenu(null)
                    void handleDeleteCustomSkill(targetSkill)
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-status-err transition hover:bg-status-err/10"
                >
                  <Trash2 size={13} />
                  <span>Xoá skill tuỳ chỉnh...</span>
                </button>
              </>
            )}
          </div>
        )
      })()}
    </FloatingPopover>
  )
}
