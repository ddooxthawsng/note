import {
  BarChart3,
  Columns2,
  Folder,
  PanelRight,
  Pin,
  Plus,
  Search,
  Star,
  Trash2,
  Clock,
  X,
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import type { StorageWorkspaceTab } from '../types'

interface DriveTabBarProps {
  tabs: StorageWorkspaceTab[]
  activeTabId: string
  pinnedKeys: Set<string>
  dualPaneOpen: boolean
  splitPreviewOpen: boolean
  onSelectTab: (tabId: string) => void
  onCloseTab: (tabId: string) => void
  onAddTab: () => void
  onTogglePinTab: (tab: StorageWorkspaceTab) => void
  onToggleDualPane: () => void
  onToggleSplitPreview: () => void
  onOpenInsights: () => void
}

function getTabIcon(tab: StorageWorkspaceTab) {
  if (tab.searchQuery.trim()) return <Search size={12} className="shrink-0 opacity-80" />
  if (tab.view === 'recent') return <Clock size={12} className="shrink-0 opacity-80" />
  if (tab.view === 'starred') return <Star size={12} className="shrink-0 text-status-warn" />
  if (tab.view === 'trash') return <Trash2 size={12} className="shrink-0 text-status-err" />
  return <Folder size={12} className="shrink-0 text-accent-text" />
}

export function workspaceTabPinKey(tab: Pick<StorageWorkspaceTab, 'view' | 'folderId'>): string {
  return `${tab.view}:${tab.folderId ?? 'root'}`
}

export default function DriveTabBar({
  tabs,
  activeTabId,
  pinnedKeys,
  dualPaneOpen,
  splitPreviewOpen,
  onSelectTab,
  onCloseTab,
  onAddTab,
  onTogglePinTab,
  onToggleDualPane,
  onToggleSplitPreview,
  onOpenInsights,
}: DriveTabBarProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-rail px-2.5 py-2 shadow-sm">
      {/* Workspace Tabs */}
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto pb-0.5">
        {tabs.map((tab) => {
          const isActive = tab.id === activeTabId
          const isPinned = pinnedKeys.has(workspaceTabPinKey(tab))
          return (
            <div
              key={tab.id}
              className={cn(
                'group flex shrink-0 items-center gap-1 rounded-xl border px-2 py-1 text-xs transition',
                isActive
                  ? 'border-accent/40 bg-accent/15 font-semibold text-accent-text'
                  : 'border-transparent bg-ground/70 text-ink-body hover:border-line hover:bg-ground',
              )}
            >
              <button
                type="button"
                onClick={() => onSelectTab(tab.id)}
                className="flex max-w-[160px] items-center gap-1.5 text-left"
              >
                {getTabIcon(tab)}
                <span className="truncate">{tab.label}</span>
              </button>
              <button
                type="button"
                title={isPinned ? 'Bỏ ghim tab' : 'Ghim tab vào tài khoản'}
                onClick={(e) => {
                  e.stopPropagation()
                  onTogglePinTab(tab)
                }}
                className={cn(
                  'rounded p-0.5 transition hover:bg-panel',
                  isPinned
                    ? 'text-accent-text'
                    : 'text-ink-muted opacity-0 group-hover:opacity-100 focus:opacity-100',
                )}
              >
                <Pin size={11} fill={isPinned ? 'currentColor' : 'none'} />
              </button>
              {tabs.length > 1 && (
                <button
                  type="button"
                  aria-label={`Đóng tab ${tab.label}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    onCloseTab(tab.id)
                  }}
                  className="rounded p-0.5 text-ink-muted opacity-70 transition hover:bg-panel hover:text-ink hover:opacity-100"
                >
                  <X size={11} />
                </button>
              )}
            </div>
          )
        })}

        <button
          type="button"
          title="Mở tab mới"
          aria-label="Mở tab mới"
          onClick={onAddTab}
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-dashed border-line text-ink-muted transition hover:border-accent/50 hover:bg-ground hover:text-accent-text"
        >
          <Plus size={14} />
        </button>
      </div>

      {/* Arke Mode Controls */}
      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={onToggleDualPane}
          title="Chế độ 2 khung song song (kéo thả giữa 2 thư mục)"
          className={cn(
            'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition',
            dualPaneOpen
              ? 'border-accent/40 bg-accent/15 text-accent-text'
              : 'border-line bg-ground text-ink-body hover:bg-panel',
          )}
        >
          <Columns2 size={13} />
          <span className="hidden sm:inline">2 khung</span>
        </button>

        <button
          type="button"
          onClick={onToggleSplitPreview}
          title="Bật/tắt khung xem trước bên phải"
          className={cn(
            'hidden h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition lg:inline-flex',
            splitPreviewOpen
              ? 'border-accent/40 bg-accent/15 text-accent-text'
              : 'border-line bg-ground text-ink-body hover:bg-panel',
          )}
        >
          <PanelRight size={13} />
          <span className="hidden xl:inline">Xem trước</span>
        </button>

        <button
          type="button"
          onClick={onOpenInsights}
          title="Phân tích dung lượng & phát hiện tệp trùng lặp"
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-ground px-2.5 text-xs font-medium text-ink-body transition hover:border-accent/40 hover:text-accent-text"
        >
          <BarChart3 size={13} />
          <span className="hidden sm:inline">Phân tích</span>
        </button>
      </div>
    </div>
  )
}
