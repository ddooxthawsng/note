import { useEffect, useState, type ReactNode } from 'react'
import { ensureSafeRasterImageBlob } from '@/shared/utils/download'
import { fetchStorageBlob } from '../storageService'
import type { StorageFile } from '../types'

interface AuthStorageImageProps {
  file: StorageFile
  alt?: string
  className?: string
  fallback?: ReactNode
  onError?: () => void
}

const MAX_CACHED_THUMB_URLS = 80
const objectUrlCache = new Map<string, string>()

function getCachedUrl(key: string): string | null {
  const existing = objectUrlCache.get(key)
  if (!existing) return null
  // Refresh LRU position
  objectUrlCache.delete(key)
  objectUrlCache.set(key, existing)
  return existing
}

function setCachedUrl(key: string, url: string): void {
  if (objectUrlCache.has(key)) {
    const prev = objectUrlCache.get(key)
    if (prev && prev !== url) URL.revokeObjectURL(prev)
    objectUrlCache.delete(key)
  }
  objectUrlCache.set(key, url)
  while (objectUrlCache.size > MAX_CACHED_THUMB_URLS) {
    const oldestKey = objectUrlCache.keys().next().value
    if (!oldestKey) break
    const oldestUrl = objectUrlCache.get(oldestKey)
    if (oldestUrl) URL.revokeObjectURL(oldestUrl)
    objectUrlCache.delete(oldestKey)
  }
}

export default function AuthStorageImage({
  file,
  alt,
  className,
  fallback = null,
  onError,
}: AuthStorageImageProps) {
  const cacheKey = `${file.fileKey || file.id}:${file.updatedAt || file.sizeBytes}`
  const [src, setSrc] = useState<string | null>(() => getCachedUrl(cacheKey))
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    setFailed(false)
    if (!file.fileKey && !file.url) {
      setSrc(null)
      setFailed(true)
      return
    }
    const cached = getCachedUrl(cacheKey)
    if (cached) {
      setSrc(cached)
      return
    }

    let cancelled = false
    setSrc(null)
    void (async () => {
      try {
        const blob = await fetchStorageBlob(file)
        if (cancelled) return
        const safeBlob = await ensureSafeRasterImageBlob(blob, file.mimeType)
        if (cancelled) return
        const nextUrl = URL.createObjectURL(safeBlob)
        setCachedUrl(cacheKey, nextUrl)
        setSrc(nextUrl)
      } catch {
        if (!cancelled) {
          setFailed(true)
          onError?.()
        }
      }
    })()

    return () => {
      cancelled = true
    }
  }, [cacheKey, file.fileKey, file.url, file.mimeType])

  if (failed || !src) {
    return <>{fallback}</>
  }

  return (
    <img
      src={src}
      alt={alt ?? file.fileName}
      loading="lazy"
      onError={() => {
        setFailed(true)
        onError?.()
      }}
      className={className}
    />
  )
}
