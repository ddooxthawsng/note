export interface ZipEntryInput {
  path: string
  bytes: Uint8Array
  modifiedAt?: number
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let c = i
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  return table
})()

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function toDosDateTime(ts?: number): { dosTime: number; dosDate: number } {
  const date = ts && Number.isFinite(ts) && ts > 0 ? new Date(ts) : new Date()
  const year = Math.min(2107, Math.max(1980, date.getFullYear()))
  const month = date.getMonth() + 1
  const day = date.getDate()
  const hours = date.getHours()
  const minutes = date.getMinutes()
  const seconds = Math.floor(date.getSeconds() / 2)
  const dosTime = (hours << 11) | (minutes << 5) | seconds
  const dosDate = ((year - 1980) << 9) | (month << 5) | day
  return { dosTime, dosDate }
}

export function sanitizeZipEntryPath(rawPath: string): string {
  const segments = rawPath
    .replace(/\\/g, '/')
    .split('/')
    .map((seg) =>
      seg
        .trim()
        .replace(/[:*?"<>|\x00-\x1f]/g, '_')
        .replace(/[. ]+$/, ''),
    )
    .filter((seg) => seg.length > 0 && seg !== '.' && seg !== '..')
    .map((seg) => seg.slice(0, 180))

  if (segments.length === 0) return 'file'
  return segments.join('/')
}

export function deduplicateZipPath(rawPath: string, usedLowerPaths: Set<string>): string {
  const clean = sanitizeZipEntryPath(rawPath)
  const lower = clean.toLowerCase()
  if (!usedLowerPaths.has(lower)) {
    usedLowerPaths.add(lower)
    return clean
  }

  const slashIdx = clean.lastIndexOf('/')
  const dir = slashIdx >= 0 ? clean.slice(0, slashIdx + 1) : ''
  const base = slashIdx >= 0 ? clean.slice(slashIdx + 1) : clean
  const dotIdx = base.lastIndexOf('.')
  const stem = dotIdx > 0 ? base.slice(0, dotIdx) : base
  const ext = dotIdx > 0 ? base.slice(dotIdx) : ''

  let counter = 2
  while (counter < 10_000) {
    const candidate = `${dir}${stem} (${counter})${ext}`
    const candLower = candidate.toLowerCase()
    if (!usedLowerPaths.has(candLower)) {
      usedLowerPaths.add(candLower)
      return candidate
    }
    counter += 1
  }
  const fallback = `${dir}${stem}_${Date.now()}${ext}`
  usedLowerPaths.add(fallback.toLowerCase())
  return fallback
}

/**
 * Build a standards-compliant PKZIP (STORE + UTF-8 filename flag) byte array.
 * Handles arbitrary binary files without external dependencies or base64 overhead.
 */
export function buildZipBytes(entries: ZipEntryInput[]): Uint8Array {
  const encoder = new TextEncoder()
  const usedPaths = new Set<string>()

  const prepared = entries.map((entry) => {
    const safePath = deduplicateZipPath(entry.path, usedPaths)
    const nameBytes = encoder.encode(safePath)
    const checksum = crc32(entry.bytes)
    const { dosTime, dosDate } = toDosDateTime(entry.modifiedAt)
    return {
      nameBytes,
      bytes: entry.bytes,
      crc: checksum,
      dosTime,
      dosDate,
    }
  })

  let localTotal = 0
  let centralTotal = 0
  for (const item of prepared) {
    localTotal += 30 + item.nameBytes.length + item.bytes.length
    centralTotal += 46 + item.nameBytes.length
  }

  const totalSize = localTotal + centralTotal + 22
  const out = new Uint8Array(totalSize)
  const view = new DataView(out.buffer)

  const offsets: number[] = []
  let offset = 0

  // Local file headers + file data
  for (const item of prepared) {
    offsets.push(offset)
    view.setUint32(offset, 0x04034b50, true) // Local file header signature
    view.setUint16(offset + 4, 20, true) // Version needed to extract (2.0)
    view.setUint16(offset + 6, 0x0800, true) // General purpose bit flag (UTF-8)
    view.setUint16(offset + 8, 0, true) // Compression method: 0 = STORE
    view.setUint16(offset + 10, item.dosTime, true)
    view.setUint16(offset + 12, item.dosDate, true)
    view.setUint32(offset + 14, item.crc, true)
    view.setUint32(offset + 18, item.bytes.length, true)
    view.setUint32(offset + 22, item.bytes.length, true)
    view.setUint16(offset + 26, item.nameBytes.length, true)
    view.setUint16(offset + 28, 0, true) // Extra field length
    out.set(item.nameBytes, offset + 30)
    offset += 30 + item.nameBytes.length
    out.set(item.bytes, offset)
    offset += item.bytes.length
  }

  const centralStart = offset

  // Central directory headers
  for (let i = 0; i < prepared.length; i += 1) {
    const item = prepared[i]
    view.setUint32(offset, 0x02014b50, true) // Central directory signature
    view.setUint16(offset + 4, 20, true) // Version made by
    view.setUint16(offset + 6, 20, true) // Version needed
    view.setUint16(offset + 8, 0x0800, true) // UTF-8 flag
    view.setUint16(offset + 10, 0, true) // STORE
    view.setUint16(offset + 12, item.dosTime, true)
    view.setUint16(offset + 14, item.dosDate, true)
    view.setUint32(offset + 16, item.crc, true)
    view.setUint32(offset + 20, item.bytes.length, true)
    view.setUint32(offset + 24, item.bytes.length, true)
    view.setUint16(offset + 28, item.nameBytes.length, true)
    view.setUint16(offset + 30, 0, true) // Extra length
    view.setUint16(offset + 32, 0, true) // Comment length
    view.setUint16(offset + 34, 0, true) // Disk number start
    view.setUint16(offset + 36, 0, true) // Internal attrs
    view.setUint32(offset + 38, 0, true) // External attrs
    view.setUint32(offset + 42, offsets[i], true) // Relative offset of local header
    out.set(item.nameBytes, offset + 46)
    offset += 46 + item.nameBytes.length
  }

  const centralSize = offset - centralStart

  // End of central directory record
  view.setUint32(offset, 0x06054b50, true)
  view.setUint16(offset + 4, 0, true)
  view.setUint16(offset + 6, 0, true)
  view.setUint16(offset + 8, prepared.length, true)
  view.setUint16(offset + 10, prepared.length, true)
  view.setUint32(offset + 12, centralSize, true)
  view.setUint32(offset + 16, centralStart, true)
  view.setUint16(offset + 20, 0, true)

  return out
}

export function buildZipBlob(entries: ZipEntryInput[]): Blob {
  const bytes = buildZipBytes(entries)
  return new Blob([bytes.buffer as ArrayBuffer], { type: 'application/zip' })
}

export interface ZipArchiveEntry {
  path: string
  isDir: boolean
  compressedSize: number
  uncompressedSize: number
  compressionMethod: number
  modifiedAt: number
  localHeaderOffset: number
}

const MAX_ZIP_ENTRIES = 2_000
const MAX_ZIP_EXTRACT_BYTES = 50 * 1024 * 1024 // 50 MB zip-bomb safety cap
const MAX_EOCD_SEARCH_BYTES = 65_535 + 22

function fromDosDateTime(dosTime: number, dosDate: number): number {
  const seconds = (dosTime & 0x1f) * 2
  const minutes = (dosTime >>> 5) & 0x3f
  const hours = (dosTime >>> 11) & 0x1f
  const day = Math.max(1, dosDate & 0x1f)
  const month = Math.max(1, Math.min(12, (dosDate >>> 5) & 0x0f))
  const year = 1980 + ((dosDate >>> 9) & 0x7f)
  return new Date(year, month - 1, day, hours, minutes, seconds).getTime()
}

function decodeZipFilename(nameBytes: Uint8Array, isUtf8: boolean): string {
  if (isUtf8) {
    return new TextDecoder('utf-8', { fatal: false }).decode(nameBytes)
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(nameBytes)
  } catch {
    let out = ''
    for (let i = 0; i < nameBytes.length; i += 1) {
      out += String.fromCharCode(nameBytes[i])
    }
    return out
  }
}

function validateSafeArchiveEntryPath(rawPath: string): string | null {
  const normalized = rawPath.replace(/\\/g, '/')
  if (!normalized || normalized.startsWith('/')) return null
  if (/^[a-zA-Z]:/.test(normalized)) return null
  const isDir = normalized.endsWith('/')
  const segments = normalized.split('/').filter((s) => s.length > 0)
  if (segments.length === 0) return null
  for (const seg of segments) {
    if (seg === '.' || seg === '..') return null
    if (seg.includes(':')) return null
    if (/[\x00-\x1f\x7f]/.test(seg)) return null
  }
  return isDir ? `${segments.join('/')}/` : segments.join('/')
}

/**
 * Zero-dependency PKZIP Central Directory reader.
 * Validates safe paths, handles UTF-8 flag & DOS timestamps, caps at 2,000 entries.
 */
export function parseZipArchiveEntries(bytes: Uint8Array): ZipArchiveEntry[] {
  if (bytes.byteLength < 22) {
    throw new Error('Tệp ZIP không hợp lệ (quá ngắn).')
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

  const minOffset = Math.max(0, bytes.byteLength - MAX_EOCD_SEARCH_BYTES)
  let eocdOffset = -1
  for (let i = bytes.byteLength - 22; i >= minOffset; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      const commentLen = view.getUint16(i + 20, true)
      if (i + 22 + commentLen <= bytes.byteLength) {
        eocdOffset = i
        break
      }
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Không tìm thấy chữ ký kết thúc thư mục trung tâm ZIP (EOCD).')
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true)
  const cdSize = view.getUint32(eocdOffset + 12, true)
  const cdOffset = view.getUint32(eocdOffset + 16, true)

  if (totalEntries === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) {
    throw new Error('Chưa hỗ trợ định dạng ZIP64.')
  }
  if (cdOffset + cdSize > bytes.byteLength) {
    throw new Error('Cấu trúc thư mục trung tâm ZIP bị hỏng.')
  }

  const entries: ZipArchiveEntry[] = []
  let cursor = cdOffset
  const cdEnd = cdOffset + cdSize
  const limit = Math.min(totalEntries, MAX_ZIP_ENTRIES)

  for (let i = 0; i < limit; i += 1) {
    if (cursor + 46 > cdEnd) {
      throw new Error('Thư mục trung tâm ZIP bị cắt cụt.')
    }
    const sig = view.getUint32(cursor, true)
    if (sig !== 0x02014b50) {
      throw new Error('Chữ ký mục thư mục trung tâm ZIP không hợp lệ.')
    }
    const flags = view.getUint16(cursor + 8, true)
    const compressionMethod = view.getUint16(cursor + 10, true)
    const dosTime = view.getUint16(cursor + 12, true)
    const dosDate = view.getUint16(cursor + 14, true)
    const compressedSize = view.getUint32(cursor + 20, true)
    const uncompressedSize = view.getUint32(cursor + 24, true)
    const nameLen = view.getUint16(cursor + 28, true)
    const extraLen = view.getUint16(cursor + 30, true)
    const commentLen = view.getUint16(cursor + 32, true)
    const localHeaderOffset = view.getUint32(cursor + 42, true)

    const nextCursor = cursor + 46 + nameLen + extraLen + commentLen
    if (nextCursor > cdEnd) {
      throw new Error('Mục ZIP vượt ngoài phạm vi thư mục trung tâm.')
    }

    const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameLen)
    const isUtf8 = (flags & 0x0800) !== 0
    const rawName = decodeZipFilename(nameBytes, isUtf8)
    const safePath = validateSafeArchiveEntryPath(rawName)
    if (safePath) {
      entries.push({
        path: safePath,
        isDir: safePath.endsWith('/'),
        compressedSize,
        uncompressedSize,
        compressionMethod,
        modifiedAt: fromDosDateTime(dosTime, dosDate),
        localHeaderOffset,
      })
    }
    cursor = nextCursor
  }

  return entries
}

/**
 * Extract a single entry from a PKZIP archive buffer (STORE=0, DEFLATE=8).
 * Enforces a strict 50 MB zip-bomb cap both before and during decompression.
 */
export async function extractZipEntryBytes(
  bytes: Uint8Array,
  entry: ZipArchiveEntry,
): Promise<Uint8Array> {
  if (entry.isDir) {
    return new Uint8Array(0)
  }
  if (entry.uncompressedSize > MAX_ZIP_EXTRACT_BYTES) {
    throw new Error(
      `Tệp "${entry.path}" vượt giới hạn giải nén an toàn 50 MB (${Math.round(entry.uncompressedSize / (1024 * 1024))} MB).`,
    )
  }
  const offset = entry.localHeaderOffset
  if (offset < 0 || offset + 30 > bytes.byteLength) {
    throw new Error('Vị trí tiêu đề tệp cục bộ ZIP không hợp lệ.')
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint32(offset, true) !== 0x04034b50) {
    throw new Error('Chữ ký tiêu đề tệp cục bộ ZIP không hợp lệ.')
  }
  const localNameLen = view.getUint16(offset + 26, true)
  const localExtraLen = view.getUint16(offset + 28, true)
  const dataStart = offset + 30 + localNameLen + localExtraLen
  const dataEnd = dataStart + entry.compressedSize
  if (dataStart < 0 || dataEnd > bytes.byteLength) {
    throw new Error('Dữ liệu tệp trong ZIP bị cắt cụt.')
  }
  const compressedSlice = bytes.subarray(dataStart, dataEnd)

  if (entry.compressionMethod === 0) {
    if (compressedSlice.byteLength > MAX_ZIP_EXTRACT_BYTES) {
      throw new Error(`Tệp "${entry.path}" vượt giới hạn giải nén an toàn 50 MB.`)
    }
    return new Uint8Array(compressedSlice)
  }

  if (entry.compressionMethod === 8) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('Môi trường hiện tại không hỗ trợ giải nén DEFLATE (DecompressionStream).')
    }
    const ds = new DecompressionStream('deflate-raw')
    const writer = ds.writable.getWriter()
    const reader = ds.readable.getReader()
    const writePromise = writer.write(new Uint8Array(compressedSlice)).then(() => writer.close())

    const chunks: Uint8Array[] = []
    let totalBytes = 0
    let canceled = false
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (value) {
          totalBytes += value.byteLength
          if (totalBytes > MAX_ZIP_EXTRACT_BYTES) {
            canceled = true
            await reader.cancel().catch(() => undefined)
            throw new Error(
              `Phát hiện tệp nén bất thường (zip-bomb): "${entry.path}" vượt giới hạn 50 MB khi giải nén.`,
            )
          }
          chunks.push(value)
        }
      }
      await writePromise
    } catch (err) {
      if (!canceled) {
        await reader.cancel().catch(() => undefined)
      }
      await writePromise.catch(() => undefined)
      throw err
    }

    const out = new Uint8Array(totalBytes)
    let pos = 0
    for (const chunk of chunks) {
      out.set(chunk, pos)
      pos += chunk.byteLength
    }
    return out
  }

  throw new Error(`Phương thức nén ZIP (${entry.compressionMethod}) chưa được hỗ trợ.`)
}
