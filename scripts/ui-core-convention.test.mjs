import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const SRC_DIR = path.join(ROOT, 'src')
const UI_CORE_DIR = path.join(SRC_DIR, 'shared', 'ui')

function walkSourceFiles(dir) {
  const results = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      results.push(...walkSourceFiles(full))
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      results.push(full)
    }
  }
  return results
}

function isInsideUiCore(filePath) {
  const rel = path.relative(UI_CORE_DIR, filePath)
  return !rel.startsWith('..') && !path.isAbsolute(rel)
}

function relPath(filePath) {
  return path.relative(ROOT, filePath).replace(/\\/g, '/')
}

function findViolations(files, regex, { allowUiCore = true } = {}) {
  const hits = []
  for (const file of files) {
    if (allowUiCore && isInsideUiCore(file)) continue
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

const ALL_SRC_FILES = walkSourceFiles(SRC_DIR)

test('src/shared/ui/index.ts exports all canonical core primitives', () => {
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
    'Badge',
    'Portal',
  ]
  for (const name of requiredExports) {
    assert.match(content, new RegExp(`\\b${name}\\b`), `src/shared/ui/index.ts must export ${name}`)
  }
})

test('no native <select> elements outside src/shared/ui/', () => {
  const hits = findViolations(ALL_SRC_FILES, /<select\b/)
  assert.deepEqual(hits, [], `Use Select or CustomSelect instead of raw <select>:\n${hits.join('\n')}`)
})

test('no document.createElement("dialog") anywhere in src/', () => {
  const hits = findViolations(ALL_SRC_FILES, /createElement\(\s*['"]dialog['"]\s*\)/, {
    allowUiCore: false,
  })
  assert.deepEqual(hits, [], `Use confirmDialog/promptDialog (GlobalDialogHost) instead:\n${hits.join('\n')}`)
})

test('no direct createPortal() calls outside src/shared/ui/', () => {
  const hits = findViolations(ALL_SRC_FILES, /\bcreatePortal\s*\(/)
  assert.deepEqual(hits, [], `Use Portal / Radix overlay primitives from @/shared/ui:\n${hits.join('\n')}`)
})

test('no raw fixed inset-0 bg-black/ modal or drawer backdrops outside src/shared/ui/', () => {
  const hits = findViolations(ALL_SRC_FILES, /fixed inset-0[^"'`]*bg-black\//)
  assert.deepEqual(hits, [], `Use Dialog, Sheet, or AlertDialog from @/shared/ui:\n${hits.join('\n')}`)
})

test('no raw non-portaled absolute top-full/bottom-full z-* dropdowns outside src/shared/ui/', () => {
  const hits = findViolations(
    ALL_SRC_FILES,
    /className=["'`][^"'`]*\babsolute\b[^"'`]*\b(top-full|bottom-full)\b[^"'`]*\bz-(20|30|40|50|\[)/,
  )
  assert.deepEqual(hits, [], `Use DropdownMenu or Popover from @/shared/ui:\n${hits.join('\n')}`)
})

test('no manual role="dialog" or role="switch" outside src/shared/ui/', () => {
  const hits = findViolations(ALL_SRC_FILES, /(?<!\[)\brole=["'](dialog|switch)["']/)
  assert.deepEqual(hits, [], `Use Dialog/Sheet/Switch from @/shared/ui:\n${hits.join('\n')}`)
})

test('Navbar uses portaled DropdownMenu and NotesToolLayout toolbar stays at z-20', () => {
  const navbar = fs.readFileSync(path.join(SRC_DIR, 'app', 'layout', 'Navbar.tsx'), 'utf-8')
  assert.match(navbar, /DropdownMenu/, 'Navbar must use DropdownMenu from @/shared/ui')
  assert.match(navbar, /Sheet/, 'Navbar MobileBottomNav must use Sheet from @/shared/ui')

  const notesLayout = fs.readFileSync(
    path.join(SRC_DIR, 'tools', 'notes', 'NotesToolLayout.tsx'),
    'utf-8',
  )
  assert.doesNotMatch(
    notesLayout,
    /relative z-30 border-b/,
    'NotesToolLayout toolbar must stay at z-20 below Navbar z-30',
  )
})
