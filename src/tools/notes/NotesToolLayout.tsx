import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import { Suspense, lazy, useEffect, useRef, useState } from 'react'
import { ChevronDown, Edit3, Eye, Loader2, Menu, NotebookPen, Plus, Search, SlidersHorizontal, Sparkles, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuth } from '@/shared/hooks/useAuth'
import { aiSearchWorkspace, type AiSearchResult } from '@/shared/utils/ai'
import { hasFeaturePermission } from '@/shared/utils/permissions'
import { useFolderStore } from '@/tools/notes/store/folderStore'
import { selectVisibleNotes, useNoteStore } from '@/tools/notes/store/noteStore'
import { useTaskStore } from '@/tools/notes/tasks/store/taskStore'
import { createNote } from '@/tools/notes/services/noteService'
import { buildInheritedFolderShare, resolveAccessRole } from '@/tools/notes/utils/noteCore'
import { isHiddenBuildOnlyNote } from '@/tools/build/buildNoteParser'
import ContextMenu from '@/tools/notes/components/ContextMenu'
import NotesSidebar from '@/tools/notes/components/NotesSidebar'
import { useUiStore } from '@/shared/store/uiStore'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Portal,
} from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import type { NoteViewMode } from '@/tools/notes/components/NoteCard'

const EditorModal = lazy(() => import('@/tools/notes/components/Editor/EditorModal'))
const NotesQuickChat = lazy(() => import('@/tools/notes/components/NotesQuickChat'))

function EditorModalFallback() {
  return (
    <Portal>
      <div className="fixed inset-0 z-[60] flex items-center justify-center bg-canvas/60 backdrop-blur-[3px] dark:bg-dark/60">
        <div className="flex items-center gap-2 rounded-xl border border-hairline bg-canvas px-4 py-3 text-sm text-ink-muted shadow-xl dark:border-gray-800 dark:bg-dark-elevated">
          <Loader2 size={18} className="animate-spin text-primary" />
          <span>Đang mở trình soạn thảo...</span>
        </div>
      </div>
    </Portal>
  )
}

const NOTE_VIEW_MODE_KEY = 'notes_view_mode'
const NOTE_COLUMNS_KEY = 'notes_columns'
const SIDEBAR_COLLAPSED_KEY = 'notes_sidebar_collapsed'
const SIDEBAR_DEFAULT_COLLAPSED_KEY = 'notes_sidebar_default_collapsed'
const LAST_FOLDER_KEY = 'notes_last_folder'

