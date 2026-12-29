export type SeasonalThemeId =
  | 'default'
  | 'noel'
  | 'new-year'
  | 'tet'
  | 'valentine'
  | 'spring'
  | 'summer'
  | 'national-day'
  | 'mid-autumn'
  | 'autumn'
  | 'halloween'
  | 'winter'

export type SeasonalThemeMode = 'auto' | SeasonalThemeId

export type SeasonalIntensity = 'off' | 'subtle' | 'balanced' | 'festive'

export type SeasonalParticleKind =
  | 'none'
  | 'snow'
  | 'firework'
  | 'tet'
  | 'heart'
  | 'sakura'
  | 'firefly'
  | 'star'
  | 'lantern'
  | 'leaf'
  | 'halloween'
  | 'frost'

export interface CustomSeasonalEvent {
  id: string
  title: string
  month: number
  day: number
  themeId: SeasonalThemeId
  greeting?: string
}

export interface SeasonalSettings {
  mode: SeasonalThemeMode
  intensity: SeasonalIntensity
  effects: boolean
  decorations: boolean
  tintedSurfaces: boolean
  clickBurst: boolean
  showBanner: boolean
  customEvents: CustomSeasonalEvent[]
}

export interface SeasonalThreeMood {
  ambientIntensity: number
  dirIntensity: number
  rimIntensity: number
  speedMultiplier: number
}

export interface SeasonalThemeMeta {
  id: SeasonalThemeId
  label: string
  shortLabel: string
  description: string
  scheduleLabel: string
  greeting: string
  swatchHex: string
  secondaryHex: string
  tertiaryHex: string
  surfaceLightHex: string
  surfaceDarkHex: string
  particleKind: SeasonalParticleKind
  threePalette: {
    primary: number
    secondary: number
    tertiary: number
  }
  threeMood: SeasonalThreeMood
}

export interface HolidayCountdownItem {
  id: SeasonalThemeId
  label: string
  date: Date
  daysUntil: number
}

export interface YearScheduleItem {
  themeId: SeasonalThemeId
  label: string
  rangeLabel: string
  kind: 'holiday' | 'season'
}

export const MAX_CUSTOM_SEASONAL_EVENTS = 12

export const SEASONAL_THEME_ORDER: readonly SeasonalThemeId[] = [
  'noel',
  'new-year',
  'tet',
  'valentine',
  'spring',
  'summer',
  'national-day',
  'mid-autumn',
  'autumn',
  'halloween',
  'winter',
] as const

export const DEFAULT_SEASONAL_SETTINGS: SeasonalSettings = {
  mode: 'auto',
  intensity: 'subtle',
  effects: true,
  decorations: true,
  tintedSurfaces: true,
  clickBurst: false,
  showBanner: true,
  customEvents: [],
}

