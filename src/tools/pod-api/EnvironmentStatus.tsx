import {
  Server,
  Settings2
} from 'lucide-react'
import CustomSelect from '@/shared/components/CustomSelect'
import {
  Popover,
  PopoverContent,
  PopoverTrigger
} from '@/shared/ui'
import { cn } from '@/shared/utils/cn'

interface Props {
  k8sPopoverOpen: boolean
  setK8sPopoverOpen: React.Dispatch<React.SetStateAction<boolean>>
  currentK8s: { namespace: string; ready: boolean; }
  viewMode: "sit" | "uat"
  templateOptions: { id: string; title: string; }[]
  activeTemplateId: string
  onSelectTemplateId: (id: string) => void
  activeTemplateTitle: string
  onOpenK8sSetup: () => void
}

export function EnvironmentStatus({
  k8sPopoverOpen, setK8sPopoverOpen, currentK8s, viewMode, templateOptions,
  activeTemplateId, onSelectTemplateId, activeTemplateTitle, onOpenK8sSetup,
}: Props) {
  return (
    <Popover open={k8sPopoverOpen} onOpenChange={setK8sPopoverOpen} modal={false}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            'inline-flex h-7 items-center gap-1.5 rounded-lg border px-2 text-[11px] font-medium transition',
            currentK8s.ready
              ? 'border-line bg-ground text-ink-body hover:border-accent/40'
              : 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200',
          )}
          title="Xem / đổi cấu hình cụm K8s"
        >
          <span
            className={cn(
              'h-1.5 w-1.5 shrink-0 rounded-full',
              currentK8s.ready ? 'bg-emerald-500' : 'bg-amber-500',
            )}
          />
          <Server size={11} className="shrink-0 text-ink-muted" />
          <span className="font-semibold">
            K8s {viewMode.toUpperCase()}
          </span>
          <span className="hidden font-mono text-[10px] text-ink-muted md:inline">
            {currentK8s.ready ? currentK8s.namespace : 'Chưa cấu hình'}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 space-y-2.5 p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            Cụm K8s {viewMode.toUpperCase()}
          </span>
          <span
            className={cn(
              'inline-flex items-center gap-1 text-[10px] font-semibold',
              currentK8s.ready
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-amber-600 dark:text-amber-300',
            )}
          >
            <span
              className={cn(
                'h-1.5 w-1.5 rounded-full',
                currentK8s.ready ? 'bg-emerald-500' : 'bg-amber-500',
              )}
            />
            {currentK8s.ready ? 'Sẵn sàng' : 'Chưa có'}
          </span>
        </div>
        {templateOptions.length > 0 && (
          <CustomSelect
            size="sm"
            ariaLabel="Chọn cấu hình K8s"
            value={activeTemplateId}
            onChange={onSelectTemplateId}
            options={templateOptions.map((t) => ({ value: t.id, label: t.title }))}
            className="w-full"
          />
        )}
        <p className="text-[11px] text-ink-muted">
          {currentK8s.ready ? (
            <>
              Namespace: <code className="font-mono text-ink">{currentK8s.namespace}</code>
              {activeTemplateTitle ? ` · ${activeTemplateTitle}` : ''}
            </>
          ) : (
            `Chưa có kubeconfig ${viewMode.toUpperCase()} cho cấu hình này.`
          )}
        </p>
        <button
          type="button"
          onClick={() => {
            setK8sPopoverOpen(false)
            onOpenK8sSetup()
          }}
          className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-line bg-ground text-xs font-semibold text-ink hover:border-accent/40 hover:text-accent-text"
        >
          <Settings2 size={12} />
          <span>Thiết lập K8s (Build Tool) →</span>
        </button>
      </PopoverContent>
    </Popover>
  )
}
