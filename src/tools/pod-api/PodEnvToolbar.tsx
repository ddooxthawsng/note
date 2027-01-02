import type { EnvViewMode, CreateTargetMode } from './PodEnvManagerTab'
import {
  ArrowLeftRight, Check,
  Copy, FileText, MoreHorizontal, Plus, Settings2, Variable
} from 'lucide-react'
import toast from 'react-hot-toast'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import {
  type CloudSharedEnvItem
} from '@/tools/build/buildApiClient'
import {
  type ActivePodEnv
} from './podEnvVariables'


interface Props {
  viewMode: EnvViewMode
  activeEnv: ActivePodEnv
  onSelectActiveEnv: (next: ActivePodEnv) => void
  isAdmin: boolean
  setCreateOpen: React.Dispatch<React.SetStateAction<boolean>>
  setCreateTarget: React.Dispatch<React.SetStateAction<CreateTargetMode>>
  setViewMode: React.Dispatch<React.SetStateAction<EnvViewMode>>
  diffCount: number
  currentIngress: CloudSharedEnvItem | null
  handleCopy: (text: string, id: string, label: string) => Promise<void>
  handleCopyVisibleKeys: () => Promise<void>
  handleCopyVisibleDotEnv: () => Promise<void>
  onOpenK8sSetup: () => void
}

export function PodEnvToolbar({
  viewMode,
  activeEnv,
  onSelectActiveEnv,
  isAdmin,
  setCreateOpen,
  setCreateTarget,
  setViewMode,
  diffCount,
  currentIngress,
  handleCopy,
  handleCopyVisibleKeys,
  handleCopyVisibleDotEnv,
  onOpenK8sSetup,
}: Props) {
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      {(viewMode === 'sit' || viewMode === 'uat') &&
        (activeEnv === viewMode ? (
          <span className="hidden items-center gap-1 rounded-full border border-line bg-ground px-2 py-0.5 text-[10.5px] font-medium text-ink-muted sm:inline-flex">
            <span
              className={cn(
                'h-1.5 w-1.5 rounded-full',
                viewMode === 'sit' ? 'bg-emerald-500' : 'bg-sky-500',
              )}
            />
            Đang dùng
          </span>
        ) : (
          <button
            type="button"
            onClick={() => {
              onSelectActiveEnv(viewMode)
              toast.success(`Đã chuyển toàn bộ Pod API sang môi trường ${viewMode.toUpperCase()}!`)
            }}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-ground px-2.5 text-[11px] font-semibold text-ink-body transition hover:border-accent/40 hover:text-accent-text"
          >
            Kích hoạt {viewMode.toUpperCase()}
          </button>
        ))}

      {/* 1 solid primary CTA on shared views */}
      {isAdmin && viewMode !== 'personal' && (
        <button
          type="button"
          onClick={() => {
            setCreateOpen((v) => !v)
            if (viewMode === 'sit') setCreateTarget('sit')
            else if (viewMode === 'uat') setCreateTarget('uat')
            else setCreateTarget('both')
          }}
          className="inline-flex h-8 items-center gap-1 rounded-lg bg-accent px-3 text-[11.5px] font-semibold text-white shadow-sm transition hover:bg-accent-hover"
        >
          <Plus size={13} /> Thêm biến
        </button>
      )}

      {/* Overflow DropdownMenu for secondary utilities */}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-ground text-ink-muted transition hover:border-accent/40 hover:text-ink"
            title="Tiện ích biến Env"
            aria-label="Tiện ích biến Env"
          >
            <MoreHorizontal size={14} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuItem
            onSelect={() => {
              onSelectActiveEnv('sit')
              setViewMode('sit')
              toast.success('Đã chuyển toàn bộ Pod API sang môi trường SIT!')
            }}
          >
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            <span>Kích hoạt môi trường SIT</span>
            {activeEnv === 'sit' && <Check size={12} className="ml-auto text-emerald-500" />}
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              onSelectActiveEnv('uat')
              setViewMode('uat')
              toast.success('Đã chuyển toàn bộ Pod API sang môi trường UAT!')
            }}
          >
            <span className="h-2 w-2 rounded-full bg-sky-500" />
            <span>Kích hoạt môi trường UAT</span>
            {activeEnv === 'uat' && <Check size={12} className="ml-auto text-sky-500" />}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setViewMode('compare')}>
            <ArrowLeftRight size={13} className="text-ink-muted" />
            <span>So sánh SIT ↔ UAT</span>
            {diffCount > 0 && (
              <span className="ml-auto font-mono text-[10px] text-amber-600 dark:text-amber-300">
                {diffCount}
              </span>
            )}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {currentIngress && (viewMode === 'sit' || viewMode === 'uat') && (
            <DropdownMenuItem
              onSelect={() =>
                void handleCopy(currentIngress.envValue, 'ingress-menu', `URL Ingress ${viewMode.toUpperCase()}`)
              }
            >
              <Copy size={13} className="text-ink-muted" />
              <span>Copy URL Ingress {viewMode.toUpperCase()}</span>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => void handleCopyVisibleKeys()}>
            <Variable size={13} className="text-ink-muted" />
            <span>Copy danh sách {'{{TEN_BIEN}}'}</span>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void handleCopyVisibleDotEnv()}>
            <FileText size={13} className="text-ink-muted" />
            <span>Copy dạng .env (ẩn Secret)</span>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={onOpenK8sSetup}>
            <Settings2 size={13} className="text-ink-muted" />
            <span>Thiết lập K8s (Build Tool) →</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
