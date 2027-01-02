import { type MouseEvent } from 'react'
import { Link } from 'react-router-dom'
import {
  Pin,type LucideIcon
} from 'lucide-react'
import { SharedIndicator } from '@/shared/motion'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import { prefetchRoute } from '@/app/navigation/routePrefetch'


export function RailLinkItem({
  itemKey,
  to,
  label,
  icon: Icon,
  active,
  collapsed,
  pinned,
  showIndicator = true,
  isHovered = false,
  onHoverChange,
  onContextMenu,
}: {
  itemKey: string
  to: string
  label: string
  icon: LucideIcon
  active: boolean
  collapsed: boolean
  pinned?: boolean
  showIndicator?: boolean
  isHovered?: boolean
  onHoverChange?: (key: string | null) => void
  onContextMenu?: (e: MouseEvent<HTMLAnchorElement>) => void
}) {
  const link = (
    <Link
      to={to}
      aria-current={active ? 'page' : undefined}
      onMouseEnter={() => {
        onHoverChange?.(itemKey)
        prefetchRoute(to)
      }}
      onFocus={() => {
        onHoverChange?.(itemKey)
        prefetchRoute(to)
      }}
      onContextMenu={onContextMenu}
      className={cn(
        'relative flex items-center rounded-md text-[13px] font-medium transition-colors duration-[var(--motion-duration-fast)] ease-[var(--motion-ease-out)]',
        collapsed ? 'mx-auto h-9 w-9 justify-center' : 'h-8 w-full gap-2.5 px-2.5',
        active ? 'bg-accent-soft text-accent-text' : 'text-ink-body hover:text-ink',
      )}
    >
      {!active && isHovered && (
        <SharedIndicator
          layoutId="nav-hover-indicator"
          className="pointer-events-none absolute inset-0 rounded-md bg-subtle"
        />
      )}
      {active && showIndicator && (
        <SharedIndicator
          layoutId="nav-active-indicator"
          className={cn(
            'absolute z-10 w-[2.5px] rounded-r-full bg-accent',
            collapsed ? '-left-2 top-1.5 bottom-1.5' : 'left-0 top-1.5 bottom-1.5',
          )}
        />
      )}
      <Icon
        size={16}
        className={cn('relative z-10 shrink-0', active ? 'text-accent-text' : 'text-ink-muted')}
      />
      {!collapsed && <span className="relative z-10 min-w-0 flex-1 truncate">{label}</span>}
      {!collapsed && pinned && (
        <Pin size={11} className="relative z-10 shrink-0 text-brass" aria-label="Đã ghim" />
      )}
    </Link>
  )

  if (!collapsed) return link

  return (
    <Tooltip>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  )
}
