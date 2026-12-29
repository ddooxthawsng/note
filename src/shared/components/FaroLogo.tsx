import { cn } from '@/shared/utils/cn'

export function FaroMark({
  size = 24,
  className,
}: {
  size?: number
  className?: string
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={cn('shrink-0', className)}
    >
      <rect
        x="1"
        y="1"
        width="30"
        height="30"
        rx="7"
        fill="#081326"
        stroke="var(--brass)"
        strokeOpacity="0.55"
        strokeWidth="1.25"
      />
      <path d="M12.2 10.5 L4.5 7.6 L4.5 13.4 Z" fill="var(--brass)" fillOpacity="0.42" />
      <path d="M19.8 10.5 L27.5 7.6 L27.5 13.4 Z" fill="var(--brass)" fillOpacity="0.42" />
      <rect x="9.5" y="25" width="13" height="2" rx="1" fill="#f3ead8" />
      <path d="M12.5 25 L13.8 14.5 H18.2 L19.5 25 Z" fill="#f3ead8" />
      <path d="M13.3 19.6 H18.7 L19.05 22.1 H12.95 Z" fill="var(--accent)" />
      <rect x="11.8" y="13.2" width="8.4" height="1.6" rx="0.8" fill="var(--brass)" />
      <path d="M13.2 8.2 L16 5.2 L18.8 8.2 Z" fill="#f3ead8" />
      <circle cx="16" cy="10.7" r="2.3" fill="var(--accent)" />
      <circle cx="16" cy="10.7" r="0.9" fill="#f3ead8" />
    </svg>
  )
}

export function FaroWordmark({
  compact = false,
  className,
}: {
  compact?: boolean
  className?: string
}) {
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <FaroMark size={compact ? 22 : 26} />
      {!compact && (
        <span className="font-display text-[15px] font-semibold tracking-[0.08em] text-ink">
          FARO
        </span>
      )}
    </span>
  )
}
