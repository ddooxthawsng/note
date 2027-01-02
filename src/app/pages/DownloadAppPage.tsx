import { useEffect } from 'react'
import { CheckCircle2, Copy, Download, RefreshCw, ShieldCheck, Sparkles, Zap } from 'lucide-react'
import toast from 'react-hot-toast'
import { FaroMark } from '@/shared/components/FaroLogo'
import { useAppUpdateStore } from '@/shared/store/appUpdateStore'
import {
  APK_LATEST_DOWNLOAD_URL,
  APP_APK_VERSION,
  compareSemver,
  formatBytesMb,
} from '@/shared/utils/semver'

export { APP_APK_VERSION }

export default function DownloadAppPage() {
  const installedVersion = useAppUpdateStore((s) => s.installedVersion)
  const isAndroidApk = useAppUpdateStore((s) => s.isAndroidApk)
  const release = useAppUpdateStore((s) => s.release)
  const status = useAppUpdateStore((s) => s.status)
  const percent = useAppUpdateStore((s) => s.percent)
  const downloadedMb = useAppUpdateStore((s) => s.downloadedMb)
  const totalMb = useAppUpdateStore((s) => s.totalMb)
  const checkForUpdate = useAppUpdateStore((s) => s.checkForUpdate)
  const quickUpdate = useAppUpdateStore((s) => s.quickUpdate)

  useEffect(() => {
    void checkForUpdate(false)
  }, [checkForUpdate])

  const checking = status === 'checking'
  const downloading = status === 'downloading'
  const downloadHref = release?.downloadUrl || APK_LATEST_DOWNLOAD_URL
  const hasNewer = Boolean(release && compareSemver(release.tagName, installedVersion) > 0)

  async function handleCopyLink() {
    await navigator.clipboard.writeText(downloadHref)
    toast.success('Đã copy link tải APK!')
  }

  return (
    <div className="w-full flex-1 overflow-y-auto p-4 sm:p-6 lg:px-8 animate-fade-in-up">
      <div className="flex w-full flex-col gap-6">
        <section className="rounded-2xl border border-line bg-panel p-6 sm:p-8 shadow-lg">
          <div className="flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-4">
              <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-line bg-rail">
                <FaroMark size={48} />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-accent/10 px-2.5 py-0.5 text-[11px] font-semibold text-accent-text">
                    <Sparkles size={11} /> Android APK (100% Rust · Tauri v2) · v{installedVersion}
                  </span>
                  {release && (
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                        hasNewer
                          ? 'bg-status-ok-soft text-status-ok'
                          : 'bg-rail text-ink-muted'
                      }`}
                    >
                      {hasNewer ? `Có bản mới ${release.tagName}` : `Release ${release.tagName}`}
                      {release.apkSizeBytes ? ` · ${formatBytesMb(release.apkSizeBytes)}` : ''}
                    </span>
                  )}
                </div>
                <h1 className="mt-1.5 font-display text-2xl sm:text-3xl font-semibold tracking-normal text-ink">
                  FARO Mobile App
                </h1>
                <p className="mt-1 text-sm text-ink-muted">
                  Đồng bộ trọn bộ web mới nhất: Agent Workspace M1–M6 (Multi-CLI, duyệt A1/A2 từ điện thoại, 7 workflow mặc định, gắn đặc tả Notes &amp; Tasks Pro), Build Tool v2, Notes, Chat realtime, AI &amp; Kho lưu trữ Cloudflare.
                </p>
                {release?.publishedAt && (
                  <p className="mt-1 text-xs text-ink-muted">
                    Cập nhật GitHub Release:{' '}
                    {new Date(release.publishedAt).toLocaleString('vi-VN')}
                  </p>
                )}
              </div>
            </div>

            <div className="flex flex-col gap-2 shrink-0">
              {isAndroidApk ? (
                <button
                  type="button"
                  disabled={downloading}
                  onClick={() => void quickUpdate({ force: !hasNewer })}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-accent px-5 py-3 text-sm font-semibold text-white shadow-md transition hover:bg-accent-hover active:scale-95 disabled:opacity-70"
                >
                  <Zap size={18} />
                  {downloading
                    ? `Đang tải ${percent}%`
                    : hasNewer
                      ? `Cập nhật nhanh ${release?.tagName}`
                      : `Cài lại bản ${release?.tagName || `v${APP_APK_VERSION}`}`}
                </button>
              ) : (
                <a
                  href={downloadHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  download="Tool-debug.apk"
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-accent px-5 py-3 text-sm font-semibold text-white shadow-md transition hover:bg-accent-hover active:scale-95"
                >
                  <Download size={18} />
                  {hasNewer ? `Tải bản mới ${release?.tagName}` : 'Tải APK cho Android'}
                </a>
              )}

              {downloading && (
                <div className="space-y-1">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-subtle">
                    <div
                      className="h-full bg-accent transition-all duration-200"
                      style={{ width: `${percent}%` }}
                    />
                  </div>
                  <p className="text-right font-mono text-[10px] text-ink-muted tabular-nums">
                    {downloadedMb.toFixed(1)}
                    {totalMb > 0 ? ` / ${totalMb.toFixed(1)}` : ''} MB
                  </p>
                </div>
              )}

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyLink()}
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-line bg-ground px-4 py-2 text-xs font-semibold text-ink-body transition hover:border-accent hover:text-accent-text"
                >
                  <Copy size={14} />
                  Copy link tải
                </button>
                <button
                  type="button"
                  disabled={checking}
                  onClick={() => void checkForUpdate(true)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-line bg-ground px-3 py-2 text-xs font-semibold text-ink-body transition hover:border-accent hover:text-accent-text disabled:opacity-50"
                  title="Kiểm tra bản APK mới trên GitHub Releases"
                >
                  <RefreshCw size={13} className={checking ? 'animate-spin' : ''} />
                  Kiểm tra
                </button>
              </div>
            </div>
          </div>
        </section>

        <div className="grid gap-4 sm:grid-cols-2">
          <section className="rounded-2xl border border-line bg-panel p-5">
            <h2 className="mb-3 flex items-center gap-2 text-lg font-medium text-ink">
              <CheckCircle2 size={18} className="text-status-ok" /> Tính năng nổi bật (v{APP_APK_VERSION})
            </h2>
            <ul className="space-y-2 text-sm text-ink-body">
              <li>• <strong>Cập nhật nhanh ngay trong app:</strong> tự kiểm tra GitHub Releases, tải nền có thanh tiến độ và mở trình cài đặt Android 1 chạm</li>
              <li>• <strong>Agent Workspace M1–M6:</strong> chọn đội Multi-CLI, 7 workflow mặc định, gắn đặc tả Notes/Tasks Pro, duyệt A1/A2 từ điện thoại, nút Dừng khẩn cấp</li>
              <li>• <strong>Tasks Pro, Kho lưu trữ Arke &amp; Sub-Admin RBAC:</strong> quản lý checklist, lọc nhanh file, phân quyền chi tiết</li>
              <li>• <strong>Build Tool v2:</strong> PC bật tự Online theo Account, tự attach log đang chạy, Bottom-Sheet Terminal &amp; K8s idempotent</li>
            </ul>
          </section>

          <section className="rounded-2xl border border-line bg-panel p-5">
            <h2 className="mb-3 flex items-center gap-2 text-lg font-medium text-ink">
              <ShieldCheck size={18} className="text-accent-text" /> Hướng dẫn cài đặt &amp; cập nhật
            </h2>
            <ol className="space-y-2 text-sm text-ink-body">
              <li>1. Nếu đã cài app trên Android: bấm nút <strong>Cập nhật</strong> ở thanh trên cùng hoặc trong <strong>Cài đặt</strong> để tải &amp; nâng cấp thẳng.</li>
              <li>2. Nếu cài mới: bấm <strong>Tải APK cho Android</strong> để tải <code className="rounded bg-rail px-1.5 py-0.5 text-xs">Tool-debug.apk</code>.</li>
              <li>3. Khi được hỏi, bật quyền <strong>Cho phép cài đặt từ nguồn này</strong>.</li>
              <li>4. Nút Back Android quay lại trang trước mượt mà; thanh hệ thống tự đồng bộ Sáng/Tối theo FARO.</li>
            </ol>
          </section>
        </div>
      </div>
    </div>
  )
}
