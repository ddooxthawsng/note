import { useEffect, useMemo, useRef, useState } from 'react'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import type {
  StorageFile,
  StorageFolder,
  StorageMachineSummary
} from './types'
import {
  getOrCreateMachineIdentity
} from './windowsSyncService'
import type { AppUser } from '@/shared/types/user'

interface Options {
  user: AppUser | null
  folders: StorageFolder[]
  activeFiles: StorageFile[]
  trashFiles: StorageFile[]
  searchQuery: string
}

export function useStorageScope({ user, folders, activeFiles, trashFiles, searchQuery }: Options) {
  const savedScope = useUserPrefsStore((s) => s.prefs.storage?.storageScope)
  const prefsHydratedUid = useUserPrefsStore((s) => s.hydratedUid)
  const storagePrefsHydratedRef = useRef<string | null>(null)
  const userMutatedScopeRef = useRef(false)
  const [storageScope, setStorageScope] = useState<'all' | 'manual' | 'sync'>(() =>
    savedScope === 'manual' || savedScope === 'sync' ? savedScope : 'all',
  )
  useEffect(() => {
    if (!user?.uid || prefsHydratedUid !== user.uid) return
    if (storagePrefsHydratedRef.current === user.uid) return
    storagePrefsHydratedRef.current = user.uid
    if (userMutatedScopeRef.current) return
    if (savedScope === 'all' || savedScope === 'manual' || savedScope === 'sync') {
      setStorageScope(savedScope)
    }
  }, [prefsHydratedUid, savedScope, user?.uid])
  const [selectedMachineId, setSelectedMachineId] = useState<string | null>(null)
  const [machines, setMachines] = useState<StorageMachineSummary[]>([])
  const [machineIdentity, setMachineIdentity] = useState(() => getOrCreateMachineIdentity())

  const scopedFolders = useMemo(() => {
    if (storageScope === 'manual') {
      return folders.filter((f) => (f.scope ?? 'manual') !== 'sync')
    }
    if (storageScope === 'sync') {
      return folders.filter(
        (f) =>
          (f.scope ?? 'manual') === 'sync' &&
          (!selectedMachineId || f.machineId === selectedMachineId),
      )
    }
    return folders
  }, [folders, storageScope, selectedMachineId])

  const scopedActiveFiles = useMemo(() => {
    if (storageScope === 'manual') {
      return activeFiles.filter((f) => (f.uploadScope ?? 'manual') !== 'sync')
    }
    if (storageScope === 'sync') {
      return activeFiles.filter(
        (f) =>
          (f.uploadScope ?? 'manual') === 'sync' &&
          (!selectedMachineId || f.machineId === selectedMachineId),
      )
    }
    return activeFiles
  }, [activeFiles, storageScope, selectedMachineId])

  const scopedTrashFiles = useMemo(() => {
    if (storageScope === 'manual') {
      return trashFiles.filter((f) => (f.uploadScope ?? 'manual') !== 'sync')
    }
    if (storageScope === 'sync') {
      return trashFiles.filter(
        (f) =>
          (f.uploadScope ?? 'manual') === 'sync' &&
          (!selectedMachineId || f.machineId === selectedMachineId),
      )
    }
    return trashFiles
  }, [trashFiles, storageScope, selectedMachineId])

  const allCombinedFiles = useMemo(
    () => [...scopedActiveFiles, ...scopedTrashFiles],
    [scopedActiveFiles, scopedTrashFiles],
  )

  const fileCountByFolder = useMemo(() => {
    const map = new Map<string, number>()
    for (const file of scopedActiveFiles) {
      if (file.folderId) {
        map.set(file.folderId, (map.get(file.folderId) ?? 0) + 1)
      }
    }
    return map
  }, [scopedActiveFiles])

  const viewCounts = useMemo(
    () => ({
      all: scopedActiveFiles.length,
      recent: Math.min(50, scopedActiveFiles.length),
      starred: scopedActiveFiles.filter((f) => Boolean(f.isStarred)).length,
      trash: scopedTrashFiles.length,
    }),
    [scopedActiveFiles, scopedTrashFiles],
  )

  const tagCounts = useMemo(() => {
    const map = new Map<string, { tag: string; count: number }>()
    for (const file of scopedActiveFiles) {
      for (const raw of file.tags ?? []) {
        const clean = raw.trim()
        if (!clean) continue
        const key = clean.toLowerCase()
        const existing = map.get(key)
        if (existing) existing.count += 1
        else map.set(key, { tag: clean, count: 1 })
      }
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'vi'))
  }, [scopedActiveFiles])

  const activeTag = useMemo(() => {
    const m = searchQuery.match(/(?:^|\s)tag:([^\s]+)/i)
    return m ? m[1] : null
  }, [searchQuery])

  return {
    prefsHydratedUid, setMachines, allCombinedFiles, storageScope, selectedMachineId,
    machineIdentity, scopedFolders, scopedActiveFiles, userMutatedScopeRef, setStorageScope,
    setSelectedMachineId, setMachineIdentity, viewCounts, machines, fileCountByFolder,
    tagCounts, activeTag,
  }
}
