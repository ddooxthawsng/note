import {
  createContext,
  forwardRef,
  useContext,
  type ComponentPropsWithoutRef,
  type ElementRef,
} from 'react'
import { Tabs as RadixTabs } from 'radix-ui'
import { SharedIndicator } from '@/shared/motion'
import { cn } from '@/shared/utils/cn'

interface TabsIndicatorContextValue {
  layoutId?: string
  activeValue?: string
}

const TabsIndicatorContext = createContext<TabsIndicatorContextValue>({})

export const Tabs = RadixTabs.Root

export interface TabsListProps extends ComponentPropsWithoutRef<typeof RadixTabs.List> {
  /** Optional shared-element layoutId for sliding active pill when `activeValue` is provided. */
  layoutId?: string
  activeValue?: string
}

export const TabsList = forwardRef<ElementRef<typeof RadixTabs.List>, TabsListProps>(
  ({ className, layoutId, activeValue, children, ...props }, ref) => (
    <TabsIndicatorContext.Provider value={{ layoutId, activeValue }}>
      <RadixTabs.List
        ref={ref}
        className={cn(
          'inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-lg border border-line bg-subtle p-0.5 text-ink-muted [scrollbar-width:none]',
          className,
        )}
        {...props}
      >
        {children}
      </RadixTabs.List>
    </TabsIndicatorContext.Provider>
  ),
)
TabsList.displayName = 'TabsList'

export const TabsTrigger = forwardRef<
  ElementRef<typeof RadixTabs.Trigger>,
  ComponentPropsWithoutRef<typeof RadixTabs.Trigger>
>(({ className, value, children, ...props }, ref) => {
  const { layoutId, activeValue } = useContext(TabsIndicatorContext)
  const useSharedPill = Boolean(layoutId && activeValue !== undefined)
  const isActive = useSharedPill && activeValue === value

  return (
    <RadixTabs.Trigger
      ref={ref}
      value={value}
      className={cn(
        'relative inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium outline-none transition-colors duration-[var(--motion-duration-fast)] ease-[var(--motion-ease-out)] hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/30 disabled:pointer-events-none disabled:opacity-50',
        useSharedPill
          ? 'data-[state=active]:text-ink'
          : 'data-[state=active]:bg-panel data-[state=active]:text-ink data-[state=active]:shadow-sm',
        className,
      )}
      {...props}
    >
      {isActive && layoutId && (
        <SharedIndicator
          layoutId={layoutId}
          className="absolute inset-0 rounded-md border border-line bg-panel shadow-sm"
        />
      )}
      <span className="relative z-10 inline-flex items-center gap-1.5">{children}</span>
    </RadixTabs.Trigger>
  )
})
TabsTrigger.displayName = 'TabsTrigger'

export const TabsContent = forwardRef<
  ElementRef<typeof RadixTabs.Content>,
  ComponentPropsWithoutRef<typeof RadixTabs.Content>
>(({ className, ...props }, ref) => (
  <RadixTabs.Content
    ref={ref}
    className={cn('mt-2 outline-none focus-visible:ring-2 focus-visible:ring-accent/30', className)}
    {...props}
  />
))
TabsContent.displayName = 'TabsContent'
