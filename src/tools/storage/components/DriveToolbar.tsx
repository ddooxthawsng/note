import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui'
import {
  ArrowDown,
  ArrowUp, ChevronRight, Columns3, FolderPlus,
  HelpCircle,
  Images, LayoutGrid,
  List as ListIcon, Lock, Rows3,
  Search, Trash2,
  UploadCloud,
  X
} from 'lucide-react'
import CustomSelect from '@/shared/components/CustomSelect'
import { cn } from '@/shared/utils/cn'
import type {
  StorageDriveViewMode,
  StorageFile,
  StorageFolder, StorageSortField
} from '../types'
import type { useDriveLayout } from './useDriveLayout'

const ARKE_QUICK_CHIPS = [
  { label: 'Ảnh', token: 'type:image' },
  { label: 'Tài liệu', token: 'type:doc' },
  { label: 'Video', token: 'type:video' },
  { label: 'Code', token: 'type:code' },
  { label: 'ZIP', token: 'ext:zip' },
  { label: '>5MB', token: 'size:>5mb' },
] as const

interface Props {
  activeView: StorageDriveViewMode
  onSelectFolder: (folderId: string | null) => void
  selectedFolderId: string | null
  activeBreadcrumb: StorageFolder[]
  searchQuery: string
  onSearchChange: (q: string) => void
  paneMode: boolean
  canUpload: boolean
  visibleFiles: StorageFile[]
  onEmptyTrash: () => Promise<void>
  setCreateFolderModal: React.Dispatch<React.SetStateAction<{ open: boolean; parentId: string | null; name: string; submitting: boolean; }>>
  onTriggerUploadPicker: () => void
  layout: ReturnType<typeof useDriveLayout>
}