export const SEASONAL_THEMES: Record<SeasonalThemeId, SeasonalThemeMeta> = {
  default: {
    id: 'default',
    label: 'Mặc định (Gốc)',
    shortLabel: 'Mặc định',
    description: 'Tông đất nung ấm cổ điển của Tool',
    scheduleLabel: 'Không theo lịch',
    greeting: 'Chúc bạn một ngày làm việc hiệu quả!',
    swatchHex: '#cc785c',
    secondaryHex: '#5db8a6',
    tertiaryHex: '#e8a55a',
    surfaceLightHex: '#faf9f5',
    surfaceDarkHex: '#181715',
    particleKind: 'none',
    threePalette: {
      primary: 0xcc785c,
      secondary: 0x5db8a6,
      tertiary: 0xd4a017,
    },
    threeMood: { ambientIntensity: 0.95, dirIntensity: 1.5, rimIntensity: 1.8, speedMultiplier: 1 },
  },
  noel: {
    id: 'noel',
    label: 'Noel · Giáng Sinh',
    shortLabel: 'Noel',
    description: 'Đêm xanh thông, dây đèn lấp lánh, mũ Noel và tuyết rơi',
    scheduleLabel: '1/12 – 31/12',
    greeting: 'Giáng Sinh an lành & ấm áp! Chúc bạn mùa lễ hội thật trọn vẹn.',
    swatchHex: '#c43c3c',
    secondaryHex: '#2e8b67',
    tertiaryHex: '#daa520',
    surfaceLightHex: '#f7faf8',
    surfaceDarkHex: '#111917',
    particleKind: 'snow',
    threePalette: {
      primary: 0xd94848,
      secondary: 0x2e8b67,
      tertiary: 0xe6b83c,
    },
    threeMood: { ambientIntensity: 1.0, dirIntensity: 1.65, rimIntensity: 2.3, speedMultiplier: 0.78 },
  },
  'new-year': {
    id: 'new-year',
    label: 'Năm Mới Dương Lịch',
    shortLabel: 'Năm Mới',
    description: 'Đêm xanh champagne, pháo hoa vàng kim rực rỡ chào năm mới',
    scheduleLabel: '1/1 – 3/1',
    greeting: 'Chúc mừng Năm Mới! Rực rỡ, bứt phá và vạn sự hanh thông.',
    swatchHex: '#c89b2e',
    secondaryHex: '#3b82f6',
    tertiaryHex: '#f5d061',
    surfaceLightHex: '#faf9f5',
    surfaceDarkHex: '#12151f',
    particleKind: 'firework',
    threePalette: {
      primary: 0xe5b842,
      secondary: 0x4b8cf5,
      tertiary: 0xf6df82,
    },
    threeMood: { ambientIntensity: 1.05, dirIntensity: 1.9, rimIntensity: 2.4, speedMultiplier: 1.25 },
  },
  tet: {
    id: 'tet',
    label: 'Tết Nguyên Đán',
    shortLabel: 'Tết',
    description: 'Sơn mài đỏ trầm, đèn lồng lắc lư, hoa đào & mai vàng bay',
    scheduleLabel: '14 ngày trước – Mùng 10 ÂL',
    greeting: 'Chúc mừng Năm Mới Âm lịch! An khang thịnh vượng · Vạn sự như ý.',
    swatchHex: '#cc2e2e',
    secondaryHex: '#d99b1e',
    tertiaryHex: '#e87996',
    surfaceLightHex: '#fdf8f0',
    surfaceDarkHex: '#1c1313',
    particleKind: 'tet',
    threePalette: {
      primary: 0xe03e3e,
      secondary: 0xebb22e,
      tertiary: 0xf086a4,
    },
    threeMood: { ambientIntensity: 1.05, dirIntensity: 1.85, rimIntensity: 2.2, speedMultiplier: 1.15 },
  },
  valentine: {
    id: 'valentine',
    label: 'Valentine',
    shortLabel: 'Valentine',
    description: 'Hồng rượu vang trầm, kem phấn dịu và trái tim phát sáng nhẹ',
    scheduleLabel: '12/2 – 15/2',
    greeting: 'Chúc bạn một mùa Valentine ngọt ngào, bình yên và đầy yêu thương.',
    swatchHex: '#c83e6c',
    secondaryHex: '#e58ca8',
    tertiaryHex: '#f5b8c8',
    surfaceLightHex: '#fdf6f8',
    surfaceDarkHex: '#1c1419',
    particleKind: 'heart',
    threePalette: {
      primary: 0xe05884,
      secondary: 0xf09bb5,
      tertiary: 0xf9cad8,
    },
    threeMood: { ambientIntensity: 0.95, dirIntensity: 1.55, rimIntensity: 2.0, speedMultiplier: 0.8 },
  },
  spring: {
    id: 'spring',
    label: 'Mùa Xuân',
    shortLabel: 'Xuân',
    description: 'Trắng hồng sakura, xanh bạc hà tươi mới & cánh hoa bay',
    scheduleLabel: '1/2 – 30/4',
    greeting: 'Xuân tươi mới — nguồn cảm hứng sáng tạo và năng lượng ngập tràn.',
    swatchHex: '#cc5c7e',
    secondaryHex: '#4fa682',
    tertiaryHex: '#f0aab9',
    surfaceLightHex: '#fdf8fa',
    surfaceDarkHex: '#18151b',
    particleKind: 'sakura',
    threePalette: {
      primary: 0xd96b8e,
      secondary: 0x4fa682,
      tertiary: 0xf0aab9,
    },
    threeMood: { ambientIntensity: 1.0, dirIntensity: 1.45, rimIntensity: 1.8, speedMultiplier: 0.92 },
  },
  summer: {
    id: 'summer',
    label: 'Mùa Hè',
    shortLabel: 'Hè',
    description: 'Xanh đại dương mát dịu, nắng vàng & đom đóm nhẹ bay lên',
    scheduleLabel: '1/5 – 31/8',
    greeting: 'Mùa hè sảng khoái — tập trung bền bỉ và giữ nhịp năng lượng mát lành.',
    swatchHex: '#0f8b8d',
    secondaryHex: '#38a3da',
    tertiaryHex: '#e8a538',
    surfaceLightHex: '#f4fbfb',
    surfaceDarkHex: '#10191e',
    particleKind: 'firefly',
    threePalette: {
      primary: 0x22a6a3,
      secondary: 0x38a3da,
      tertiary: 0xe8a538,
    },
    threeMood: { ambientIntensity: 1.0, dirIntensity: 1.65, rimIntensity: 2.0, speedMultiplier: 1.08 },
  },
  'national-day': {
    id: 'national-day',
    label: 'Quốc Khánh 2/9',
    shortLabel: 'Quốc Khánh',
    description: 'Sắc đỏ trang trọng và sao vàng ấm áp chào mừng ngày Đại lễ',
    scheduleLabel: '30/8 – 3/9',
    greeting: 'Chào mừng Quốc Khánh 2/9! Chúc bạn kỳ nghỉ lễ vui vẻ và ý nghĩa.',
    swatchHex: '#c62828',
    secondaryHex: '#e6b800',
    tertiaryHex: '#f5d042',
    surfaceLightHex: '#fdf8f2',
    surfaceDarkHex: '#1b1413',
    particleKind: 'star',
    threePalette: {
      primary: 0xd93636,
      secondary: 0xefc224,
      tertiary: 0xf7da68,
    },
    threeMood: { ambientIntensity: 1.0, dirIntensity: 1.75, rimIntensity: 2.1, speedMultiplier: 1.0 },
  },
  'mid-autumn': {
    id: 'mid-autumn',
    label: 'Trung Thu',
    shortLabel: 'Trung Thu',
    description: 'Chàm đêm trăng rằm, đèn trời tỏa sáng ấm & bụi sao vàng',
    scheduleLabel: '10 ngày trước – Rằm+2 ÂL',
    greeting: 'Tết Trung Thu đoàn viên! Chúc bạn mùa trăng sáng ấm áp và bình an.',
    swatchHex: '#c68618',
    secondaryHex: '#d65a36',
    tertiaryHex: '#f4c45c',
    surfaceLightHex: '#fcf9f0',
    surfaceDarkHex: '#121522',
    particleKind: 'lantern',
    threePalette: {
      primary: 0xdc9926,
      secondary: 0xd65a36,
      tertiary: 0xf4c45c,
    },
    threeMood: { ambientIntensity: 0.92, dirIntensity: 1.7, rimIntensity: 2.25, speedMultiplier: 0.72 },
  },
  autumn: {
    id: 'autumn',
    label: 'Mùa Thu',
    shortLabel: 'Thu',
    description: 'Hạt dẻ ấm, lá phong cam hổ phách rơi dịu theo cơn gió',
    scheduleLabel: '1/9 – 30/11',
    greeting: 'Thu se lạnh và dịu dàng — thật lý tưởng cho những ý tưởng sâu sắc.',
    swatchHex: '#c25e34',
    secondaryHex: '#6a9670',
    tertiaryHex: '#d4a017',
    surfaceLightHex: '#fbf7f0',
    surfaceDarkHex: '#1a1512',
    particleKind: 'leaf',
    threePalette: {
      primary: 0xd06a3c,
      secondary: 0x6a9670,
      tertiary: 0xd4a017,
    },
    threeMood: { ambientIntensity: 0.95, dirIntensity: 1.5, rimIntensity: 1.85, speedMultiplier: 0.85 },
  },
  halloween: {
    id: 'halloween',
    label: 'Halloween',
    shortLabel: 'Halloween',
    description: 'Tím đêm huyền bí, cam bí ngô rực & bóng dơi bay lướt',
    scheduleLabel: '20/10 – 2/11',
    greeting: 'Happy Halloween! Đêm hội bí ngô & ánh sáng tím ma thuật.',
    swatchHex: '#d4601c',
    secondaryHex: '#8b5cf6',
    tertiaryHex: '#eab308',
    surfaceLightHex: '#f9f6fc',
    surfaceDarkHex: '#15111d',
    particleKind: 'halloween',
    threePalette: {
      primary: 0xe66f24,
      secondary: 0x9b6bfa,
      tertiary: 0xeab308,
    },
    threeMood: { ambientIntensity: 0.82, dirIntensity: 1.75, rimIntensity: 2.5, speedMultiplier: 0.96 },
  },
  winter: {
    id: 'winter',
    label: 'Mùa Đông',
    shortLabel: 'Đông',
    description: 'Xanh băng slate-navy, sương lạnh và tinh thể băng rơi khẽ',
    scheduleLabel: '1/1 – 31/1',
    greeting: 'Đông mát lạnh và tĩnh tại — giữ ấm và sáng tạo bền bỉ nhé.',
    swatchHex: '#3e7ab2',
    secondaryHex: '#5eaecc',
    tertiaryHex: '#94a3b8',
    surfaceLightHex: '#f5f9fc',
    surfaceDarkHex: '#111720',
    particleKind: 'frost',
    threePalette: {
      primary: 0x4f93cf,
      secondary: 0x5eaecc,
      tertiary: 0x94a3b8,
    },
    threeMood: { ambientIntensity: 0.95, dirIntensity: 1.4, rimIntensity: 2.1, speedMultiplier: 0.7 },
  },
}

