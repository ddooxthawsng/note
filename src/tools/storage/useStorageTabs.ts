import { useEffect, useMemo, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import { workspaceTabPinKey } from './components/DriveTabBar'
import type {
  StorageDriveViewMode,
  StorageFile,
  StorageFolder, StorageWorkspaceTab
} from './types'
import type { AppUser } from '@/shared/types/user'

interface Options {
  user: AppUser | null
  prefsHydratedUid: string | null
  setActiveView: React.Dispatch<React.SetStateAction<StorageDriveViewMode>>
  setSelectedFolderId: React.Dispatch<React.SetStateAction<string | null>>
  activeView: StorageDriveViewMode
  selectedFolderId: string | null
  folders: StorageFolder[]
  searchQuery: string
  activeFiles: StorageFile[]
  setSearchQuery: React.Dispatch<React.SetStateAction<string>>
}

export function useStorageTabs({
  user, prefsHydratedUid, setActiveView, setSelectedFolderId, activeView, selectedFolderId,
  folders, searchQuery, activeFiles, setSearchQuery,
}: Options) {
  // Arke Workspace Tabs, Dual-Pane, Shelf, Split Preview & Modals
  const [tabs, setTabs] = useState<StorageWorkspaceTab[]>([
    { id: 'tab-main', label: 'Kho của tôi', view: 'all', folderId: null, searchQuery: '' },
  ])
  const [activeTabId, setActiveTabId] = useState<string>('tab-main')
  const savedPinnedTabs = useUserPrefsStore((s) => s.prefs.storage?.pinnedTabs)
  const savedSplitPreviewOpen = useUserPrefsStore((s) => s.prefs.storage?.splitPreviewOpen)
  const pinnedTabsHydratedRef = useRef<string | null>(null)
  const [dualPaneOpen, setDualPaneOpen] = useState(false)
  const [activePaneId, setActivePaneId] = useState<'primary' | 'secondary'>('primary')
  const [secondaryPane, setSecondaryPane] = useState<{
    view: StorageDriveViewMode
    folderId: string | null
    searchQuery: string
  }>({ view: 'all', folderId: null, searchQuery: '' })
  const [shelfFileIds, setShelfFileIds] = useState<string[]>([])
  const [splitPreviewOpen, setSplitPreviewOpen] = useState<boolean>(
    () => Boolean(savedSplitPreviewOpen),
  )

  useEffect(() => {
    if (!user?.uid || prefsHydratedUid !== user.uid) return
    if (pinnedTabsHydratedRef.current === user.uid) return
    pinnedTabsHydratedRef.current = user.uid
    if (typeof savedSplitPreviewOpen === 'boolean') {
      setSplitPreviewOpen(savedSplitPreviewOpen)
    }
    if (Array.isArray(savedPinnedTabs) && savedPinnedTabs.length > 0) {
      const hydrated: StorageWorkspaceTab[] = savedPinnedTabs.slice(0, 8).map((pt, idx) => ({
        id: `pin-${idx}-${pt.view}-${pt.folderId ?? 'root'}`,
        label: pt.label || 'Kho của tôi',
        view:
          pt.view === 'recent' || pt.view === 'starred' || pt.view === 'trash'
            ? pt.view
            : 'all',
        folderId: pt.folderId ?? null,
        searchQuery: '',
      }))
      setTabs(hydrated)
      setActiveTabId(hydrated[0].id)
      setActiveView(hydrated[0].view)
      setSelectedFolderId(hydrated[0].folderId)
    }
  }, [prefsHydratedUid, savedPinnedTabs, savedSplitPreviewOpen, user?.uid])

  // Sync active tab metadata when view/folder/search changes
  useEffect(() => {
    setTabs((prev) =>
      prev.map((tab) => {
        if (tab.id !== activeTabId) return tab
        let label = 'Kho của tôi'
        if (activeView === 'recent') label = 'Gần đây'
        else if (activeView === 'starred') label = 'Gắn sao'
        else if (activeView === 'trash') label = 'Thùng rác'
        else if (selectedFolderId) {
          label = folders.find((f) => f.id === selectedFolderId)?.name ?? 'Thư mục'
        }
        if (
          tab.view === activeView &&
          tab.folderId === selectedFolderId &&
          tab.searchQuery === searchQuery &&
          tab.label === label
        ) {
          return tab
        }
        return { ...tab, view: activeView, folderId: selectedFolderId, searchQuery, label }
      }),
    )
  }, [activeTabId, activeView, selectedFolderId, searchQuery, folders])

  const pinnedKeys = useMemo(() => {
    const set = new Set<string>()
    for (const pt of savedPinnedTabs ?? []) {
      set.add(`${pt.view}:${pt.folderId ?? 'root'}`)
    }
    return set
  }, [savedPinnedTabs])

  const shelfFiles = useMemo(() => {
    if (shelfFileIds.length === 0) return []
    const byId = new Map(activeFiles.map((f) => [f.id, f]))
    return shelfFileIds
      .map((id) => byId.get(id))
      .filter((f): f is StorageFile => Boolean(f))
  }, [shelfFileIds, activeFiles])

  function handleSelectTab(tabId: string) {
    const target = tabs.find((t) => t.id === tabId)
    if (!target) return
    setActiveTabId(target.id)
    setActiveView(target.view)
    setSelectedFolderId(target.folderId)
    setSearchQuery(target.searchQuery)
  }

  function handleAddTab(folder?: StorageFolder) {
    const id = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    const nextTab: StorageWorkspaceTab = {
      id,
      label: folder ? folder.name : 'Kho của tôi',
      view: 'all',
      folderId: folder ? folder.id : null,
      searchQuery: '',
    }
    setTabs((prev) => [...prev.slice(-7), nextTab])
    setActiveTabId(id)
    setActiveView('all')
    setSelectedFolderId(nextTab.folderId)
    setSearchQuery('')
  }

  function handleCloseTab(tabId: string) {
    setTabs((prev) => {
      if (prev.length <= 1) return prev
      const idx = prev.findIndex((t) => t.id === tabId)
      const next = prev.filter((t) => t.id !== tabId)
      if (activeTabId === tabId) {
        const fallback = next[Math.max(0, idx - 1)] ?? next[0]
        setActiveTabId(fallback.id)
        setActiveView(fallback.view)
        setSelectedFolderId(fallback.folderId)
        setSearchQuery(fallback.searchQuery)
      }
      return next
    })
  }

  function handleTogglePinTab(tab: StorageWorkspaceTab) {
    const key = workspaceTabPinKey(tab)
    const current = Array.isArray(savedPinnedTabs) ? savedPinnedTabs : []
    const exists = current.some((pt) => `${pt.view}:${pt.folderId ?? 'root'}` === key)
    const next = exists
      ? current.filter((pt) => `${pt.view}:${pt.folderId ?? 'root'}` !== key)
      : [...current, { view: tab.view, folderId: tab.folderId, label: tab.label }].slice(0, 8)
    useUserPrefsStore.getState().patchPrefs('storage', { pinnedTabs: next })
    toast.success(exists ? `Đã bỏ ghim "${tab.label}"` : `Đã ghim tab "${tab.label}"`)
  }

  function handleToggleSplitPreview() {
    setSplitPreviewOpen((prev) => {
      const next = !prev
      useUserPrefsStore.getState().patchPrefs('storage', { splitPreviewOpen: next })
      return next
    })
  }

  function handleAddFilesToShelf(ids: string[]) {
    if (ids.length === 0) return
    setShelfFileIds((prev) => {
      const set = new Set(prev)
      let added = 0
      for (const id of ids) {
        if (!set.has(id)) {
          set.add(id)
          added += 1
        }
      }
      if (added > 0) toast.success(`Đã thêm ${added} tệp vào Khay`)
      return Array.from(set)
    })
  }

  return {
    handleAddTab, tabs, activeTabId, pinnedKeys, dualPaneOpen, splitPreviewOpen,
    handleSelectTab, handleCloseTab, handleTogglePinTab, setDualPaneOpen,
    handleToggleSplitPreview, shelfFiles, setShelfFileIds, setActivePaneId, activePaneId,
    handleAddFilesToShelf, secondaryPane, setSecondaryPane,
  }
}
