import { create } from 'zustand'
import toast from 'react-hot-toast'
import {
  APK_LATEST_DOWNLOAD_URL,
  APP_APK_VERSION,
  compareSemver,
  GITHUB_LATEST_RELEASE_API,
  isAllowedApkUpdateUrl,
} from '@/shared/utils/semver'

export interface LatestReleaseInfo {
  tagName: string
  publishedAt?: string
  apkSizeBytes?: number
  downloadUrl: string
  htmlUrl?: string
}

export type AppUpdateStatus = 'idle' | 'checking' | 'downloading' | 'installing' | 'error'

interface FaroAndroidUpdaterBridge {
  getVersion: () => string
  openExternalUrl: (url: string) => boolean
  downloadAndInstall: (url: string, tagName: string) => string
}

interface ApkUpdateEventPayload {
  state?: 'downloading' | 'installing' | 'error'
  percent?: number
  downloadedMb?: number
  totalMb?: number
  message?: string
}

declare global {
  interface Window {
    FaroAndroidUpdater?: FaroAndroidUpdaterBridge
    __faroApkUpdateEvent?: (payload: ApkUpdateEventPayload) => void
  }
}

const AUTO_CHECK_COOLDOWN_MS = 15 * 60_000
let bridgeBound = false
let inFlightCheck: Promise<LatestReleaseInfo | null> | null = null

function getUpdaterBridge(): FaroAndroidUpdaterBridge | null {
  if (typeof window === 'undefined') return null
  return window.FaroAndroidUpdater ?? null
}

function detectAndroidApk(): boolean {
  if (typeof window === 'undefined') return false
  if (window.FaroAndroidUpdater) return true
  const isTauri = '__TAURI_INTERNALS__' in window
  return isTauri && /android/i.test(navigator.userAgent || '')
}

function readInstalledVersion(): string {
  try {
    const v = getUpdaterBridge()?.getVersion()
    if (v && v.trim()) return v.trim()
  } catch {
    /* fallback to bundled constant */
  }
  return APP_APK_VERSION
}

interface AppUpdateState {
  installedVersion: string
  isAndroidApk: boolean
  release: LatestReleaseInfo | null
  status: AppUpdateStatus
  percent: number
  downloadedMb: number
  totalMb: number
  lastError: string | null
  lastCheckedAt: number
  webUpdateReady: boolean
  checkForUpdate: (manual?: boolean) => Promise<LatestReleaseInfo | null>
  quickUpdate: (opts?: { force?: boolean; onOpenDownload?: () => void }) => Promise<void>
}

