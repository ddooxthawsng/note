import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const ROOT = path.resolve(__dirname, '..')
const EXT_PUBLIC_DIR = path.join(ROOT, 'public', 'extensions')

/**
 * Minimal ZIP reader supporting stored (0) and deflated (8) entries.
 * @param {Buffer} buf
 */
function readZipEntries(buf) {
  let eocdOffset = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i
      break
    }
  }
  assert.notEqual(eocdOffset, -1, 'ZIP EOCD signature not found')

  const totalEntries = buf.readUInt16LE(eocdOffset + 10)
  const centralOffset = buf.readUInt32LE(eocdOffset + 16)
  const entries = new Map()
  let cursor = centralOffset

  for (let i = 0; i < totalEntries; i++) {
    assert.equal(buf.readUInt32LE(cursor), 0x02014b50, 'Invalid central directory signature')
    const method = buf.readUInt16LE(cursor + 10)
    const compressedSize = buf.readUInt32LE(cursor + 20)
    const nameLen = buf.readUInt16LE(cursor + 28)
    const extraLen = buf.readUInt16LE(cursor + 30)
    const commentLen = buf.readUInt16LE(cursor + 32)
    const localHeaderOffset = buf.readUInt32LE(cursor + 42)

    const name = buf.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8')
    assert.equal(name.includes('\\'), false, `ZIP entry must use POSIX '/' paths: ${name}`)

    assert.equal(buf.readUInt32LE(localHeaderOffset), 0x04034b50, `Invalid local header for ${name}`)
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26)
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28)
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen
    const rawSlice = buf.subarray(dataStart, dataStart + compressedSize)

    let data
    if (method === 0) {
      data = rawSlice
    } else if (method === 8) {
      data = zlib.inflateRawSync(rawSlice)
    } else {
      throw new Error(`Unsupported compression method ${method} for ${name}`)
    }

    entries.set(name, data)
    cursor += 46 + nameLen + extraLen + commentLen
  }

  return entries
}

function loadZip(filename) {
  const fullPath = path.join(EXT_PUBLIC_DIR, filename)
  assert.equal(fs.existsSync(fullPath), true, `Missing archive: ${fullPath}`)
  const buf = fs.readFileSync(fullPath)
  assert.ok(buf.length > 0, `Empty archive: ${fullPath}`)
  return readZipEntries(buf)
}

test('Jira Full Exporter Chrome and Firefox archives are valid MV3 packages', () => {
  const chromeEntries = loadZip('jira-full-exporter-chrome.zip')
  assert.equal(chromeEntries.has('manifest.json'), true)
  const chromeManifest = JSON.parse(chromeEntries.get('manifest.json').toString('utf8'))
  assert.equal(chromeManifest.manifest_version, 3)
  assert.equal(chromeManifest.background?.service_worker, 'background.js')

  const ffEntries = loadZip('jira-full-exporter-firefox.zip')
  assert.equal(ffEntries.has('manifest.json'), true)
  const ffManifest = JSON.parse(ffEntries.get('manifest.json').toString('utf8'))
  assert.equal(ffManifest.manifest_version, 3)
  assert.ok(Array.isArray(ffManifest.background?.scripts))
  assert.ok(ffManifest.background.scripts.includes('background.js'))
  assert.equal(ffManifest.browser_specific_settings?.gecko?.id, 'jira-full-exporter@viettelsoftware.local')
  assert.equal(ffManifest.browser_specific_settings?.gecko?.strict_min_version, '128.0')

  assert.equal(chromeManifest.version, '2.3.0')
  assert.equal(chromeManifest.version, ffManifest.version)

  for (const [label, entries] of [['chrome', chromeEntries], ['firefox', ffEntries]]) {
    const exporterJs = entries.get('exporter.js')?.toString('utf8') || ''
    assert.ok(exporterJs.includes('pauseForLightshot'), `${label} exporter.js must support pauseForLightshot`)
    assert.ok(exporterJs.includes('onWaitForLightshot'), `${label} exporter.js must support onWaitForLightshot`)
    assert.ok(exporterJs.includes('_skipAuthCheck'), `${label} exporter.js must support _skipAuthCheck`)

    const contentJs = entries.get('content.js')?.toString('utf8') || ''
    assert.ok(contentJs.includes('optPauseLightshot'), `${label} content.js must include optPauseLightshot`)
    assert.ok(contentJs.includes('resumeLightshotBtn'), `${label} content.js must include resumeLightshotBtn`)
    assert.ok(contentJs.includes('skipLightshotBtn'), `${label} content.js must include skipLightshotBtn`)
    assert.ok(contentJs.includes('JIRA_EXPORTER_CHECK_PERMISSIONS'), `${label} content.js must keep JIRA_EXPORTER_CHECK_PERMISSIONS`)
    assert.ok(contentJs.includes("typeof window.showDirectoryPicker === 'function'"), `${label} content.js must guard showDirectoryPicker`)

    const bgJs = entries.get('background.js')?.toString('utf8') || ''
    assert.ok(bgJs.includes('JIRA_EXPORTER_CHECK_PERMISSIONS'), `${label} background.js must keep JIRA_EXPORTER_CHECK_PERMISSIONS`)
    assert.ok(bgJs.includes('IS_FIREFOX'), `${label} background.js must keep IS_FIREFOX`)
  }
})

