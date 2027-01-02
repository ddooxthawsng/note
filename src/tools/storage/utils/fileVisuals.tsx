import {
  File as FileIcon,
  FileArchive,
  FileCode2,
  FileImage,
  FileText,
  Film,
  Music,
} from 'lucide-react'
import type { StorageFile } from '../types'

export function getStorageFileMimeIcon(file: StorageFile, size = 18) {
  const mime = (file.mimeType || '').toLowerCase()
  const name = file.fileName.toLowerCase()

  if (mime.startsWith('image/') || /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/.test(name)) {
    return <FileImage size={size} className="shrink-0 text-status-ok" />
  }
  if (mime === 'application/pdf' || name.endsWith('.pdf')) {
    return <FileText size={size} className="shrink-0 text-status-err" />
  }
  if (mime.startsWith('video/') || /\.(mp4|webm|mkv|mov|avi)$/.test(name)) {
    return <Film size={size} className="shrink-0 text-accent-text" />
  }
  if (mime.startsWith('audio/') || /\.(mp3|wav|ogg|flac|m4a)$/.test(name)) {
    return <Music size={size} className="shrink-0 text-status-warn" />
  }
  if (/\.(zip|rar|7z|tar|gz|bz2)$/.test(name) || mime.includes('zip') || mime.includes('archive')) {
    return <FileArchive size={size} className="shrink-0 text-status-warn" />
  }
  if (
    mime.startsWith('text/') ||
    /\.(ts|tsx|js|jsx|json|md|py|rs|ps1|sh|css|html|yml|yaml|sql)$/.test(name)
  ) {
    return <FileCode2 size={size} className="shrink-0 text-accent-text" />
  }
  return <FileIcon size={size} className="shrink-0 text-ink-muted" />
}
