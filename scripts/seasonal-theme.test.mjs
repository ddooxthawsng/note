import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEFAULT_SEASONAL_SETTINGS,
  SEASONAL_THEMES,
  SEASONAL_THEME_ORDER,
  getNextSeasonTransition,
  getUpcomingHolidays,
  getYearSchedule,
  isValidSeasonalThemeMode,
  resolveActiveSeason,
  resolveSeasonForDate,
  resolveSeasonalContext,
  sanitizeSeasonalSettings,
} from '../src/shared/theme/seasonalTheme.ts'

test('all 11 calendar themes resolve accurately including holiday overrides', () => {
  // Noel
  assert.equal(resolveSeasonForDate(new Date(2026, 11, 29)), 'noel')
  // New Year (Jan 1 - Jan 3)
  assert.equal(resolveSeasonForDate(new Date(2027, 0, 1)), 'new-year')
  assert.equal(resolveSeasonForDate(new Date(2027, 0, 3)), 'new-year')
  assert.equal(resolveSeasonForDate(new Date(2027, 0, 4)), 'winter')

  // 2026 Tết (Mùng 1 = 2026-02-17) covers Feb 14 so Tết overrides Valentine
  assert.equal(resolveSeasonForDate(new Date(2026, 1, 2)), 'spring')
  assert.equal(resolveSeasonForDate(new Date(2026, 1, 3)), 'tet')
  assert.equal(resolveSeasonForDate(new Date(2026, 1, 14)), 'tet')
  assert.equal(resolveSeasonForDate(new Date(2026, 1, 26)), 'tet')
  assert.equal(resolveSeasonForDate(new Date(2026, 1, 27)), 'spring')

  // 2027 Tết ends Feb 15 so 2025 Valentine (Tết Mùng 1 = Jan 29) triggers Valentine!
  assert.equal(resolveSeasonForDate(new Date(2025, 1, 14)), 'valentine')

  // Summer & National Day 2/9
  assert.equal(resolveSeasonForDate(new Date(2026, 6, 15)), 'summer')
  assert.equal(resolveSeasonForDate(new Date(2026, 7, 30)), 'national-day')
  assert.equal(resolveSeasonForDate(new Date(2026, 8, 2)), 'national-day')
  assert.equal(resolveSeasonForDate(new Date(2026, 8, 4)), 'autumn')

  // 2026 Mid-Autumn (Rằm = 2026-09-25)
  assert.equal(resolveSeasonForDate(new Date(2026, 8, 15)), 'mid-autumn')
  assert.equal(resolveSeasonForDate(new Date(2026, 8, 27)), 'mid-autumn')
  assert.equal(resolveSeasonForDate(new Date(2026, 8, 28)), 'autumn')

  // Halloween (Oct 20 - Nov 2)
  assert.equal(resolveSeasonForDate(new Date(2026, 9, 20)), 'halloween')
  assert.equal(resolveSeasonForDate(new Date(2026, 10, 2)), 'halloween')
  assert.equal(resolveSeasonForDate(new Date(2026, 10, 3)), 'autumn')
})

test('custom personal events override holidays and return custom greeting', () => {
  const events = [
    { id: 'bday', title: 'Sinh nhật Team', month: 12, day: 29, themeId: 'new-year', greeting: 'Chúc mừng!' },
  ]
  const ctx = resolveSeasonalContext(new Date(2026, 11, 29), events)
  assert.equal(ctx.season, 'new-year')
  assert.equal(ctx.matchedEvent?.title, 'Sinh nhật Team')
  assert.equal(ctx.matchedEvent?.greeting, 'Chúc mừng!')

  const normalCtx = resolveSeasonalContext(new Date(2026, 11, 28), events)
  assert.equal(normalCtx.season, 'noel')
  assert.equal(normalCtx.matchedEvent, null)
})

test('getUpcomingHolidays and getNextSeasonTransition compute exact countdowns', () => {
  const noelDay = new Date(2026, 11, 29)
  const next = getNextSeasonTransition(noelDay)
  assert.equal(next.season, 'new-year')
  assert.equal(next.daysUntil, 3)

  const upcoming = getUpcomingHolidays(noelDay, 3)
  assert.equal(upcoming.length, 3)
  assert.equal(upcoming[0].id, 'new-year')
  assert.equal(upcoming[0].daysUntil, 3)
  assert.equal(upcoming[1].id, 'tet')
  assert.equal(upcoming[1].daysUntil, 39) // 2027-02-06 - 2026-12-29 = 39 days
})

test('getYearSchedule includes Lunar dates for 2026 and 2027', () => {
  const s2026 = getYearSchedule(2026)
  assert.ok(s2026.some((i) => i.themeId === 'tet' && i.label.includes('17/02')))
  assert.ok(s2026.some((i) => i.themeId === 'mid-autumn' && i.label.includes('25/09')))

  const s2027 = getYearSchedule(2027)
  assert.ok(s2027.some((i) => i.themeId === 'tet' && i.label.includes('06/02')))
  assert.ok(s2027.some((i) => i.themeId === 'mid-autumn' && i.label.includes('15/09')))
})

test('sanitizeSeasonalSettings migrates legacy keys and strips invalid entries', () => {
  assert.equal(DEFAULT_SEASONAL_SETTINGS.intensity, 'subtle')
  assert.equal(DEFAULT_SEASONAL_SETTINGS.clickBurst, false)

  const migrated = sanitizeSeasonalSettings(null, { mode: 'tet', effects: 'false' })
  assert.equal(migrated.mode, 'tet')
  assert.equal(migrated.effects, false)
  assert.equal(migrated.intensity, 'subtle')

  const turnedOff = sanitizeSeasonalSettings({ intensity: 'off' })
  assert.equal(turnedOff.intensity, 'off')

  const cleaned = sanitizeSeasonalSettings({
    mode: 'bogus',
    intensity: 'festive',
    customEvents: [
      { id: 'ok', title: 'Release', month: 5, day: 10, themeId: 'summer' },
      { id: 'bad1', title: '', month: 5, day: 10, themeId: 'summer' },
      { id: 'bad2', title: 'Invalid date', month: 13, day: 1, themeId: 'summer' },
    ],
  })
  assert.equal(cleaned.mode, 'auto')
  assert.equal(cleaned.intensity, 'festive')
  assert.equal(cleaned.customEvents.length, 1)
  assert.equal(cleaned.customEvents[0].title, 'Release')
})

test('all 11 seasonal themes plus default define full palettes and 3D moods', () => {
  assert.equal(SEASONAL_THEME_ORDER.length, 11)
  assert.equal(resolveActiveSeason('auto', new Date(2026, 11, 29)), 'noel')
  assert.equal(resolveActiveSeason('default', new Date(2026, 11, 29)), 'default')
  assert.equal(isValidSeasonalThemeMode('new-year'), true)
  assert.equal(isValidSeasonalThemeMode('invalid'), false)

  for (const id of ['default', ...SEASONAL_THEME_ORDER]) {
    const meta = SEASONAL_THEMES[id]
    assert.ok(meta.label.length > 0)
    assert.ok(meta.greeting.length > 0)
    assert.match(meta.swatchHex, /^#[0-9a-fA-F]{6}$/)
    assert.match(meta.surfaceLightHex, /^#[0-9a-fA-F]{6}$/)
    assert.match(meta.surfaceDarkHex, /^#[0-9a-fA-F]{6}$/)
    assert.equal(typeof meta.threeMood.speedMultiplier, 'number')
  }
})
