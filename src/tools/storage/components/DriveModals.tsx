import { Folder, FolderOpen, Loader2, X } from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import type { StorageFile, StorageFolder } from '../types'

interface CreateFolderModalState {
  open: boolean
  parentId: string | null
  name: string
  submitting: boolean
}

interface RenameFolderModalState {
  folder: StorageFolder | null
  name: string
  submitting: boolean
}

interface RenameFileModalState {
  file: StorageFile | null
  name: string
  submitting: boolean
}

interface MoveModalState {
  ids: string[]
  title: string
  targetFolderId: string | null
  submitting: boolean
}

interface DriveModalsProps {
  createFolderModal: CreateFolderModalState
  renameFolderModal: RenameFolderModalState
  renameFileModal: RenameFileModalState
  moveModal: MoveModalState
  allFlatFolders: Array<{ folder: StorageFolder; depth: number }>
  getFolderPathLabel: (folderId: string | null) => string
  onChangeCreateFolder: (next: CreateFolderModalState) => void
  onSubmitCreateFolder: () => void
  onChangeRenameFolder: (next: RenameFolderModalState) => void
  onSubmitRenameFolder: () => void
  onChangeRenameFile: (next: RenameFileModalState) => void
  onSubmitRenameFile: () => void
  onChangeMoveModal: (next: MoveModalState) => void
  onSubmitMoveFiles: () => void
}

