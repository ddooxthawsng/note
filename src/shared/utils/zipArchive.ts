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