test('Jira Bulk Updater Chrome and Firefox archives are valid MV3 packages', () => {
  const chromeEntries = loadZip('jira-bulk-updater-chrome.zip')
  assert.equal(chromeEntries.has('manifest.json'), true)
  assert.equal(chromeEntries.has('index.html'), true)
  const chromeManifest = JSON.parse(chromeEntries.get('manifest.json').toString('utf8'))
  assert.equal(chromeManifest.manifest_version, 3)
  assert.ok(chromeManifest.permissions.includes('sidePanel'))
  assert.equal(chromeManifest.side_panel?.default_path, 'index.html')
  assert.equal(chromeManifest.background?.service_worker, 'background.js')

  const ffEntries = loadZip('jira-bulk-updater-firefox.zip')
  assert.equal(ffEntries.has('manifest.json'), true)
  assert.equal(ffEntries.has('index.html'), true)
  const ffManifest = JSON.parse(ffEntries.get('manifest.json').toString('utf8'))
  assert.equal(ffManifest.manifest_version, 3)
  assert.equal(ffManifest.permissions.includes('sidePanel'), false)
  assert.equal(ffManifest.side_panel, undefined)
  assert.equal(ffManifest.sidebar_action?.default_panel, 'index.html')
  assert.ok(Array.isArray(ffManifest.background?.scripts))
  assert.ok(ffManifest.background.scripts.includes('background.js'))
  assert.equal(ffManifest.browser_specific_settings?.gecko?.id, 'jira-bulk-updater@viettelsoftware.local')
  assert.equal(ffManifest.browser_specific_settings?.gecko?.strict_min_version, '128.0')

  const bgJs = ffEntries.get('background.js')?.toString('utf8') || ''
  assert.equal(bgJs.includes('chrome.sidePanel.'), false, 'background.js must not call unguarded chrome.sidePanel')
  assert.ok(bgJs.includes('sidebarAction.toggle'), 'background.js must support Firefox sidebarAction.toggle')
})

test('SonarQube Pull Tool archive is valid, sanitized, and matches metadata', () => {
  const zipPath = path.join(EXT_PUBLIC_DIR, 'sonar-pull-tool.zip')
  assert.equal(fs.existsSync(zipPath), true, `Missing archive: ${zipPath}`)
  const zipBuf = fs.readFileSync(zipPath)
  const entries = readZipEntries(zipBuf)

  for (const requiredFile of [
    'sonar-pull.mjs',
    'projects.json',
    'pull-sonar.bat',
    '.env.sonar.example',
    '.gitignore',
    'README.md',
  ]) {
    assert.equal(entries.has(requiredFile), true, `Missing ${requiredFile} in sonar-pull-tool.zip`)
  }

  assert.equal(entries.has('.env.sonar'), false, 'sonar-pull-tool.zip must never contain .env.sonar')
  for (const name of entries.keys()) {
    assert.equal(name.startsWith('reports/'), false, `sonar-pull-tool.zip must not contain reports/: ${name}`)
  }

  const envExample = entries.get('.env.sonar.example').toString('utf8')
  assert.ok(envExample.includes('SONAR_TOKEN=squ_xxxxxxxxxxxxxxxxxxxx'), '.env.sonar.example must use placeholder token')
  assert.equal(/squ_[0-9a-f]{20,}/i.test(envExample), false, '.env.sonar.example must not leak a real SonarQube token')

  const projectsConfig = JSON.parse(entries.get('projects.json').toString('utf8'))
  assert.equal(projectsConfig.baseUrl, 'https://sonarqube.viettelsoftware.com')
  assert.equal(projectsConfig.targets.length, 8)
  const modules = new Set(projectsConfig.targets.map((t) => t.module))
  for (const expectedModule of ['qldtxdcb', 'qlksgtc', 'qlnvkhsk', 'qldmtc']) {
    assert.equal(modules.has(expectedModule), true, `Missing module ${expectedModule} in projects.json`)
  }

  const scriptSrc = entries.get('sonar-pull.mjs').toString('utf8')
  assert.ok(scriptSrc.includes('--dry-run'), 'sonar-pull.mjs must support --dry-run')
  assert.ok(scriptSrc.includes('--open-token'), 'sonar-pull.mjs must support --open-token')

  const actualSha256 = crypto.createHash('sha256').update(zipBuf).digest('hex')
  const metaPath = path.join(ROOT, 'src', 'tools', 'jira', 'extensionsMeta.generated.ts')
  const metaSrc = fs.readFileSync(metaPath, 'utf8')
  assert.ok(metaSrc.includes(`"sha256": "${actualSha256}"`), 'extensionsMeta.generated.ts SHA-256 must match sonar-pull-tool.zip')
  assert.ok(metaSrc.includes(`"sizeBytes": ${zipBuf.length}`), 'extensionsMeta.generated.ts sizeBytes must match sonar-pull-tool.zip')
})
