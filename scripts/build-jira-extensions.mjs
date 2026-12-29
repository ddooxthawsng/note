import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import zlib from 'node:zlib'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const ROOT = path.resolve(__dirname, '..')

const EXPORTER_DIR = path.join(ROOT, 'extensions', 'jira-full-exporter')
const BULK_DIR = path.join(ROOT, 'extensions', 'jira-bulk-updater')
const BULK_DIST_DIR = path.join(BULK_DIR, 'dist', 'extension')
const SONAR_TOOL_DIR = path.join(ROOT, 'tools', 'sonar-pull')
const SONAR_TOOL_VERSION = '1.0.0'
const OUT_EXT_DIR = path.join(ROOT, 'public', 'extensions')
const OUT_META_FILE = path.join(ROOT, 'src', 'tools', 'jira', 'extensionsMeta.generated.ts')

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  return table
})()

function crc32(buf) {
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

/**
 * Create a deterministic ZIP buffer with POSIX '/' entry names (required by Firefox on Windows).
 * @param {Array<{ name: string, data: Buffer }>} entries
 */
export function createZipBuffer(entries) {
  const sorted = [...entries].sort((a, b) => a.name.localeCompare(b.name))
  const localParts = []
  const centralParts = []
  let offset = 0

  // Fixed MS-DOS timestamp (2026-12-11 12:00:00) for reproducible archive checksums.
  const dosTime = 0x6000
  const dosDate = 0x5d8b

  for (const entry of sorted) {
    const posixName = entry.name.replace(/\\/g, '/').replace(/^\/+/, '')
    if (!posixName || posixName.includes('..')) {
      throw new Error(`Invalid ZIP entry path: ${entry.name}`)
    }
    const nameBuf = Buffer.from(posixName, 'utf8')
    const raw = entry.data
    const crc = crc32(raw)
    const deflated = zlib.deflateRawSync(raw, { level: 9 })
    const useDeflate = deflated.length < raw.length
    const compressed = useDeflate ? deflated : raw
    const method = useDeflate ? 8 : 0

    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(0x04034b50, 0)
    localHeader.writeUInt16LE(20, 4)
    localHeader.writeUInt16LE(0x0800, 6) // UTF-8 filename flag
    localHeader.writeUInt16LE(method, 8)
    localHeader.writeUInt16LE(dosTime, 10)
    localHeader.writeUInt16LE(dosDate, 12)
    localHeader.writeUInt32LE(crc, 14)
    localHeader.writeUInt32LE(compressed.length, 18)
    localHeader.writeUInt32LE(raw.length, 22)
    localHeader.writeUInt16LE(nameBuf.length, 26)
    localHeader.writeUInt16LE(0, 28)

    localParts.push(localHeader, nameBuf, compressed)

    const centralHeader = Buffer.alloc(46)
    centralHeader.writeUInt32LE(0x02014b50, 0)
    centralHeader.writeUInt16LE(20, 4)
    centralHeader.writeUInt16LE(20, 6)
    centralHeader.writeUInt16LE(0x0800, 8)
    centralHeader.writeUInt16LE(method, 10)
    centralHeader.writeUInt16LE(dosTime, 12)
    centralHeader.writeUInt16LE(dosDate, 14)
    centralHeader.writeUInt32LE(crc, 16)
    centralHeader.writeUInt32LE(compressed.length, 20)
    centralHeader.writeUInt32LE(raw.length, 24)
    centralHeader.writeUInt16LE(nameBuf.length, 28)
    centralHeader.writeUInt16LE(0, 30)
    centralHeader.writeUInt16LE(0, 32)
    centralHeader.writeUInt16LE(0, 34)
    centralHeader.writeUInt16LE(0, 36)
    centralHeader.writeUInt32LE(0, 38)
    centralHeader.writeUInt32LE(offset, 42)

    centralParts.push(centralHeader, nameBuf)
    offset += localHeader.length + nameBuf.length + compressed.length
  }

  const centralDir = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(sorted.length, 8)
  eocd.writeUInt16LE(sorted.length, 10)
  eocd.writeUInt32LE(centralDir.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...localParts, centralDir, eocd])
}

function collectDirEntries(dir, baseDir = dir) {
  const out = []
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, item.name)
    if (item.isDirectory()) {
      out.push(...collectDirEntries(full, baseDir))
    } else if (item.isFile()) {
      const rel = path.relative(baseDir, full).replace(/\\/g, '/')
      out.push({ name: rel, data: fs.readFileSync(full) })
    }
  }
  return out
}

function runNpm(cwd, args) {
  const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm'
  execFileSync(npmBin, args, {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  })
}

function buildArchive({ sourceDir, outZipName, isFirefox, excludeNames }) {
  const rawEntries = collectDirEntries(sourceDir)
  const filtered = []
  let manifestBuf = null

  for (const entry of rawEntries) {
    if (excludeNames.has(entry.name)) continue
    if (entry.name === 'manifest.firefox.json') {
      if (isFirefox) manifestBuf = entry.data
      continue
    }
    if (entry.name === 'manifest.json') {
      if (!isFirefox) manifestBuf = entry.data
      continue
    }
    filtered.push(entry)
  }

  if (!manifestBuf) {
    throw new Error(`Missing ${isFirefox ? 'manifest.firefox.json' : 'manifest.json'} in ${sourceDir}`)
  }

  const parsedManifest = JSON.parse(manifestBuf.toString('utf8'))
  filtered.push({ name: 'manifest.json', data: manifestBuf })

  const zipBuf = createZipBuffer(filtered)
  const outPath = path.join(OUT_EXT_DIR, outZipName)
  fs.writeFileSync(outPath, zipBuf)

  const sha256 = crypto.createHash('sha256').update(zipBuf).digest('hex')
  return {
    filename: outZipName,
    downloadPath: `/extensions/${outZipName}`,
    version: String(parsedManifest.version || '1.0.0'),
    sizeBytes: zipBuf.length,
    sha256,
  }
}