/** Exact Vietnamese Lunar New Year (Mùng 1 Tết) Gregorian dates (YYYY: [month, day]). */
const LUNAR_NEW_YEAR_DATES: Record<number, [number, number]> = {
  2025: [1, 29],
  2026: [2, 17],
  2027: [2, 6],
  2028: [1, 26],
  2029: [2, 13],
  2030: [2, 3],
  2031: [1, 23],
  2032: [2, 11],
  2033: [1, 31],
  2034: [2, 19],
  2035: [2, 8],
}

/** Exact Vietnamese Mid-Autumn Festival (Rằm tháng 8) Gregorian dates. */
const MID_AUTUMN_DATES: Record<number, [number, number]> = {
  2025: [10, 6],
  2026: [9, 25],
  2027: [9, 15],
  2028: [10, 3],
  2029: [9, 22],
  2030: [9, 12],
  2031: [10, 1],
  2032: [9, 19],
  2033: [9, 8],
  2034: [9, 27],
  2035: [9, 16],
}

const MS_PER_DAY = 86_400_000

function toUtcDayIndex(year: number, month: number, day: number): number {
  return Math.floor(Date.UTC(year, month - 1, day) / MS_PER_DAY)
}

function formatDayMonth(d: Date): string {
  const dd = String(d.getDate()).padStart(2, '0')
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  return `${dd}/${mm}`
}

