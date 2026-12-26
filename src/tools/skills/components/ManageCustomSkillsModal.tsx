import { Edit3, Trash2, Wrench, X } from 'lucide-react'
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
  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-5 backdrop-blur-sm animate-fade-in"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-hairline bg-canvas shadow-2xl dark:border-gray-800 dark:bg-dark-elevated animate-scale-in">
        <div className="flex items-center justify-between border-b border-hairline px-5 py-3.5 dark:border-gray-800">
          <div className="flex items-center gap-2">
            <Wrench size={17} className="text-primary" />
            <h2 className="font-serif text-xl font-normal text-ink dark:text-gray-100">
              Quản lý Skill tùy chỉnh ({customSkills.length})
            </h2>
          </div>
          <div className="flex items-center gap-2">
            {hasDeletedSeeded && (
              <button
                type="button"
                onClick={onRestoreSeeded}
                className="rounded-lg border border-primary/40 bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary transition hover:bg-primary/20"
              >
                Khôi phục mẫu
              </button>
            )}
            <button
              type="button"
              aria-label="Đóng"
              onClick={onClose}
              className="rounded-lg p-1.5 text-ink-muted transition hover:bg-canvas-card hover:text-ink dark:hover:bg-dark"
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
                className="flex items-start justify-between gap-3 rounded-xl border border-hairline/80 bg-canvas-soft/70 p-3 dark:border-gray-800 dark:bg-dark/60"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-semibold text-ink dark:text-gray-100">
                      {skill.name}
                    </span>
                    <code className="rounded bg-canvas-strong px-1.5 py-0.5 font-mono text-[10px] text-ink-body dark:bg-dark-elevated dark:text-gray-300">
                      {skill.slug}
                    </code>
                    <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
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
                    className="rounded-lg p-1.5 text-ink-muted transition hover:bg-canvas-card hover:text-ink dark:hover:bg-dark-elevated"
                  >
                    <Edit3 size={14} />
                  </button>
                  <button
                    type="button"
                    title="Xóa skill"
                    onClick={() => onDelete(skill)}
                    className="rounded-lg p-1.5 text-ink-muted transition hover:bg-red-500/10 hover:text-error"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  )
}
