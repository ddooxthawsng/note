import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import './test-typescript.mjs'
import {
  APP_APK_VERSION,
  compareSemver,
  formatBytesMb,
  isAllowedApkUpdateUrl,
} from '../src/shared/utils/semver.ts'

test('app update: compareSemver handles v-prefix and multi-digit versions', () => {
  assert.equal(compareSemver('v2.4.0', '2.4.0'), 0)
  assert.equal(compareSemver('v2.4.1', '2.4.0'), 1)
  assert.equal(compareSemver('2.3.9', '2.4.0'), -1)
  assert.equal(compareSemver('2.10.0', '2.9.9'), 1)
})

test('app update: isAllowedApkUpdateUrl whitelists only repo and GitHub release CDN', () => {
  assert.equal(
    isAllowedApkUpdateUrl('https://github.com/ddooxthawsng/note/releases/latest/download/Tool-debug.apk'),
    true,
  )
  assert.equal(
    isAllowedApkUpdateUrl('https://objects.githubusercontent.com/github-production-release-asset/123'),
    true,
  )
  assert.equal(
    isAllowedApkUpdateUrl('https://release-assets.githubusercontent.com/asset.apk'),
    true,
  )
  assert.equal(
    isAllowedApkUpdateUrl('http://github.com/ddooxthawsng/note/releases/latest/download/Tool-debug.apk'),
    false,
  )
  assert.equal(isAllowedApkUpdateUrl('https://github.com/other/repo/releases/download/v1/a.apk'), false)
  assert.equal(isAllowedApkUpdateUrl('https://evil.example/Tool-debug.apk'), false)
  assert.equal(isAllowedApkUpdateUrl('javascript:alert(1)'), false)
})

test('app update: formatBytesMb and version parity across web/tauri/cargo', () => {
  assert.equal(formatBytesMb(undefined), '')
  assert.equal(formatBytesMb(0), '')
  assert.equal(formatBytesMb(10 * 1024 * 1024), '10.0 MB')

  const tauriConf = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'))
  const cargoToml = readFileSync('src-tauri/Cargo.toml', 'utf8')
  const cargoVersion = cargoToml.match(/^version\s*=\s*"([^"]+)"/m)?.[1]
  assert.equal(tauriConf.version, APP_APK_VERSION)
  assert.equal(cargoVersion, APP_APK_VERSION)
})