function isWithinTetWindow(year: number, month: number, day: number): boolean {
  const currentIdx = toUtcDayIndex(year, month, day)
  const years = [year, year + 1]
  let matchedTable = false
  for (const y of years) {
    const entry = LUNAR_NEW_YEAR_DATES[y]
    if (!entry) continue
    matchedTable = true
    const tetIdx = toUtcDayIndex(y, entry[0], entry[1])
    if (currentIdx >= tetIdx - 14 && currentIdx <= tetIdx + 9) {
      return true
    }
  }
  if (!matchedTable) {
    return (month === 1 && day >= 20) || (month === 2 && day <= 10)
  }
  return false
}

function isWithinMidAutumnWindow(year: number, month: number, day: number): boolean {
  const entry = MID_AUTUMN_DATES[year]
  if (!entry) return false
  const currentIdx = toUtcDayIndex(year, month, day)
  const midIdx = toUtcDayIndex(year, entry[0], entry[1])
  return currentIdx >= midIdx - 10 && currentIdx <= midIdx + 2
}

export function isValidSeasonalThemeId(value: unknown): value is SeasonalThemeId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(SEASONAL_THEMES, value)
}

export function isValidSeasonalThemeMode(value: unknown): value is SeasonalThemeMode {
  return value === 'auto' || isValidSeasonalThemeId(value)
}

