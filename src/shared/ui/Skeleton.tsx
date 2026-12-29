import type { HTMLAttributes } from 'react'
import { cn } from '@/shared/utils/cn'

export function Skeleton({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={cn('animate-skeleton rounded-md bg-subtle', className)}
      {...props}
    />
  )
}

export function SkeletonLine({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return <Skeleton className={cn('h-3.5 w-full rounded', className)} {...props} />
}

export function SkeletonCard({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={cn('space-y-3 rounded-xl border border-line bg-panel p-4', className)}
      {...props}
    >
      <div className="flex items-center gap-2.5">
        <Skeleton className="h-8 w-8 shrink-0 rounded-lg" />
        <div className="flex-1 space-y-1.5">
          <Skeleton className="h-3.5 w-2/5" />
          <Skeleton className="h-3 w-3/4" />
        </div>
      </div>
      <Skeleton className="h-3 w-full" />
    </div>
  )
}
