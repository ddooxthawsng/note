import toast from 'react-hot-toast'
import {
  initRustCore,
  isRustCoreReady,
  rustBuildZipBytes,
  rustSanitizeRelativePath,
} from '@/shared/wasm/rustCore'
import type { GeneratedStackFile, SkillItem, StackExportOptions } from './types'
import {
  ABSTRACT_ARCH_LAYERS,
  analyzeConflictTree,
  buildSkillsIndexMarkdown,
  EXPORT_STACK_PRESETS,
  filterCoarseCandidateSkills,
  filterSkillsForExport,
  generateStackFiles as generateStackFilesPure,
  partitionSkillsForFeBe,
  sanitizeRelativePathPure,
  sanitizeSlug,
  STACK_DISPLAY_LABELS,
  STACK_GROUPS,
  type ConflictForkNode,
  type ConflictModeOption,
  type ConflictTreeAnalysis,
} from './vaultGenerator'

export {
  ABSTRACT_ARCH_LAYERS,
  analyzeConflictTree,
  buildSkillsIndexMarkdown,
  EXPORT_STACK_PRESETS,
  filterCoarseCandidateSkills,
  filterSkillsForExport,
  partitionSkillsForFeBe,
  sanitizeSlug,
  STACK_DISPLAY_LABELS,
  STACK_GROUPS,
  type ConflictForkNode,
  type ConflictModeOption,
  type ConflictTreeAnalysis,
}

interface FileSystemWritableFileStreamLike {
  write: (data: string | BufferSource | Blob) => Promise<void>
  close: () => Promise<void>
}

interface FileSystemFileHandleLike {
  createWritable: () => Promise<FileSystemWritableFileStreamLike>
}

interface FileSystemDirectoryHandleLike {
  getDirectoryHandle: (
    name: string,
    options?: { create?: boolean },
  ) => Promise<FileSystemDirectoryHandleLike>
  getFileHandle: (
    name: string,
    options?: { create?: boolean },
  ) => Promise<FileSystemFileHandleLike>
}

interface WindowWithDirectoryPicker extends Window {
  showDirectoryPicker?: (options?: {
    mode?: 'read' | 'readwrite'
  }) => Promise<FileSystemDirectoryHandleLike>
}

/** Sanitize a relative export path, rejecting traversal, backslashes, drive letters, and leading slashes. */
export function sanitizeRelativePath(rawPath: string): string | null {
  const trimmed = rawPath.trim()
  if (!trimmed) return null

  try {
    const wasmSanitized = rustSanitizeRelativePath(trimmed)
    if (wasmSanitized !== null) {
      return wasmSanitized || null
    }
  } catch {
    return null
  }

  return sanitizeRelativePathPure(trimmed)
}

export function generateStackFiles(
  options: StackExportOptions,
  allSkills: SkillItem[],
): GeneratedStackFile[] {
  return generateStackFilesPure(options, allSkills).filter(
    (f) => sanitizeRelativePath(f.path) !== null,
  )
}

export async function downloadStackZip(
  files: GeneratedStackFile[],
  zipName: string,
): Promise<boolean> {
  if (files.length === 0) {
    toast.error('Không có file nào để đóng gói')
    return false
  }

  const sanitizedFiles = files
    .map((f) => {
      const cleanPath = sanitizeRelativePath(f.path)
      return cleanPath ? { path: cleanPath, content: f.content } : null
    })
    .filter((f): f is GeneratedStackFile => f !== null)

  if (!isRustCoreReady()) {
    await initRustCore()
  }

  let zipBytes: Uint8Array | null = null
  try {
    zipBytes = rustBuildZipBytes(JSON.stringify(sanitizedFiles))
  } catch {
    zipBytes = null
  }
  if (!zipBytes) {
    toast.error(
      'Rust/WASM ZIP builder chưa sẵn sàng. Vui lòng tải lại trang hoặc dùng Export Folder.',
    )
    return false
  }

  const safeZipBase = sanitizeSlug(zipName) || 'agent-stack'
  const fileName = safeZipBase.endsWith('.zip') ? safeZipBase : `${safeZipBase}-skills-vault.zip`
  const arrayCopy = new Uint8Array(zipBytes.length)
  arrayCopy.set(zipBytes)
  const blob = new Blob([arrayCopy], { type: 'application/zip' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
  return true
}

export async function exportStackToDirectory(
  files: GeneratedStackFile[],
): Promise<number> {
  if (files.length === 0) {
    throw new Error('Không có file nào để xuất')
  }

  const win = window as WindowWithDirectoryPicker
  if (typeof win.showDirectoryPicker !== 'function') {
    toast.error('Trình duyệt không hỗ trợ File System Access API. Hãy dùng nút Download .zip.')
    return 0
  }

  const rootHandle = await win.showDirectoryPicker({ mode: 'readwrite' })
  let written = 0

  for (const file of files) {
    const cleanPath = sanitizeRelativePath(file.path)
    if (!cleanPath) {
      throw new Error(`Đường dẫn không hợp lệ: ${file.path}`)
    }
    const parts = cleanPath.split('/')
    const fileName = parts.pop()
    if (!fileName) continue

    let dir = rootHandle
    for (const segment of parts) {
      dir = await dir.getDirectoryHandle(segment, { create: true })
    }

    const fileHandle = await dir.getFileHandle(fileName, { create: true })
    const writable = await fileHandle.createWritable()
    await writable.write(file.content)
    await writable.close()
    written += 1
  }

  return written
}