export const useAppUpdateStore = create<AppUpdateState>((set, get) => {
  if (typeof window !== 'undefined' && !bridgeBound) {
    bridgeBound = true
    window.__faroApkUpdateEvent = (payload) => {
      if (!payload || typeof payload !== 'object') return
      if (payload.state === 'downloading') {
        set({
          status: 'downloading',
          percent: Math.max(0, Math.min(100, Number(payload.percent) || 0)),
          downloadedMb: Number(payload.downloadedMb) || 0,
          totalMb: Number(payload.totalMb) || 0,
          lastError: null,
        })
      } else if (payload.state === 'installing') {
        set({ status: 'installing', percent: 100, lastError: null })
        toast.success(payload.message || 'Đang mở trình cài đặt Android...')
      } else if (payload.state === 'error') {
        const msg = payload.message || 'Không tải được bản cập nhật APK.'
        set({ status: 'error', lastError: msg })
        toast.error(msg)
      }
    }
  }

  return {
    installedVersion: readInstalledVersion(),
    isAndroidApk: detectAndroidApk(),
    release: null,
    status: 'idle',
    percent: 0,
    downloadedMb: 0,
    totalMb: 0,
    lastError: null,
    lastCheckedAt: 0,
    webUpdateReady: false,

    checkForUpdate: async (manual = false) => {
      const now = Date.now()
      const state = get()
      if (
        !manual &&
        state.lastCheckedAt > 0 &&
        now - state.lastCheckedAt < AUTO_CHECK_COOLDOWN_MS
      ) {
        return state.release
      }
      if (inFlightCheck) return inFlightCheck

      const run = async (): Promise<LatestReleaseInfo | null> => {
        const currentInstalled = readInstalledVersion()
        set((prev) => ({
          installedVersion: currentInstalled,
          isAndroidApk: detectAndroidApk(),
          status: prev.status === 'downloading' || prev.status === 'installing' ? prev.status : 'checking',
          lastError: null,
        }))

        // Check web PWA Service Worker update in parallel when not inside Tauri.
        const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
        if (!isTauri && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
          void navigator.serviceWorker
            .getRegistration()
            .then(async (reg) => {
              if (!reg) return
              await reg.update()
              if (reg.waiting || reg.installing) {
                set({ webUpdateReady: true })
              }
            })
            .catch(() => {
              /* ignore SW update check error */
            })
        }

        const controller = new AbortController()
        const timer = window.setTimeout(() => controller.abort(), 6000)
        try {
          const res = await fetch(GITHUB_LATEST_RELEASE_API, {
            headers: { Accept: 'application/vnd.github+json' },
            signal: controller.signal,
            cache: 'no-store',
          })
          if (!res.ok) {
            set((prev) => ({
              status: prev.status === 'checking' ? 'idle' : prev.status,
              lastCheckedAt: Date.now(),
            }))
            if (manual) toast.error('Không kiểm tra được bản cập nhật lúc này.')
            return null
          }
          const data = (await res.json()) as {
            tag_name?: string
            published_at?: string
            html_url?: string
            assets?: Array<{ name?: string; size?: number; browser_download_url?: string }>
          }
          if (!data.tag_name) {
            set((prev) => ({
              status: prev.status === 'checking' ? 'idle' : prev.status,
              lastCheckedAt: Date.now(),
            }))
            return null
          }
          const apkAsset = data.assets?.find((a) => (a.name || '').toLowerCase().endsWith('.apk'))
          const candidateUrl = apkAsset?.browser_download_url || APK_LATEST_DOWNLOAD_URL
          const info: LatestReleaseInfo = {
            tagName: data.tag_name,
            publishedAt: data.published_at,
            apkSizeBytes: apkAsset?.size,
            downloadUrl: isAllowedApkUpdateUrl(candidateUrl) ? candidateUrl : APK_LATEST_DOWNLOAD_URL,
            htmlUrl: data.html_url,
          }
          set((prev) => ({
            release: info,
            lastCheckedAt: Date.now(),
            status: prev.status === 'checking' ? 'idle' : prev.status,
          }))
          if (manual) {
            if (compareSemver(info.tagName, currentInstalled) > 0) {
              toast.success(`Đã có bản APK mới: ${info.tagName}`)
            } else {
              toast.success(`Đang ở bản mới nhất (${info.tagName})`)
            }
          }
          return info
        } catch {
          set((prev) => ({
            status: prev.status === 'checking' ? 'idle' : prev.status,
            lastCheckedAt: Date.now(),
          }))
          if (manual) toast.error('Không kiểm tra được bản cập nhật lúc này.')
          return null
        } finally {
          window.clearTimeout(timer)
          inFlightCheck = null
        }
      }

      inFlightCheck = run()
      return inFlightCheck
    },

    quickUpdate: async (opts = {}) => {
      const bridge = getUpdaterBridge()
      const currentState = get()
      if (currentState.status === 'downloading') {
        toast('Đang tải bản cập nhật APK...')
        return
      }

      const info = (await get().checkForUpdate(false)) ?? get().release
      const installed = readInstalledVersion()
      const targetUrl = info?.downloadUrl || APK_LATEST_DOWNLOAD_URL
      const targetTag = info?.tagName || `v${APP_APK_VERSION}`
      const hasNewer = Boolean(info && compareSemver(info.tagName, installed) > 0)

      if (bridge) {
        if (!hasNewer && !opts.force) {
          toast.success(`Bạn đang dùng bản mới nhất (${targetTag}).`)
          return
        }
        const code = bridge.downloadAndInstall(targetUrl, targetTag)
        if (code === 'STARTED') {
          set({ status: 'downloading', percent: 0, downloadedMb: 0, totalMb: 0, lastError: null })
          toast.success(`Bắt đầu tải ${targetTag}...`)
        } else if (code === 'NEED_INSTALL_PERMISSION') {
          toast.error('Hãy bật "Cho phép cài đặt ứng dụng từ nguồn này" rồi bấm Cập nhật lại.')
        } else if (code === 'BUSY') {
          toast('Đang tải bản cập nhật...')
        } else {
          bridge.openExternalUrl(targetUrl)
          toast.error('Đã mở trình duyệt để tải APK thủ công.')
        }
        return
      }

      // Web / PWA path: refresh service worker or open download page for newer APK.
      if (get().webUpdateReady) {
        toast.success('Đang tải phiên bản web mới nhất...')
        window.setTimeout(() => window.location.reload(), 400)
        return
      }
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        try {
          const reg = await navigator.serviceWorker.getRegistration()
          if (reg) {
            await reg.update()
            if (reg.waiting || reg.installing) {
              toast.success('Phát hiện bản web mới — đang tải lại...')
              window.setTimeout(() => window.location.reload(), 500)
              return
            }
          }
        } catch {
          /* fall through */
        }
      }
      if (hasNewer) {
        toast.success(`Có bản Android APK mới (${targetTag}).`)
        opts.onOpenDownload?.()
      } else {
        toast.success(`Đang ở bản mới nhất (${targetTag}).`)
      }
    },
  }
})
