export const APP_APK_VERSION = '2.4.0'
export const APK_LATEST_DOWNLOAD_URL =
  'https://github.com/ddooxthawsng/note/releases/latest/download/Tool-debug.apk'
export const GITHUB_LATEST_RELEASE_API =
  'https://api.github.com/repos/ddooxthawsng/note/releases/latest'

export function compareSemver(a: string, b: string): number {
  const pa = String(a || '')
    .replace(/^v/i, '')
    .split('.')
    .map((n) => Number.parseInt(n, 10) || 0)
  const pb = String(b || '')
    .replace(/^v/i, '')
    .split('.')
    .map((n) => Number.parseInt(n, 10) || 0)
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i += 1) {
    if ((pa[i] ?? 0) > (pb[i] ?? 0)) return 1
    if ((pa[i] ?? 0) < (pb[i] ?? 0)) return -1
  }
  return 0
}

export function isAllowedApkUpdateUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:') return false
    const host = parsed.hostname.toLowerCase()
    if (host === 'github.com') {
      return parsed.pathname.startsWith('/ddooxthawsng/note/')
    }
    return (
      host === 'objects.githubusercontent.com' ||
      host === 'release-assets.githubusercontent.com' ||
      host.endsWith('.githubusercontent.com')
    )
  } catch {
    return false
  }
}

export function formatBytesMb(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return ''
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
