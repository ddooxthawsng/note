import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const SRC_DIR = path.join(ROOT, 'src')
const UI_CORE_DIR = path.join(SRC_DIR, 'shared', 'ui')
const MOTION_DIR = path.join(SRC_DIR, 'shared', 'motion')

function walkSourceFiles(dir, exts = /\.(ts|tsx|css)$/) {
  if (!fs.existsSync(dir)) return []
  const results = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      results.push(...walkSourceFiles(full, exts))
    } else if (entry.isFile() && exts.test(entry.name)) {
      results.push(full)
    }
  }
  return results
}

function isInside(parentDir, filePath) {
  const rel = path.relative(parentDir, filePath)
  return !rel.startsWith('..') && !path.isAbsolute(rel)
}

function relPath(filePath) {
  return path.relative(ROOT, filePath).replace(/\\/g, '/')
}

function findViolations(files, regex, { allowUiCore = true } = {}) {
  const hits = []
  for (const file of files) {
    if (allowUiCore && isInside(UI_CORE_DIR, file)) continue
    const content = fs.readFileSync(file, 'utf-8')
    const lines = content.split(/\r?\n/)
    for (let i = 0; i < lines.length; i += 1) {
      if (regex.test(lines[i])) {
        hits.push(`${relPath(file)}:${i + 1}: ${lines[i].trim()}`)
      }
    }
  }
  return hits
}

const ALL_TS_FILES = walkSourceFiles(SRC_DIR, /\.(ts|tsx)$/)
const ALL_SRC_FILES = walkSourceFiles(SRC_DIR, /\.(ts|tsx|css)$/)

test('Swiss Precision governance docs exist', () => {
  assert.ok(fs.existsSync(path.join(ROOT, 'PRODUCT.md')), 'Missing PRODUCT.md')
  assert.ok(fs.existsSync(path.join(ROOT, 'DESIGN.md')), 'Missing DESIGN.md')
  assert.ok(
    fs.existsSync(path.join(ROOT, 'docs', 'wiki', 'design-system.md')),
    'Missing docs/wiki/design-system.md',
  )
})

test('src/shared/ui/index.ts exports all canonical primitives', () => {
  const barrelPath = path.join(UI_CORE_DIR, 'index.ts')
  assert.ok(fs.existsSync(barrelPath), 'Missing src/shared/ui/index.ts')
  const content = fs.readFileSync(barrelPath, 'utf-8')
  const requiredExports = [
    'Dialog',
    'Sheet',
    'AlertDialog',
    'GlobalDialogHost',
    'DropdownMenu',
    'Popover',
    'FloatingPopover',
    'Select',
    'Switch',
    'Tabs',
    'Tooltip',
    'Button',
    'Input',
    'Textarea',
    'Badge',
    'Portal',
    'Skeleton',
    'EmptyState',
  ]
  for (const name of requiredExports) {
    assert.match(content, new RegExp(`\\b${name}\\b`), `src/shared/ui/index.ts must export ${name}`)
  }
})

test('src/shared/motion/index.ts exports all canonical motion primitives', () => {
  const barrelPath = path.join(MOTION_DIR, 'index.ts')
  assert.ok(fs.existsSync(barrelPath), 'Missing src/shared/motion/index.ts')
  const content = fs.readFileSync(barrelPath, 'utf-8')
  for (const name of ['MotionProvider', 'RouteStage', 'EditorialReveal', 'PresencePanel', 'SharedIndicator', 'StateCrossfade']) {
    assert.match(content, new RegExp(`\\b${name}\\b`), `src/shared/motion/index.ts must export ${name}`)
  }
})