export function isValidSeasonalIntensity(value: unknown): value is SeasonalIntensity {
  return value === 'off' || value === 'subtle' || value === 'balanced' || value === 'festive'
}

export function parseLocalDateString(dateStr: string | null | undefined): Date | null {
  if (!dateStr || typeof dateStr !== 'string') return null
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim())
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  const d = new Date(year, month - 1, day)
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) {
    return null
  }
  return d
}

export function sanitizeSeasonalSettings(
  raw: unknown,
  legacy?: { mode?: string | null; effects?: string | null },
): SeasonalSettings {
  const defaults: SeasonalSettings = {
    ...DEFAULT_SEASONAL_SETTINGS,
    mode:
      legacy?.mode && isValidSeasonalThemeMode(legacy.mode)
        ? legacy.mode
        : DEFAULT_SEASONAL_SETTINGS.mode,
    effects: legacy?.effects === 'false' ? false : DEFAULT_SEASONAL_SETTINGS.effects,
    customEvents: [],
  }

  if (!raw || typeof raw !== 'object') return defaults
  const rec = raw as Record<string, unknown>

  const customEvents: CustomSeasonalEvent[] = []
  if (Array.isArray(rec.customEvents)) {
    const seenIds = new Set<string>()
    for (const item of rec.customEvents) {
      if (customEvents.length >= MAX_CUSTOM_SEASONAL_EVENTS) break
      if (!item || typeof item !== 'object') continue
      const ev = item as Record<string, unknown>
      const title = typeof ev.title === 'string' ? ev.title.trim().slice(0, 60) : ''
      const month = Number(ev.month)
      const day = Number(ev.day)
      const themeId = ev.themeId
      if (!title || !Number.isInteger(month) || month < 1 || month > 12) continue
      if (!Number.isInteger(day) || day < 1 || day > 31) continue
      if (!isValidSeasonalThemeId(themeId) || themeId === 'default') continue
      const baseId = typeof ev.id === 'string' && ev.id.trim() ? ev.id.trim().slice(0, 48) : `ev-${month}-${day}`
      let id = baseId
      let n = 2
      while (seenIds.has(id)) {
        id = `${baseId}-${n++}`
      }
      seenIds.add(id)
      const greeting = typeof ev.greeting === 'string' ? ev.greeting.trim().slice(0, 140) : undefined
      customEvents.push({
        id,
        title,
        month,
        day,
        themeId,
        ...(greeting ? { greeting } : {}),
      })
    }
  }

  return {
    mode: isValidSeasonalThemeMode(rec.mode) ? rec.mode : defaults.mode,
    intensity: isValidSeasonalIntensity(rec.intensity) ? rec.intensity : defaults.intensity,
    effects: typeof rec.effects === 'boolean' ? rec.effects : defaults.effects,
    decorations: typeof rec.decorations === 'boolean' ? rec.decorations : defaults.decorations,
    tintedSurfaces:
      typeof rec.tintedSurfaces === 'boolean' ? rec.tintedSurfaces : defaults.tintedSurfaces,
    clickBurst: typeof rec.clickBurst === 'boolean' ? rec.clickBurst : defaults.clickBurst,
    showBanner: typeof rec.showBanner === 'boolean' ? rec.showBanner : defaults.showBanner,
    customEvents,
  }
}

