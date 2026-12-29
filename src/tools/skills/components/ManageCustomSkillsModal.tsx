import { Edit3, Trash2, Wrench, X } from 'lucide-react'
import { Dialog, DialogContent, DialogTitle } from '@/shared/ui'
import type { SkillItem } from '../types'

interface ManageCustomSkillsModalProps {
  open: boolean
  customSkills: SkillItem[]
  hasDeletedSeeded: boolean
  onClose: () => void
  onRestoreSeeded: () => void
  onEdit: (skill: SkillItem) => void
  onDelete: (skill: SkillItem) => void
}

export default function ManageCustomSkillsModal({
  open,
  customSkills,
  hasDeletedSeeded,
  onClose,
  onRestoreSeeded,
  onEdit,
  onDelete,
}: ManageCustomSkillsModalProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DialogContent size="2xl" hideCloseButton className="max-h-[85vh]">
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Wrench size={17} className="text-accent-text" />
            <DialogTitle className="text-xl font-normal text-ink">
              Quản lý Skill tùy chỉnh ({customSkills.length})
            </DialogTitle>
          </div>
          <div className="flex items-center gap-2">
            {hasDeletedSeeded && (
              <button
                type="button"
                onClick={onRestoreSeeded}
                className="rounded-lg border border-accent/40 bg-accent/10 px-2.5 py-1 text-xs font-medium text-accent-text transition hover:bg-accent/20"
              >
                Khôi phục mẫu
              </button>
            )}
            <button
              type="button"
              aria-label="Đóng"
              onClick={onClose}
              className="rounded-lg p-1.5 text-ink-muted transition hover:bg-panel hover:text-ink"
            >
              <X size={18} />
            </button>
          </div>
        </div>
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-4">
          {customSkills.length === 0 ? (
            <p className="py-8 text-center text-sm text-ink-muted">
              Chưa có skill tùy chỉnh nào.
            </p>
          ) : (
            customSkills.map((skill) => (
              <div
                key={skill.id}
                className="flex items-start justify-between gap-3 rounded-xl border border-line bg-rail p-3"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-semibold text-ink">
                      {skill.name}
                    </span>
                    <code className="rounded bg-active px-1.5 py-0.5 font-mono text-[10px] text-ink-body">
                      {skill.slug}
                    </code>
                    <span className="rounded-full bg-accent/10 px-2 py-0.5 text-[10px] font-medium text-accent-text">
                      {skill.category}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-ink-muted">
                    {skill.trigger || skill.description}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    title="Sửa skill"
                    onClick={() => onEdit(skill)}
                    className="rounded-lg p-1.5 text-ink-muted transition hover:bg-panel hover:text-ink"
                  >
                    <Edit3 size={14} />
                  </button>
                  <button
                    type="button"
                    title="Xóa skill"
                    onClick={() => onDelete(skill)}
                    className="rounded-lg p-1.5 text-ink-muted transition hover:bg-red-500/10 hover:text-status-err"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
