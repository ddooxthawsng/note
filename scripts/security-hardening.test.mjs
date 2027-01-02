import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

const ROOT = path.resolve(import.meta.dirname, '..')

test('public/_headers enforces strict security headers and CSP without unsafe-inline scripts', () => {
  const headers = fs.readFileSync(path.join(ROOT, 'public', '_headers'), 'utf8')
  assert.match(headers, /X-Content-Type-Options:\s*nosniff/)
  assert.match(headers, /X-Frame-Options:\s*DENY/)
  assert.match(headers, /Strict-Transport-Security:/)
  assert.match(headers, /Content-Security-Policy:/)
  const cspLine = headers.split(/\r?\n/).find((l) => l.trim().startsWith('Content-Security-Policy:')) || ''
  assert.ok(cspLine.includes("object-src 'none'"))
  assert.ok(!/script-src[^;]*'unsafe-inline'/.test(cspLine))
})

test('index.html has viewport-fit=cover and no inline onload script handler', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')
  assert.ok(!/\bonload\s*=/.test(html))
  assert.ok(html.includes('viewport-fit=cover'))
})

test('tauri.conf.json sets a non-null CSP and disables withGlobalTauri', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'src-tauri', 'tauri.conf.json'), 'utf8'))
  assert.equal(typeof cfg.app?.security?.csp, 'string')
  assert.ok(cfg.app.security.csp.includes("object-src 'none'"))
  assert.equal(cfg.app?.withGlobalTauri, false)
})

test('Rust backend redacts AI provider keys and validates WebSocket Origin header', () => {
  const configRs = fs.readFileSync(path.join(ROOT, 'cloudflare', 'src', 'config.rs'), 'utf8')
  assert.ok(configRs.includes('hasKeyByProvider'))
  const libRs = fs.readFileSync(path.join(ROOT, 'cloudflare', 'src', 'lib.rs'), 'utf8')
  assert.ok(libRs.includes('resolve_allowed_cors_origin'))
})

test('public/sw.js bypasses cache-first for agent script, extensions, and skills', () => {
  const sw = fs.readFileSync(path.join(ROOT, 'public', 'sw.js'), 'utf8')
  assert.ok(sw.includes("'/tool-build-agent.mjs'"))
  assert.ok(sw.includes("'/extensions/'"))
  assert.ok(sw.includes("'/skills/'"))
  assert.ok(sw.includes('isCacheableStaticResponse'))
  assert.ok(sw.includes('isHtmlFallbackForStaticAsset'))
  assert.ok(sw.includes("IMMUTABLE_ASSETS_PREFIX + 'v2'"))
})

test('all dangerouslySetInnerHTML sinks pass through sanitizeRichHtml', () => {
  const files = [
    'src/tools/notes/pages/ShareNotePage.tsx',
    'src/tools/notes/components/Editor/NoteConflictPanel.tsx',
    'src/tools/notes/components/Editor/EditorComparisonDialog.tsx',
    'src/tools/notes/components/Editor/NoteHistoryDialog.tsx',
    'src/tools/markdown/DocumentToMarkdownPage.tsx',
  ]
  for (const rel of files) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8')
    const matches = content.match(/dangerouslySetInnerHTML=\{\{[\s\S]*?\}\}/g) || []
    assert.ok(matches.length > 0, `Expected dangerouslySetInnerHTML in ${rel}`)
    for (const block of matches) {
      const direct = block.includes('sanitizeRichHtml(')
      const memoized =
        block.includes('renderedPreviewHtml') && content.includes('sanitizeRichHtml(')
      assert.ok(direct || memoized, `Unsanitized sink in ${rel}: ${block}`)
    }
  }
})

test('sanitizeHtml helpers reject javascript/svg data URIs and allow safe links/images', async () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'shared', 'utils', 'sanitizeHtml.ts'), 'utf8')
  assert.ok(src.includes("'script'"))
  assert.ok(src.includes("'svg'"))
  assert.ok(src.includes("node.setAttribute('rel', 'noopener noreferrer')"))
  assert.ok(src.includes('SAFE_DATA_IMAGE_RE'))
  assert.ok(!src.includes('svg+xml'))
})

test('windowsSyncService sanitizes PowerShell comment breakouts and avoids double-quoted email interpolation', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'tools', 'storage', 'windowsSyncService.ts'), 'utf8')
  assert.ok(src.includes('export function sanitizePsComment'))
  assert.ok(src.includes("replace(/#>/g, '# >')"))
  assert.ok(src.includes("Write-Host ('Profile: ' + '${safeEmail}'"))
  assert.ok(src.includes('$env:TOOL_NOTE_TOKEN'))
})