export function resolveSeasonalContext(
  date: Date = new Date(),
  customEvents: readonly CustomSeasonalEvent[] = [],
): { season: SeasonalThemeId; matchedEvent: CustomSeasonalEvent | null } {
  const year = date.getFullYear()
  const month = date.getMonth() + 1
  const day = date.getDate()

  // Priority 0: User custom personal events
  const matchedEvent = customEvents.find((ev) => ev.month === month && ev.day === day) ?? null
  if (matchedEvent && isValidSeasonalThemeId(matchedEvent.themeId)) {
    return { season: matchedEvent.themeId, matchedEvent }
  }

  // Priority 1: Holidays
  if (month === 12) return { season: 'noel', matchedEvent: null }
  if (month === 1 && day <= 3) return { season: 'new-year', matchedEvent: null }
  if (isWithinTetWindow(year, month, day)) return { season: 'tet', matchedEvent: null }
  if (month === 2 && day >= 12 && day <= 15) return { season: 'valentine', matchedEvent: null }
  if ((month === 8 && day >= 30) || (month === 9 && day <= 3)) {
    return { season: 'national-day', matchedEvent: null }
  }
  if (isWithinMidAutumnWindow(year, month, day)) {
    return { season: 'mid-autumn', matchedEvent: null }
  }
  if ((month === 10 && day >= 20) || (month === 11 && day <= 2)) {
    return { season: 'halloween', matchedEvent: null }
  }

  // Priority 2: Meteorological seasons
  if (month >= 2 && month <= 4) return { season: 'spring', matchedEvent: null }
  if (month >= 5 && month <= 8) return { season: 'summer', matchedEvent: null }
  if (month >= 9 && month <= 11) return { season: 'autumn', matchedEvent: null }
  return { season: 'winter', matchedEvent: null }
}

/**
 * Resolves the active seasonal theme for a local calendar date.
 * Priority: Custom Events -> Holidays -> Meteorological seasons.
 */
export function resolveSeasonForDate(
  date: Date = new Date(),
  customEvents: readonly CustomSeasonalEvent[] = [],
): SeasonalThemeId {
  return resolveSeasonalContext(date, customEvents).season
}

export function resolveActiveSeason(
  mode: SeasonalThemeMode,
  now: Date = new Date(),
  customEvents: readonly CustomSeasonalEvent[] = [],
): SeasonalThemeId {
  return mode === 'auto' ? resolveSeasonForDate(now, customEvents) : mode
}

export function getNextSeasonTransition(
  now: Date = new Date(),
  customEvents: readonly CustomSeasonalEvent[] = [],
): {
  season: SeasonalThemeId
  date: Date
  daysUntil: number
} {
  const current = resolveSeasonForDate(now, customEvents)
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  for (let i = 1; i <= 366; i += 1) {
    const candidate = new Date(base.getFullYear(), base.getMonth(), base.getDate() + i)
    const nextSeason = resolveSeasonForDate(candidate, customEvents)
    if (nextSeason !== current) {
      return { season: nextSeason, date: candidate, daysUntil: i }
    }
  }
  return { season: current, date: base, daysUntil: 0 }
}

