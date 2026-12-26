import { useEffect, useState } from 'react'
import { CheckCircle2, Copy, Download, RefreshCw, ShieldCheck, Smartphone, Sparkles } from 'lucide-react'
import toast from 'react-hot-toast'

export const APP_APK_VERSION = '2.3.0'
const APK_URL = 'https://github.com/ddooxthawsng/note/releases/latest/download/Tool-debug.apk'
const GITHUB_LATEST_API = 'https://api.github.com/repos/ddooxthawsng/note/releases/latest'

interface LatestReleaseInfo {
  tagName: string
  publishedAt?: string
  apkSizeBytes?: number
  downloadUrl: string
  htmlUrl?: string
}

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => Number.parseInt(n, 10) || 0)
  const pb = b.replace(/^v/i, '').split('.').map((n) => Number.parseInt(n, 10) || 0)
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i += 1) {
    if ((pa[i] ?? 0) > (pb[i] ?? 0)) return 1
    if ((pa[i] ?? 0) < (pb[i] ?? 0)) return -1
  }
  return 0
}

function formatBytesMb(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes)) return ''
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export default function DownloadAppPage() {
  const [release, setRelease] = useState<LatestReleaseInfo | null>(null)
  const [checking, setChecking] = useState(false)

  async function checkLatestRelease(manual = false) {
    setChecking(true)
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 6000)
    try {
      const res = await fetch(GITHUB_LATEST_API, {
        headers: { Accept: 'application/vnd.github+json' },
        signal: controller.signal,
      })
      if (!res.ok) return
      const data = (await res.json()) as {
        tag_name?: string
        published_at?: string
        html_url?: string
        assets?: Array<{ name?: string; size?: number; browser_download_url?: string }>
      }
      if (!data.tag_name) return
      const apkAsset = data.assets?.find((a) => (a.name || '').toLowerCase().endsWith('.apk'))
      const info: LatestReleaseInfo = {
        tagName: data.tag_name,
        publishedAt: data.published_at,
        apkSizeBytes: apkAsset?.size,
        downloadUrl: apkAsset?.browser_download_url || APK_URL,
        htmlUrl: data.html_url,
      }
      setRelease(info)
      if (manual) {
        if (compareSemver(info.tagName, APP_APK_VERSION) > 0) {
          toast.success(`Đã có bản APK mới: ${info.tagName}`)
        } else {
          toast.success(`Đang ở bản mới nhất (${info.tagName})`)
        }
      }
    } catch {
      if (manual) toast.error('Không kiểm tra được bản cập nhật lúc này.')
    } finally {
      window.clearTimeout(timer)
      setChecking(false)
    }
  }

  useEffect(() => {
    void checkLatestRelease(false)
  }, [])

  const downloadHref = release?.downloadUrl || APK_URL
  const hasNewer = Boolean(release && compareSemver(release.tagName, APP_APK_VERSION) > 0)

  async function handleCopyLink() {
    await navigator.clipboard.writeText(downloadHref)
    toast.success('Đã copy link tải APK!')
  }

  return (
    <div className="w-full flex-1 overflow-y-auto p-4 sm:p-6 lg:px-8 animate-fade-in-up">
      <div className="flex w-full flex-col gap-6">
        <section className="rounded-2xl border border-hairline/80 bg-canvas-card/85 p-6 sm:p-8 backdrop-blur-xl shadow-lg dark:border-gray-800/80 dark:bg-dark-elevated/85">
          <div className="flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-4">
              <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-tr from-primary to-accent-teal text-white shadow-md">
                <Smartphone size={28} />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-0.5 text-[11px] font-semibold text-primary">
                    <Sparkles size={11} /> Android APK (100% Rust · Tauri v2) · v{APP_APK_VERSION}
                  </span>
                  {release && (
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                        hasNewer
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-canvas-soft text-ink-muted dark:bg-dark'
                      }`}
                    >
                      {hasNewer ? `Có bản mới ${release.tagName}` : `Release ${release.tagName}`}
                      {release.apkSizeBytes ? ` · ${formatBytesMb(release.apkSizeBytes)}` : ''}
                    </span>
                  )}
                </div>
                <h1 className="mt-1.5 text-2xl sm:text-3xl font-serif font-normal text-ink dark:text-gray-100">
                  Tool Mobile App
                </h1>
                <p className="mt-1 text-sm text-ink-muted">
                  Shell Android viết hoàn toàn bằng Rust + Tauri v2, đồng bộ đầy đủ toàn bộ tính năng web mới nhất (PC bật tự hiện Online theo Account, tự attach log build đang chạy, Bottom-Sheet Terminal, Tự đẩy K8s idempotent, Shell/API curl, AI Path, Notes, Chat &amp; Kho lưu trữ).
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
              <a
                href={downloadHref}
                target="_blank"
                rel="noopener noreferrer"
                download="Tool-debug.apk"
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3 text-sm font-semibold text-white shadow-md transition hover:bg-primary-hover active:scale-95"
              >
                <Download size={18} />
                {hasNewer ? `Tải bản mới ${release?.tagName}` : 'Tải APK cho Android'}
              </a>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyLink()}
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-hairline bg-canvas/80 px-4 py-2 text-xs font-semibold text-ink-body transition hover:border-primary hover:text-primary dark:border-gray-800 dark:bg-dark/80 dark:text-gray-300"
                >
                  <Copy size={14} />
                  Copy link tải
                </button>
                <button
                  type="button"
                  disabled={checking}
                  onClick={() => void checkLatestRelease(true)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-hairline bg-canvas/80 px-3 py-2 text-xs font-semibold text-ink-body transition hover:border-primary hover:text-primary disabled:opacity-50 dark:border-gray-800 dark:bg-dark/80 dark:text-gray-300"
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
          <section className="rounded-2xl border border-hairline/80 bg-canvas-card/80 p-5 backdrop-blur-xl dark:border-gray-800/80 dark:bg-dark-elevated/80">
            <h2 className="mb-3 flex items-center gap-2 font-serif text-lg font-medium text-ink dark:text-gray-100">
              <CheckCircle2 size={18} className="text-success" /> Tính năng nổi bật (v{APP_APK_VERSION})
            </h2>
            <ul className="space-y-2 text-sm text-ink-body dark:text-gray-300">
              <li>• PC bật là tự kết nối Cloud Relay &amp; hiện <strong>Online</strong> theo đúng Account — đồng bộ 2 chiều workspaceRoot / pathOverrides</li>
              <li>• Mở lại app điện thoại tự attach log build đang chạy (<code>list_runs</code>), thanh trạng thái nổi ở đáy + Terminal Bottom-Sheet &amp; nút Dừng 1 chạm</li>
              <li>• Đổi PC Online / Offline ngay trên đầu trang, trong Quick Command và Shell/API (curl) — hỗ trợ retry từng bước combo &amp; AI tự tìm Workspace Path</li>
              <li>• Tự động đẩy K8s idempotent, tự quét lại K8s, Chuẩn Android WindowInsets, Notes, Chat realtime, AI đa nguồn &amp; Kho lưu trữ Cloudflare</li>
            </ul>
          </section>

          <section className="rounded-2xl border border-hairline/80 bg-canvas-card/80 p-5 backdrop-blur-xl dark:border-gray-800/80 dark:bg-dark-elevated/80">
            <h2 className="mb-3 flex items-center gap-2 font-serif text-lg font-medium text-ink dark:text-gray-100">
              <ShieldCheck size={18} className="text-primary" /> Hướng dẫn cài đặt
            </h2>
            <ol className="space-y-2 text-sm text-ink-body dark:text-gray-300">
              <li>1. Bấm <strong>Tải APK cho Android</strong> để tải file <code className="rounded bg-canvas-soft px-1.5 py-0.5 text-xs dark:bg-dark">Tool-debug.apk</code>.</li>
              <li>2. Mở file APK vừa tải trên điện thoại Android.</li>
              <li>3. Nếu được hỏi, bật quyền <strong>Cho phép cài đặt từ nguồn này</strong>.</li>
              <li>4. Đăng nhập bằng Email/Mật khẩu đã được Admin cấp duyệt.</li>
            </ol>
          </section>
        </div>
      </div>
    </div>
  )
}
