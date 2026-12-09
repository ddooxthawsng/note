import { useEffect, useMemo, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import {
  ArrowLeftRight,
  CheckCircle2,
  Cloud,
  Download,
  FolderPlus,
  GitMerge,
  HardDrive,
  History,
  Image as ImageIcon,
  Loader2,
  Lock,
  Monitor,
  Play,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Unlink,
  UploadCloud,
  UserCheck,
} from 'lucide-react'
import CustomSelect from '@/shared/components/CustomSelect'
import { getApiBaseUrl, getAuthToken } from '@/shared/lib/apiClient'
import type { AppUser } from '@/shared/types/user'
import { cn } from '@/shared/utils/cn'
import { rustCompressImage } from '@/shared/wasm/rustCore'
import {
  compressImageViaApi,
  formatStorageBytes,
  saveStorageBlob,
  saveStorageConfig,
  uploadStorageFile,
} from '../storageService'
import type {
  ImageCompressApiResult,
  StorageCompressionConfig,
  StorageFolder,
  StorageMachineSummary,
  StorageQuota,
  WinSyncDirection,
  WinSyncHistoryEntry,
  WinSyncScopeMode,
  WinSyncTargetConfig,
} from '../types'
import {
  buildProfileFolderSlug,
  clearSavedWindowsSyncFolder,
  clearWindowsSyncHistory,
  downloadWindowsSyncScript,
  formatIgnorePatterns,
  getOrCreateMachineIdentity,
  getSavedWindowsSyncFolder,
  getWindowsSyncHistory,
  getWindowsSyncIgnorePatterns,
  getWindowsSyncTargetConfig,
  isWindowsSyncSupported,
  parseIgnorePatterns,
  pickOrCreateWindowsSyncFolder,
  resetWindowsSyncIgnorePatterns,
  saveWindowsSyncIgnorePatterns,
  saveWindowsSyncTargetConfig,
  setMachineName,
  type WinDirectoryHandle,
  type WinSyncProgress,
} from '../windowsSyncService'

interface StorageSettingsTabProps {
  user: AppUser | null
  quota: StorageQuota
  folders: StorageFolder[]
  machines: StorageMachineSummary[]
  canUpload: boolean
  canWindowsSync: boolean
  compressionConfig: StorageCompressionConfig
  sessionAutoCompress: boolean
  onSessionAutoCompressChange: (val: boolean) => void
  onCompressionConfigSaved: (cfg: StorageCompressionConfig) => void
  onRunWindowsSync: (
    handle: WinDirectoryHandle,
    direction: WinSyncDirection,
    quiet?: boolean,
    targetOverride?: WinSyncTargetConfig,
  ) => Promise<void>
  onMergeMachine?: (machineId: string, machineName: string) => void
  syncingWin: boolean
  winProgress: WinSyncProgress | null
  syncHistoryRefreshNonce: number
  onDriveUpdated: () => Promise<void>
}

function formatDateTime(ts: number): string {
  if (!ts) return '—'
  try {
    return new Date(ts).toLocaleString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return '—'
  }
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new Blob([bytes], { type: mimeType })
}

const AUTO_SYNC_INTERVAL_OPTIONS = [
  { value: '0', label: 'Tắt tự động' },
  { value: '300', label: 'Mỗi 5 phút' },
  { value: '900', label: 'Mỗi 15 phút' },
  { value: '1800', label: 'Mỗi 30 phút' },
  { value: '3600', label: 'Mỗi 1 giờ' },
]
const ALLOWED_AUTO_SYNC_SECS = new Set([0, 300, 900, 1800, 3600])

function getAutoSyncStorageKey(uid: string): string {
  return `storage_win_autosync_sec:${uid}`
}

function readStoredAutoSyncInterval(uid: string): number {
  if (!uid) return 0
  try {
    const parsed = Number(localStorage.getItem(getAutoSyncStorageKey(uid)) || '0')
    return ALLOWED_AUTO_SYNC_SECS.has(parsed) ? parsed : 0
  } catch {
    return 0
  }
}

export default function StorageSettingsTab({
  user,
  quota,
  folders,
  machines,
  canUpload,
  canWindowsSync,
  compressionConfig,
  sessionAutoCompress,
  onSessionAutoCompressChange,
  onCompressionConfigSaved,
  onRunWindowsSync,
  onMergeMachine,
  syncingWin,
  winProgress,
  syncHistoryRefreshNonce,
  onDriveUpdated,
}: StorageSettingsTabProps) {
  const isAdmin = user?.role === 'admin'
  const profileUid = user?.uid?.trim() ?? ''
  const profileSlug = useMemo(
    () => buildProfileFolderSlug(user?.email, profileUid),
    [user?.email, profileUid],
  )
  const windowsPathPreview = `Documents\\KhoLuuTru\\${profileSlug}`

  // Windows Sync state (isolated per profileUid)
  const winSupported = useMemo(() => isWindowsSyncSupported(), [])
  const [newWinFolderName, setNewWinFolderName] = useState(profileSlug)
  const [machineIdentity, setMachineIdentity] = useState(() => getOrCreateMachineIdentity())
  const [machineNameInput, setMachineNameInput] = useState(() => getOrCreateMachineIdentity().machineName)
  const [linkedWinDir, setLinkedWinDir] = useState<{
    handle: WinDirectoryHandle
    name: string
  } | null>(null)
  const [linkingWin, setLinkingWin] = useState(false)
  const [direction, setDirection] = useState<WinSyncDirection>('two-way')
  const [syncTarget, setSyncTarget] = useState<WinSyncTargetConfig>(() =>
    profileUid ? getWindowsSyncTargetConfig(profileUid) : { mode: 'machine', cloudFolderId: null },
  )
  const [autoSyncIntervalSec, setAutoSyncIntervalSec] = useState<number>(() =>
    readStoredAutoSyncInterval(profileUid),
  )
  const [history, setHistory] = useState<WinSyncHistoryEntry[]>([])
  const [ignoreText, setIgnoreText] = useState('')
  const autoSyncRunningRef = useRef(false)
  const parsedIgnoreRules = useMemo(() => parseIgnorePatterns(ignoreText), [ignoreText])

  const syncFolderOptions = useMemo(() => {
    const eligible =
      syncTarget.mode === 'unified'
        ? folders
        : folders.filter(
            (f) => (f.scope ?? 'manual') === 'sync' && f.machineId === machineIdentity.machineId,
          )
    const byId = new Map<string, StorageFolder>()
    for (const f of eligible) byId.set(f.id, f)
    const buildLabel = (folder: StorageFolder): string => {
      const parts: string[] = []
      const seen = new Set<string>()
      let cur: StorageFolder | undefined = folder
      while (cur && !seen.has(cur.id)) {
        seen.add(cur.id)
        parts.unshift(cur.name)
        cur = cur.parentId ? byId.get(cur.parentId) : undefined
      }
      return parts.join(' / ')
    }
    const items = eligible
      .map((f) => ({ value: f.id, label: buildLabel(f) }))
      .sort((a, b) => a.label.localeCompare(b.label, 'vi'))
    return [{ value: '__root__', label: 'Toàn bộ thư mục gốc (Root)' }, ...items]
  }, [folders, syncTarget.mode, machineIdentity.machineId])

  function updateSyncTarget(next: WinSyncTargetConfig) {
    setSyncTarget(next)
    if (profileUid) {
      saveWindowsSyncTargetConfig(profileUid, next)
    }
  }

  function updateAutoSyncInterval(nextSec: number) {
    const cleanSec = ALLOWED_AUTO_SYNC_SECS.has(nextSec) ? nextSec : 0
    setAutoSyncIntervalSec(cleanSec)
    if (!profileUid) return
    try {
      localStorage.setItem(getAutoSyncStorageKey(profileUid), String(cleanSec))
    } catch {
      // Ignore storage quota issues
    }
  }

  useEffect(() => {
    setNewWinFolderName(profileSlug)
  }, [profileSlug])

  useEffect(() => {
    let active = true
    if (!profileUid) {
      setLinkedWinDir(null)
      setAutoSyncIntervalSec(0)
      setHistory([])
      setIgnoreText('')
      return
    }
    setAutoSyncIntervalSec(readStoredAutoSyncInterval(profileUid))
    setSyncTarget(getWindowsSyncTargetConfig(profileUid))
    setIgnoreText(formatIgnorePatterns(getWindowsSyncIgnorePatterns(profileUid)))
    if (winSupported) {
      void getSavedWindowsSyncFolder(profileUid).then((saved) => {
        if (active) setLinkedWinDir(saved)
      })
    }
    setHistory(getWindowsSyncHistory(profileUid))
    return () => {
      active = false
    }
  }, [profileUid, winSupported, syncHistoryRefreshNonce])

  useEffect(() => {
    if (autoSyncIntervalSec <= 0 || !linkedWinDir || !canWindowsSync) return
    const effectiveDirection: WinSyncDirection =
      direction === 'push' && !canUpload ? 'pull' : direction
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
      if (autoSyncRunningRef.current) return
      autoSyncRunningRef.current = true
      void Promise.resolve(
        onRunWindowsSync(linkedWinDir.handle, effectiveDirection, true, syncTarget),
      ).finally(() => {
        autoSyncRunningRef.current = false
      })
    }, autoSyncIntervalSec * 1000)
    return () => window.clearInterval(timer)
  }, [autoSyncIntervalSec, linkedWinDir, canWindowsSync, canUpload, direction, syncTarget, onRunWindowsSync])

  async function handlePickOrCreateWindowsFolder() {
    if (!profileUid) {
      toast.error('Cần đăng nhập tài khoản để liên kết thư mục Windows.')
      return
    }
    if (!canWindowsSync) {
      toast.error('Tài khoản chưa được cấp quyền Đồng bộ Windows.')
      return
    }
    setLinkingWin(true)
    try {
      const linked = await pickOrCreateWindowsSyncFolder(newWinFolderName, profileUid)
      setLinkedWinDir(linked)
      toast.success(`Đã liên kết thư mục "${linked.name}" cho profile ${user?.email ?? profileUid}`)
    } catch (err) {
      const errObj = err as Error
      if (errObj.name !== 'AbortError') {
        toast.error(errObj.message || 'Không thể chọn thư mục Windows.')
      }
    } finally {
      setLinkingWin(false)
    }
  }

  async function handleUnlinkWindowsFolder() {
    if (!profileUid) return
    updateAutoSyncInterval(0)
    await clearSavedWindowsSyncFolder(profileUid)
    setLinkedWinDir(null)
    toast.success('Đã ngắt kết nối thư mục Windows của tài khoản này.')
  }

  function handleDownloadScript() {
    if (!profileUid) {
      toast.error('Vui lòng đăng nhập để tải script đồng bộ.')
      return
    }
    if (!canWindowsSync) {
      toast.error('Tài khoản chưa được cấp quyền Đồng bộ Windows.')
      return
    }
    downloadWindowsSyncScript(
      getApiBaseUrl(),
      getAuthToken(),
      {
        uid: profileUid,
        email: user?.email,
        displayName: user?.displayName,
      },
      parsedIgnoreRules,
      syncTarget,
    )
    toast.success(`Đã tải sync-kho-luu-tru-${profileSlug}.ps1`)
  }

  function handleSaveIgnorePatterns() {
    if (!profileUid) return
    const saved = saveWindowsSyncIgnorePatterns(profileUid, parsedIgnoreRules)
    setIgnoreText(formatIgnorePatterns(saved))
    toast.success(`Đã lưu ${saved.length} quy tắc bỏ qua (Ignore).`)
  }

  function handleResetIgnorePatterns() {
    if (!profileUid) return
    const defaults = resetWindowsSyncIgnorePatterns(profileUid)
    setIgnoreText(formatIgnorePatterns(defaults))
    toast.success('Đã khôi phục danh sách Ignore mặc định.')
  }

  function handleClearHistory() {
    if (!profileUid) return
    clearWindowsSyncHistory(profileUid)
    setHistory([])
    toast.success('Đã xóa lịch sử đồng bộ của tài khoản này.')
  }

  // Rust Squoosh Compression Config Editor
  const [draftConfig, setDraftConfig] = useState<StorageCompressionConfig>(compressionConfig)
  const [savingConfig, setSavingConfig] = useState(false)

  useEffect(() => {
    setDraftConfig(compressionConfig)
  }, [compressionConfig])

  async function handleSaveGlobalConfig() {
    if (!isAdmin) return
    setSavingConfig(true)
    try {
      const saved = await saveStorageConfig(draftConfig)
      onCompressionConfigSaved(saved)
      toast.success('Đã lưu cấu hình nén ảnh Rust cho toàn hệ thống.')
    } catch (err) {
      toast.error((err as Error).message || 'Không thể lưu cấu hình.')
    } finally {
      setSavingConfig(false)
    }
  }

  // Interactive Squoosh Mini-Tester
  const testFileInputRef = useRef<HTMLInputElement | null>(null)
  const [testSourceFile, setTestSourceFile] = useState<File | null>(null)
  const [testingMode, setTestingMode] = useState<'wasm' | 'api' | null>(null)
  const [testResult, setTestResult] = useState<{
    engine: 'Rust WASM (Client)' | 'Rust API (/api/images/compress)'
    outputFile: File
    result: ImageCompressApiResult
  } | null>(null)
  const [savingToDrive, setSavingToDrive] = useState(false)

  async function handleRunCompressionTest(mode: 'wasm' | 'api') {
    if (!testSourceFile) return
    setTestingMode(mode)
    try {
      if (mode === 'wasm') {
        const wasmRes = await rustCompressImage(testSourceFile, {
          quality: draftConfig.quality,
          maxDimension: draftConfig.maxDimension,
          format: draftConfig.format,
        })
        const savedBytes = Math.max(0, wasmRes.originalBytes - wasmRes.compressedBytes)
        setTestResult({
          engine: 'Rust WASM (Client)',
          outputFile: wasmRes.file,
          result: {
            mimeType: wasmRes.file.type || testSourceFile.type,
            originalBytes: wasmRes.originalBytes,
            compressedBytes: wasmRes.compressedBytes,
            savedBytes,
            savedPercent: wasmRes.savedPercent,
            width: wasmRes.width,
            height: wasmRes.height,
            compressed: wasmRes.compressed,
          },
        })
      } else {
        const apiRes = await compressImageViaApi(testSourceFile, draftConfig)
        const blob = apiRes.dataBase64
          ? base64ToBlob(apiRes.dataBase64, apiRes.mimeType)
          : testSourceFile
        const ext =
          apiRes.mimeType === 'image/jpeg'
            ? 'jpg'
            : apiRes.mimeType === 'image/webp'
              ? 'webp'
              : 'png'
        const stem = testSourceFile.name.replace(/\.[^.]+$/, '') || 'compressed'
        const outFile = new File([blob], `${stem}.${ext}`, { type: apiRes.mimeType })
        setTestResult({
          engine: 'Rust API (/api/images/compress)',
          outputFile: outFile,
          result: apiRes,
        })
      }
    } catch (err) {
      toast.error((err as Error).message || 'Không thể nén ảnh thử nghiệm.')
    } finally {
      setTestingMode(null)
    }
  }

  async function handleSaveCompressedToDrive() {
    if (!testResult || !canUpload) return
    setSavingToDrive(true)
    try {
      await uploadStorageFile(testResult.outputFile, null, undefined, {
        compression: { ...draftConfig, autoCompress: false },
      })
      await onDriveUpdated()
      toast.success(`Đã lưu "${testResult.outputFile.name}" vào Kho của tôi.`)
    } catch (err) {
      toast.error((err as Error).message || 'Không thể lưu vào Drive.')
    } finally {
      setSavingToDrive(false)
    }
  }

  const clampedPercent = Math.min(100, Math.max(0, Math.round(quota.usedPercent)))

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Section 1: Windows Sync Per-User Profile */}
      <section className="glass-card-pro rounded-2xl border border-hairline bg-canvas-soft/85 p-4 shadow-sm dark:border-gray-800 dark:bg-dark-elevated/85 sm:p-6">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <Monitor size={20} className="text-primary" />
              <h2 className="font-serif text-xl text-ink dark:text-gray-100">
                Đồng bộ thư mục Windows (Theo Profile đăng nhập)
              </h2>
            </div>
            <p className="mt-1 text-xs text-ink-muted">
              Thư mục liên kết và lịch sử đồng bộ được tách riêng hoàn toàn theo từng tài khoản.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium',
                canWindowsSync
                  ? 'border-success/30 bg-success/15 text-success'
                  : 'border-error/30 bg-error/10 text-error',
              )}
            >
              {canWindowsSync ? <ShieldCheck size={13} /> : <Lock size={13} />}
              Đồng bộ Windows: {canWindowsSync ? 'Có' : 'Khóa'}
            </span>
            <span
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium',
                canUpload
                  ? 'border-accent-teal/30 bg-accent-teal/15 text-accent-teal'
                  : 'border-hairline bg-canvas text-ink-muted dark:border-gray-700 dark:bg-dark',
              )}
            >
              {canUpload ? <UploadCloud size={13} /> : <Lock size={13} />}
              Quyền Upload: {canUpload ? 'Có' : 'Khóa'}
            </span>
          </div>
        </div>

        {/* Active Profile Card */}
        <div className="mt-4 flex flex-col gap-2 rounded-xl border border-hairline bg-canvas/85 p-3.5 text-xs dark:border-gray-800 dark:bg-dark/70 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
              <UserCheck size={17} />
            </div>
            <div className="min-w-0">
              <div className="truncate font-semibold text-ink dark:text-gray-100">
                {user?.displayName || user?.email || 'Chưa xác định'}
              </div>
              <div className="truncate text-ink-muted">
                {user?.email ?? '—'} · UID: <span className="font-mono">{profileUid || '—'}</span>
              </div>
            </div>
          </div>
          <div className="rounded-lg border border-hairline bg-canvas-soft px-3 py-1.5 font-mono text-[11px] text-ink-body dark:border-gray-800 dark:bg-dark-elevated dark:text-gray-300">
            {windowsPathPreview}
          </div>
        </div>

        {!canWindowsSync ? (
          <div className="mt-4 rounded-xl border border-error/30 bg-error/10 p-4 text-xs text-ink-body dark:text-gray-200">
            <strong>Tính năng Đồng bộ Windows đang bị khóa</strong> cho tài khoản này. Vui lòng liên
            hệ Admin để bật quyền <code>windowsSync</code> trong{' '}
            <strong>Cài đặt → Phân quyền</strong>.
          </div>
        ) : (
          <>
            {!winSupported && (
              <div className="mt-4 rounded-xl border border-warning/30 bg-warning/10 px-4 py-3 text-xs text-ink-body dark:text-gray-200">
                Trình duyệt hiện tại chưa hỗ trợ File System Access API (cần Chrome/Edge trên
                Windows). Bạn vẫn có thể tải script PowerShell riêng cho profile này bên dưới.
              </div>
            )}

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-hairline bg-canvas/70 p-3 dark:border-gray-800 dark:bg-dark/40">
                <div className="mb-1 flex items-center justify-between text-xs font-medium text-ink-muted">
                  <span>Tên máy tính này (Tách riêng kho sync)</span>
                  <span className="font-mono text-[10px]">{machineIdentity.machineId}</span>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={machineNameInput}
                    onChange={(e) => setMachineNameInput(e.target.value)}
                    placeholder="Tên máy Windows..."
                    className="min-h-[36px] flex-1 rounded-lg border border-hairline bg-canvas px-2.5 text-xs text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const saved = setMachineName(machineNameInput)
                      setMachineIdentity(saved)
                      setMachineNameInput(saved.machineName)
                      toast.success(`Đã đổi tên máy đồng bộ thành "${saved.machineName}"`)
                    }}
                    className="rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-white hover:bg-primary-hover"
                  >
                    Lưu tên máy
                  </button>
                </div>
              </div>

              <div className="rounded-xl border border-hairline bg-canvas/70 p-3 text-xs dark:border-gray-800 dark:bg-dark/40">
                <div className="font-medium text-ink dark:text-gray-100">
                  Telegram Fallback (&gt;{' '}
                  {quota.telegramThresholdBytes
                    ? Math.round(quota.telegramThresholdBytes / (1024 * 1024))
                    : 5}{' '}
                  MB)
                </div>
                <div className="mt-1 text-[11px] text-ink-muted">
                  {quota.telegramConfigured
                    ? 'Đã sẵn sàng: Tệp vượt ngưỡng sẽ tự động cắt chunk 15 MB lên Telegram Private Channel.'
                    : 'Chưa phát hiện TELEGRAM_BOT_TOKEN trên Worker — chỉ upload tối đa giới hạn D1/R2.'}
                </div>
              </div>
            </div>

            {/* Sync Target: Unified vs Per-Machine + Cloud Folder Selection */}
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-hairline bg-canvas/70 p-3 dark:border-gray-800 dark:bg-dark/40">
                <div className="mb-1.5 text-xs font-medium text-ink-muted">
                  Chế độ lưu trữ khi đồng bộ
                </div>
                <CustomSelect
                  ariaLabel="Chế độ lưu trữ khi đồng bộ"
                  size="sm"
                  value={syncTarget.mode}
                  onChange={(val) =>
                    updateSyncTarget({
                      mode: val as WinSyncScopeMode,
                      cloudFolderId: null,
                    })
                  }
                  options={[
                    { value: 'unified', label: 'Ghép chung vào Kho chung (Unified)' },
                    { value: 'machine', label: `Tách riêng theo máy (${machineIdentity.machineName})` },
                  ]}
                  className="w-full"
                />
                <p className="mt-1.5 text-[11px] text-ink-muted">
                  {syncTarget.mode === 'unified'
                    ? 'Đồng bộ trực tiếp với Kho chung — gộp chung tệp thủ công và tệp đồng bộ.'
                    : 'Giữ dữ liệu đồng bộ tách riêng trong phân vùng của máy tính này.'}
                </p>
              </div>

              <div className="rounded-xl border border-hairline bg-canvas/70 p-3 dark:border-gray-800 dark:bg-dark/40">
                <div className="mb-1.5 text-xs font-medium text-ink-muted">
                  Thư mục Cloud gốc để đồng bộ
                </div>
                <CustomSelect
                  ariaLabel="Thư mục Cloud gốc để đồng bộ"
                  size="sm"
                  value={
                    syncTarget.cloudFolderId &&
                    syncFolderOptions.some((o) => o.value === syncTarget.cloudFolderId)
                      ? syncTarget.cloudFolderId
                      : '__root__'
                  }
                  onChange={(val) =>
                    updateSyncTarget({
                      ...syncTarget,
                      cloudFolderId: val === '__root__' ? null : val,
                    })
                  }
                  options={syncFolderOptions}
                  className="w-full"
                />
                <p className="mt-1.5 text-[11px] text-ink-muted">
                  Chỉ đồng bộ tệp &amp; thư mục con bên trong thư mục Cloud đã chọn.
                </p>
              </div>
            </div>

            {canUpload && onMergeMachine && machines.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-hairline bg-canvas/60 px-3.5 py-2.5 text-xs dark:border-gray-800 dark:bg-dark/40">
                <span className="text-ink-muted">
                  Đang có <strong>{machines.length}</strong> máy tính tách riêng. Bạn có thể gộp vào Kho chung:
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {machines.map((m) => (
                    <button
                      key={m.machineId}
                      type="button"
                      onClick={() => onMergeMachine(m.machineId, m.machineName)}
                      className="inline-flex items-center gap-1 rounded-lg border border-primary/30 bg-primary/10 px-2.5 py-1 text-[11px] font-medium text-primary transition hover:bg-primary/20"
                    >
                      <GitMerge size={12} />
                      <span>
                        Gộp {m.machineName} ({m.fileCount})
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="mt-4 flex flex-col gap-3 xl:flex-row xl:items-end">
              <div className="min-w-0 flex-1">
                <label
                  htmlFor="win-sync-profile-folder"
                  className="mb-1.5 block text-xs font-medium text-ink-muted"
                >
                  Tên thư mục con trên Windows (theo profile)
                </label>
                <input
                  id="win-sync-profile-folder"
                  type="text"
                  value={newWinFolderName}
                  onChange={(e) => setNewWinFolderName(e.target.value)}
                  placeholder={profileSlug}
                  className="min-h-[42px] w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-sm text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                />
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!winSupported || linkingWin}
                  onClick={() => void handlePickOrCreateWindowsFolder()}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white transition hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {linkingWin ? (
                    <Loader2 size={15} className="animate-spin" />
                  ) : (
                    <FolderPlus size={15} />
                  )}
                  <span>Chọn / Tạo thư mục Windows</span>
                </button>

                <button
                  type="button"
                  onClick={handleDownloadScript}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-hairline bg-canvas px-4 py-2 text-sm font-medium text-ink-body transition hover:bg-canvas-card dark:border-gray-700 dark:bg-dark dark:text-gray-200"
                >
                  <Terminal size={15} className="text-accent-teal" />
                  <span>Tải .ps1 ({profileSlug})</span>
                </button>
              </div>
            </div>

            {linkedWinDir ? (
              <div className="mt-4 space-y-3 rounded-xl border border-hairline bg-canvas/80 p-4 dark:border-gray-800 dark:bg-dark/60">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-2 rounded-full border border-success/30 bg-success/15 px-3 py-1 text-xs font-medium text-success">
                    <CheckCircle2 size={13} />
                    <span>Đã liên kết: {linkedWinDir.name}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleUnlinkWindowsFolder()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-error/30 bg-error/10 px-3 py-1.5 text-xs font-medium text-error hover:bg-error/20"
                  >
                    <Unlink size={13} />
                    <span>Ngắt kết nối profile</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <CustomSelect
                    ariaLabel="Chiều đồng bộ"
                    size="sm"
                    value={direction}
                    onChange={(val) => setDirection(val as WinSyncDirection)}
                    options={[
                      { value: 'two-way', label: 'Đồng bộ 2 chiều (Two-way)' },
                      { value: 'pull', label: 'Chỉ kéo từ Cloud về Windows (Pull)' },
                      {
                        value: 'push',
                        label: `Chỉ đẩy từ Windows lên Cloud (Push)${!canUpload ? ' — Cần quyền Upload' : ''}`,
                        disabled: !canUpload,
                      },
                    ]}
                    className="min-h-[40px] min-w-[230px]"
                  />

                  <button
                    type="button"
                    disabled={syncingWin || (direction === 'push' && !canUpload)}
                    onClick={() => {
                      if (profileUid) {
                        const saved = saveWindowsSyncIgnorePatterns(profileUid, parsedIgnoreRules)
                        setIgnoreText(formatIgnorePatterns(saved))
                      }
                      void onRunWindowsSync(linkedWinDir.handle, direction, false, syncTarget)
                    }}
                    className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-accent-teal px-4 py-2 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
                  >
                    {syncingWin ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <ArrowLeftRight size={14} />
                    )}
                    <span>Chạy đồng bộ ngay</span>
                  </button>

                  <div className="flex flex-wrap items-center gap-2">
                    <CustomSelect
                      ariaLabel="Chu kỳ tự động đồng bộ Windows"
                      size="sm"
                      value={String(autoSyncIntervalSec)}
                      onChange={(val) => updateAutoSyncInterval(Number(val))}
                      options={AUTO_SYNC_INTERVAL_OPTIONS}
                      className="min-h-[40px] min-w-[175px]"
                    />
                    {autoSyncIntervalSec > 0 && (
                      <span className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-accent-teal/40 bg-accent-teal/10 px-3 py-1.5 text-xs font-medium text-accent-teal">
                        <span className="h-2 w-2 rounded-full bg-accent-teal animate-pulse" />
                        <span>
                          Đang bật (
                          {AUTO_SYNC_INTERVAL_OPTIONS.find(
                            (o) => Number(o.value) === autoSyncIntervalSec,
                          )?.label ?? `${autoSyncIntervalSec}s`}
                          )
                        </span>
                      </span>
                    )}
                  </div>
                </div>

                {winProgress && (
                  <div className="space-y-1.5 rounded-lg border border-hairline/70 bg-canvas-soft px-3 py-2 text-xs dark:border-gray-800 dark:bg-dark-elevated">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium text-ink dark:text-gray-200">
                        {winProgress.phase === 'pull'
                          ? 'Đang kéo về Windows: '
                          : winProgress.phase === 'push'
                            ? 'Đang đẩy lên Cloud: '
                            : 'Đang quét thư mục: '}
                        {winProgress.itemName}
                      </span>
                      <span className="font-mono text-ink-muted">
                        {winProgress.current}/{winProgress.total}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-canvas-strong dark:bg-dark">
                      <div
                        className="h-full rounded-full bg-accent-teal transition-all"
                        style={{
                          width: `${winProgress.total > 0 ? Math.min(100, Math.round((winProgress.current / winProgress.total) * 100)) : 0}%`,
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="mt-4 rounded-xl border border-dashed border-hairline px-4 py-3 text-xs text-ink-muted dark:border-gray-800">
                Profile này chưa liên kết thư mục Windows nào. Nhấn{' '}
                <strong>Chọn / Tạo thư mục Windows</strong> để bắt đầu.
              </div>
            )}

            {/* Configurable Ignore Rules & No-Compression Notice */}
            <div className="mt-4 rounded-xl border border-hairline bg-canvas/75 p-4 dark:border-gray-800 dark:bg-dark/50">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold text-ink dark:text-gray-100">
                    <span>Quy tắc bỏ qua khi đồng bộ (Ignore)</span>
                    <span className="rounded-full border border-hairline bg-canvas-soft px-2 py-0.5 font-mono text-[11px] font-medium text-ink-muted dark:border-gray-700 dark:bg-dark-elevated">
                      {parsedIgnoreRules.length} mẫu
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-ink-muted">
                    Đồng bộ Windows luôn giữ nguyên tệp gốc (tắt nén ảnh) để tránh lệch kích thước và ghi đè ngược.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleResetIgnorePatterns}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-hairline bg-canvas px-3 py-1 text-xs font-medium text-ink-body hover:bg-canvas-card dark:border-gray-700 dark:bg-dark dark:text-gray-200"
                  >
                    <RotateCcw size={13} />
                    <span>Khôi phục mặc định</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveIgnorePatterns}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-primary px-3 py-1 text-xs font-semibold text-white hover:bg-primary-hover"
                  >
                    <Save size={13} />
                    <span>Lưu Ignore</span>
                  </button>
                </div>
              </div>

              <textarea
                aria-label="Quy tắc bỏ qua khi đồng bộ Windows"
                rows={5}
                value={ignoreText}
                onChange={(e) => setIgnoreText(e.target.value)}
                placeholder={'node_modules\n.git\n*.tmp\ncache/\ntemp/secret'}
                spellCheck={false}
                className="mt-3 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 font-mono text-xs leading-relaxed text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
              />
              <p className="mt-1.5 text-[11px] text-ink-muted">
                Mỗi dòng 1 mẫu: <code>node_modules</code>, <code>*.mp4</code>, <code>*.log</code>,{' '}
                <code>cache/</code>, <code>temp/secret</code>. Hỗ trợ <code>*</code>, <code>?</code>{' '}
                và comment <code>#</code>.
              </p>
            </div>

            {/* Per-User Sync History */}
            <div className="mt-5 border-t border-hairline pt-4 dark:border-gray-800">
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-ink dark:text-gray-100">
                  <History size={15} className="text-primary" />
                  <span>Lịch sử đồng bộ của tài khoản này</span>
                </div>
                {history.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearHistory}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-ink-muted hover:bg-error/10 hover:text-error"
                  >
                    <Trash2 size={12} />
                    <span>Xóa lịch sử</span>
                  </button>
                )}
              </div>

              {history.length === 0 ? (
                <div className="text-xs text-ink-muted">Chưa có phiên đồng bộ nào được ghi nhận.</div>
              ) : (
                <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                  {history.map((entry) => (
                    <div
                      key={entry.id}
                      className="rounded-xl border border-hairline/80 bg-canvas/80 px-3 py-2 text-xs dark:border-gray-800 dark:bg-dark/60"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-ink dark:text-gray-100">
                          {entry.folderName} · <span className="uppercase">{entry.direction}</span>
                        </span>
                        <span className="text-ink-muted">{formatDateTime(entry.syncedAt)}</span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-3 text-ink-body dark:text-gray-300">
                        <span>
                          Kéo về: <strong className="text-accent-teal">{entry.downloaded}</strong>
                        </span>
                        <span>
                          Đẩy lên: <strong className="text-primary">{entry.uploaded}</strong>
                        </span>
                        <span>
                          Thư mục: <strong>{entry.foldersCreated}</strong>
                        </span>
                        <span>
                          Bỏ qua: <strong>{entry.skipped}</strong>
                        </span>
                        {entry.errors.length > 0 && (
                          <span className="text-error">Lỗi: {entry.errors.length}</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </section>

      {/* Section 2: Rust Squoosh Image Compression Pipeline */}
      <section className="glass-card-pro rounded-2xl border border-hairline bg-canvas-soft/85 p-4 shadow-sm dark:border-gray-800 dark:bg-dark-elevated/85 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles size={20} className="text-success" />
              <h2 className="font-serif text-xl text-ink dark:text-gray-100">
                Nén ảnh Rust (Squoosh Pipeline)
              </h2>
            </div>
            <p className="mt-1 text-xs text-ink-muted">
              Tự động tối ưu ảnh bằng Rust WASM ngay trên trình duyệt trước khi upload, kèm fallback
              qua Rust Worker API.
            </p>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={sessionAutoCompress}
            onClick={() => onSessionAutoCompressChange(!sessionAutoCompress)}
            className={cn(
              'inline-flex min-h-[38px] items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-medium transition',
              sessionAutoCompress
                ? 'border-success/40 bg-success/15 text-success'
                : 'border-hairline bg-canvas text-ink-muted dark:border-gray-700 dark:bg-dark',
            )}
          >
            <span
              className={cn(
                'h-2 w-2 rounded-full',
                sessionAutoCompress ? 'bg-success' : 'bg-ink-muted/40',
              )}
            />
            <span>Phiên tải lên của tôi: {sessionAutoCompress ? 'Tự động nén' : 'Tắt nén'}</span>
          </button>
        </div>

        {/* Compression Config Grid */}
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="flex flex-col gap-1.5 rounded-xl border border-hairline bg-canvas p-3 text-xs dark:border-gray-800 dark:bg-dark">
            <span className="font-medium text-ink-muted">Mặc định hệ thống</span>
            <CustomSelect
              ariaLabel="Mặc định hệ thống"
              size="sm"
              disabled={!isAdmin}
              value={draftConfig.autoCompress ? 'true' : 'false'}
              onChange={(val) =>
                setDraftConfig((c) => ({ ...c, autoCompress: val === 'true' }))
              }
              options={[
                { value: 'true', label: 'Bật tự động nén' },
                { value: 'false', label: 'Tắt tự động nén' },
              ]}
              className="w-full"
            />
          </label>

          <label className="flex flex-col gap-1.5 rounded-xl border border-hairline bg-canvas p-3 text-xs dark:border-gray-800 dark:bg-dark">
            <span className="font-medium text-ink-muted">
              Chất lượng (Quality: {draftConfig.quality})
            </span>
            <input
              type="range"
              min={30}
              max={100}
              disabled={!isAdmin}
              value={draftConfig.quality}
              onChange={(e) =>
                setDraftConfig((c) => ({ ...c, quality: Number(e.target.value) }))
              }
              className="accent-primary"
            />
          </label>

          <label className="flex flex-col gap-1.5 rounded-xl border border-hairline bg-canvas p-3 text-xs dark:border-gray-800 dark:bg-dark">
            <span className="font-medium text-ink-muted">Kích thước tối đa (px)</span>
            <input
              type="number"
              min={0}
              max={8192}
              step={120}
              disabled={!isAdmin}
              value={draftConfig.maxDimension}
              onChange={(e) =>
                setDraftConfig((c) => ({
                  ...c,
                  maxDimension: Math.max(0, Number(e.target.value) || 0),
                }))
              }
              className="rounded-lg border border-hairline bg-canvas-soft px-2.5 py-1.5 text-sm text-ink outline-none disabled:opacity-70 dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
            />
          </label>

          <label className="flex flex-col gap-1.5 rounded-xl border border-hairline bg-canvas p-3 text-xs dark:border-gray-800 dark:bg-dark">
            <span className="font-medium text-ink-muted">Định dạng đầu ra</span>
            <CustomSelect
              ariaLabel="Định dạng đầu ra"
              size="sm"
              disabled={!isAdmin}
              value={draftConfig.format}
              onChange={(val) =>
                setDraftConfig((c) => ({
                  ...c,
                  format: val as StorageCompressionConfig['format'],
                }))
              }
              options={[
                { value: 'auto', label: 'Tự động (Auto)' },
                { value: 'jpeg', label: 'JPEG' },
                { value: 'webp', label: 'WebP' },
                { value: 'png', label: 'PNG' },
              ]}
              className="w-full"
            />
          </label>
        </div>

        {isAdmin ? (
          <div className="mt-3 flex justify-end">
            <button
              type="button"
              disabled={savingConfig}
              onClick={() => void handleSaveGlobalConfig()}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-white hover:bg-primary-hover disabled:opacity-50"
            >
              {savingConfig ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
              <span>Lưu cấu hình toàn hệ thống</span>
            </button>
          </div>
        ) : (
          <p className="mt-2 text-[11px] text-ink-muted">
            Cấu hình mặc định toàn hệ thống do Admin quản lý. Bạn có thể bật/tắt tự động nén cho
            phiên tải lên của riêng mình bằng nút gạt phía trên.
          </p>
        )}

        {/* Interactive Squoosh Mini-Tester */}
        <div className="mt-5 rounded-xl border border-hairline bg-canvas/85 p-4 dark:border-gray-800 dark:bg-dark/65">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold text-ink dark:text-gray-100">
              <ImageIcon size={16} className="text-accent-teal" />
              <span>Thử nén ảnh ngay (Rust WASM &amp; Server API)</span>
            </div>

            <input
              ref={testFileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(e) => {
                const picked = e.target.files?.[0] ?? null
                setTestSourceFile(picked)
                setTestResult(null)
                e.target.value = ''
              }}
            />

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => testFileInputRef.current?.click()}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-hairline bg-canvas-soft px-3 py-1.5 text-xs font-medium text-ink-body hover:bg-canvas-card dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-200"
              >
                <UploadCloud size={14} />
                <span>{testSourceFile ? 'Đổi ảnh thử' : 'Chọn ảnh (.jpg, .png, .webp)'}</span>
              </button>

              <button
                type="button"
                disabled={!testSourceFile || testingMode !== null}
                onClick={() => void handleRunCompressionTest('wasm')}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-accent-teal px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
              >
                {testingMode === 'wasm' ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Play size={14} />
                )}
                <span>Nén bằng Rust WASM</span>
              </button>

              <button
                type="button"
                disabled={!testSourceFile || !canUpload || testingMode !== null}
                title={!canUpload ? 'API /api/images/compress yêu cầu quyền Upload' : ''}
                onClick={() => void handleRunCompressionTest('api')}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-primary px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary-hover disabled:opacity-50"
              >
                {testingMode === 'api' ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Play size={14} />
                )}
                <span>Nén qua Rust API (/api/images/compress)</span>
              </button>
            </div>
          </div>

          {testSourceFile && (
            <div className="mt-3 text-xs text-ink-muted">
              Ảnh gốc: <strong className="text-ink dark:text-gray-100">{testSourceFile.name}</strong>{' '}
              ({formatStorageBytes(testSourceFile.size)})
            </div>
          )}

          {testResult && (
            <div className="mt-3 flex flex-col gap-3 rounded-xl border border-success/30 bg-success/10 p-3.5 text-xs sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <div className="font-semibold text-success">
                  {testResult.engine} ·{' '}
                  {testResult.result.compressed
                    ? `Tiết kiệm ${testResult.result.savedPercent}% (${formatStorageBytes(testResult.result.savedBytes)})`
                    : 'Giữ nguyên bản gốc (đã tối ưu)'}
                </div>
                <div className="text-ink-body dark:text-gray-200">
                  Trước: <strong>{formatStorageBytes(testResult.result.originalBytes)}</strong> → Sau:{' '}
                  <strong>{formatStorageBytes(testResult.result.compressedBytes)}</strong> ·{' '}
                  Kích thước: {testResult.result.width || '—'}×{testResult.result.height || '—'} ·{' '}
                  {testResult.result.mimeType}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    saveStorageBlob(testResult.outputFile, testResult.outputFile.name)
                  }
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-hairline bg-canvas px-3 py-1.5 font-medium text-ink hover:bg-canvas-card dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                >
                  <Download size={13} />
                  <span>Tải về</span>
                </button>
                {canUpload && (
                  <button
                    type="button"
                    disabled={savingToDrive}
                    onClick={() => void handleSaveCompressedToDrive()}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-primary px-3 py-1.5 font-medium text-white hover:bg-primary-hover disabled:opacity-50"
                  >
                    {savingToDrive ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : (
                      <UploadCloud size={13} />
                    )}
                    <span>Lưu vào Drive</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Section 3: Quota & Backend Breakdown */}
      <section className="glass-card-pro rounded-2xl border border-hairline bg-canvas-soft/85 p-4 shadow-sm dark:border-gray-800 dark:bg-dark-elevated/85 sm:p-6">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <HardDrive size={20} className="text-primary" />
            <h2 className="font-serif text-xl text-ink dark:text-gray-100">
              Thông số Quota &amp; Backend
            </h2>
          </div>
          <span
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium',
              quota.backend === 'r2'
                ? 'border-accent-teal/30 bg-accent-teal/15 text-accent-teal'
                : 'border-warning/30 bg-warning/15 text-warning',
            )}
          >
            <Cloud size={13} />
            {quota.backend === 'r2' ? 'Cloudflare R2' : 'Cloudflare D1'}
          </span>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <div className="rounded-xl border border-hairline bg-canvas p-3 dark:border-gray-800 dark:bg-dark">
            <div className="text-xs text-ink-muted">Dung lượng của bạn</div>
            <div className="mt-1 text-base font-semibold text-ink dark:text-gray-100">
              {formatStorageBytes(quota.userUsedBytes ?? quota.usedBytes)}
            </div>
            <div className="text-[11px] text-ink-muted">
              {quota.userFileCount ?? quota.fileCount} tệp
            </div>
          </div>

          <div className="rounded-xl border border-hairline bg-canvas p-3 dark:border-gray-800 dark:bg-dark">
            <div className="text-xs text-ink-muted">Tổng đã dùng (Hệ thống)</div>
            <div className="mt-1 text-base font-semibold text-ink dark:text-gray-100">
              {formatStorageBytes(quota.usedBytes)}
            </div>
            <div className="text-[11px] text-ink-muted">{clampedPercent}% giới hạn</div>
          </div>

          <div className="rounded-xl border border-hairline bg-canvas p-3 dark:border-gray-800 dark:bg-dark">
            <div className="text-xs text-ink-muted">Giới hạn tổng</div>
            <div className="mt-1 text-base font-semibold text-ink dark:text-gray-100">
              {formatStorageBytes(quota.limitBytes)}
            </div>
          </div>

          <div className="rounded-xl border border-hairline bg-canvas p-3 dark:border-gray-800 dark:bg-dark">
            <div className="text-xs text-ink-muted">Dung lượng còn lại</div>
            <div className="mt-1 text-base font-semibold text-accent-teal">
              {formatStorageBytes(quota.remainingBytes)}
            </div>
          </div>

          <div className="rounded-xl border border-hairline bg-canvas p-3 dark:border-gray-800 dark:bg-dark">
            <div className="text-xs text-ink-muted">Tối đa mỗi tệp</div>
            <div className="mt-1 text-base font-semibold text-ink dark:text-gray-100">
              {formatStorageBytes(quota.maxFileBytes)}
            </div>
            <div className="text-[11px] text-ink-muted">Tổng {quota.fileCount} tệp</div>
          </div>
        </div>
      </section>
    </div>
  )
}
