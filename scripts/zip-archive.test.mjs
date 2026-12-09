import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildZipBytes,
  crc32,
  deduplicateZipPath,
  sanitizeZipEntryPath,
} from '../src/tools/storage/zipArchive.ts'

test('crc32 matches standard IEEE 802.3 vector', () => {
  const bytes = new TextEncoder().encode('123456789')
  assert.equal(crc32(bytes), 0xcbf43926)
})

test('sanitizeZipEntryPath blocks traversal and illegal chars', () => {
  assert.equal(sanitizeZipEntryPath('../secret/../../a:b*c?.txt'), 'secret/a_b_c_.txt')
  assert.equal(sanitizeZipEntryPath('\\docs\\báo cáo\\file.pdf'), 'docs/báo cáo/file.pdf')
  assert.equal(sanitizeZipEntryPath('...'), 'file')
})

test('deduplicateZipPath resolves case-insensitive collisions', () => {
  const used = new Set()
  assert.equal(deduplicateZipPath('img.png', used), 'img.png')
  assert.equal(deduplicateZipPath('IMG.PNG', used), 'IMG (2).PNG')
  assert.equal(deduplicateZipPath('img.png', used), 'img (3).png')
  assert.equal(deduplicateZipPath('sub/doc', used), 'sub/doc')
  assert.equal(deduplicateZipPath('sub/doc', used), 'sub/doc (2)')
})

test('buildZipBytes writes valid PKZIP headers, UTF-8 names, and binary payload', () => {
  const bin = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0x10])
  const txt = new TextEncoder().encode('Xin chào thế giới')
  const zip = buildZipBytes([
    { path: 'ảnh/demo.png', bytes: bin, modifiedAt: Date.UTC(2026, 11, 9, 7, 30, 0) },
    { path: 'ảnh/demo.png', bytes: txt, modifiedAt: Date.UTC(2026, 11, 9, 7, 30, 0) },
  ])

  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
  // Starts with Local File Header signature PK\x03\x04
  assert.equal(view.getUint32(0, true), 0x04034b50)
  // UTF-8 flag (0x0800) set
  assert.equal(view.getUint16(6, true), 0x0800)
  // STORE method (0)
  assert.equal(view.getUint16(8, true), 0)
  // CRC-32 & sizes match first entry
  assert.equal(view.getUint32(14, true), crc32(bin))
  assert.equal(view.getUint32(18, true), bin.length)
  assert.equal(view.getUint32(22, true), bin.length)

  // End of Central Directory signature PK\x05\x06 at tail
  const eocdOffset = zip.length - 22
  assert.equal(view.getUint32(eocdOffset, true), 0x06054b50)
  assert.equal(view.getUint16(eocdOffset + 8, true), 2)
  assert.equal(view.getUint16(eocdOffset + 10, true), 2)

  // Second entry name was deduplicated to "ảnh/demo (2).png"
  const rawUtf8 = new TextDecoder().decode(zip)
  assert.ok(rawUtf8.includes('ảnh/demo.png'))
  assert.ok(rawUtf8.includes('ảnh/demo (2).png'))
})
