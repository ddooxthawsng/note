import {
  FolderPlus,
  HardDrive,
  Loader2,
  Menu,
  MoreHorizontal,
  RefreshCw,
  Settings,
  Trash2,
  UploadCloud
} from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import type {
  StorageQuota
} from './types'


interface Props {
  activeTab: "drive" | "settings"
  setMobileSidebarOpen: React.Dispatch<React.SetStateAction<boolean>>
  quota: StorageQuota
  switchTab: (tab: "drive" | "settings") => void
  refreshing: boolean
  loading: boolean
  loadStorageData: (silent?: boolean) => Promise<void>
  canUpload: boolean
  fileInputRef: React.MutableRefObject<HTMLInputElement | null>
  setCreateFolderSignal: React.Dispatch<React.SetStateAction<{ parentId: string | null; nonce: number; } | null>>
  selectedFolderId: string | null
  viewCounts: { all: number; recent: number; starred: number; trash: number; }
  handleEmptyTrash: () => Promise<void>
}

export function StorageHeader({
  activeTab,
  setMobileSidebarOpen,
  quota,
  switchTab,
  refreshing,
  loading,
  loadStorageData,
  canUpload,
  fileInputRef,
  setCreateFolderSignal,
  selectedFolderId,
  viewCounts,
  handleEmptyTrash,
}: Props) {
  return (
    <header className="flex min-h-[54px] flex-wrap items-center justify-between gap-2.5 rounded-xl border border-line bg-rail px-3.5 py-2.5 sm:px-5">
      <div className="flex min-w-0 items-center gap-2.5">
        {activeTab === 'drive' && (
          <button
            type="button"
            aria-label="Mở menu thư mục"
            onClick={() => setMobileSidebarOpen(true)}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line bg-ground text-ink-body hover:bg-panel lg:hidden"
          >
            <Menu size={17} />
          </button>
        )}

        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent/10 text-accent-text">
          <HardDrive size={18} />
        </div>

        <div className="flex min-w-0 items-center gap-2">
          <h1 className="truncate font-display text-xl font-medium tracking-normal text-ink sm:text-2xl">
            Kho lưu trữ Cloudflare
          </h1>
          <span
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-line bg-ground px-2 py-0.5 text-[11px] font-medium text-ink-muted"
          >
            <span
              className={cn(
                'h-1.5 w-1.5 rounded-full',
                quota.usedPercent >= 95
                  ? 'bg-status-err'
                  : quota.usedPercent >= 80
                    ? 'bg-amber-500'
                    : quota.backend === 'r2'
                      ? 'bg-status-ok'
                      : 'bg-status-warn',
              )}
            />
            <span>{quota.backend === 'r2' ? 'R2' : 'D1'}</span>
          </span>
        </div>
      </div>

      {/* Calm Tab Switcher + Secondary Actions Menu */}
      <div className="flex shrink-0 items-center gap-1.5">
        <div className="flex items-center rounded-xl border border-line bg-ground p-0.5">
          <button
            type="button"
            onClick={() => switchTab('drive')}
            className={cn(
              'inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition',
              activeTab === 'drive'
                ? 'bg-accent/10 font-semibold text-accent-text'
                : 'text-ink-muted hover:text-ink',
            )}
          >
            <HardDrive size={13} />
            <span>Drive</span>
          </button>
          <button
            type="button"
            onClick={() => switchTab('settings')}
            className={cn(
              'inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition',
              activeTab === 'settings'
                ? 'bg-accent/10 font-semibold text-accent-text'
                : 'text-ink-muted hover:text-ink',
            )}
          >
            <Settings size={13} />
            <span className="hidden sm:inline">Cấu hình &amp; Đồng bộ</span>
            <span className="sm:hidden">Cấu hình</span>
          </button>
        </div>

        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label="Tùy chọn kho lưu trữ"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line bg-ground text-ink-body transition hover:border-accent/40 hover:text-accent-text"
            >
              {refreshing ? (
                <Loader2 size={15} className="animate-spin text-accent-text" />
              ) : (
                <MoreHorizontal size={16} />
              )}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-[210px]">
            <DropdownMenuItem
              disabled={refreshing || loading}
              onSelect={() => void loadStorageData(true)}
            >
              <RefreshCw size={14} className={cn('text-ink-muted', refreshing && 'animate-spin')} />
              <span>Làm mới dữ liệu</span>
            </DropdownMenuItem>
            {activeTab === 'drive' && canUpload && quota.usedPercent < 95 && (
              <>
                <DropdownMenuItem onSelect={() => fileInputRef.current?.click()}>
                  <UploadCloud size={14} className="text-ink-muted" />
                  <span>Tải tệp lên</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() =>
                    setCreateFolderSignal({ parentId: selectedFolderId, nonce: Date.now() })
                  }
                >
                  <FolderPlus size={14} className="text-ink-muted" />
                  <span>Tạo thư mục mới</span>
                </DropdownMenuItem>
              </>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => switchTab(activeTab === 'drive' ? 'settings' : 'drive')}
            >
              {activeTab === 'drive' ? (
                <>
                  <Settings size={14} className="text-ink-muted" />
                  <span>Cấu hình &amp; Đồng bộ</span>
                </>
              ) : (
                <>
                  <HardDrive size={14} className="text-ink-muted" />
                  <span>Quay về Drive</span>
                </>
              )}
            </DropdownMenuItem>
            {activeTab === 'drive' && canUpload && viewCounts.trash > 0 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-status-err data-[highlighted]:bg-status-err/10 data-[highlighted]:text-status-err"
                  onSelect={() => void handleEmptyTrash()}
                >
                  <Trash2 size={14} />
                  <span>Dọn sạch thùng rác ({viewCounts.trash})...</span>
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  )
}
