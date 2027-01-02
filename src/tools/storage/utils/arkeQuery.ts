export type StorageFileCategory =
  | 'image'
  | 'video'
  | 'audio'
  | 'doc'
  | 'archive'
  | 'code'
  | 'other'

export interface ArkeFileLike {
  id: string
  fileName: string
  mimeType: string
  sizeBytes: number
  folderId?: string | null
  tags?: string[]
  isStarred?: boolean
  isDeleted?: boolean
  createdAt?: number
  updatedAt?: number
}

export interface ArkeFolderLike {
  id: string
  parentId: string | null
}

export interface SizeFilter {
  op: '>' | '<' | '>=' | '<=' | '='
  bytes: number
}

export interface ParsedArkeQuery {
  exts: string[]
  types: StorageFileCategory[]
  sizeFilters: SizeFilter[]
  modifiedWithinDays: number | null
  tags: string[]
  isStarred: boolean | null
  textTerms: string[]
}

export interface FolderTreeStat {
  totalBytes: number
  fileCount: number
  directFileCount: number
  subfolderCount: number
}

export type BatchRenameMode = 'replace' | 'template' | 'affix'

export interface BatchRenameOptions {
  mode: BatchRenameMode
  find?: string
  replace?: string
  useRegex?: boolean
  caseSensitive?: boolean
  prefix?: string
  suffix?: string
  template?: string
  startIndex?: number
  keepExtension?: boolean
}

export interface BatchRenamePreviewItem {
  id: string
  oldName: string
  newName: string
  changed: boolean
  error?: string
  collision?: boolean
}

export interface BatchRenameResult {
  items: BatchRenamePreviewItem[]
  hasCollisions: boolean
  regexError?: string
  undoPayload: Array<{ id: string; fileName: string }>
}

export interface DuplicateGroup<T extends ArkeFileLike = ArkeFileLike> {
  key: string
  matchType: 'exact_name_size' | 'same_size_mime'
  sizeBytes: number
  files: T[]
  wastedBytes: number
}

export interface CategoryInsight {
  category: StorageFileCategory
  count: number
  bytes: number
}

export interface StorageInsights<T extends ArkeFileLike = ArkeFileLike> {
  totalFiles: number
  totalBytes: number
  duplicateGroups: Array<DuplicateGroup<T>>
  potentialDuplicateBytes: number
  categories: CategoryInsight[]
  largestFiles: T[]
}