export default function DriveModals({
  createFolderModal,
  renameFolderModal,
  renameFileModal,
  moveModal,
  allFlatFolders,
  getFolderPathLabel,
  onChangeCreateFolder,
  onSubmitCreateFolder,
  onChangeRenameFolder,
  onSubmitRenameFolder,
  onChangeRenameFile,
  onSubmitRenameFile,
  onChangeMoveModal,
  onSubmitMoveFiles,
}: DriveModalsProps) {
  return (
    <>
      {createFolderModal.open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs animate-fade-in"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !createFolderModal.submitting) {
              onChangeCreateFolder({ open: false, parentId: null, name: '', submitting: false })
            }
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault()
              onSubmitCreateFolder()
            }}
            className="w-full max-w-md rounded-2xl border border-hairline bg-canvas p-5 shadow-2xl dark:border-gray-800 dark:bg-dark-elevated animate-scale-in"
          >
            <h3 className="font-serif text-xl text-ink dark:text-gray-100">Tạo thư mục mới</h3>
            <p className="mt-1 text-xs text-ink-muted">
              Vị trí: {getFolderPathLabel(createFolderModal.parentId)}
            </p>
            <input
              type="text"
              autoFocus
              value={createFolderModal.name}
              onChange={(e) =>
                onChangeCreateFolder({ ...createFolderModal, name: e.target.value })
              }
              placeholder="Ví dụ: Tài liệu 2026"
              className="mt-4 min-h-[44px] w-full rounded-xl border border-hairline bg-canvas-soft px-3.5 py-2 text-sm text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={createFolderModal.submitting}
                onClick={() =>
                  onChangeCreateFolder({ open: false, parentId: null, name: '', submitting: false })
                }
                className="min-h-[40px] rounded-xl border border-hairline px-4 py-2 text-sm font-medium text-ink-body hover:bg-canvas-card dark:border-gray-700 dark:text-gray-300"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={!createFolderModal.name.trim() || createFolderModal.submitting}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-hover disabled:opacity-50"
              >
                {createFolderModal.submitting && <Loader2 size={14} className="animate-spin" />}
                <span>Tạo thư mục</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {renameFolderModal.folder && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs animate-fade-in"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !renameFolderModal.submitting) {
              onChangeRenameFolder({ folder: null, name: '', submitting: false })
            }
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault()
              onSubmitRenameFolder()
            }}
            className="w-full max-w-md rounded-2xl border border-hairline bg-canvas p-5 shadow-2xl dark:border-gray-800 dark:bg-dark-elevated animate-scale-in"
          >
            <h3 className="font-serif text-xl text-ink dark:text-gray-100">Đổi tên thư mục</h3>
            <input
              type="text"
              autoFocus
              value={renameFolderModal.name}
              onChange={(e) =>
                onChangeRenameFolder({ ...renameFolderModal, name: e.target.value })
              }
              className="mt-4 min-h-[44px] w-full rounded-xl border border-hairline bg-canvas-soft px-3.5 py-2 text-sm text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={renameFolderModal.submitting}
                onClick={() =>
                  onChangeRenameFolder({ folder: null, name: '', submitting: false })
                }
                className="min-h-[40px] rounded-xl border border-hairline px-4 py-2 text-sm font-medium text-ink-body hover:bg-canvas-card dark:border-gray-700 dark:text-gray-300"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={!renameFolderModal.name.trim() || renameFolderModal.submitting}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-hover disabled:opacity-50"
              >
                {renameFolderModal.submitting && <Loader2 size={14} className="animate-spin" />}
                <span>Lưu tên mới</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {renameFileModal.file && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs animate-fade-in"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !renameFileModal.submitting) {
              onChangeRenameFile({ file: null, name: '', submitting: false })
            }
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault()
              onSubmitRenameFile()
            }}
            className="w-full max-w-md rounded-2xl border border-hairline bg-canvas p-5 shadow-2xl dark:border-gray-800 dark:bg-dark-elevated animate-scale-in"
          >
            <h3 className="font-serif text-xl text-ink dark:text-gray-100">Đổi tên tệp</h3>
            <input
              type="text"
              autoFocus
              value={renameFileModal.name}
              onChange={(e) =>
                onChangeRenameFile({ ...renameFileModal, name: e.target.value })
              }
              className="mt-4 min-h-[44px] w-full rounded-xl border border-hairline bg-canvas-soft px-3.5 py-2 text-sm text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={renameFileModal.submitting}
                onClick={() =>
                  onChangeRenameFile({ file: null, name: '', submitting: false })
                }
                className="min-h-[40px] rounded-xl border border-hairline px-4 py-2 text-sm font-medium text-ink-body hover:bg-canvas-card dark:border-gray-700 dark:text-gray-300"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={!renameFileModal.name.trim() || renameFileModal.submitting}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-hover disabled:opacity-50"
              >
                {renameFileModal.submitting && <Loader2 size={14} className="animate-spin" />}
                <span>Lưu</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {moveModal.ids.length > 0 && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs animate-fade-in"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !moveModal.submitting) {
              onChangeMoveModal({ ids: [], title: '', targetFolderId: null, submitting: false })
            }
          }}
        >
          <div className="w-full max-w-md rounded-2xl border border-hairline bg-canvas p-5 shadow-2xl dark:border-gray-800 dark:bg-dark-elevated animate-scale-in">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-serif text-xl text-ink dark:text-gray-100">Di chuyển tệp</h3>
              <button
                type="button"
                aria-label="Đóng"
                disabled={moveModal.submitting}
                onClick={() =>
                  onChangeMoveModal({ ids: [], title: '', targetFolderId: null, submitting: false })
                }
                className="rounded-lg p-1.5 text-ink-muted hover:bg-canvas-card dark:hover:bg-dark"
              >
                <X size={18} />
              </button>
            </div>
            <p className="mt-1 truncate text-xs text-ink-muted">{moveModal.title}</p>

            <div className="mt-4 max-h-64 space-y-1 overflow-y-auto rounded-xl border border-hairline bg-canvas-soft p-2 dark:border-gray-800 dark:bg-dark">
              <button
                type="button"
                onClick={() => onChangeMoveModal({ ...moveModal, targetFolderId: null })}
                className={cn(
                  'flex min-h-[40px] w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition',
                  moveModal.targetFolderId === null
                    ? 'bg-primary/15 font-semibold text-primary'
                    : 'text-ink-body hover:bg-canvas-card dark:text-gray-300 dark:hover:bg-dark-elevated',
                )}
              >
                <FolderOpen size={15} />
                <span>Kho của tôi (Thư mục gốc)</span>
              </button>

              {allFlatFolders.map(({ folder, depth }) => (
                <button
                  key={folder.id}
                  type="button"
                  onClick={() => onChangeMoveModal({ ...moveModal, targetFolderId: folder.id })}
                  className={cn(
                    'flex min-h-[40px] w-full items-center gap-2 rounded-lg py-2 pr-3 text-left text-sm transition',
                    moveModal.targetFolderId === folder.id
                      ? 'bg-primary/15 font-semibold text-primary'
                      : 'text-ink-body hover:bg-canvas-card dark:text-gray-300 dark:hover:bg-dark-elevated',
                  )}
                  style={{ paddingLeft: `${Math.min(depth, 5) * 14 + 12}px` }}
                >
                  <Folder size={15} className="shrink-0" />
                  <span className="truncate">{folder.name}</span>
                </button>
              ))}
            </div>

            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={moveModal.submitting}
                onClick={() =>
                  onChangeMoveModal({ ids: [], title: '', targetFolderId: null, submitting: false })
                }
                className="min-h-[40px] rounded-xl border border-hairline px-4 py-2 text-sm font-medium text-ink-body hover:bg-canvas-card dark:border-gray-700 dark:text-gray-300 dark:hover:bg-dark"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={moveModal.submitting}
                onClick={onSubmitMoveFiles}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-hover disabled:opacity-50"
              >
                {moveModal.submitting && <Loader2 size={14} className="animate-spin" />}
                <span>Di chuyển</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
