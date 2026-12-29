import { getApiBaseUrl, getAuthToken } from '@/shared/lib/apiClient'

export function isTrustedApiUrl(rawUrl: string): boolean {
  const trimmed = (rawUrl || '').trim()
  if (!trimmed) return false
  if (trimmed.startsWith('/api/')) return true
  const apiBase = getApiBaseUrl()
  if (!apiBase && typeof window === 'undefined') return false
  try {
    const baseOrigin = new URL(apiBase || window.location.origin).origin
    const parsed = new URL(trimmed, baseOrigin)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
    return parsed.origin === baseOrigin
  } catch {
    return false
  }
}

export async function ensureSafePdfBlob(blob: Blob): Promise<Blob> {
  const header = new Uint8Array(await blob.slice(0, 5).arrayBuffer())
  const isPdfMagic =
    header.length >= 5 &&
    header[0] === 0x25 && // %
    header[1] === 0x50 && // P
    header[2] === 0x44 && // D
    header[3] === 0x46 && // F
    header[4] === 0x2d    // -
  if (!isPdfMagic) {
    throw new Error('Nội dung tệp không phải PDF hợp lệ (%PDF-). Đã chặn xem trước để bảo mật.')
  }
  return new Blob([blob], { type: 'application/pdf' })
}

export async function ensureSafeRasterImageBlob(blob: Blob, fallbackMime = ''): Promise<Blob> {
  const mime = (blob.type || fallbackMime || '').toLowerCase()
  if (mime.includes('svg') || mime.includes('html') || mime.includes('xml')) {
    throw new Error('Không xem trước trực tiếp tệp SVG/HTML vì lý do bảo mật. Vui lòng tải xuống.')
  }
  const headText = new TextDecoder('utf-8', { fatal: false }).decode(
    await blob.slice(0, 256).arrayBuffer(),
  ).trimStart().toLowerCase()
  if (headText.startsWith('<!doctype html') || headText.startsWith('<html') || headText.startsWith('<svg') || headText.startsWith('<?xml')) {
    throw new Error('Nội dung ảnh chứa thẻ HTML/SVG không an toàn. Đã chặn xem trước.')
  }
  return blob
}

export function saveBlob(blob: Blob, fileName: string): void {
  const objectUrl = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = objectUrl
  anchor.download = fileName
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
}

export async function fetchAuthenticatedBlob(url: string, errorLabel = 'Không thể tải tệp'): Promise<Blob> {
  const trusted = isTrustedApiUrl(url)
  const token = trusted ? getAuthToken() : null
  const headers: HeadersInit = token ? { Authorization: `Bearer ${token}` } : {}
  const response = await fetch(url, { headers })
  if (!response.ok) {
    throw new Error(`${errorLabel} (${response.status})`)
  }
  return await response.blob()
}
