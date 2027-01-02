import { type RefObject } from 'react'
import {
  ArrowUpRight, Link2,
  Loader2, Play, Search, Unlink,
  X
} from 'lucide-react'
import CustomSelect,{ type SelectOption } from '@/shared/components/CustomSelect'
import { cn } from '@/shared/utils/cn'
import type {
  CloudShellCommand
} from '@/tools/build/buildApiClient'
import { extractCurlMethod } from '@/tools/build/curlParser'
import { extractShortEndpointPath } from '@/tools/build/podApiTokenLinks'


const METHOD_BADGE: Record<string, string> = {
  GET: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  POST: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  PUT: 'bg-amber-500/15 text-amber-800 dark:text-amber-200',
  PATCH: 'bg-purple-500/15 text-purple-700 dark:text-purple-300',
  DELETE: 'bg-red-500/15 text-red-700 dark:text-red-300',
}

interface Props {
  linkedSectionRef: RefObject<HTMLDivElement>
  linkedApisForSelected: CloudShellCommand[]
  linkedApiFilter: string
  setLinkedApiFilter: (val: string) => void
  attachableApiOptions: SelectOption[]
  attachApiId: string
  setAttachApiId: (id: string) => void
  linkingApi: boolean
  handleAttachApi: () => Promise<void>
  visibleLinkedApis: CloudShellCommand[]
  currentUserId: string
  isAdmin: boolean
  onOpenApiInCallTab: (commandId: string) => void
  handleDetachApi: (cmd: CloudShellCommand) => Promise<void>
}

export function LinkedApiList({
  linkedSectionRef,
  linkedApisForSelected,
  linkedApiFilter,
  setLinkedApiFilter,
  attachableApiOptions,
  attachApiId,
  setAttachApiId,
  linkingApi,
  handleAttachApi,
  visibleLinkedApis,
  currentUserId,
  isAdmin,
  onOpenApiInCallTab,
  handleDetachApi,
}: Props) {
  return (
    <div
      ref={linkedSectionRef}
      className="space-y-2.5 rounded-xl border border-line bg-ground p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-ink">
          API đang dùng cấu hình này ({linkedApisForSelected.length})
        </span>
        {linkedApisForSelected.length > 3 && (
          <div className="relative w-full sm:w-52">
            <Search
              size={11}
              className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-ink-muted"
            />
            <input
              type="text"
              value={linkedApiFilter}
              onChange={(e) => setLinkedApiFilter(e.target.value)}
              placeholder="Lọc API liên kết..."
              className="h-7 w-full rounded-md border border-line bg-panel pl-6 pr-6 text-[11px] outline-none focus:border-accent"
            />
            {linkedApiFilter && (
              <button
                type="button"
                onClick={() => setLinkedApiFilter('')}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink"
              >
                <X size={11} />
              </button>
            )}
          </div>
        )}
      </div>

      {attachableApiOptions.length > 0 && (
        <div className="flex flex-col gap-1.5 sm:flex-row">
          <div className="min-w-0 flex-1">
            <CustomSelect
              size="sm"
              ariaLabel="Chọn API để gắn Authen"
              value={attachApiId}
              onChange={setAttachApiId}
              options={[
                { value: '', label: '+ Chọn API Pod để gắn vào preset này...' },
                ...attachableApiOptions,
              ]}
              className="w-full"
            />
          </div>
          <button
            type="button"
            disabled={!attachApiId || linkingApi}
            onClick={() => void handleAttachApi()}
            className="inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-lg border border-line bg-panel px-3 text-[11px] font-semibold text-ink hover:border-accent/50 hover:text-accent-text disabled:opacity-45"
          >
            {linkingApi ? <Loader2 size={12} className="animate-spin" /> : <Link2 size={12} />}
            <span>Gắn API</span>
          </button>
        </div>
      )}

      {linkedApisForSelected.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line px-3 py-3 text-center text-[11px] text-ink-muted">
          Chưa có API nào gắn cấu hình Authen này.
        </p>
      ) : visibleLinkedApis.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line px-3 py-3 text-center text-[11px] text-ink-muted">
          Không có API liên kết khớp từ khoá &ldquo;{linkedApiFilter}&rdquo;.
        </p>
      ) : (
        <div className="space-y-1.5">
          {visibleLinkedApis.map((cmd) => {
            const method = extractCurlMethod(cmd.command)
            const endpointPath = extractShortEndpointPath(cmd.command)
            const canEditCmd =
              cmd.scope === 'personal'
                ? cmd.userId === currentUserId
                : cmd.userId === currentUserId || isAdmin
            return (
              <div
                key={cmd.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-panel px-2.5 py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={cn(
                        'shrink-0 rounded px-1.5 py-0 font-mono text-[9.5px] font-bold',
                        METHOD_BADGE[method] || METHOD_BADGE.GET,
                      )}
                    >
                      {method}
                    </span>
                    <span className="truncate text-xs font-semibold text-ink">
                      {cmd.name}
                    </span>
                  </div>
                  {endpointPath && (
                    <p className="truncate pl-10 font-mono text-[10px] text-ink-muted">
                      {endpointPath}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onOpenApiInCallTab(cmd.id)}
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-line bg-ground px-2 text-[10.5px] font-semibold text-ink-body hover:border-accent/40 hover:text-accent-text"
                    title="Mở API này bên tab Gọi API Pod"
                  >
                    <Play size={10} />
                    <span>Gọi API</span>
                    <ArrowUpRight size={10} />
                  </button>
                  {canEditCmd && (
                    <button
                      type="button"
                      disabled={linkingApi}
                      onClick={() => void handleDetachApi(cmd)}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-line text-ink-muted hover:border-status-err/50 hover:text-status-err"
                      title="Gỡ liên kết Authen khỏi API này"
                      aria-label="Gỡ liên kết Authen"
                    >
                      <Unlink size={11} />
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