export function DriveToolbar({
  activeView, onSelectFolder, selectedFolderId, activeBreadcrumb, searchQuery,
  onSearchChange, paneMode, canUpload, visibleFiles, onEmptyTrash, setCreateFolderModal,
  onTriggerUploadPicker, layout,
}: Props) {
  const {
    sortField, updateSortField, sortDir, toggleSortDir, updateViewLayout,
    viewLayout, iconZoom, updateIconZoom
  } = layout

  const viewTitleMap: Record<StorageDriveViewMode, string> = {
    all: 'Kho của tôi',
    recent: 'Gần đây',
    starred: 'Gắn sao',
    trash: 'Thùng rác',
  }
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-line bg-rail p-3.5 shadow-sm">
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        {/* Breadcrumbs or Section Title */}
        <nav className="flex flex-wrap items-center gap-1 text-sm" aria-label="Breadcrumb">
          {activeView === 'all' ? (
            <>
              <button
                type="button"
                onClick={() => onSelectFolder(null)}
                className={cn(
                  'rounded-lg px-2 py-1 transition hover:bg-panel',
                  selectedFolderId === null
                    ? 'font-semibold text-accent-text'
                    : 'text-ink-muted',
                )}
              >
                Kho của tôi
              </button>
              {activeBreadcrumb.map((folder, index) => {
                const isLast = index === activeBreadcrumb.length - 1
                return (
                  <div key={folder.id} className="flex items-center gap-1">
                    <ChevronRight size={14} className="text-ink-muted" />
                    <button
                      type="button"
                      onClick={() => onSelectFolder(folder.id)}
                      className={cn(
                        'rounded-lg px-2 py-1 transition hover:bg-panel',
                        isLast ? 'font-semibold text-accent-text' : 'text-ink-muted',
                      )}
                    >
                      {folder.name}
                    </button>
                  </div>
                )
              })}
            </>
          ) : (
            <div className="px-2 py-1 text-lg text-ink">
              {viewTitleMap[activeView]}
            </div>
          )}
        </nav>

        {/* Search + Sort + View Toggle + Primary Actions */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1 sm:w-72 sm:flex-none">
            <Search
              size={15}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Tìm hoặc ext:pdf size:>5mb..."
              className="min-h-[40px] w-full rounded-xl border border-line bg-ground pl-9 pr-14 text-sm text-ink outline-none transition focus:border-accent"
            />
            <div className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-0.5">
              {searchQuery && (
                <button
                  type="button"
                  aria-label="Xóa tìm kiếm"
                  onClick={() => onSearchChange('')}
                  className="rounded p-1 text-ink-muted hover:text-ink"
                >
                  <X size={13} />
                </button>
              )}
              <Popover modal={false}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    aria-label="Hướng dẫn cú pháp tìm kiếm"
                    title="Cú pháp tìm kiếm nâng cao (Arke)"
                    className="rounded p-1 text-ink-muted hover:bg-panel hover:text-accent-text"
                  >
                    <HelpCircle size={13} />
                  </button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-72 p-3 text-xs">
                  <div className="mb-1.5 font-semibold text-ink">Cú pháp tìm kiếm Arke</div>
                  <ul className="space-y-1 font-mono text-[11px] text-ink-body">
                    <li><span className="text-accent-text">ext:pdf,png</span> — đuôi tệp</li>
                    <li><span className="text-accent-text">type:image|video|audio|doc|code|archive</span></li>
                    <li><span className="text-accent-text">size:&gt;5mb</span> / <span className="text-accent-text">&lt;500kb</span></li>
                    <li><span className="text-accent-text">dm:today|7d|30d|90d</span> — ngày sửa</li>
                    <li><span className="text-accent-text">tag:work</span> — lọc theo nhãn</li>
                    <li><span className="text-accent-text">is:starred</span> — tệp gắn sao</li>
                  </ul>
                </PopoverContent>
              </Popover>
            </div>
          </div>

          {/* Sort Selector */}
          <div className="flex items-center gap-1 rounded-xl border border-line bg-ground p-1">
            <CustomSelect
              ariaLabel="Sắp xếp theo"
              size="sm"
              value={sortField}
              onChange={(val) => updateSortField(val as StorageSortField)}
              options={[
                { value: 'updatedAt', label: 'Mới nhất' },
                { value: 'name', label: 'Tên A-Z' },
                { value: 'sizeBytes', label: 'Dung lượng' },
              ]}
              className="border-0 bg-transparent dark:bg-transparent"
            />
            <button
              type="button"
              title={sortDir === 'asc' ? 'Tăng dần' : 'Giảm dần'}
              onClick={toggleSortDir}
              className="rounded-lg p-1.5 text-ink-muted transition hover:bg-panel hover:text-ink"
            >
              {sortDir === 'asc' ? <ArrowUp size={14} /> : <ArrowDown size={14} />}
            </button>
          </div>

          {/* Grid / Compact / List / Columns / Photos Toggle */}
          <div className="flex items-center rounded-xl border border-line bg-ground p-1">
            <button
              type="button"
              title="Dạng lưới"
              aria-label="Dạng lưới"
              onClick={() => updateViewLayout('grid')}
              className={cn(
                'rounded-lg p-1.5 transition',
                viewLayout === 'grid'
                  ? 'bg-accent/15 text-accent-text'
                  : 'text-ink-muted hover:text-ink',
              )}
            >
              <LayoutGrid size={15} />
            </button>
            <button
              type="button"
              title="Thu gọn"
              aria-label="Thu gọn"
              onClick={() => updateViewLayout('compact')}
              className={cn(
                'rounded-lg p-1.5 transition',
                viewLayout === 'compact'
                  ? 'bg-accent/15 text-accent-text'
                  : 'text-ink-muted hover:text-ink',
              )}
            >
              <Rows3 size={15} />
            </button>
            <button
              type="button"
              title="Danh sách chi tiết"
              aria-label="Danh sách chi tiết"
              onClick={() => updateViewLayout('list')}
              className={cn(
                'rounded-lg p-1.5 transition',
                viewLayout === 'list'
                  ? 'bg-accent/15 text-accent-text'
                  : 'text-ink-muted hover:text-ink',
              )}
            >
              <ListIcon size={15} />
            </button>
            {!paneMode && (
              <>
                <button
                  type="button"
                  title="Miller Columns"
                  aria-label="Miller Columns"
                  onClick={() => updateViewLayout('columns')}
                  className={cn(
                    'hidden rounded-lg p-1.5 transition sm:inline-flex',
                    viewLayout === 'columns'
                      ? 'bg-accent/15 text-accent-text'
                      : 'text-ink-muted hover:text-ink',
                  )}
                >
                  <Columns3 size={15} />
                </button>
                <button
                  type="button"
                  title="Dòng thời gian Ảnh (Photos)"
                  aria-label="Dòng thời gian Ảnh"
                  onClick={() => updateViewLayout('photos')}
                  className={cn(
                    'rounded-lg p-1.5 transition',
                    viewLayout === 'photos'
                      ? 'bg-accent/15 text-accent-text'
                      : 'text-ink-muted hover:text-ink',
                  )}
                >
                  <Images size={15} />
                </button>
              </>
            )}
          </div>

          {(viewLayout === 'grid' || viewLayout === 'photos') && !paneMode && (
            <div className="hidden items-center gap-1.5 rounded-xl border border-line bg-ground px-2.5 py-1.5 xl:flex">
              <span className="text-[10px] text-ink-muted">Zoom</span>
              <input
                type="range"
                min={96}
                max={240}
                step={8}
                value={iconZoom}
                onChange={(e) => updateIconZoom(Number(e.target.value))}
                aria-label="Thu phóng thumbnail"
                className="h-1 w-20 cursor-pointer accent-[var(--color-accent)]"
              />
            </div>
          )}

          {activeView === 'trash' ? (
            canUpload &&
            visibleFiles.length > 0 && (
              <button
                type="button"
                onClick={() => void onEmptyTrash()}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-status-err/40 bg-status-err/10 px-3.5 py-2 text-xs font-semibold text-status-err transition hover:bg-status-err/20"
              >
                <Trash2 size={14} />
                <span>Dọn sạch thùng rác</span>
              </button>
            )
          ) : (
            <>
              <button
                type="button"
                disabled={!canUpload}
                onClick={() =>
                  setCreateFolderModal({
                    open: true,
                    parentId: activeView === 'all' ? selectedFolderId : null,
                    name: '',
                    submitting: false,
                  })
                }
                title={canUpload ? 'Tạo thư mục mới' : 'Chưa cấp quyền Upload'}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-line bg-ground px-3 py-2 text-xs font-medium text-ink-body transition hover:bg-panel disabled:cursor-not-allowed disabled:opacity-50"
              >
                <FolderPlus size={14} className="text-status-ok" />
                <span className="hidden sm:inline">Tạo thư mục</span>
              </button>

              <button
                type="button"
                disabled={!canUpload}
                onClick={onTriggerUploadPicker}
                title={canUpload ? 'Tải tệp lên' : 'Chưa cấp quyền Upload'}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-accent px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
              >
                <UploadCloud size={15} />
                <span>Tải lên</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Quick Filter Chips (Arke Search) */}
      {!paneMode && activeView !== 'trash' && (
        <div className="flex flex-wrap items-center gap-1.5">
          {ARKE_QUICK_CHIPS.map((chip) => {
            const active = searchQuery.toLowerCase().includes(chip.token.toLowerCase())
            return (
              <button
                key={chip.token}
                type="button"
                onClick={() => {
                  if (active) {
                    onSearchChange(
                      searchQuery
                        .replace(new RegExp(`\\b${chip.token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'gi'), '')
                        .replace(/\s+/g, ' ')
                        .trim(),
                    )
                  } else {
                    onSearchChange(`${searchQuery.trim()} ${chip.token}`.trim())
                  }
                }}
                className={cn(
                  'rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition',
                  active
                    ? 'border-accent/40 bg-accent/15 text-accent-text'
                    : 'border-line bg-ground text-ink-body hover:border-accent/40 hover:text-accent-text',
                )}
              >
                {chip.label}
              </button>
            )
          })}
        </div>
      )}

      {/* Read-only notice */}
      {!canUpload && (
        <div className="flex items-center gap-2.5 rounded-xl border border-line bg-panel px-3.5 py-2 text-xs text-ink-body">
          <Lock size={14} className="shrink-0 text-ink-muted" />
          <span>
            Tài khoản đang ở chế độ <strong>Chỉ xem &amp; tải</strong> (chưa được cấp quyền
            Upload/chỉnh sửa Kho).
          </span>
        </div>
      )}
    </div>
  )
}
