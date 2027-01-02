import { useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { formatBytes } from '@/shared/utils/format'
import { hasFeaturePermission } from '@/shared/utils/permissions'
import {
  uploadStorageFile
} from './storageService'
import type {
  StorageCompressionConfig,
  StorageDriveViewMode,
  StorageFile, StorageQuota,
  StorageUploadItem
} from './types'
import type { AppUser } from '@/shared/types/user'
import type { MachineIdentity } from '@/tools/storage/windowsDirectory'

interface Options {
  canUpload: boolean
  quota: StorageQuota
  user: AppUser | null
  compressionConfig: StorageCompressionConfig
  activeView: StorageDriveViewMode
  selectedFolderId: string | null
  sessionAutoCompress: boolean
  storageScope: "all" | "manual" | "sync"
  selectedMachineId: string | null
  machineIdentity: MachineIdentity
  setActiveFiles: React.Dispatch<React.SetStateAction<StorageFile[]>>
  setQuota: React.Dispatch<React.SetStateAction<StorageQuota>>
}

export function useStorageUpload({
  canUpload, quota, user, compressionConfig, activeView, selectedFolderId,
  sessionAutoCompress, storageScope, selectedMachineId, machineIdentity, setActiveFiles,
  setQuota,
}: Options) {
  const [uploadQueue, setUploadQueue] = useState<StorageUploadItem[]>([])
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  async function handleUploadFiles(selected: FileList | File[]) {
    const fileArray = Array.from(selected)
    if (fileArray.length === 0) return

    if (!canUpload) {
      toast.error('Tài khoản hiện ở chế độ chỉ xem & tải (Chưa cấp quyền Upload).')
      return
    }

    if (quota.quotaStatus === 'blocked' || quota.usedPercent >= 95) {
      toast.error('Kho đã đạt >= 95% giới hạn Free Tier Cloudflare. Thao tác upload bị chặn.')
      return
    }

    const canTelegram =
      hasFeaturePermission(user, 'telegramStorage') && quota.telegramConfigured !== false
    const telegramThreshold =
      quota.telegramThresholdBytes ?? (compressionConfig.telegramThresholdMb ?? 5) * 1024 * 1024

    const targetFolderId = activeView === 'all' ? selectedFolderId : null
    const effectiveCompression: StorageCompressionConfig = {
      ...compressionConfig,
      autoCompress: sessionAutoCompress,
    }

    for (const file of fileArray) {
      const itemId = crypto.randomUUID()
      if (file.size <= 0) {
        setUploadQueue((prev) => [
          {
            id: itemId,
            fileName: file.name,
            sizeBytes: file.size,
            progress: 0,
            status: 'error',
            error: 'Tệp rỗng (0 bytes).',
          },
          ...prev,
        ])
        continue
      }
      if (file.size > telegramThreshold && !canTelegram) {
        const msg =
          quota.telegramConfigured === false
            ? `Tệp > ${formatBytes(telegramThreshold)} cần cấu hình TELEGRAM_BOT_TOKEN trên Worker.`
            : 'Bạn chưa được cấp quyền Telegram Fallback cho tệp lớn.'
        setUploadQueue((prev) => [
          {
            id: itemId,
            fileName: file.name,
            sizeBytes: file.size,
            progress: 0,
            status: 'error',
            error: msg,
          },
          ...prev,
        ])
        continue
      }
      if (file.size <= telegramThreshold && quota.maxFileBytes > 0 && file.size > quota.maxFileBytes) {
        setUploadQueue((prev) => [
          {
            id: itemId,
            fileName: file.name,
            sizeBytes: file.size,
            progress: 0,
            status: 'error',
            error: `Vượt giới hạn ${formatBytes(quota.maxFileBytes)}/file.`,
          },
          ...prev,
        ])
        continue
      }

      setUploadQueue((prev) => [
        {
          id: itemId,
          fileName: file.name,
          sizeBytes: file.size,
          progress: 0,
          status: sessionAutoCompress && /\.(jpe?g|png|webp)$/i.test(file.name)
            ? 'compressing'
            : 'uploading',
        },
        ...prev,
      ])

      try {
        const isSyncScope = storageScope === 'sync'
        const res = await uploadStorageFile(
          file,
          targetFolderId,
          (percent) => {
            setUploadQueue((prev) =>
              prev.map((q) =>
                q.id === itemId ? { ...q, status: 'uploading', progress: percent } : q,
              ),
            )
          },
          {
            compression: effectiveCompression,
            telegramThresholdBytes: telegramThreshold,
            uploadScope: isSyncScope ? 'sync' : 'manual',
            machineId: isSyncScope ? (selectedMachineId || machineIdentity.machineId) : undefined,
            machineName: isSyncScope ? machineIdentity.machineName : undefined,
          },
        )
        setActiveFiles((prev) => [
          { ...res.file, isDeleted: false },
          ...prev.filter((f) => f.id !== res.file.id),
        ])
        setQuota(res.quota)
        setUploadQueue((prev) =>
          prev.map((q) =>
            q.id === itemId
              ? {
                  ...q,
                  progress: 100,
                  status: 'done',
                  compressedFromBytes: res.file.compressedFromBytes ?? undefined,
                }
              : q,
          ),
        )
      } catch (err) {
        const msg = (err as Error).message || 'Upload thất bại.'
        setUploadQueue((prev) =>
          prev.map((q) =>
            q.id === itemId ? { ...q, status: 'error', error: msg } : q,
          ),
        )
        toast.error(`${file.name}: ${msg}`)
      }
    }
  }

  return { fileInputRef, handleUploadFiles, uploadQueue, setUploadQueue }
}
