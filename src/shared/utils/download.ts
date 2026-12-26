import { getAuthToken } from '@/shared/lib/apiClient'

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
  const token = getAuthToken()
  const headers: HeadersInit = token ? { Authorization: `Bearer ${token}` } : {}
  const response = await fetch(url, { headers })
  if (!response.ok) {
    throw new Error(`${errorLabel} (${response.status})`)
  }
  return await response.blob()
}