function buildCliArchive({ sourceDir, outZipName, version, excludeNames, excludePrefixes }) {
  const rawEntries = collectDirEntries(sourceDir)
  const filtered = []

  for (const entry of rawEntries) {
    if (excludeNames.has(entry.name)) continue
    if (excludePrefixes.some((prefix) => entry.name.startsWith(prefix))) continue
    filtered.push(entry)
  }

  for (const entry of filtered) {
    if (entry.name === '.env.sonar' || entry.name.endsWith('/.env.sonar')) {
      throw new Error(`Refusing to pack secret file ${entry.name} into ${outZipName}`)
    }
    if (entry.name === '.env.sonar.example') {
      const content = entry.data.toString('utf8')
      if (/squ_[0-9a-f]{20,}/i.test(content)) {
        throw new Error(`Refusing to pack real SonarQube token found in ${entry.name}`)
      }
    }
  }

  const zipBuf = createZipBuffer(filtered)
  const outPath = path.join(OUT_EXT_DIR, outZipName)
  fs.writeFileSync(outPath, zipBuf)

  const sha256 = crypto.createHash('sha256').update(zipBuf).digest('hex')
  return {
    filename: outZipName,
    downloadPath: `/extensions/${outZipName}`,
    version: String(version),
    sizeBytes: zipBuf.length,
    sha256,
    files: filtered.map((e) => e.name).sort(),
  }
}

function main() {
  console.log('[1/4] Building extensions/jira-bulk-updater...')
  if (!fs.existsSync(path.join(BULK_DIR, 'node_modules'))) {
    runNpm(BULK_DIR, ['ci'])
  }
  runNpm(BULK_DIR, ['run', 'build'])

  if (!fs.existsSync(BULK_DIST_DIR)) {
    throw new Error(`Expected Angular build output at ${BULK_DIST_DIR}`)
  }

  fs.mkdirSync(OUT_EXT_DIR, { recursive: true })
  fs.mkdirSync(path.dirname(OUT_META_FILE), { recursive: true })

  console.log('[2/4] Packing Chrome/Edge and Firefox ZIP archives...')
  const exporterChrome = buildArchive({
    sourceDir: EXPORTER_DIR,
    outZipName: 'jira-full-exporter-chrome.zip',
    isFirefox: false,
    excludeNames: new Set(['.DS_Store']),
  })
  const exporterFirefox = buildArchive({
    sourceDir: EXPORTER_DIR,
    outZipName: 'jira-full-exporter-firefox.zip',
    isFirefox: true,
    excludeNames: new Set(['.DS_Store']),
  })
  const bulkChrome = buildArchive({
    sourceDir: BULK_DIST_DIR,
    outZipName: 'jira-bulk-updater-chrome.zip',
    isFirefox: false,
    excludeNames: new Set(['prerendered-routes.json', '.DS_Store']),
  })
  const bulkFirefox = buildArchive({
    sourceDir: BULK_DIST_DIR,
    outZipName: 'jira-bulk-updater-firefox.zip',
    isFirefox: true,
    excludeNames: new Set(['prerendered-routes.json', '.DS_Store']),
  })

  console.log('[3/4] Packing SonarQube Pull Tool ZIP archive...')
  const sonarPull = buildCliArchive({
    sourceDir: SONAR_TOOL_DIR,
    outZipName: 'sonar-pull-tool.zip',
    version: SONAR_TOOL_VERSION,
    excludeNames: new Set(['.DS_Store', '.env.sonar']),
    excludePrefixes: ['reports/', 'node_modules/'],
  })

  const meta = {
    exporter: {
      chrome: exporterChrome,
      firefox: exporterFirefox,
    },
    bulkUpdater: {
      chrome: bulkChrome,
      firefox: bulkFirefox,
    },
    sonarPull,
  }

  const tsContent = `// Auto-generated by scripts/build-jira-extensions.mjs — do not edit manually.
export interface ExtensionBuildMeta {
  filename: string
  downloadPath: string
  version: string
  sizeBytes: number
  sha256: string
}

export interface CliToolBuildMeta extends ExtensionBuildMeta {
  files: string[]
}

export interface ExtensionPairMeta {
  chrome: ExtensionBuildMeta
  firefox: ExtensionBuildMeta
}

export const JIRA_EXTENSIONS_BUILT_AT = '${new Date().toISOString()}'

export const JIRA_EXTENSIONS_META: {
  exporter: ExtensionPairMeta
  bulkUpdater: ExtensionPairMeta
  sonarPull: CliToolBuildMeta
} = ${JSON.stringify(meta, null, 2)}

export const SONAR_TOOL_META: CliToolBuildMeta = JIRA_EXTENSIONS_META.sonarPull
`

  fs.writeFileSync(OUT_META_FILE, tsContent, 'utf8')
  console.log('[4/4] Generated archives and metadata:')
  console.log(JSON.stringify(meta, null, 2))
}

main()
