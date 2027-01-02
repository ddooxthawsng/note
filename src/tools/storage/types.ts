export type StorageDriveViewMode = 'all' | 'recent' | 'starred' | 'trash'
export type StorageViewLayout = 'grid' | 'compact' | 'list' | 'columns' | 'photos'

export type StorageSortField = 'name' | 'updatedAt' | 'sizeBytes'
export type StorageSortDir = 'asc' | 'desc'

export interface StorageCompressionConfig {
  autoCompress: boolean
  quality: number
  maxDimension: number
  format: 'auto' | 'jpeg' | 'png' | 'webp'
  telegramThresholdMb?: number
}

export type BatchStorageAction =
  | 'move'
  | 'star'
  | 'unstar'
  | 'trash'
  | 'restore'
  | 'delete'
  | 'batch_rename'
  | 'set_tags'
  | 'add_tag'
  | 'remove_tag'

export interface ImageCompressApiResult {
  mimeType: string
  originalBytes: number
  compressedBytes: number
  savedBytes: number
  savedPercent: number
  width: number
  height: number
  compressed: boolean
  dataBase64?: string
}

export interface StorageQuota {
  backend: 'r2' | 'd1'
  usedBytes: number
  limitBytes: number
  remainingBytes: number
  usedPercent: number
  warnPercent?: number
  blockPercent?: number
  quotaStatus?: 'ok' | 'warn' | 'blocked'
  fileCount: number
  maxFileBytes: number
  telegramThresholdBytes?: number
  telegramConfigured?: boolean
  canUpload: boolean
  userUsedBytes?: number
  userFileCount?: number
  canWindowsSync?: boolean
}

export interface StorageMachineSummary {
  machineId: string
  machineName: string
  fileCount: number
  totalBytes: number
  lastUpdatedAt: number
}

export interface StorageFolder {
  id: string
  userId: string
  name: string
  parentId: string | null
  machineId?: string | null
  machineName?: string | null
  scope?: 'manual' | 'sync'
  createdAt: number
  updatedAt: number
}

export interface StorageWorkspaceTab {
  id: string
  label: string
  view: StorageDriveViewMode
  folderId: string | null
  searchQuery: string
}

export interface StorageFile {
  id: string
  userId: string
  folderId: string | null
  fileKey: string
  fileName: string
  mimeType: string
  sizeBytes: number
  sourceType: string
  storageProvider?: 'r2' | 'd1' | 'telegram'
  machineId?: string | null
  machineName?: string | null
  uploadScope?: 'manual' | 'sync' | 'note' | 'chat'
  noteId?: string | null
  url: string
  isStarred?: boolean
  isDeleted?: boolean
  deletedAt?: number | null
  compressedFromBytes?: number | null
  tags?: string[]
  createdAt: number
  updatedAt: number
}

export type WinSyncDirection = 'two-way' | 'pull' | 'push'
export type WinSyncScopeMode = 'machine' | 'unified'

export interface WinSyncTargetConfig {
  mode: WinSyncScopeMode
  cloudFolderId: string | null
}

export interface WinSyncSummary {
  direction: WinSyncDirection
  downloaded: number
  uploaded: number
  foldersCreated: number
  skipped: number
  errors: string[]
  syncedAt: number
}

export interface WinSyncHistoryEntry {
  id: string
  userId: string
  userEmail: string
  direction: WinSyncDirection
  folderName: string
  downloaded: number
  uploaded: number
  foldersCreated: number
  skipped: number
  errors: string[]
  syncedAt: number
}

export interface StorageUploadItem {
  id: string
  fileName: string
  sizeBytes: number
  compressedFromBytes?: number
  progress: number
  status: 'compressing' | 'uploading' | 'done' | 'error'
  error?: string
}