export interface PhotoTimelineGroup<T extends ArkeFileLike = ArkeFileLike> {
  monthKey: string
  label: string
  files: T[]
}

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'bmp', 'ico', 'heic', 'heif'])
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'm4v', 'ogv', 'mkv', 'avi'])
const AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac', 'opus', 'wma'])
const DOC_EXTS = new Set(['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'txt', 'md', 'csv', 'tsv', 'rtf'])
const ARCHIVE_EXTS = new Set(['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'tgz'])
const CODE_EXTS = new Set([
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'json', 'yml', 'yaml', 'xml', 'toml',
  'ini', 'conf', 'env', 'rs', 'py', 'go', 'java', 'kt', 'swift', 'c', 'cpp', 'h',
  'cs', 'rb', 'php', 'sql', 'sh', 'ps1', 'bat', 'css', 'scss', 'html', 'vue', 'svelte',
])

export function getFileExtension(fileName: string): string {
  const idx = fileName.lastIndexOf('.')
  if (idx <= 0 || idx === fileName.length - 1) return ''
  return fileName.slice(idx + 1).toLowerCase()
}

export function splitFileNameExt(fileName: string): { stem: string; ext: string } {
  const idx = fileName.lastIndexOf('.')
  if (idx <= 0) return { stem: fileName, ext: '' }
  return { stem: fileName.slice(0, idx), ext: fileName.slice(idx) }
}

export function getFileCategory(file: Pick<ArkeFileLike, 'fileName' | 'mimeType'>): StorageFileCategory {
  const mime = (file.mimeType || '').toLowerCase()
  const ext = getFileExtension(file.fileName)

  if (mime.startsWith('image/') || IMAGE_EXTS.has(ext)) return 'image'
  if (mime.startsWith('video/') || VIDEO_EXTS.has(ext)) return 'video'
  if (mime.startsWith('audio/') || AUDIO_EXTS.has(ext)) return 'audio'
  if (
    ARCHIVE_EXTS.has(ext) ||
    mime.includes('zip') ||
    mime.includes('tar') ||
    mime.includes('gzip') ||
    mime.includes('rar') ||
    mime.includes('7z') ||
    mime.includes('archive')
  ) {
    return 'archive'
  }
  if (
    CODE_EXTS.has(ext) ||
    mime === 'application/json' ||
    mime === 'application/xml' ||
    mime === 'application/javascript' ||
    mime === 'application/typescript'
  ) {
    return 'code'
  }
  if (
    DOC_EXTS.has(ext) ||
    mime === 'application/pdf' ||
    mime.startsWith('text/') ||
    mime.includes('wordprocessingml') ||
    mime.includes('spreadsheetml') ||
    mime.includes('presentationml') ||
    mime.includes('opendocument')
  ) {
    return 'doc'
  }
  return 'other'
}

function tokenizeQuery(raw: string): string[] {
  const tokens: string[] = []
  let i = 0
  const len = raw.length
  while (i < len) {
    while (i < len && /\s/.test(raw[i])) i += 1
    if (i >= len) break
    if (raw[i] === '"') {
      i += 1
      let buf = ''
      while (i < len && raw[i] !== '"') {
        buf += raw[i]
        i += 1
      }
      if (i < len && raw[i] === '"') i += 1
      if (buf.trim()) tokens.push(buf.trim())
    } else {
      let buf = ''
      while (i < len && !/\s/.test(raw[i])) {
        buf += raw[i]
        i += 1
      }
      if (buf.trim()) tokens.push(buf.trim())
    }
  }
  return tokens
}

function parseSizeFilter(value: string): SizeFilter | null {
  const m = value.trim().toLowerCase().match(/^(>=|<=|>|<|=)?\s*(\d+(?:\.\d+)?)\s*(b|kb|mb|gb)?$/)
  if (!m) return null
  const op = (m[1] as SizeFilter['op']) || '='
  const num = Number(m[2])
  if (!Number.isFinite(num) || num < 0) return null
  const unit = m[3] || 'b'
  const mult =
    unit === 'gb'
      ? 1024 * 1024 * 1024
      : unit === 'mb'
        ? 1024 * 1024
        : unit === 'kb'
          ? 1024
          : 1
  return { op, bytes: num * mult }
}

function parseModifiedDays(value: string): number | null {
  const v = value.trim().toLowerCase()
  if (v === 'today' || v === '1d') return 1
  if (v === '7d' || v === 'week') return 7
  if (v === '30d' || v === 'month') return 30
  if (v === '90d' || v === 'quarter') return 90
  const m = v.match(/^(\d+)d$/)
  if (!m) return null
  const days = Number(m[1])
  return Number.isFinite(days) && days > 0 ? days : null
}

function normalizeCategoryToken(raw: string): StorageFileCategory | null {
  const t = raw.trim().toLowerCase()
  if (t === 'image' || t === 'img' || t === 'photo') return 'image'
  if (t === 'video' || t === 'vid') return 'video'
  if (t === 'audio' || t === 'music') return 'audio'
  if (t === 'doc' || t === 'document' || t === 'docs') return 'doc'
  if (t === 'code' || t === 'src') return 'code'
  if (t === 'archive' || t === 'zip') return 'archive'
  if (t === 'other') return 'other'
  return null
}

export function parseArkeSearchQuery(raw: string): ParsedArkeQuery {
  const parsed: ParsedArkeQuery = {
    exts: [],
    types: [],
    sizeFilters: [],
    modifiedWithinDays: null,
    tags: [],
    isStarred: null,
    textTerms: [],
  }
  const tokens = tokenizeQuery(raw || '')
  for (const token of tokens) {
    const colonIdx = token.indexOf(':')
    if (colonIdx > 0 && colonIdx < token.length - 1) {
      const key = token.slice(0, colonIdx).toLowerCase()
      const val = token.slice(colonIdx + 1)
      if (key === 'ext') {
        const items = val
          .split(',')
          .map((s) => s.trim().toLowerCase().replace(/^\./, ''))
          .filter(Boolean)
        parsed.exts.push(...items)
        continue
      }
      if (key === 'type') {
        const items = val
          .split(',')
          .map(normalizeCategoryToken)
          .filter((x): x is StorageFileCategory => x !== null)
        if (items.length > 0) {
          parsed.types.push(...items)
          continue
        }
      }
      if (key === 'size') {
        const filter = parseSizeFilter(val)
        if (filter) {
          parsed.sizeFilters.push(filter)
          continue
        }
      }
      if (key === 'dm') {
        const days = parseModifiedDays(val)
        if (days !== null) {
          parsed.modifiedWithinDays =
            parsed.modifiedWithinDays === null ? days : Math.min(parsed.modifiedWithinDays, days)
          continue
        }
      }
      if (key === 'tag') {
        const clean = val.trim().toLowerCase()
        if (clean) {
          parsed.tags.push(clean)
          continue
        }
      }
      if (key === 'is') {
        const flag = val.trim().toLowerCase()
        if (flag === 'starred' || flag === 'star') {
          parsed.isStarred = true
          continue
        }
        if (flag === 'unstarred') {
          parsed.isStarred = false
          continue
        }
      }
    }
    parsed.textTerms.push(token.toLowerCase())
  }
  return parsed
}

export function isArkeQueryEmpty(parsed: ParsedArkeQuery): boolean {
  return (
    parsed.exts.length === 0 &&
    parsed.types.length === 0 &&
    parsed.sizeFilters.length === 0 &&
    parsed.modifiedWithinDays === null &&
    parsed.tags.length === 0 &&
    parsed.isStarred === null &&
    parsed.textTerms.length === 0
  )
}

export function matchesArkeQuery(
  file: ArkeFileLike,
  parsed: ParsedArkeQuery,
  nowMs = Date.now(),
): boolean {
  if (parsed.exts.length > 0) {
    const ext = getFileExtension(file.fileName)
    if (!parsed.exts.includes(ext)) return false
  }
  if (parsed.types.length > 0) {
    const cat = getFileCategory(file)
    if (!parsed.types.includes(cat)) return false
  }
  for (const sf of parsed.sizeFilters) {
    const s = file.sizeBytes || 0
    if (sf.op === '>' && !(s > sf.bytes)) return false
    if (sf.op === '<' && !(s < sf.bytes)) return false
    if (sf.op === '>=' && !(s >= sf.bytes)) return false
    if (sf.op === '<=' && !(s <= sf.bytes)) return false
    if (sf.op === '=' && !(s === sf.bytes)) return false
  }
  if (parsed.modifiedWithinDays !== null) {
    const ts = file.updatedAt ?? file.createdAt ?? 0
    const cutoff = nowMs - parsed.modifiedWithinDays * 24 * 60 * 60 * 1000
    if (ts < cutoff) return false
  }
  if (parsed.isStarred !== null && Boolean(file.isStarred) !== parsed.isStarred) {
    return false
  }
  if (parsed.tags.length > 0) {
    const lowerTags = (file.tags ?? []).map((t) => t.toLowerCase())
    for (const wanted of parsed.tags) {
      if (!lowerTags.some((t) => t === wanted || t.includes(wanted))) {
        return false
      }
    }
  }
  if (parsed.textTerms.length > 0) {
    const haystack = [
      file.fileName.toLowerCase(),
      (file.mimeType || '').toLowerCase(),
      ...(file.tags ?? []).map((t) => t.toLowerCase()),
    ].join(' ')
    for (const term of parsed.textTerms) {
      if (!haystack.includes(term)) return false
    }
  }
  return true
}

export function computeFolderTreeStats(
  folders: ArkeFolderLike[],
  files: ArkeFileLike[],
): Map<string, FolderTreeStat> {
  const stats = new Map<string, FolderTreeStat>()
  const folderIds = new Set<string>()
  const childrenByParent = new Map<string, string[]>()

  for (const f of folders) {
    folderIds.add(f.id)
    stats.set(f.id, {
      totalBytes: 0,
      fileCount: 0,
      directFileCount: 0,
      subfolderCount: 0,
    })
  }

  for (const f of folders) {
    if (f.parentId && folderIds.has(f.parentId) && f.parentId !== f.id) {
      const list = childrenByParent.get(f.parentId) ?? []
      list.push(f.id)
      childrenByParent.set(f.parentId, list)
    }
  }

  const directBytes = new Map<string, number>()
  const directCount = new Map<string, number>()
  for (const file of files) {
    if (file.isDeleted || !file.folderId || !folderIds.has(file.folderId)) continue
    directBytes.set(file.folderId, (directBytes.get(file.folderId) ?? 0) + Math.max(0, file.sizeBytes || 0))
    directCount.set(file.folderId, (directCount.get(file.folderId) ?? 0) + 1)
  }

  const computed = new Set<string>()
  const computing = new Set<string>()

  function aggregate(id: string): FolderTreeStat {
    if (computed.has(id)) return stats.get(id)!
    if (computing.has(id)) {
      return {
        totalBytes: directBytes.get(id) ?? 0,
        fileCount: directCount.get(id) ?? 0,
        directFileCount: directCount.get(id) ?? 0,
        subfolderCount: 0,
      }
    }
    computing.add(id)
    let totalBytes = directBytes.get(id) ?? 0
    let fileCount = directCount.get(id) ?? 0
    const dCount = fileCount
    let subfolderCount = 0

    for (const childId of childrenByParent.get(id) ?? []) {
      if (computing.has(childId)) continue
      const childStat = aggregate(childId)
      totalBytes += childStat.totalBytes
      fileCount += childStat.fileCount
      subfolderCount += 1 + childStat.subfolderCount
    }

    computing.delete(id)
    const result: FolderTreeStat = {
      totalBytes,
      fileCount,
      directFileCount: dCount,
      subfolderCount,
    }
    stats.set(id, result)
    computed.add(id)
    return result
  }

  for (const f of folders) {
    aggregate(f.id)
  }
  return stats
}

function validateRenamedFileName(name: string): string | undefined {
  const trimmed = name.trim()
  if (!trimmed || trimmed === '.' || trimmed === '..') {
    return 'Tên tệp không hợp lệ'
  }
  if (trimmed.length > 255) {
    return 'Vượt quá 255 ký tự'
  }
  if (/[\\/]|[\x00-\x1f\x7f]/.test(trimmed)) {
    return 'Chứa ký tự cấm (/, \\, ký tự điều khiển)'
  }
  return undefined
}

function formatDateToken(ts?: number): string {
  const d = ts && Number.isFinite(ts) && ts > 0 ? new Date(ts) : new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function computeBatchRenames(
  files: ArkeFileLike[],
  options: BatchRenameOptions,
): BatchRenameResult {
  const keepExt = options.keepExtension !== false
  const startIndex = Number.isFinite(options.startIndex) ? Math.round(options.startIndex!) : 1
  const mode = options.mode

  let compiledRegex: RegExp | null = null
  let regexError: string | undefined
  if (mode === 'replace' && options.useRegex && options.find) {
    if (options.find.length > 120) {
      regexError = 'Biểu thức Regex quá dài (tối đa 120 ký tự)'
    } else if (
      /([+*]|\{\d+,?\d*\})\s*\)?\s*([+*]|\{\d+,?\d*\})/.test(options.find) ||
      /\([^()]*[+*][^()]*\)[+*]/.test(options.find)
    ) {
      regexError = 'Regex có nguy cơ lặp vô hạn (nested quantifier) — vui lòng đơn giản hóa'
    } else {
      try {
        compiledRegex = new RegExp(options.find, options.caseSensitive ? 'g' : 'gi')
      } catch (err) {
        regexError = (err as Error).message || 'Biểu thức Regex không hợp lệ'
      }
    }
  }

  const items: BatchRenamePreviewItem[] = files.map((file, idx) => {
    const oldName = file.fileName
    const { stem, ext } = splitFileNameExt(oldName)
    const extNoDot = ext.startsWith('.') ? ext.slice(1) : ext
    let newName = oldName

    if (mode === 'replace') {
      const find = options.find ?? ''
      const replace = options.replace ?? ''
      if (find && !regexError) {
        const target = keepExt ? stem : oldName
        let replaced = target
        if (options.useRegex && compiledRegex) {
          replaced = target.replace(compiledRegex, replace)
        } else if (options.caseSensitive) {
          replaced = target.split(find).join(replace)
        } else {
          const escaped = find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
          replaced = target.replace(new RegExp(escaped, 'gi'), replace)
        }
        newName = keepExt ? `${replaced}${ext}` : replaced
      }
    } else if (mode === 'affix') {
      const prefix = options.prefix ?? ''
      const suffix = options.suffix ?? ''
      newName = keepExt ? `${prefix}${stem}${suffix}${ext}` : `${prefix}${oldName}${suffix}`
    } else if (mode === 'template') {
      const tpl = options.template || '{name}'
      const seqNum = startIndex + idx
      const dateStr = formatDateToken(file.updatedAt ?? file.createdAt)
      const rendered = tpl
        .replace(/\{name\}/g, stem)
        .replace(/\{ext\}/g, extNoDot)
        .replace(/\{date\}/g, dateStr)
        .replace(/\{n(?::(\d+))?\}/g, (_match, spec?: string) => {
          if (!spec) return String(seqNum)
          const pad = spec.startsWith('0') && spec.length > 1 ? Number(spec) : spec.length
          return Number.isFinite(pad) && pad > 0 ? String(seqNum).padStart(pad, '0') : String(seqNum)
        })
      newName = keepExt && !tpl.includes('{ext}') ? `${rendered}${ext}` : rendered
    }

    const trimmedNew = newName.trim()
    const error = validateRenamedFileName(trimmedNew)
    return {
      id: file.id,
      oldName,
      newName: trimmedNew || oldName,
      changed: trimmedNew !== oldName,
      ...(error ? { error } : {}),
    }
  })

  const nameCounts = new Map<string, number>()
  for (const item of items) {
    const key = item.newName.toLowerCase()
    nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1)
  }

  let hasCollisions = false
  for (const item of items) {
    if ((nameCounts.get(item.newName.toLowerCase()) ?? 0) > 1) {
      item.collision = true
      hasCollisions = true
    }
  }

  const undoPayload = items
    .filter((item) => item.changed && !item.error)
    .map((item) => ({ id: item.id, fileName: item.oldName }))

  return {
    items,
    hasCollisions,
    ...(regexError ? { regexError } : {}),
    undoPayload,
  }
}

export function analyzeStorageInsights<T extends ArkeFileLike>(files: T[]): StorageInsights<T> {
  const active = files.filter((f) => !f.isDeleted)
  const totalBytes = active.reduce((sum, f) => sum + Math.max(0, f.sizeBytes || 0), 0)

  const catMap = new Map<StorageFileCategory, { count: number; bytes: number }>()
  const allCats: StorageFileCategory[] = ['image', 'video', 'audio', 'doc', 'archive', 'code', 'other']
  for (const c of allCats) {
    catMap.set(c, { count: 0, bytes: 0 })
  }
  for (const f of active) {
    const cat = getFileCategory(f)
    const entry = catMap.get(cat)!
    entry.count += 1
    entry.bytes += Math.max(0, f.sizeBytes || 0)
  }
  const categories: CategoryInsight[] = allCats
    .map((category) => ({
      category,
      count: catMap.get(category)!.count,
      bytes: catMap.get(category)!.bytes,
    }))
    .filter((c) => c.count > 0)
    .sort((a, b) => b.bytes - a.bytes)

  const byNameSize = new Map<string, T[]>()
  for (const f of active) {
    const k = `${f.fileName.trim().toLowerCase()}::${Math.max(0, f.sizeBytes || 0)}`
    const list = byNameSize.get(k) ?? []
    list.push(f)
    byNameSize.set(k, list)
  }

  const duplicateGroups: Array<DuplicateGroup<T>> = []
  const exactFileIds = new Set<string>()
  for (const [key, list] of byNameSize.entries()) {
    if (list.length >= 2) {
      const sizeBytes = Math.max(0, list[0].sizeBytes || 0)
      for (const f of list) exactFileIds.add(f.id)
      duplicateGroups.push({
        key: `name_size:${key}`,
        matchType: 'exact_name_size',
        sizeBytes,
        files: list,
        wastedBytes: sizeBytes * (list.length - 1),
      })
    }
  }

  const bySizeMime = new Map<string, T[]>()
  for (const f of active) {
    if ((f.sizeBytes || 0) <= 0) continue
    const k = `${f.sizeBytes}::${(f.mimeType || 'application/octet-stream').toLowerCase()}`
    const list = bySizeMime.get(k) ?? []
    list.push(f)
    bySizeMime.set(k, list)
  }
  for (const [key, list] of bySizeMime.entries()) {
    if (list.length < 2) continue
    const allInSameExact = list.every((f) => exactFileIds.has(f.id)) && new Set(list.map((f) => f.fileName.trim().toLowerCase())).size === 1
    if (allInSameExact) continue
    const sizeBytes = Math.max(0, list[0].sizeBytes || 0)
    duplicateGroups.push({
      key: `size_mime:${key}`,
      matchType: 'same_size_mime',
      sizeBytes,
      files: list,
      wastedBytes: sizeBytes * (list.length - 1),
    })
  }

  duplicateGroups.sort((a, b) => {
    if (a.matchType !== b.matchType) {
      return a.matchType === 'exact_name_size' ? -1 : 1
    }
    return b.wastedBytes - a.wastedBytes
  })

  const potentialDuplicateBytes = duplicateGroups
    .filter((g) => g.matchType === 'exact_name_size')
    .reduce((sum, g) => sum + g.wastedBytes, 0)

  const largestFiles = [...active]
    .sort((a, b) => (b.sizeBytes || 0) - (a.sizeBytes || 0))
    .slice(0, 15)

  return {
    totalFiles: active.length,
    totalBytes,
    duplicateGroups,
    potentialDuplicateBytes,
    categories,
    largestFiles,
  }
}

export function groupPhotosByMonth<T extends ArkeFileLike>(files: T[]): Array<PhotoTimelineGroup<T>> {
  const images = files
    .filter((f) => !f.isDeleted && getFileCategory(f) === 'image')
    .sort((a, b) => (b.updatedAt ?? b.createdAt ?? 0) - (a.updatedAt ?? a.createdAt ?? 0))

  const groups = new Map<string, PhotoTimelineGroup<T>>()
  for (const img of images) {
    const ts = img.updatedAt ?? img.createdAt ?? 0
    const d = ts > 0 ? new Date(ts) : new Date(0)
    const year = d.getFullYear()
    const month = d.getMonth() + 1
    const monthKey = `${year}-${String(month).padStart(2, '0')}`
    const existing = groups.get(monthKey)
    if (existing) {
      existing.files.push(img)
    } else {
      groups.set(monthKey, {
        monthKey,
        label: `Tháng ${month}, ${year}`,
        files: [img],
      })
    }
  }

  return Array.from(groups.values()).sort((a, b) => b.monthKey.localeCompare(a.monthKey))
}
