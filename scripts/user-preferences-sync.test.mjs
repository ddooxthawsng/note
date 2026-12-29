import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

import {
  mergePatchIntoPending,
  mergePreferencesWithDirty,
} from '../src/shared/store/userPrefsHelpers.ts'
import { parseRealtimeEvent } from '../src/shared/lib/realtimeEventParser.ts'

const ROOT = path.resolve(import.meta.dirname, '..')

test('mergePreferencesWithDirty preserves local dirty fields and accepts clean remote fields', () => {
  const current = {
    ui: { theme: 'dark' },
    notes: { columns: 4, viewMode: 'title' },
  }
  const server = {
    ui: { theme: 'light' },
    notes: { columns: 2, viewMode: 'normal', sortBy: 'updatedAt' },
    storage: { viewLayout: 'list' },
  }
  const dirty = new Set(['notes.columns'])
  const merged = mergePreferencesWithDirty(current, server, dirty)
  assert.deepEqual(merged, {
    ui: { theme: 'light' },
    notes: { columns: 4, viewMode: 'normal', sortBy: 'updatedAt' },
    storage: { viewLayout: 'list' },
  })
})

test('mergePreferencesWithDirty adopts full server snapshot when dirtyPaths is empty', () => {
  const current = { notes: { columns: 4 } }
  const server = { ui: { theme: 'dark' }, notes: { columns: 2 } }
  assert.deepEqual(mergePreferencesWithDirty(current, server, new Set()), server)
})

test('mergePatchIntoPending coalesces rapid patches across same and different sections', () => {
  let pending = {}
  pending = mergePatchIntoPending(pending, 'notes', { columns: 3 })
  pending = mergePatchIntoPending(pending, 'notes', { viewMode: 'title' })
  pending = mergePatchIntoPending(pending, 'ui', { theme: 'dark' })
  pending = mergePatchIntoPending(pending, 'notes', { columns: 4 })
  assert.deepEqual(pending, {
    notes: { columns: 4, viewMode: 'title' },
    ui: { theme: 'dark' },
  })
})

test('parseRealtimeEvent parses user_preferences_changed frames safely', () => {
  const raw = JSON.stringify({
    type: 'user_preferences_changed',
    preferences: { ui: { theme: 'dark' }, notes: { columns: 3 } },
    updatedAt: 1700000000000,
    actorClientId: 'tab-abc',
  })
  const evt = parseRealtimeEvent(raw)
  assert.deepEqual(evt, {
    type: 'user_preferences_changed',
    preferences: { ui: { theme: 'dark' }, notes: { columns: 3 } },
    updatedAt: 1700000000000,
    actorClientId: 'tab-abc',
  })

  const fallback = parseRealtimeEvent(
    JSON.stringify({ type: 'user_preferences_changed', preferences: [] }),
  )
  assert.equal(fallback?.type, 'user_preferences_changed')
  assert.deepEqual(fallback?.preferences, {})
})

test('D1 migration 0015 adds preference columns and 4 composite indexes without dropping 0013 indexes', () => {
  const sql = fs.readFileSync(
    path.join(ROOT, 'cloudflare', 'migrations', '0015_user_preferences_and_perf_indexes.sql'),
    'utf8',
  )
  assert.match(sql, /preferences_json/i)
  assert.match(sql, /preferences_updated_at/i)
  assert.match(sql, /idx_tasks_user_created/i)
  assert.match(sql, /idx_users_status_created/i)
  assert.match(sql, /idx_build_shell_scope_user_pinned/i)
  assert.match(sql, /idx_storage_files_user_deleted_at/i)
  assert.ok(!/DROP\s+INDEX/i.test(sql), 'Migration 0015 must not drop any existing indexes')
})
