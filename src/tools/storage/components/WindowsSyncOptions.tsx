import {
  ArrowLeftRight,
  CheckCircle2, Loader2, Unlink
} from 'lucide-react'
import CustomSelect from '@/shared/components/CustomSelect'
import type {
  WinSyncDirection, WinSyncTargetConfig
} from '../types'
import {
  formatIgnorePatterns, saveWindowsSyncIgnorePatterns, type WinDirectoryHandle,
  type WinSyncProgress
} from '../windowsSyncService'


const AUTO_SYNC_INTERVAL_OPTIONS = [
  { value: '0', label: 'Tắt tự động' },
  { value: '300', label: 'Mỗi 5 phút' },
  { value: '900', label: 'Mỗi 15 phút' },
  { value: '1800', label: 'Mỗi 30 phút' },
  { value: '3600', label: 'Mỗi 1 giờ' },
]

interface Props {
  linkedWinDir: { handle: WinDirectoryHandle; name: string; }
  handleUnlinkWindowsFolder: () => Promise<void>
  direction: WinSyncDirection
  setDirection: React.Dispatch<React.SetStateAction<WinSyncDirection>>
  canUpload: boolean
  syncingWin: boolean
  profileUid: string
  parsedIgnoreRules: string[]
  setIgnoreText: React.Dispatch<React.SetStateAction<string>>
  onRunWindowsSync: (handle: WinDirectoryHandle, direction: WinSyncDirection, quiet?: boolean, targetOverride?: WinSyncTargetConfig) => Promise<void>
  syncTarget: WinSyncTargetConfig
  autoSyncIntervalSec: number
  updateAutoSyncInterval: (nextSec: number) => void
  winProgress: WinSyncProgress | null
}

export function WindowsSyncOptions({
  linkedWinDir,
  handleUnlinkWindowsFolder,
  direction,
  setDirection,
  canUpload,
  syncingWin,
  profileUid,
  parsedIgnoreRules,
  setIgnoreText,
  onRunWindowsSync,
  syncTarget,
  autoSyncIntervalSec,
  updateAutoSyncInterval,
  winProgress,
}: Props) {
  return (
    <div className="mt-4 space-y-3 rounded-xl border border-line bg-ground p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-2 rounded-full border border-status-ok/30 bg-status-ok/15 px-3 py-1 text-xs font-medium text-status-ok">
          <CheckCircle2 size={13} />
          <span>Đã liên kết: {linkedWinDir.name}</span>
        </div>
        <button
          type="button"
          onClick={() => void handleUnlinkWindowsFolder()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-status-err/30 bg-status-err/10 px-3 py-1.5 text-xs font-medium text-status-err hover:bg-status-err/20"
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
          className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-status-ok px-4 py-2 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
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
            <span className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-status-ok/40 bg-status-ok/10 px-3 py-1.5 text-xs font-medium text-status-ok">
              <span className="h-2 w-2 rounded-full bg-status-ok animate-pulse" />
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
        <div className="space-y-1.5 rounded-lg border border-line bg-rail px-3 py-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate font-medium text-ink">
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
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-active">
            <div
              className="h-full rounded-full bg-status-ok transition-all"
              style={{
                width: `${winProgress.total > 0 ? Math.min(100, Math.round((winProgress.current / winProgress.total) * 100)) : 0}%`,
              }}
            />
          </div>
        </div>
      )}
    </div>
  )
}