export function getUpcomingHolidays(
  now: Date = new Date(),
  count = 3,
): HolidayCountdownItem[] {
  const todayIdx = toUtcDayIndex(now.getFullYear(), now.getMonth() + 1, now.getDate())
  const year = now.getFullYear()
  const candidates: HolidayCountdownItem[] = []

  const pushFixed = (id: SeasonalThemeId, label: string, month: number, day: number) => {
    for (const y of [year, year + 1]) {
      const idx = toUtcDayIndex(y, month, day)
      const diff = idx - todayIdx
      if (diff >= 0) {
        candidates.push({ id, label, date: new Date(y, month - 1, day), daysUntil: diff })
        break
      }
    }
  }

  const pushTable = (
    id: SeasonalThemeId,
    label: string,
    table: Record<number, [number, number]>,
  ) => {
    for (const y of [year, year + 1]) {
      const entry = table[y]
      if (!entry) continue
      const idx = toUtcDayIndex(y, entry[0], entry[1])
      const diff = idx - todayIdx
      if (diff >= 0) {
        candidates.push({
          id,
          label,
          date: new Date(y, entry[0] - 1, entry[1]),
          daysUntil: diff,
        })
        break
      }
    }
  }

  pushFixed('new-year', 'Năm Mới', 1, 1)
  pushTable('tet', 'Tết Nguyên Đán', LUNAR_NEW_YEAR_DATES)
  pushFixed('national-day', 'Quốc Khánh 2/9', 9, 2)
  pushTable('mid-autumn', 'Trung Thu', MID_AUTUMN_DATES)
  pushFixed('halloween', 'Halloween', 10, 31)
  pushFixed('noel', 'Giáng Sinh', 12, 25)

  return candidates.sort((a, b) => a.daysUntil - b.daysUntil).slice(0, count)
}

export function getYearSchedule(year: number): YearScheduleItem[] {
  const items: YearScheduleItem[] = [
    { themeId: 'new-year', label: 'Năm Mới Dương Lịch', rangeLabel: '01/01 – 03/01', kind: 'holiday' },
    { themeId: 'winter', label: 'Mùa Đông', rangeLabel: '04/01 – 31/01', kind: 'season' },
  ]

  const tet = LUNAR_NEW_YEAR_DATES[year]
  if (tet) {
    const start = new Date(year, tet[0] - 1, tet[1] - 14)
    const end = new Date(year, tet[0] - 1, tet[1] + 9)
    items.push({
      themeId: 'tet',
      label: `Tết Nguyên Đán (Mùng 1: ${formatDayMonth(new Date(year, tet[0] - 1, tet[1]))})`,
      rangeLabel: `${formatDayMonth(start)} – ${formatDayMonth(end)}`,
      kind: 'holiday',
    })
  } else {
    items.push({
      themeId: 'tet',
      label: 'Tết Nguyên Đán',
      rangeLabel: '20/01 – 10/02 (dự kiến)',
      kind: 'holiday',
    })
  }

  items.push(
    { themeId: 'valentine', label: 'Valentine', rangeLabel: '12/02 – 15/02', kind: 'holiday' },
    { themeId: 'spring', label: 'Mùa Xuân', rangeLabel: '01/02 – 30/04', kind: 'season' },
    { themeId: 'summer', label: 'Mùa Hè', rangeLabel: '01/05 – 31/08', kind: 'season' },
    { themeId: 'national-day', label: 'Quốc Khánh 2/9', rangeLabel: '30/08 – 03/09', kind: 'holiday' },
  )

  const mid = MID_AUTUMN_DATES[year]
  if (mid) {
    const start = new Date(year, mid[0] - 1, mid[1] - 10)
    const end = new Date(year, mid[0] - 1, mid[1] + 2)
    items.push({
      themeId: 'mid-autumn',
      label: `Trung Thu (Rằm: ${formatDayMonth(new Date(year, mid[0] - 1, mid[1]))})`,
      rangeLabel: `${formatDayMonth(start)} – ${formatDayMonth(end)}`,
      kind: 'holiday',
    })
  }

  items.push(
    { themeId: 'autumn', label: 'Mùa Thu', rangeLabel: '01/09 – 30/11', kind: 'season' },
    { themeId: 'halloween', label: 'Halloween', rangeLabel: '20/10 – 02/11', kind: 'holiday' },
    { themeId: 'noel', label: 'Noel · Giáng Sinh', rangeLabel: '01/12 – 31/12', kind: 'holiday' },
  )

  return items
}

export function getTimeGreeting(now: Date = new Date()): string {
  const hour = now.getHours()
  if (hour < 12) return 'Chào buổi sáng'
  if (hour < 18) return 'Chào buổi chiều'
  return 'Chào buổi tối'
}
