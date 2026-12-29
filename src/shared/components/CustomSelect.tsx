import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronDown, Search, X } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui'
import { cn } from '@/shared/utils/cn'

export interface SelectOption {
  value: string
  label: string
  disabled?: boolean
  description?: string
  badge?: string
  badgeClassName?: string
  keywords?: string
  group?: string
  meta?: string
}

export interface SelectQuickFilter {
  id: string
  label: string
  count?: number
  predicate: (opt: SelectOption) => boolean
}

interface CustomSelectProps {
  value: string
  options: SelectOption[]
  onChange: (value: string) => void
  placeholder?: string
  ariaLabel?: string
  title?: string
  className?: string
  size?: 'sm' | 'md'
  disabled?: boolean
  searchable?: boolean
  searchPlaceholder?: string
  emptyText?: string
  menuClassName?: string
  menuMinWidth?: number
  menuMaxWidth?: number
  quickFilters?: SelectQuickFilter[]
  renderOptionAction?: (opt: SelectOption, active: boolean) => ReactNode
}

function normalizeSearchText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
}

function matchesSelectQuery(query: string, opt: SelectOption): boolean {
  const trimmed = query.trim()
  if (!trimmed) return true
  const tokens = normalizeSearchText(trimmed).split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return true
  const haystack = normalizeSearchText(
    [opt.label, opt.description, opt.badge, opt.meta, opt.keywords].filter(Boolean).join(' '),
  )
  return tokens.every((tok) => haystack.includes(tok))
}

