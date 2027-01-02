import { formatBytes } from '@/shared/utils/format'
import {
  Cloud, HardDrive
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import type {
  StorageQuota
} from '../types'


interface Props {
  quota: StorageQuota
  clampedPercent: number
}

export function StorageUsage({
  quota,
  clampedPercent,
}: Props) {
  return (
    <section className="rounded-xl border border-line bg-rail p-4 sm:p-6">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <HardDrive size={20} className="text-accent-text" />
          <h2 className="text-xl text-ink">
            Thông số Quota &amp; Backend
          </h2>
        </div>
        <span
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium',
            quota.backend === 'r2'
              ? 'border-status-ok/30 bg-status-ok/15 text-status-ok'
              : 'border-status-warn/30 bg-status-warn/15 text-status-warn',
          )}
        >
          <Cloud size={13} />
          {quota.backend === 'r2' ? 'Cloudflare R2' : 'Cloudflare D1'}
        </span>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <div className="rounded-xl border border-line bg-ground p-3">
          <div className="text-xs text-ink-muted">Dung lượng của bạn</div>
          <div className="mt-1 text-base font-semibold text-ink">
            {formatBytes(quota.userUsedBytes ?? quota.usedBytes)}
          </div>
          <div className="text-[11px] text-ink-muted">
            {quota.userFileCount ?? quota.fileCount} tệp
          </div>
        </div>

        <div className="rounded-xl border border-line bg-ground p-3">
          <div className="text-xs text-ink-muted">Tổng đã dùng (Hệ thống)</div>
          <div className="mt-1 text-base font-semibold text-ink">
            {formatBytes(quota.usedBytes)}
          </div>
          <div className="text-[11px] text-ink-muted">{clampedPercent}% giới hạn</div>
        </div>

        <div className="rounded-xl border border-line bg-ground p-3">
          <div className="text-xs text-ink-muted">Giới hạn tổng</div>
          <div className="mt-1 text-base font-semibold text-ink">
            {formatBytes(quota.limitBytes)}
          </div>
        </div>

        <div className="rounded-xl border border-line bg-ground p-3">
          <div className="text-xs text-ink-muted">Dung lượng còn lại</div>
          <div className="mt-1 text-base font-semibold text-status-ok">
            {formatBytes(quota.remainingBytes)}
          </div>
        </div>

        <div className="rounded-xl border border-line bg-ground p-3">
          <div className="text-xs text-ink-muted">Tối đa mỗi tệp</div>
          <div className="mt-1 text-base font-semibold text-ink">
            {formatBytes(quota.maxFileBytes)}
          </div>
          <div className="text-[11px] text-ink-muted">Tổng {quota.fileCount} tệp</div>
        </div>
      </div>
    </section>
  )
}