test('removed legacy visual systems stay deleted across src/ and index.html', () => {
  const bannedPatterns = [
    /\bThreeBackground\b/,
    /from\s+['"]three['"]/,
    /\bseasonalTheme\b/,
    /\bseasonalBurst\b/,
    /\bSeasonalEffects\b/,
    /\bSeasonalDecor\b/,
    /\bSeasonalDashboardBanner\b/,
    /\bSeasonalThemeModal\b/,
    /\bSeasonIcon\b/,
    /\bglass-card-pro\b/,
    /Cormorant/i,
    /\banimate-(badge-pulse|shimmer-glow|float-slow|bounce-soft|stagger-\d)\b/,
  ]
  for (const rx of bannedPatterns) {
    const hits = findViolations(ALL_SRC_FILES, rx, { allowUiCore: false })
    assert.deepEqual(hits, [], `Banned legacy pattern ${rx} found:\n${hits.join('\n')}`)
  }

  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf-8')
  assert.match(indexHtml, /<title>FARO<\/title>/, 'index.html must use FARO title')
  assert.match(indexHtml, /href="\/faro\.svg"/, 'index.html must reference /faro.svg favicon')
  assert.doesNotMatch(indexHtml, /Cormorant/i, 'index.html must not load Cormorant Garamond')
  assert.match(indexHtml, /Oswald/, 'index.html must load Oswald display font')
  assert.match(indexHtml, /Plus\+Jakarta\+Sans/, 'index.html must load Plus Jakarta Sans')
  assert.match(indexHtml, /JetBrains\+Mono/, 'index.html must load JetBrains Mono')
  assert.doesNotMatch(indexHtml, /<script(?![^>]*src=)/i, 'index.html must not contain inline scripts (CSP)')
  assert.doesNotMatch(indexHtml, /\bonload\s*=/i, 'index.html must not contain inline onload handlers (CSP)')
})

test('no native <select> elements outside src/shared/ui/', () => {
  const hits = findViolations(ALL_TS_FILES, /<select\b/)
  assert.deepEqual(hits, [], `Use Select or CustomSelect instead of raw <select>:\n${hits.join('\n')}`)
})

test('no document.createElement("dialog") anywhere in src/', () => {
  const hits = findViolations(ALL_TS_FILES, /createElement\(\s*['"]dialog['"]\s*\)/, {
    allowUiCore: false,
  })
  assert.deepEqual(hits, [], `Use confirmDialog/promptDialog (GlobalDialogHost) instead:\n${hits.join('\n')}`)
})

test('no direct createPortal() calls outside src/shared/ui/', () => {
  const hits = findViolations(ALL_TS_FILES, /\bcreatePortal\s*\(/)
  assert.deepEqual(hits, [], `Use Portal / Radix overlay primitives from @/shared/ui:\n${hits.join('\n')}`)
})

test('no raw fixed inset-0 bg-black/ modal or drawer backdrops outside src/shared/ui/', () => {
  const hits = findViolations(ALL_TS_FILES, /fixed inset-0[^"'`]*bg-black\//)
  assert.deepEqual(hits, [], `Use Dialog, Sheet, or AlertDialog from @/shared/ui:\n${hits.join('\n')}`)
})

test('no raw non-portaled absolute top-full/bottom-full z-* dropdowns outside src/shared/ui/', () => {
  const hits = findViolations(
    ALL_TS_FILES,
    /className=["'`][^"'`]*\babsolute\b[^"'`]*\b(top-full|bottom-full)\b[^"'`]*\bz-(20|30|40|50|\[)/,
  )
  assert.deepEqual(hits, [], `Use DropdownMenu or Popover from @/shared/ui:\n${hits.join('\n')}`)
})

test('no manual role="dialog" or role="switch" outside src/shared/ui/', () => {
  const hits = findViolations(ALL_TS_FILES, /(?<!\[)\brole=["'](dialog|switch)["']/)
  assert.deepEqual(hits, [], `Use Dialog/Sheet/Switch from @/shared/ui:\n${hits.join('\n')}`)
})

test('NotesToolLayout toolbar stays at z-20 below shell z-30', () => {
  const notesLayout = fs.readFileSync(
    path.join(SRC_DIR, 'tools', 'notes', 'NotesToolLayout.tsx'),
    'utf-8',
  )
  assert.doesNotMatch(
    notesLayout,
    /relative z-30 border-b/,
    'NotesToolLayout toolbar must stay at z-20 below shell z-30',
  )
})

test('global Swiss Precision token & typography enforcement across ALL of src/', () => {
  const serifHits = findViolations(ALL_SRC_FILES, /\bfont-serif\b/, { allowUiCore: false })
  assert.deepEqual(serifHits, [], `font-serif is banned globally in Swiss Precision:\n${serifHits.join('\n')}`)

  const legacyTokenRx =
    /\b(bg|text|border|ring|divide|from|via|to)-(canvas|canvas-card|canvas-soft|canvas-strong|dark-elevated|dark-soft|hairline|hairline-soft|primary|primary-hover|primary-active|accent-teal|accent-amber)\b/
  const legacyHits = findViolations(ALL_SRC_FILES, legacyTokenRx, { allowUiCore: false })
  assert.deepEqual(legacyHits, [], `Legacy token classes are banned globally:\n${legacyHits.join('\n')}`)

  const bgDarkHits = findViolations(ALL_SRC_FILES, /\bbg-dark\b/, { allowUiCore: false })
  assert.deepEqual(bgDarkHits, [], `bg-dark is banned globally:\n${bgDarkHits.join('\n')}`)

  const blurHits = findViolations(ALL_SRC_FILES, /\bbackdrop-blur\b/, { allowUiCore: true })
  assert.deepEqual(
    blurHits,
    [],
    `backdrop-blur is forbidden outside src/shared/ui/ modal scrims:\n${blurHits.join('\n')}`,
  )
})

test('new Swiss Precision shell components use canonical primitives when present', () => {
  const railPath = path.join(SRC_DIR, 'app', 'layout', 'AppSidebarRail.tsx')
  const topBarPath = path.join(SRC_DIR, 'app', 'layout', 'TopCommandBar.tsx')
  const palettePath = path.join(SRC_DIR, 'app', 'layout', 'CommandPalette.tsx')
  const mobileBarPath = path.join(SRC_DIR, 'app', 'layout', 'MobileBottomBar.tsx')

  if (fs.existsSync(railPath)) {
    const rail = fs.readFileSync(railPath, 'utf-8')
    assert.match(rail, /<RailLinkItem\b/)
    const link = fs.readFileSync(path.join(SRC_DIR, 'app', 'layout', 'RailLinkItem.tsx'), 'utf-8')
    assert.match(link, /<SharedIndicator\b/, 'RailLinkItem must use SharedIndicator')
    assert.match(rail, /Tooltip/, 'AppSidebarRail must use Tooltip for collapsed mode')
    assert.match(rail, /<SidebarMenu\b/)
    const menu = fs.readFileSync(path.join(SRC_DIR, 'app', 'layout', 'SidebarMenu.tsx'), 'utf-8')
    assert.match(menu, /<FloatingPopover\b/, 'SidebarMenu must use FloatingPopover')
  }
  if (fs.existsSync(topBarPath)) {
    const topBar = fs.readFileSync(topBarPath, 'utf-8')
    assert.match(topBar, /DropdownMenu/, 'TopCommandBar must use DropdownMenu')
  }
  if (fs.existsSync(palettePath)) {
    const palette = fs.readFileSync(palettePath, 'utf-8')
    assert.match(palette, /Dialog/, 'CommandPalette must use Dialog')
  }
  if (fs.existsSync(mobileBarPath)) {
    const mobileBar = fs.readFileSync(mobileBarPath, 'utf-8')
    assert.match(mobileBar, /Sheet/, 'MobileBottomBar must use Sheet')
  }
})

test('tailwind.config.js defines Swiss Precision OKLCH tokens with <alpha-value>', () => {
  const tw = fs.readFileSync(path.join(ROOT, 'tailwind.config.js'), 'utf-8')
  const requiredTokens = [
    '--surface-ground-lch',
    '--surface-rail-lch',
    '--surface-panel-lch',
    '--surface-subtle-lch',
    '--surface-active-lch',
    '--border-subtle-lch',
    '--border-strong-lch',
    '--ink-primary-lch',
    '--ink-body-lch',
    '--ink-muted-lch',
    '--ink-faint-lch',
    '--accent-lch',
    '--accent-text-lch',
    '--accent-soft-lch',
    '--brass-lch',
    '--brass-soft-lch',
    '--status-ok-lch',
    '--status-warn-lch',
    '--status-err-lch',
    '--status-info-lch',
  ]
  for (const token of requiredTokens) {
    assert.match(
      tw,
      new RegExp(`oklch\\(var\\(${token}\\) / <alpha-value>\\)`),
      `tailwind.config.js must use oklch(var(${token}) / <alpha-value>)`,
    )
  }
})

test('src/index.css defines centralized motion tokens', () => {
  const css = fs.readFileSync(path.join(SRC_DIR, 'index.css'), 'utf-8')
  for (const token of [
    '--motion-duration-instant',
    '--motion-duration-fast',
    '--motion-duration-base',
    '--motion-ease-out',
    '--motion-ease-in-out',
    '--motion-ease-editorial',
  ]) {
    assert.match(css, new RegExp(`${token}\\s*:`), `src/index.css must define ${token}`)
  }
})
