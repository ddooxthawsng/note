import { useCallback, useState } from 'react'
import toast from 'react-hot-toast'
import { invalidateApiCachePrefix } from '@/shared/lib/apiClient'
import { hasFeaturePermission } from '@/shared/utils/permissions'
import { getStorageOverview } from './storageService'
import type {
  StorageFile,
  StorageFolder,
  StorageMachineSummary,
  StorageQuota, WinSyncDirection,
  WinSyncTargetConfig
} from './types'
import {
  appendWindowsSyncHistory,
  getOrCreateMachineIdentity,
  getWindowsSyncIgnorePatterns,
  getWindowsSyncTargetConfig,
  syncWithWindowsDirectory,
  type WinDirectoryHandle,
  type WinSyncProgress,
} from './windowsSyncService'
import type { AppUser } from '@/shared/types/user'
import type { MachineIdentity } from '@/tools/storage/windowsDirectory'

interface Options {
  user: AppUser | null
  setMachineIdentity: React.Dispatch<React.SetStateAction<MachineIdentity>>
  setActiveFiles: React.Dispatch<React.SetStateAction<StorageFile[]>>
  setTrashFiles: React.Dispatch<React.SetStateAction<StorageFile[]>>
  setFolders: React.Dispatch<React.SetStateAction<StorageFolder[]>>
  setMachines: React.Dispatch<React.SetStateAction<StorageMachineSummary[]>>
  setQuota: React.Dispatch<React.SetStateAction<StorageQuota>>
  loadStorageData: (silent?: boolean) => Promise<void>
}

export function useWindowsSync({
  user, setMachineIdentity, setActiveFiles, setTrashFiles, setFolders, setMachines,
  setQuota, loadStorageData,
}: Options) {
  // Windows Sync runner state
  const [syncingWin, setSyncingWin] = useState(false)
  const [winProgress, setWinProgress] = useState<WinSyncProgress | null>(null)
  const [syncHistoryRefreshNonce, setSyncHistoryRefreshNonce] = useState(0)

  const runWindowsSync = useCallback(
    async (
      handle: WinDirectoryHandle,
      direction: WinSyncDirection,
      quiet = false,
      targetOverride?: WinSyncTargetConfig,
    ) => {
      if (syncingWin) return
      if (!user?.uid) {
        toast.error('Vui lòng đăng nhập để đồng bộ Windows.')
        return
      }
      setSyncingWin(true)
      setWinProgress(null)
      try {
        const curMachine = getOrCreateMachineIdentity()
        setMachineIdentity(curMachine)
        const target = targetOverride ?? getWindowsSyncTargetConfig(user.uid)
        const isUnified = target.mode === 'unified'

        invalidateApiCachePrefix('/api/storage/overview')
        const overview = await getStorageOverview()
        setActiveFiles(overview.files.map((f) => ({ ...f, isDeleted: false })))
        setTrashFiles(overview.trashFiles.map((f) => ({ ...f, isDeleted: true })))
        setFolders(overview.folders)
        setMachines(overview.machines)
        setQuota(overview.quota)

        if (overview.quota.quotaStatus === 'blocked' || overview.quota.usedPercent >= 95) {
          throw new Error('Kho đạt >= 95% giới hạn Free Tier Cloudflare. Đồng bộ đẩy lên bị chặn.')
        }

        const effectiveCanUpload =
          overview.quota.canUpload && hasFeaturePermission(user, 'storageUpload')
        const effectiveCanWinSync =
          overview.quota.canWindowsSync !== false &&
          hasFeaturePermission(user, 'windowsSync')

        const syncFolders = isUnified
          ? overview.folders
          : overview.folders.filter(
              (f) => (f.scope ?? 'manual') === 'sync' && f.machineId === curMachine.machineId,
            )
        const syncFiles = isUnified
          ? overview.files
          : overview.files.filter(
              (f) => (f.uploadScope ?? 'manual') === 'sync' && f.machineId === curMachine.machineId,
            )

        const ignorePatterns = getWindowsSyncIgnorePatterns(user.uid)
        const summary = await syncWithWindowsDirectory({
          handle,
          direction,
          folders: syncFolders,
          files: syncFiles,
          canWindowsSync: effectiveCanWinSync,
          canUpload: effectiveCanUpload,
          syncMode: target.mode,
          cloudFolderId: target.cloudFolderId,
          machineId: curMachine.machineId,
          machineName: curMachine.machineName,
          telegramThresholdBytes: overview.quota.telegramThresholdBytes,
          maxFileBytes: overview.quota.maxFileBytes,
          ignorePatterns,
          onProgress: (p) => setWinProgress(p),
        })

        appendWindowsSyncHistory(user.uid, {
          id: crypto.randomUUID(),
          userId: user.uid,
          userEmail: user.email ?? user.uid,
          direction,
          folderName: handle.name,
          downloaded: summary.downloaded,
          uploaded: summary.uploaded,
          foldersCreated: summary.foldersCreated,
          skipped: summary.skipped,
          errors: summary.errors,
          syncedAt: summary.syncedAt,
        })
        setSyncHistoryRefreshNonce((n) => n + 1)

        if (summary.uploaded > 0 || summary.foldersCreated > 0) {
          await loadStorageData(true)
        }

        if (!quiet) {
          if (summary.errors.length > 0) {
            toast.error(
              `Đồng bộ xong với ${summary.errors.length} lưu ý. Tải về: ${summary.downloaded} · Đẩy lên: ${summary.uploaded}`,
            )
          } else {
            toast.success(
              `Đồng bộ thành công! Kéo về: ${summary.downloaded} · Đẩy lên: ${summary.uploaded} · Thư mục mới: ${summary.foldersCreated}`,
            )
          }
        }
      } catch (err) {
        if (!quiet) {
          toast.error((err as Error).message || 'Đồng bộ Windows thất bại.')
        }
      } finally {
        setSyncingWin(false)
        setWinProgress(null)
      }
    },
    [syncingWin, user, loadStorageData],
  )

  return { runWindowsSync, syncingWin, winProgress, syncHistoryRefreshNonce }
}