export default function NotesToolLayout() {
  const { user } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const subscribeNotes = useNoteStore((s) => s.subscribe)
  const unsubscribeNotes = useNoteStore((s) => s.unsubscribe)
  const search = useNoteStore((s) => s.search)
  const setSearch = useNoteStore((s) => s.setSearch)
  const sortBy = useNoteStore((s) => s.sortBy)
  const setSortBy = useNoteStore((s) => s.setSortBy)
  const editingNoteId = useUiStore((s) => s.editingNoteId)
  const setEditingNoteId = useUiStore((s) => s.setEditingNoteId)
  const allVisibleNotes = useNoteStore(selectVisibleNotes)
  const allNotes = useNoteStore((s) => s.notes)
  const folders = useFolderStore((s) => s.folders)
  const foldersLoading = useFolderStore((s) => s.loading)
  const subscribeFolders = useFolderStore((s) => s.subscribe)
  const unsubscribeFolders = useFolderStore((s) => s.unsubscribe)
  const subscribeTasks = useTaskStore((s) => s.subscribe)
  const unsubscribeTasks = useTaskStore((s) => s.unsubscribe)
  const [sortOpen, setSortOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)
  const [aiSearching, setAiSearching] = useState(false)
  const [aiSearchResult, setAiSearchResult] = useState<AiSearchResult | null>(null)
  const canUseAi = hasFeaturePermission(user, 'ai')
  const restoredFolder = useRef(false)
  const initialNotesPrefs = useUserPrefsStore.getState().prefs.notes
  const [sidebarDefaultCollapsed, setSidebarDefaultCollapsed] = useState(() => (
    initialNotesPrefs?.sidebarDefaultCollapsed ??
    localStorage.getItem(SIDEBAR_DEFAULT_COLLAPSED_KEY) === 'true'
  ))
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    if (typeof initialNotesPrefs?.sidebarCollapsed === 'boolean') return initialNotesPrefs.sidebarCollapsed
    const saved = localStorage.getItem(SIDEBAR_COLLAPSED_KEY)
    if (saved != null) return saved === 'true'
    return (initialNotesPrefs?.sidebarDefaultCollapsed ??
      localStorage.getItem(SIDEBAR_DEFAULT_COLLAPSED_KEY) === 'true')
  })
  const [viewMode, setViewMode] = useState<NoteViewMode>(() => (
    initialNotesPrefs?.viewMode === 'title' || localStorage.getItem(NOTE_VIEW_MODE_KEY) === 'title'
      ? 'title'
      : 'normal'
  ))
  const [columns, setColumns] = useState<number>(() => {
    if (initialNotesPrefs?.columns && [1, 2, 3, 4].includes(initialNotesPrefs.columns)) {
      return initialNotesPrefs.columns
    }
    const saved = Number(localStorage.getItem(NOTE_COLUMNS_KEY))
    return [1, 2, 3, 4].includes(saved) ? saved : 3
  })
  const remoteNotesPrefs = useUserPrefsStore((s) => s.prefs.notes)

  useEffect(() => {
    if (!remoteNotesPrefs) return
    if (remoteNotesPrefs.viewMode === 'normal' || remoteNotesPrefs.viewMode === 'title') {
      setViewMode(remoteNotesPrefs.viewMode)
      localStorage.setItem(NOTE_VIEW_MODE_KEY, remoteNotesPrefs.viewMode)
    }
    if (remoteNotesPrefs.columns && [1, 2, 3, 4].includes(remoteNotesPrefs.columns)) {
      setColumns(remoteNotesPrefs.columns)
      localStorage.setItem(NOTE_COLUMNS_KEY, String(remoteNotesPrefs.columns))
    }
    if (typeof remoteNotesPrefs.sidebarDefaultCollapsed === 'boolean') {
      setSidebarDefaultCollapsed(remoteNotesPrefs.sidebarDefaultCollapsed)
      localStorage.setItem(SIDEBAR_DEFAULT_COLLAPSED_KEY, String(remoteNotesPrefs.sidebarDefaultCollapsed))
    }
    if (typeof remoteNotesPrefs.sidebarCollapsed === 'boolean') {
      setSidebarCollapsed(remoteNotesPrefs.sidebarCollapsed)
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(remoteNotesPrefs.sidebarCollapsed))
    }
  }, [remoteNotesPrefs])

  function updateViewMode(next: NoteViewMode) {
    setViewMode(next)
    localStorage.setItem(NOTE_VIEW_MODE_KEY, next)
    useUserPrefsStore.getState().patchPrefs('notes', { viewMode: next })
  }

  function updateColumns(next: number) {
    const valid = ([1, 2, 3, 4].includes(next) ? next : 3) as 1 | 2 | 3 | 4
    setColumns(valid)
    localStorage.setItem(NOTE_COLUMNS_KEY, String(valid))
    useUserPrefsStore.getState().patchPrefs('notes', { columns: valid })
  }

  function toggleSidebarCollapsed() {
    setSidebarCollapsed((prev) => {
      const next = !prev
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(next))
      useUserPrefsStore.getState().patchPrefs('notes', { sidebarCollapsed: next })
      return next
    })
  }

  function toggleSidebarDefaultCollapsed() {
    setSidebarDefaultCollapsed((prev) => {
      const next = !prev
      localStorage.setItem(SIDEBAR_DEFAULT_COLLAPSED_KEY, String(next))
      useUserPrefsStore.getState().patchPrefs('notes', { sidebarDefaultCollapsed: next })
      return next
    })
  }

  const showNoteActions = !location.pathname.endsWith('/tasks') && !location.pathname.endsWith('/trash')
  const folderId = location.pathname.match(/\/tools\/notes\/folder\/([^/]+)/)?.[1] ?? null
  const currentFolder = folders.find((folder) => folder.id === folderId)
  const currentFolderRole = currentFolder
    ? resolveAccessRole(
        currentFolder.userId,
        currentFolder.sharedWith,
        currentFolder.sharedPermissions,
        user?.uid,
        user?.email,
      )
    : 'none'
  const titleText = folderId
    ? currentFolder?.name || 'Folder Notes'
    : location.pathname.endsWith('/favorites')
      ? 'Favorites'
      : search
        ? `Results for "${search}"`
        : 'All Notes'
  const notesCount = location.pathname.endsWith('/favorites')
    ? allNotes.filter((note) => note.isFavorite && !isHiddenBuildOnlyNote(note)).length
    : folderId
      ? allVisibleNotes.filter((note) => note.folderId === folderId).length
      : allVisibleNotes.length
  const countLabel = location.pathname.endsWith('/favorites') ? `${notesCount} starred` : `${notesCount} notes`

  const sortOptions = [
    { value: 'custom', label: 'Custom order' },
    { value: 'updatedAt', label: 'Last modified' },
    { value: 'createdAt', label: 'Date created' },
    { value: 'title', label: 'Title' },
  ]
  const currentSortLabel = sortOptions.find((o) => o.value === sortBy)?.label || 'Last modified'

  useEffect(() => {
    if (user?.uid) {
      subscribeNotes(user.uid, user.email)
      subscribeFolders(user.uid, user.email)
      subscribeTasks(user.uid)
    }
    return () => {
      unsubscribeNotes()
      unsubscribeFolders()
      unsubscribeTasks()
    }
  }, [user?.uid, user?.email, subscribeNotes, unsubscribeNotes, subscribeFolders, unsubscribeFolders, subscribeTasks, unsubscribeTasks])

  useEffect(() => {
    if (!user || foldersLoading || restoredFolder.current) return
    restoredFolder.current = true
    if (location.pathname !== '/tools/notes') return
    const savedFolderId =
      useUserPrefsStore.getState().prefs.notes?.lastFolderId ||
      localStorage.getItem(`${LAST_FOLDER_KEY}:${user.uid}`)
    if (savedFolderId && folders.some((folder) => folder.id === savedFolderId)) {
      navigate(`/tools/notes/folder/${savedFolderId}`, { replace: true })
    }
  }, [folders, foldersLoading, location.pathname, navigate, user])

  const lastTrackedFolderRef = useRef<string | null>(null)
  useEffect(() => {
    if (!user || !folderId) return
    if (lastTrackedFolderRef.current === folderId) return
    const prev = lastTrackedFolderRef.current
    lastTrackedFolderRef.current = folderId
    localStorage.setItem(`${LAST_FOLDER_KEY}:${user.uid}`, folderId)
    if (prev !== null) {
      useUserPrefsStore.getState().patchPrefs('notes', { lastFolderId: folderId })
    }
  }, [folderId, user])

  async function handleAiSearch() {
    if (!canUseAi || aiSearching) return
    const q = search.trim()
    if (!q) {
      toast.error('Nhập từ khóa hoặc câu hỏi vào ô tìm kiếm trước')
      return
    }
    setAiSearching(true)
    try {
      const res = await aiSearchWorkspace(q, { scope: 'notes', folderId })
      setAiSearchResult(res)
    } catch (err) {
      toast.error((err as Error).message || 'Tìm kiếm AI thất bại')
    } finally {
      setAiSearching(false)
    }
  }

  async function handleNew() {
    if (!user) return
    try {
      if (currentFolder && currentFolderRole === 'view') {
        const id = await createNote(user.uid, { folderId: null })
        setEditingNoteId(id)
        toast('Thư mục này chỉ có quyền xem — đã tạo ghi chú cá nhân ở All Notes.')
        return
      }
      const inherited = currentFolder
        ? buildInheritedFolderShare(
            currentFolder.ownerEmail,
            currentFolder.sharedWith,
            currentFolder.sharedPermissions,
            user.email,
          )
        : { sharedWith: [], sharedPermissions: {} }
      const id = await createNote(user.uid, {
        folderId,
        sharedWith: inherited.sharedWith,
        sharedPermissions: inherited.sharedPermissions,
      })
      setEditingNoteId(id)
      toast.success('New note created!')
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden">
      <NotesSidebar
        collapsed={sidebarCollapsed}
        onToggleCollapsed={toggleSidebarCollapsed}
        mobileOpen={mobileSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
      />
      <section className="flex min-w-0 flex-1 flex-col overflow-y-auto lg:overflow-hidden">
        <div className="relative z-20 border-b border-hairline/80 bg-canvas/85 px-3 sm:px-4 py-3 backdrop-blur-xl dark:border-gray-800/80 dark:bg-dark/85">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="Open folders menu"
              className="lg:hidden rounded-lg border border-hairline bg-canvas p-2 text-ink-body transition hover:border-primary hover:text-primary dark:border-gray-800 dark:bg-dark-elevated dark:text-gray-200"
            >
              <Menu size={18} />
            </button>
            {showNoteActions && (
              <div className="min-w-[110px] pr-2">
                <div className="flex items-center gap-2">
                  <h1 className="font-serif text-xl font-medium leading-tight text-ink dark:text-gray-100">{titleText}</h1>
                  {currentFolder && currentFolder.userId !== user?.uid && (
                    <span
                      className={cn(
                        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold',
                        currentFolderRole === 'edit'
                          ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                          : 'bg-primary/10 text-primary',
                      )}
                    >
                      {currentFolderRole === 'edit' ? <Edit3 size={10} /> : <Eye size={10} />}
                      {currentFolderRole === 'edit' ? 'Có thể sửa' : 'Chỉ xem'}
                    </span>
                  )}
                </div>
                <p className="text-xs text-ink-muted">{countLabel}</p>
              </div>
            )}
            <div className="relative flex min-w-[190px] flex-1 max-w-xl items-center gap-1.5">
              <div className="relative flex-1">
                <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && e.ctrlKey && canUseAi) {
                      e.preventDefault()
                      void handleAiSearch()
                    }
                  }}
                  placeholder="Search notes... (Ctrl+Enter: Tìm AI)"
                  className="w-full rounded-md border border-hairline bg-canvas-soft py-1.5 pl-9 pr-3 text-sm outline-none focus:border-primary focus:ring-1 focus:ring-primary/20 dark:border-gray-800 dark:bg-dark-elevated dark:text-gray-200 dark:focus:border-primary"
                />
              </div>
              {canUseAi && (
                <button
                  type="button"
                  disabled={aiSearching}
                  onClick={() => void handleAiSearch()}
                  title="Tìm kiếm ngữ nghĩa & tóm tắt bằng AI miễn phí"
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-primary/40 bg-primary/10 px-2.5 py-1.5 text-xs font-semibold text-primary transition hover:bg-primary/20 disabled:opacity-50"
                >
                  {aiSearching ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Sparkles size={14} />
                  )}
                  <span className="hidden sm:inline">Tìm AI</span>
                </button>
              )}
            </div>

            {showNoteActions && (
              <>
                <DropdownMenu modal={false} open={sortOpen} onOpenChange={setSortOpen}>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      className="flex min-w-[135px] items-center justify-between gap-1.5 rounded-md border border-hairline bg-canvas px-3 py-1.5 text-left text-sm text-ink-body outline-none transition hover:bg-canvas-soft dark:border-gray-800 dark:bg-dark-elevated dark:text-gray-300 dark:hover:bg-dark"
                    >
                      <span>{currentSortLabel}</span>
                      <ChevronDown size={14} className="shrink-0 text-ink-muted" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-[160px] p-1">
                    {sortOptions.map((o) => (
                      <DropdownMenuItem
                        key={o.value}
                        onSelect={() => {
                          const nextSort = o.value as 'custom' | 'updatedAt' | 'createdAt' | 'title'
                          setSortBy(nextSort)
                          useUserPrefsStore.getState().patchPrefs('notes', { sortBy: nextSort })
                        }}
                        className={cn(
                          'px-2.5 py-1.5 text-xs',
                          sortBy === o.value &&
                            'bg-primary text-white data-[highlighted]:bg-primary data-[highlighted]:text-white',
                        )}
                      >
                        {o.label}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>

                <Popover modal={false} open={settingsOpen} onOpenChange={setSettingsOpen}>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      className="flex items-center gap-2 rounded-md border border-hairline bg-canvas px-3 py-2 text-sm font-medium text-ink-body transition hover:bg-canvas-soft dark:border-gray-800 dark:bg-dark-elevated dark:text-gray-300 dark:hover:bg-dark"
                      aria-label="Note view settings"
                    >
                      <SlidersHorizontal size={15} />
                      View
                    </button>
                  </PopoverTrigger>
                  <PopoverContent align="end" className="w-56 p-3">
                    <div className="mb-3">
                      <p className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-ink-muted">Display</p>
                      <div className="flex rounded-md border border-hairline bg-canvas-soft p-0.5 dark:border-gray-800 dark:bg-dark">
                        {[
                          ['normal', 'Full'],
                          ['title', 'Title'],
                        ].map(([value, label]) => (
                          <button
                            key={value}
                            type="button"
                            onClick={() => updateViewMode(value as NoteViewMode)}
                            className={cn(
                              'flex-1 rounded px-2 py-1.5 text-sm font-medium transition',
                              viewMode === value
                                ? 'bg-primary text-white'
                                : 'text-ink-body hover:bg-canvas dark:text-gray-300 dark:hover:bg-dark-elevated',
                            )}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <p className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-ink-muted">Notes per row</p>
                      <div className="grid grid-cols-4 gap-1">
                        {[1, 2, 3, 4].map((value) => (
                          <button
                            key={value}
                            type="button"
                            onClick={() => updateColumns(value)}
                            className={cn(
                              'rounded-md border border-hairline px-2 py-1.5 text-sm font-semibold transition dark:border-gray-800',
                              columns === value
                                ? 'bg-primary text-white'
                                : 'bg-canvas-soft text-ink-body hover:bg-canvas dark:bg-dark dark:text-gray-300 dark:hover:bg-dark-elevated',
                            )}
                          >
                            {value}
                          </button>
                        ))}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={toggleSidebarDefaultCollapsed}
                      className="mt-3 flex w-full items-center justify-between rounded-md border border-hairline bg-canvas-soft px-3 py-2 text-sm font-medium text-ink-body transition hover:bg-canvas dark:border-gray-800 dark:bg-dark dark:text-gray-300 dark:hover:bg-dark-elevated"
                    >
                      <span>Start collapsed</span>
                      <span className={cn(
                        'rounded px-2 py-0.5 text-xs font-semibold',
                        sidebarDefaultCollapsed ? 'bg-primary text-white' : 'bg-canvas text-ink-muted dark:bg-dark-elevated',
                      )}>
                        {sidebarDefaultCollapsed ? 'On' : 'Off'}
                      </span>
                    </button>
                  </PopoverContent>
                </Popover>

                <button
                  onClick={handleNew}
                  className="flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-primary-hover active:scale-95"
                >
                  <Plus size={16} /> New
                </button>
              </>
            )}
          </div>
        </div>
        {aiSearchResult && (
          <div className="border-b border-hairline/80 bg-primary/5 px-4 py-3 dark:border-gray-800 dark:bg-dark-elevated/90 animate-slide-down">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-primary">
                  <Sparkles size={14} />
                  <span>Kết quả Tìm AI ({aiSearchResult.model})</span>
                </div>
                <p className="text-sm leading-relaxed text-ink dark:text-gray-100">
                  {aiSearchResult.answer}
                </p>
                {aiSearchResult.matches.length > 0 && (
                  <div className="grid gap-2 pt-1 sm:grid-cols-2 xl:grid-cols-3">
                    {aiSearchResult.matches.map((match) => (
                      <button
                        key={match.id}
                        type="button"
                        onClick={() => setEditingNoteId(match.id)}
                        className="flex flex-col gap-1 rounded-xl border border-hairline bg-canvas/90 p-2.5 text-left transition hover:border-primary/60 dark:border-gray-700 dark:bg-dark/80"
                      >
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-ink dark:text-gray-100">
                          <NotebookPen size={13} className="shrink-0 text-primary" />
                          <span className="truncate">{match.title}</span>
                        </div>
                        {match.reason && (
                          <span className="text-[11px] font-medium text-accent-teal">
                            {match.reason}
                          </span>
                        )}
                        {match.snippet && (
                          <span className="line-clamp-2 text-[11px] text-ink-muted">
                            {match.snippet}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <button
                type="button"
                aria-label="Đóng kết quả Tìm AI"
                onClick={() => setAiSearchResult(null)}
                className="rounded-lg p-1 text-ink-muted hover:bg-canvas-card hover:text-ink dark:hover:bg-dark"
              >
                <X size={16} />
              </button>
            </div>
          </div>
        )}
        <Outlet context={{ viewMode, columns }} />
      </section>
      {editingNoteId && (
        <Suspense fallback={<EditorModalFallback />}>
          <EditorModal />
        </Suspense>
      )}
      <ContextMenu />
      <Suspense fallback={null}>
        <NotesQuickChat />
      </Suspense>
    </div>
  )
}