export default function CustomSelect({
  value,
  options,
  onChange,
  placeholder = 'Select...',
  ariaLabel,
  title,
  className,
  size = 'md',
  disabled = false,
  searchable = false,
  searchPlaceholder = 'Tìm kiếm...',
  emptyText = 'Không tìm thấy kết quả',
  menuClassName,
  menuMinWidth,
  menuMaxWidth,
  quickFilters,
  renderOptionAction,
}: CustomSelectProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeQuickFilter, setActiveQuickFilter] = useState<string>('all')
  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([])

  const selected = options.find((opt) => opt.value === value)
  const hasQuickFilters = Boolean(quickFilters && quickFilters.length > 0)

  const filteredOptions = useMemo(() => {
    const filterObj =
      activeQuickFilter !== 'all'
        ? quickFilters?.find((f) => f.id === activeQuickFilter)
        : undefined
    return options.filter((opt) => {
      if (filterObj && !filterObj.predicate(opt)) return false
      if (searchable && !matchesSelectQuery(query, opt)) return false
      return true
    })
  }, [activeQuickFilter, options, query, quickFilters, searchable])

  useEffect(() => {
    if (!open) return
    setQuery('')
    setActiveQuickFilter('all')
    const initialIdx = options.findIndex((o) => o.value === value && !o.disabled)
    const firstEnabled = options.findIndex((o) => !o.disabled)
    setHighlightedIndex(initialIdx >= 0 ? initialIdx : firstEnabled)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  useEffect(() => {
    if (!open) return
    if (
      highlightedIndex >= 0 &&
      highlightedIndex < filteredOptions.length &&
      !filteredOptions[highlightedIndex]?.disabled
    ) {
      return
    }
    const nextSelected = filteredOptions.findIndex((o) => o.value === value && !o.disabled)
    const firstEnabled = filteredOptions.findIndex((o) => !o.disabled)
    setHighlightedIndex(nextSelected >= 0 ? nextSelected : firstEnabled)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filteredOptions, open])

  function handleMenuKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'ArrowDown') {
      if (filteredOptions.length === 0) return
      e.preventDefault()
      setHighlightedIndex((prev) => {
        let next = prev
        for (let step = 0; step < filteredOptions.length; step += 1) {
          next = (next + 1) % filteredOptions.length
          if (!filteredOptions[next]?.disabled) {
            optionRefs.current[next]?.scrollIntoView({ block: 'nearest' })
            return next
          }
        }
        return prev
      })
      return
    }
    if (e.key === 'ArrowUp') {
      if (filteredOptions.length === 0) return
      e.preventDefault()
      setHighlightedIndex((prev) => {
        let next = prev < 0 ? 0 : prev
        for (let step = 0; step < filteredOptions.length; step += 1) {
          next = (next - 1 + filteredOptions.length) % filteredOptions.length
          if (!filteredOptions[next]?.disabled) {
            optionRefs.current[next]?.scrollIntoView({ block: 'nearest' })
            return next
          }
        }
        return prev
      })
      return
    }
    if (e.key === 'Enter' && highlightedIndex >= 0 && highlightedIndex < filteredOptions.length) {
      const opt = filteredOptions[highlightedIndex]
      if (opt && !opt.disabled) {
        e.preventDefault()
        onChange(opt.value)
        setOpen(false)
        buttonRef.current?.focus()
      }
    }
  }

  const effectiveMinWidth = menuMinWidth ?? 160
  const maxWidthExpr = menuMaxWidth
    ? `min(${menuMaxWidth}px, calc(100vw - 16px))`
    : 'min(560px, calc(100vw - 16px))'

  return (
    <Popover
      open={open && !disabled}
      onOpenChange={(next) => {
        if (!disabled) setOpen(next)
      }}
      modal={false}
    >
      <PopoverTrigger asChild>
        <button
          ref={buttonRef}
          type="button"
          disabled={disabled}
          aria-label={ariaLabel}
          title={title ?? selected?.description ?? selected?.label}
          className={cn(
            'inline-flex items-center justify-between gap-2 rounded-xl border border-hairline bg-canvas/90 text-left font-medium text-ink transition hover:border-primary/60 focus:border-primary focus:outline-none disabled:cursor-not-allowed disabled:opacity-60 dark:border-gray-800 dark:bg-dark/90 dark:text-gray-200',
            size === 'sm' ? 'px-2.5 py-1.5 text-xs' : 'px-3 py-2 text-sm',
            open && !disabled && 'border-primary ring-2 ring-primary/15',
            className,
          )}
        >
          <span className="truncate">{selected?.label ?? placeholder}</span>
          <ChevronDown
            size={size === 'sm' ? 13 : 15}
            className={cn(
              'shrink-0 text-ink-muted transition-transform',
              open && 'rotate-180 text-primary',
            )}
          />
        </button>
      </PopoverTrigger>

      <PopoverContent
        align="start"
        sideOffset={4}
        onKeyDown={handleMenuKeyDown}
        onOpenAutoFocus={(e) => {
          if (searchable) {
            e.preventDefault()
            window.requestAnimationFrame(() => searchInputRef.current?.focus())
          }
        }}
        style={{
          minWidth: `min(max(var(--radix-popover-trigger-width), ${effectiveMinWidth}px), calc(100vw - 16px))`,
          maxWidth: maxWidthExpr,
          width:
            searchable || hasQuickFilters
              ? `min(max(var(--radix-popover-trigger-width), ${effectiveMinWidth}px), ${menuMaxWidth ?? 560}px, calc(100vw - 16px))`
              : undefined,
        }}
        className={cn(
          'flex max-h-[360px] flex-col overflow-hidden p-0 shadow-2xl',
          menuClassName,
        )}
      >
        {searchable && (
          <div className="shrink-0 border-b border-hairline/70 bg-canvas/90 p-1.5 dark:border-gray-800 dark:bg-dark-elevated/90">
            <div className="relative flex items-center">
              <Search size={13} className="pointer-events-none absolute left-2.5 text-ink-muted" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value)
                  setHighlightedIndex(-1)
                }}
                placeholder={searchPlaceholder}
                className="w-full rounded-lg border border-hairline/80 bg-canvas py-1.5 pl-7 pr-16 text-xs text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
              />
              <div className="absolute right-2 flex items-center gap-1">
                {query && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('')
                      searchInputRef.current?.focus()
                    }}
                    aria-label="Xóa từ khóa tìm kiếm"
                    className="rounded p-0.5 text-ink-muted hover:bg-canvas-card hover:text-ink dark:hover:bg-dark-soft"
                  >
                    <X size={12} />
                  </button>
                )}
                <span className="font-mono text-[10px] text-ink-muted">
                  {filteredOptions.length}/{options.length}
                </span>
              </div>
            </div>
          </div>
        )}

        {hasQuickFilters && quickFilters && (
          <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-hairline/60 bg-canvas/70 px-1.5 py-1.5 dark:border-gray-800 dark:bg-dark-elevated/70">
            <button
              type="button"
              onClick={() => setActiveQuickFilter('all')}
              className={cn(
                'shrink-0 rounded-full border px-2 py-0.5 text-[10.5px] font-medium transition',
                activeQuickFilter === 'all'
                  ? 'border-primary bg-primary text-white'
                  : 'border-hairline bg-canvas text-ink-muted hover:text-ink dark:border-gray-700 dark:bg-dark',
              )}
            >
              Tất cả ({options.length})
            </button>
            {quickFilters.map((f) => {
              const isActive = activeQuickFilter === f.id
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setActiveQuickFilter(f.id)}
                  className={cn(
                    'shrink-0 rounded-full border px-2 py-0.5 text-[10.5px] font-medium transition',
                    isActive
                      ? 'border-primary bg-primary text-white'
                      : 'border-amber-500/35 bg-amber-500/10 text-amber-700 hover:bg-amber-500/20 dark:text-amber-300',
                  )}
                >
                  {f.label}
                  {typeof f.count === 'number' ? ` (${f.count})` : ''}
                </button>
              )
            })}
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto p-1">
          {filteredOptions.length === 0 ? (
            <div className="px-3 py-5 text-center text-xs text-ink-muted">{emptyText}</div>
          ) : (
            filteredOptions.map((opt, idx) => {
              const active = opt.value === value
              const highlighted = idx === highlightedIndex && !opt.disabled
              const isRich = Boolean(opt.description || opt.badge || opt.meta)
              const prevGroup = idx > 0 ? filteredOptions[idx - 1].group : undefined
              const showGroupHeader = Boolean(opt.group && opt.group !== prevGroup)
              const actionNode = renderOptionAction ? renderOptionAction(opt, active) : null
              const rowStateClass = active
                ? 'bg-primary text-white'
                : highlighted
                  ? 'bg-canvas-card text-ink dark:bg-dark dark:text-gray-100'
                  : 'text-ink-body hover:bg-canvas-card hover:text-ink dark:text-gray-300 dark:hover:bg-dark'

              const optionContent = isRich ? (
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-medium">{opt.label}</span>
                    {opt.badge && (
                      <span
                        className={cn(
                          'shrink-0 rounded-full border px-1.5 py-0 text-[9.5px] font-semibold leading-4',
                          active
                            ? 'border-white/40 bg-white/20 text-white'
                            : opt.badgeClassName ||
                              'border-hairline bg-canvas text-ink-muted dark:border-gray-700 dark:bg-dark-soft',
                        )}
                      >
                        {opt.badge}
                      </span>
                    )}
                  </div>
                  {(opt.description || opt.meta) && (
                    <div
                      className={cn(
                        'mt-0.5 flex items-center justify-between gap-2 text-[10.5px] font-normal',
                        active ? 'text-white/85' : 'text-ink-muted',
                      )}
                    >
                      <span className="truncate">{opt.description}</span>
                      {opt.meta && (
                        <span className="shrink-0 font-mono text-[10px]">{opt.meta}</span>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <span className="truncate">{opt.label}</span>
              )

              return (
                <div key={opt.value}>
                  {showGroupHeader && (
                    <div className="px-2.5 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                      {opt.group}
                    </div>
                  )}
                  {actionNode ? (
                    <div
                      onMouseEnter={() => {
                        if (!opt.disabled) setHighlightedIndex(idx)
                      }}
                      className={cn(
                        'flex w-full items-center gap-1 rounded-lg pr-1 transition',
                        opt.disabled && 'opacity-45',
                        rowStateClass,
                      )}
                    >
                      <button
                        ref={(el) => {
                          optionRefs.current[idx] = el
                        }}
                        type="button"
                        disabled={opt.disabled}
                        onClick={() => {
                          if (opt.disabled) return
                          onChange(opt.value)
                          setOpen(false)
                        }}
                        className={cn(
                          'flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg pl-2.5 pr-1 text-left text-xs font-medium disabled:cursor-not-allowed',
                          isRich ? 'py-2' : 'py-1.5',
                        )}
                      >
                        {optionContent}
                        {active && <Check size={13} className="shrink-0" />}
                      </button>
                      <div className="shrink-0">{actionNode}</div>
                    </div>
                  ) : (
                    <button
                      ref={(el) => {
                        optionRefs.current[idx] = el
                      }}
                      type="button"
                      disabled={opt.disabled}
                      onMouseEnter={() => {
                        if (!opt.disabled) setHighlightedIndex(idx)
                      }}
                      onClick={() => {
                        if (opt.disabled) return
                        onChange(opt.value)
                        setOpen(false)
                      }}
                      className={cn(
                        'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-45',
                        isRich ? 'py-2' : 'py-1.5',
                        rowStateClass,
                      )}
                    >
                      {optionContent}
                      {active && <Check size={13} className="shrink-0" />}
                    </button>
                  )}
                </div>
              )
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
