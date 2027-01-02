import { WindowsSyncOptions } from './WindowsSyncOptions'
import { SyncHistory } from './SyncHistory'
import { CompressionSettings } from './CompressionSettings'
import { StorageUsage } from './StorageUsage'
import { useCompressionTest } from './useCompressionTest'
import { useEffect, useMemo, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import {
  FolderPlus,
  GitMerge, Loader2,
  Lock,
  Monitor, RotateCcw,
  Save,
  ShieldCheck, Terminal, UploadCloud,
  UserCheck
} from 'lucide-react'
import CustomSelect from '@/shared/components/CustomSelect'
import { getApiBaseUrl, getAuthToken } from '@/shared/lib/apiClient'
import type { AppUser } from '@/shared/types/user'
import { cn } from '@/shared/utils/cn'
import { isSuperAdmin } from '@/shared/utils/permissions'
import {
  saveStorageConfig,
  uploadStorageFile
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
  const isAdmin = isSuperAdmin(user)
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

  const { handleRunCompressionTest } = useCompressionTest({
    testSourceFile,
    setTestingMode,
    draftConfig,
    setTestResult,
  })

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
      <section className="rounded-xl border border-line bg-rail p-4 sm:p-6">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <Monitor size={20} className="text-accent-text" />
              <h2 className="text-xl text-ink">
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
                  ? 'border-status-ok/30 bg-status-ok/15 text-status-ok'
                  : 'border-status-err/30 bg-status-err/10 text-status-err',
              )}
            >
              {canWindowsSync ? <ShieldCheck size={13} /> : <Lock size={13} />}
              Đồng bộ Windows: {canWindowsSync ? 'Có' : 'Khóa'}
            </span>
            <span
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium',
                canUpload
                  ? 'border-status-ok/30 bg-status-ok/15 text-status-ok'
                  : 'border-line bg-ground text-ink-muted',
              )}
            >
              {canUpload ? <UploadCloud size={13} /> : <Lock size={13} />}
              Quyền Upload: {canUpload ? 'Có' : 'Khóa'}
            </span>
          </div>
        </div>

        {/* Active Profile Card */}
        <div className="mt-4 flex flex-col gap-2 rounded-xl border border-line bg-ground p-3.5 text-xs sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent/15 text-accent-text">
              <UserCheck size={17} />
            </div>
            <div className="min-w-0">
              <div className="truncate font-semibold text-ink">
                {user?.displayName || user?.email || 'Chưa xác định'}
              </div>
              <div className="truncate text-ink-muted">
                {user?.email ?? '—'} · UID: <span className="font-mono">{profileUid || '—'}</span>
              </div>
            </div>
          </div>
          <div className="rounded-lg border border-line bg-rail px-3 py-1.5 font-mono text-[11px] text-ink-body">
            {windowsPathPreview}
          </div>
        </div>

        {!canWindowsSync ? (
          <div className="mt-4 rounded-xl border border-status-err/30 bg-status-err/10 p-4 text-xs text-ink-body">
            <strong>Tính năng Đồng bộ Windows đang bị khóa</strong> cho tài khoản này. Vui lòng liên
            hệ Admin để bật quyền <code>windowsSync</code> trong{' '}
            <strong>Cài đặt → Phân quyền</strong>.
          </div>
        ) : (
          <>
            {!winSupported && (
              <div className="mt-4 rounded-xl border border-status-warn/30 bg-status-warn/10 px-4 py-3 text-xs text-ink-body">
                Trình duyệt hiện tại chưa hỗ trợ File System Access API (cần Chrome/Edge trên
                Windows). Bạn vẫn có thể tải script PowerShell riêng cho profile này bên dưới.
              </div>
            )}

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-line bg-ground p-3">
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
                    className="min-h-[36px] flex-1 rounded-lg border border-line bg-ground px-2.5 text-xs text-ink outline-none focus:border-accent"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const saved = setMachineName(machineNameInput)
                      setMachineIdentity(saved)
                      setMachineNameInput(saved.machineName)
                      toast.success(`Đã đổi tên máy đồng bộ thành "${saved.machineName}"`)
                    }}
                    className="rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-hover"
                  >
                    Lưu tên máy
                  </button>
                </div>
              </div>

              <div className="rounded-xl border border-line bg-ground p-3 text-xs">
                <div className="font-medium text-ink">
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
              <div className="rounded-xl border border-line bg-ground p-3">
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

              <div className="rounded-xl border border-line bg-ground p-3">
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
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-ground px-3.5 py-2.5 text-xs">
                <span className="text-ink-muted">
                  Đang có <strong>{machines.length}</strong> máy tính tách riêng. Bạn có thể gộp vào Kho chung:
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {machines.map((m) => (
                    <button
                      key={m.machineId}
                      type="button"
                      onClick={() => onMergeMachine(m.machineId, m.machineName)}
                      className="inline-flex items-center gap-1 rounded-lg border border-accent/30 bg-accent/10 px-2.5 py-1 text-[11px] font-medium text-accent-text transition hover:bg-accent/20"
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
                  className="min-h-[42px] w-full rounded-xl border border-line bg-ground px-3.5 py-2 text-sm text-ink outline-none focus:border-accent"
                />
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!winSupported || linkingWin}
                  onClick={() => void handlePickOrCreateWindowsFolder()}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-accent px-4 py-2 text-sm font-medium text-white transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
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
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-line bg-ground px-4 py-2 text-sm font-medium text-ink-body transition hover:bg-panel"
                >
                  <Terminal size={15} className="text-status-ok" />
                  <span>Tải .ps1 ({profileSlug})</span>
                </button>
              </div>
            </div>

            {linkedWinDir ? (
              <WindowsSyncOptions
                linkedWinDir={linkedWinDir}
                handleUnlinkWindowsFolder={handleUnlinkWindowsFolder}
                direction={direction}
                setDirection={setDirection}
                canUpload={canUpload}
                syncingWin={syncingWin}
                profileUid={profileUid}
                parsedIgnoreRules={parsedIgnoreRules}
                setIgnoreText={setIgnoreText}
                onRunWindowsSync={onRunWindowsSync}
                syncTarget={syncTarget}
                autoSyncIntervalSec={autoSyncIntervalSec}
                updateAutoSyncInterval={updateAutoSyncInterval}
                winProgress={winProgress}
              />
            ) : (
              <div className="mt-4 rounded-xl border border-dashed border-line px-4 py-3 text-xs text-ink-muted">
                Profile này chưa liên kết thư mục Windows nào. Nhấn{' '}
                <strong>Chọn / Tạo thư mục Windows</strong> để bắt đầu.
              </div>
            )}

            {/* Configurable Ignore Rules & No-Compression Notice */}
            <div className="mt-4 rounded-xl border border-line bg-ground p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold text-ink">
                    <span>Quy tắc bỏ qua khi đồng bộ (Ignore)</span>
                    <span className="rounded-full border border-line bg-rail px-2 py-0.5 font-mono text-[11px] font-medium text-ink-muted">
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
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-line bg-ground px-3 py-1 text-xs font-medium text-ink-body hover:bg-panel"
                  >
                    <RotateCcw size={13} />
                    <span>Khôi phục mặc định</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveIgnorePatterns}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-accent px-3 py-1 text-xs font-semibold text-white hover:bg-accent-hover"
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
                className="mt-3 w-full rounded-xl border border-line bg-ground px-3 py-2 font-mono text-xs leading-relaxed text-ink outline-none focus:border-accent"
              />
              <p className="mt-1.5 text-[11px] text-ink-muted">
                Mỗi dòng 1 mẫu: <code>node_modules</code>, <code>*.mp4</code>, <code>*.log</code>,{' '}
                <code>cache/</code>, <code>temp/secret</code>. Hỗ trợ <code>*</code>, <code>?</code>{' '}
                và comment <code>#</code>.
              </p>
            </div>

            {/* Per-User Sync History */}
            <SyncHistory
              history={history}
              handleClearHistory={handleClearHistory}
            />
          </>
        )}
      </section>

      {/* Section 2: Rust Squoosh Image Compression Pipeline */}
      <CompressionSettings
        sessionAutoCompress={sessionAutoCompress}
        onSessionAutoCompressChange={onSessionAutoCompressChange}
        isAdmin={isAdmin}
        draftConfig={draftConfig}
        setDraftConfig={setDraftConfig}
        savingConfig={savingConfig}
        handleSaveGlobalConfig={handleSaveGlobalConfig}
        testFileInputRef={testFileInputRef}
        setTestSourceFile={setTestSourceFile}
        setTestResult={setTestResult}
        testSourceFile={testSourceFile}
        testingMode={testingMode}
        handleRunCompressionTest={handleRunCompressionTest}
        canUpload={canUpload}
        testResult={testResult}
        savingToDrive={savingToDrive}
        handleSaveCompressedToDrive={handleSaveCompressedToDrive}
      />

      {/* Section 3: Quota & Backend Breakdown */}
      <StorageUsage
        quota={quota}
        clampedPercent={clampedPercent}
      />
    </div>
  )
}
