import { useMemo, useState, type FormEvent } from 'react'
import {
  CalendarDays,
  Check,
  Eye,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { useShallow } from 'zustand/react/shallow'
import { useUiStore } from '@/shared/store/uiStore'
import {
  MAX_CUSTOM_SEASONAL_EVENTS,
  SEASONAL_THEMES,
  SEASONAL_THEME_ORDER,
  getNextSeasonTransition,
  getYearSchedule,
  parseLocalDateString,
  resolveSeasonForDate,
  type SeasonalIntensity,
  type SeasonalThemeId,
} from '@/shared/theme/seasonalTheme'
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import { SeasonIcon } from './SeasonIcon'
import { triggerSeasonalBurst } from '@/shared/theme/seasonalBurst'

const INTENSITY_OPTIONS: Array<{
  id: SeasonalIntensity
  label: string
  desc: string
  bullets: string[]
}> = [
  {
    id: 'off',
    label: 'Tắt',
    desc: 'Chỉ giữ màu nhấn, tắt toàn bộ hiệu ứng',
    bullets: ['Không hạt rơi & không bung hạt', 'Tắt dây đèn, mũ logo & silhouette', 'Tắt ánh sáng aurora nền'],
  },
  {
    id: 'subtle',
    label: 'Nhẹ',
    desc: 'Tinh giản, tập trung tối đa công việc',
    bullets: ['Đổi màu nhấn & viền mảnh', 'Hạt rơi ít & mờ phía sau', 'Tắt dây đèn / góc trang trí'],
  },
  {
    id: 'balanced',
    label: 'Cân bằng',
    desc: 'Hài hòa không khí mùa và dễ đọc',
    bullets: ['Đổi màu bề mặt dịu nhẹ', 'Dây đèn Navbar + mũ logo', 'Hiệu ứng Canvas 30fps nền'],
  },
  {
    id: 'festive',
    label: 'Lễ hội',
    desc: 'Trọn vẹn không khí lễ hội rực rỡ',
    bullets: ['Cực quang + viền tuyết/nhũ vàng', '3 lớp parallax + pháo hoa/click burst', 'Silhouette góc & banner đếm ngược'],
  },
]

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

export default function SeasonalThemeModal() {
  const {
    theme,
    seasonalConfig,
    activeSeason,
    activeCustomEvent,
    previewDate,
    seasonalModalOpen,
    setSeasonalMode,
    setSeasonalIntensity,
    updateSeasonalConfig,
    addCustomSeasonalEvent,
    removeCustomSeasonalEvent,
    setPreviewDate,
    closeSeasonalModal,
    resetSeasonalConfig,
  } = useUiStore(
    useShallow((s) => ({
      theme: s.theme,
      seasonalConfig: s.seasonalConfig,
      activeSeason: s.activeSeason,
      activeCustomEvent: s.activeCustomEvent,
      previewDate: s.previewDate,
      seasonalModalOpen: s.seasonalModalOpen,
      setSeasonalMode: s.setSeasonalMode,
      setSeasonalIntensity: s.setSeasonalIntensity,
      updateSeasonalConfig: s.updateSeasonalConfig,
      addCustomSeasonalEvent: s.addCustomSeasonalEvent,
      removeCustomSeasonalEvent: s.removeCustomSeasonalEvent,
      setPreviewDate: s.setPreviewDate,
      closeSeasonalModal: s.closeSeasonalModal,
      resetSeasonalConfig: s.resetSeasonalConfig,
    })),
  )

  const [evTitle, setEvTitle] = useState('')
  const [evDay, setEvDay] = useState('14')
  const [evMonth, setEvMonth] = useState('2')
  const [evThemeId, setEvThemeId] = useState<SeasonalThemeId>('valentine')
  const [evGreeting, setEvGreeting] = useState('')

  const effectiveDate = useMemo(
    () => parseLocalDateString(previewDate) ?? new Date(),
    [previewDate],
  )
  const calendarSeason = useMemo(
    () => resolveSeasonForDate(effectiveDate, seasonalConfig.customEvents),
    [effectiveDate, seasonalConfig.customEvents],
  )
  const nextTransition = useMemo(
    () => getNextSeasonTransition(effectiveDate, seasonalConfig.customEvents),
    [effectiveDate, seasonalConfig.customEvents],
  )
  const yearSchedule = useMemo(
    () => getYearSchedule(effectiveDate.getFullYear()),
    [effectiveDate],
  )

  const activeMeta = SEASONAL_THEMES[activeSeason]

  function handleAddEvent(e: FormEvent) {
    e.preventDefault()
    const trimmed = evTitle.trim()
    if (!trimmed) return
    if (seasonalConfig.customEvents.length >= MAX_CUSTOM_SEASONAL_EVENTS) {
      toast.error(`Tối đa ${MAX_CUSTOM_SEASONAL_EVENTS} sự kiện riêng`)
      return
    }
    const day = Number(evDay)
    const month = Number(evMonth)
    addCustomSeasonalEvent({
      title: trimmed,
      day,
      month,
      themeId: evThemeId,
      greeting: evGreeting.trim() || undefined,
    })
    setEvTitle('')
    setEvGreeting('')
    toast.success(`Đã thêm "${trimmed}" (${pad2(day)}/${pad2(month)})`)
  }

  function handleReset() {
    resetSeasonalConfig()
    toast.success('Đã khôi phục mặc định (Tự động theo lịch · Nhẹ)')
  }

  return (
    <Dialog
      open={seasonalModalOpen}
      onOpenChange={(open) => {
        if (!open) closeSeasonalModal()
      }}
    >
      <DialogContent size="4xl" hideCloseButton className="max-h-[90dvh]">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-hairline px-5 py-4 dark:border-gray-800">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <DialogTitle className="flex items-center gap-2 font-serif text-2xl font-normal">
                <SeasonIcon season={activeSeason} size={20} className="text-primary" />
                <span>Studio Chủ Đề Theo Mùa</span>
              </DialogTitle>
              <Badge variant="primary">
                {activeCustomEvent ? activeCustomEvent.title : activeMeta.shortLabel}
                {seasonalConfig.mode === 'auto' ? ' · Tự động' : ' · Thủ công'}
              </Badge>
              {previewDate && (
                <Badge variant="warning">
                  Xem thử {effectiveDate.toLocaleDateString('vi-VN')}
                </Badge>
              )}
            </div>
            <DialogDescription className="mt-0.5 text-xs text-ink-muted">
              Đổi toàn bộ bảng màu bề mặt, dây đèn/mũ logo SVG, ánh sáng 3D, hiệu ứng hạt rơi 3 lớp và ngày kỷ niệm riêng.
            </DialogDescription>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="subtle" onClick={() => triggerSeasonalBurst()}>
              <Sparkles size={13} />
              <span>Thử hiệu ứng</span>
            </Button>
            <Button size="sm" variant="outline" onClick={handleReset}>
              <RotateCcw size={13} />
              <span className="hidden sm:inline">Mặc định</span>
            </Button>
            <button
              type="button"
              onClick={closeSeasonalModal}
              aria-label="Đóng"
              className="rounded-lg p-1.5 text-ink-muted transition hover:bg-canvas-card hover:text-ink dark:hover:bg-dark dark:hover:text-gray-100"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Body */}
        <Tabs defaultValue="gallery" className="flex min-h-0 flex-1 flex-col">
          <div className="shrink-0 border-b border-hairline bg-canvas-soft/60 px-5 py-2.5 dark:border-gray-800 dark:bg-dark/40">
            <TabsList>
              <TabsTrigger value="gallery">Bộ sưu tập &amp; Lịch ({SEASONAL_THEME_ORDER.length})</TabsTrigger>
              <TabsTrigger value="effects">Hiệu ứng &amp; Cường độ</TabsTrigger>
              <TabsTrigger value="custom">
                Ngày riêng ({seasonalConfig.customEvents.length})
              </TabsTrigger>
            </TabsList>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
            {/* TAB 1: Gallery + Date Simulator + Year Schedule */}
            <TabsContent value="gallery" className="mt-0 space-y-5">
              {/* Mode + Date Simulator strip */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-hairline bg-canvas-soft/60 p-3 dark:border-gray-800 dark:bg-dark/50">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant={seasonalConfig.mode === 'auto' ? 'primary' : 'outline'}
                    onClick={() => setSeasonalMode('auto')}
                  >
                    <CalendarDays size={14} />
                    <span>Tự động theo lịch ({SEASONAL_THEMES[calendarSeason].shortLabel})</span>
                  </Button>
                  <Button
                    size="sm"
                    variant={seasonalConfig.mode === 'default' ? 'primary' : 'outline'}
                    onClick={() => setSeasonalMode('default')}
                  >
                    Mặc định (Tắt mùa)
                  </Button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-medium text-ink-muted">Xem thử ngày:</span>
                  <input
                    type="date"
                    aria-label="Giả lập ngày xem trước chủ đề"
                    value={previewDate ?? ''}
                    onChange={(e) => setPreviewDate(e.target.value || null)}
                    className="h-8 rounded-lg border border-hairline bg-canvas px-2.5 text-xs text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                  />
                  {previewDate && (
                    <Button size="xs" variant="ghost" onClick={() => setPreviewDate(null)}>
                      Xóa giả lập
                    </Button>
                  )}
                </div>
              </div>

              {/* 11 Seasonal Cards Grid */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {SEASONAL_THEME_ORDER.map((id) => {
                  const meta = SEASONAL_THEMES[id]
                  const isManual = seasonalConfig.mode === id
                  const isActive = activeSeason === id
                  const previewBg = theme === 'dark' ? meta.surfaceDarkHex : meta.surfaceLightHex

                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setSeasonalMode(id)}
                      className={cn(
                        'group flex flex-col gap-2 overflow-hidden rounded-xl border p-3 text-left transition',
                        isManual || isActive
                          ? 'border-primary bg-primary/10 shadow-sm'
                          : 'border-hairline bg-canvas/80 hover:border-primary/50 dark:border-gray-800 dark:bg-dark/60',
                      )}
                    >
                      {/* Mini UI Mockup Swatch */}
                      <div
                        className="relative flex h-12 w-full flex-col justify-between overflow-hidden rounded-lg border border-black/10 p-2 dark:border-white/10"
                        style={{ backgroundColor: previewBg }}
                      >
                        <div
                          className="absolute inset-x-0 top-0 h-1"
                          style={{
                            background: `linear-gradient(90deg, ${meta.swatchHex}, ${meta.secondaryHex}, ${meta.tertiaryHex})`,
                          }}
                        />
                        <div className="flex items-center justify-between pt-0.5">
                          <span className="flex items-center gap-1">
                            <span
                              className="h-2.5 w-2.5 rounded-full"
                              style={{ backgroundColor: meta.swatchHex }}
                            />
                            <span
                              className="h-2.5 w-2.5 rounded-full"
                              style={{ backgroundColor: meta.secondaryHex }}
                            />
                            <span
                              className="h-2 w-2 rounded-full"
                              style={{ backgroundColor: meta.tertiaryHex }}
                            />
                          </span>
                          <span
                            className="rounded px-1.5 py-0.5 text-[9px] font-semibold text-white"
                            style={{ backgroundColor: meta.swatchHex }}
                          >
                            {meta.shortLabel}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="h-1.5 w-10 rounded-full bg-current opacity-20" />
                          <span className="h-1.5 w-6 rounded-full bg-current opacity-10" />
                        </div>
                      </div>

                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-ink dark:text-gray-100">
                            <SeasonIcon season={id} size={13} className="shrink-0 text-primary" />
                            <span className="truncate">{meta.label}</span>
                          </div>
                          <p className="mt-0.5 text-[11px] leading-snug text-ink-muted">
                            {meta.description}
                          </p>
                        </div>
                        {(isManual || isActive) && (
                          <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
                            <Check size={10} />
                            {isManual ? 'Chọn' : 'Lịch'}
                          </span>
                        )}
                      </div>

                      <div className="mt-auto font-mono text-[10px] text-ink-muted">
                        {meta.scheduleLabel}
                      </div>
                    </button>
                  )
                })}
              </div>

              {/* 12-month schedule timeline */}
              <div className="rounded-xl border border-hairline bg-canvas-soft/50 p-4 dark:border-gray-800 dark:bg-dark/40">
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-ink dark:text-gray-100">
                    Lịch tự động năm {effectiveDate.getFullYear()} (Dương &amp; Âm lịch Việt Nam)
                  </div>
                  <span className="text-[11px] text-ink-muted">
                    Mốc tiếp theo: <strong className="text-primary">{SEASONAL_THEMES[nextTransition.season].label}</strong>{' '}
                    ({nextTransition.date.toLocaleDateString('vi-VN')} · còn {nextTransition.daysUntil} ngày)
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {yearSchedule.map((item) => {
                    const meta = SEASONAL_THEMES[item.themeId]
                    const isNow = activeSeason === item.themeId
                    return (
                      <div
                        key={`${item.themeId}-${item.rangeLabel}`}
                        className={cn(
                          'flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs',
                          isNow
                            ? 'border-primary/40 bg-primary/10 text-ink dark:text-gray-100'
                            : 'border-hairline/70 bg-canvas/70 text-ink-body dark:border-gray-800 dark:bg-dark/60 dark:text-gray-300',
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: meta.swatchHex }}
                          />
                          <span className="truncate font-medium">{item.label}</span>
                        </span>
                        <span className="shrink-0 font-mono text-[10px] text-ink-muted">
                          {item.rangeLabel}
                        </span>
                      </div>
                    )
                  })}
                </div>
              </div>
            </TabsContent>

            {/* TAB 2: Intensity & Toggles */}
            <TabsContent value="effects" className="mt-0 space-y-5">
              <div>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-ink-muted">
                  Mức độ hiển thị
                </h3>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                  {INTENSITY_OPTIONS.map((opt) => {
                    const selected = seasonalConfig.intensity === opt.id
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setSeasonalIntensity(opt.id)}
                        className={cn(
                          'flex flex-col gap-1.5 rounded-xl border p-3.5 text-left transition',
                          selected
                            ? 'border-primary bg-primary/10 shadow-sm'
                            : 'border-hairline bg-canvas/80 hover:border-primary/40 dark:border-gray-800 dark:bg-dark/60',
                        )}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-semibold text-ink dark:text-gray-100">
                            {opt.label}
                          </span>
                          {selected && <Check size={14} className="text-primary" />}
                        </div>
                        <p className="text-[11px] text-ink-muted">{opt.desc}</p>
                        <ul className="mt-1 space-y-0.5 text-[11px] text-ink-body dark:text-gray-300">
                          {opt.bullets.map((b) => (
                            <li key={b}>• {b}</li>
                          ))}
                        </ul>
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                  Bật / Tắt từng thành phần
                </h3>
                {(
                  [
                    {
                      key: 'tintedSurfaces',
                      title: 'Đổi màu nền bề mặt theo mùa',
                      desc: 'Chuyển cả nền canvas, thẻ và viền (VD: xanh thông trầm cho Noel, sơn mài trầm cho Tết).',
                    },
                    {
                      key: 'decorations',
                      title: 'Trang trí SVG lễ hội',
                      desc: 'Dây đèn nhấp nháy trên Navbar, mũ Noel / hoa mai trên logo Tool, viền tuyết trên thẻ và silhouette góc.',
                    },
                    {
                      key: 'effects',
                      title: 'Hiệu ứng hạt rơi 3 lớp (Canvas 30fps)',
                      desc: 'Tuyết rơi, pháo hoa, hoa đào/mai, đèn trời… Tự tạm dừng khi ẩn tab hoặc mở trình soạn thảo.',
                    },
                    {
                      key: 'clickBurst',
                      title: 'Bung hạt tương tác khi click / thử hiệu ứng',
                      desc: 'Click vào vùng trống nền tạo cụm tuyết/pháo hoa/cánh hoa nhỏ vui mắt.',
                    },
                    {
                      key: 'showBanner',
                      title: 'Banner lời chúc & đếm ngược trên Dashboard',
                      desc: 'Hiển thị lời chúc theo khung giờ và số ngày còn lại tới các lễ lớn sắp tới.',
                    },
                  ] as const
                ).map((item) => (
                  <label
                    key={item.key}
                    className="flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-hairline bg-canvas/80 px-4 py-3 transition hover:border-primary/40 dark:border-gray-800 dark:bg-dark/60"
                  >
                    <div className="min-w-0">
                      <div className="text-xs sm:text-sm font-semibold text-ink dark:text-gray-100">
                        {item.title}
                      </div>
                      <p className="text-[11px] text-ink-muted">{item.desc}</p>
                    </div>
                    <Switch
                      checked={seasonalConfig[item.key]}
                      onCheckedChange={(checked) => updateSeasonalConfig({ [item.key]: checked })}
                    />
                  </label>
                ))}
              </div>
            </TabsContent>

            {/* TAB 3: Custom Personal Events */}
            <TabsContent value="custom" className="mt-0 space-y-4">
              <form
                onSubmit={handleAddEvent}
                className="space-y-3 rounded-xl border border-hairline bg-canvas-soft/60 p-4 dark:border-gray-800 dark:bg-dark/50"
              >
                <div className="text-xs font-semibold text-ink dark:text-gray-100">
                  Thêm ngày kỷ niệm lặp lại hằng năm (ưu tiên cao nhất theo lịch)
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                  <div className="sm:col-span-5">
                    <Input
                      value={evTitle}
                      onChange={(e) => setEvTitle(e.target.value)}
                      placeholder="Tên sự kiện (VD: Sinh nhật team)..."
                      maxLength={60}
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <Select value={evDay} onValueChange={setEvDay}>
                      <SelectTrigger size="md" aria-label="Ngày">
                        <SelectValue placeholder="Ngày" />
                      </SelectTrigger>
                      <SelectContent className="max-h-56">
                        {Array.from({ length: 31 }, (_, i) => String(i + 1)).map((d) => (
                          <SelectItem key={d} value={d}>
                            Ngày {d}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="sm:col-span-2">
                    <Select value={evMonth} onValueChange={setEvMonth}>
                      <SelectTrigger size="md" aria-label="Tháng">
                        <SelectValue placeholder="Tháng" />
                      </SelectTrigger>
                      <SelectContent className="max-h-56">
                        {Array.from({ length: 12 }, (_, i) => String(i + 1)).map((m) => (
                          <SelectItem key={m} value={m}>
                            Tháng {m}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="sm:col-span-3">
                    <Select
                      value={evThemeId}
                      onValueChange={(v) => setEvThemeId(v as SeasonalThemeId)}
                    >
                      <SelectTrigger size="md" aria-label="Chủ đề áp dụng">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="max-h-60">
                        {SEASONAL_THEME_ORDER.map((id) => (
                          <SelectItem key={id} value={id}>
                            {SEASONAL_THEMES[id].shortLabel}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Input
                    value={evGreeting}
                    onChange={(e) => setEvGreeting(e.target.value)}
                    placeholder="Lời chúc tùy chỉnh hiển thị trên Dashboard (không bắt buộc)"
                    maxLength={140}
                    className="flex-1"
                  />
                  <Button
                    type="submit"
                    disabled={
                      !evTitle.trim() ||
                      seasonalConfig.customEvents.length >= MAX_CUSTOM_SEASONAL_EVENTS
                    }
                  >
                    <Plus size={14} />
                    <span>Thêm sự kiện</span>
                  </Button>
                </div>
              </form>

              <div className="space-y-2">
                {seasonalConfig.customEvents.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-hairline px-4 py-8 text-center text-xs text-ink-muted dark:border-gray-700">
                    Chưa có ngày kỷ niệm riêng nào. Thêm sinh nhật, ngày release hoặc kỷ niệm công ty để app tự đổi chủ đề đúng ngày đó!
                  </div>
                ) : (
                  seasonalConfig.customEvents.map((ev) => {
                    const meta = SEASONAL_THEMES[ev.themeId]
                    const y = new Date().getFullYear()
                    const simDate = `${y}-${pad2(ev.month)}-${pad2(ev.day)}`
                    return (
                      <div
                        key={ev.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-hairline bg-canvas/80 px-3.5 py-2.5 dark:border-gray-800 dark:bg-dark/60"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className="h-2.5 w-2.5 rounded-full"
                              style={{ backgroundColor: meta.swatchHex }}
                            />
                            <span className="text-xs sm:text-sm font-semibold text-ink dark:text-gray-100">
                              {ev.title}
                            </span>
                            <Badge variant="default" className="font-mono">
                              {pad2(ev.day)}/{pad2(ev.month)}
                            </Badge>
                            <Badge variant="primary">{meta.shortLabel}</Badge>
                          </div>
                          {ev.greeting && (
                            <p className="mt-0.5 text-[11px] text-ink-muted">{ev.greeting}</p>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => {
                              setPreviewDate(simDate)
                              toast.success(`Đang xem thử ngày ${pad2(ev.day)}/${pad2(ev.month)}`)
                            }}
                          >
                            <Eye size={12} />
                            <span>Xem thử</span>
                          </Button>
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            onClick={() => removeCustomSeasonalEvent(ev.id)}
                            aria-label={`Xóa ${ev.title}`}
                            className="text-ink-muted hover:text-error"
                          >
                            <Trash2 size={13} />
                          </Button>
                        </div>
                      </div>
                    )
                  })
                )}
              </div>
            </TabsContent>
          </div>
        </Tabs>

        {/* Footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-hairline bg-canvas-soft/60 px-5 py-3 dark:border-gray-800 dark:bg-dark/40">
          <span className="text-[11px] text-ink-muted">
            Tự động tạm dừng hiệu ứng khi ẩn tab, bật giảm chuyển động hoặc đang soạn thảo ghi chú.
          </span>
          <Button onClick={closeSeasonalModal}>Xong</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
