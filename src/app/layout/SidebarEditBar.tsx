import { type FormEvent } from 'react'
import {
  Check, FolderPlus, RotateCcw, SlidersHorizontal,
  X
} from 'lucide-react'
import toast from 'react-hot-toast'
import { Switch } from '@/shared/ui'
import {
  MAX_GROUP_NAME_LENGTH,
  MAX_GROUPS
} from '@/app/navigation/workspaceNavModel'


interface Props {
  showDashboardLink: boolean
  setShowDashboardLink: (show: boolean) => void
  config: import("src/app/navigation/workspaceNavModel").WorkspaceNavConfig
  setCompactCards: (compact: boolean) => void
  addingGroup: boolean
  handleCreateGroupSubmit: (e: FormEvent) => void
  newGroupName: string
  setNewGroupName: React.Dispatch<React.SetStateAction<string>>
  setAddingGroup: React.Dispatch<React.SetStateAction<boolean>>
  openConfigModal: () => void
  resetConfig: () => void
}

export function SidebarEditBar({
  showDashboardLink, setShowDashboardLink, config, setCompactCards, addingGroup,
  handleCreateGroupSubmit, newGroupName, setNewGroupName, setAddingGroup, openConfigModal,
  resetConfig,
}: Props) {

  return (
    <div className="shrink-0 space-y-2 border-b border-line bg-panel/70 px-2.5 py-2.5 animate-slide-down">
      <p className="text-[11px] font-medium leading-snug text-ink-muted">
        Kéo thả để sắp xếp · Chuột phải để ghim
      </p>

      <div className="space-y-1.5">
        <label className="flex cursor-pointer items-center justify-between gap-2 text-[11px] font-medium text-ink-body">
          <span>Hiện Dashboard</span>
          <Switch
            checked={showDashboardLink}
            onCheckedChange={setShowDashboardLink}
            aria-label="Hiện Dashboard trên menu trái"
          />
        </label>
        <label className="flex cursor-pointer items-center justify-between gap-2 text-[11px] font-medium text-ink-body">
          <span>Thẻ gọn Dashboard</span>
          <Switch
            checked={config.compactCards}
            onCheckedChange={setCompactCards}
            aria-label="Thẻ gọn trên Dashboard"
          />
        </label>
      </div>

      {addingGroup ? (
        <form onSubmit={handleCreateGroupSubmit} className="flex items-center gap-1 pt-0.5">
          <input
            autoFocus
            type="text"
            value={newGroupName}
            onChange={(e) => setNewGroupName(e.target.value)}
            maxLength={MAX_GROUP_NAME_LENGTH}
            placeholder="Tên nhóm mới..."
            className="min-w-0 flex-1 rounded-md border border-accent bg-ground px-2 py-1 text-[11px] text-ink outline-none"
          />
          <button
            type="submit"
            disabled={!newGroupName.trim()}
            aria-label="Lưu nhóm mới"
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-accent text-accent-ink disabled:opacity-45"
          >
            <Check size={12} />
          </button>
          <button
            type="button"
            onClick={() => {
              setAddingGroup(false)
              setNewGroupName('')
            }}
            aria-label="Hủy tạo nhóm"
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-subtle hover:text-ink"
          >
            <X size={12} />
          </button>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-1 pt-0.5">
          <button
            type="button"
            onClick={() => setAddingGroup(true)}
            disabled={config.groups.length >= MAX_GROUPS}
            className="inline-flex h-6 flex-1 items-center justify-center gap-1 rounded-md border border-line bg-ground px-2 text-[11px] font-medium text-ink-body transition-colors hover:border-line-strong hover:text-ink disabled:opacity-40"
          >
            <FolderPlus size={11} />
            <span>+ Nhóm</span>
          </button>
          <button
            type="button"
            onClick={openConfigModal}
            title="Mở cài đặt nâng cao"
            className="inline-flex h-6 items-center justify-center gap-1 rounded-md border border-line bg-ground px-2 text-[11px] font-medium text-ink-body transition-colors hover:border-line-strong hover:text-ink"
          >
            <SlidersHorizontal size={11} />
            <span>Nâng cao</span>
          </button>
          <button
            type="button"
            onClick={() => {
              resetConfig()
              toast.success('Đã khôi phục bố cục mặc định')
            }}
            title="Khôi phục bố cục mặc định"
            aria-label="Khôi phục bố cục mặc định"
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-line bg-ground text-ink-muted transition-colors hover:border-line-strong hover:text-ink"
          >
            <RotateCcw size={11} />
          </button>
        </div>
      )}
    </div>
  )
}
