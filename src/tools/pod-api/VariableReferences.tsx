import {
  ArrowUpRight, Link2, Play
} from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import {
  type CloudShellCommand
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
  refsDialog: { varLabel: string; cmds: CloudShellCommand[]; } | null
  setRefsDialog: React.Dispatch<React.SetStateAction<{ varLabel: string; cmds: CloudShellCommand[]; } | null>>
  onOpenApiInCallTab: (commandId: string) => void
}

export function VariableReferences({ refsDialog, setRefsDialog, onOpenApiInCallTab }: Props) {
  return (
    <Dialog
      open={Boolean(refsDialog)}
      onOpenChange={(open) => {
        if (!open) setRefsDialog(null)
      }}
    >
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-sm">
            <Link2 size={15} className="text-sky-500" />
            API đang dùng biến{' '}
            <code className="font-mono text-accent-text">{refsDialog?.varLabel}</code>
          </DialogTitle>
          <DialogDescription>
            {refsDialog?.cmds.length ?? 0} API tham chiếu trực tiếp biến này.
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[55vh] space-y-1.5 overflow-y-auto pt-1">
          {refsDialog?.cmds.map((cmd) => {
            const method = extractCurlMethod(cmd.command)
            const endpointPath = extractShortEndpointPath(cmd.command)
            return (
              <div
                key={cmd.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-line bg-ground p-2.5"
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
                <button
                  type="button"
                  onClick={() => {
                    const id = cmd.id
                    setRefsDialog(null)
                    onOpenApiInCallTab(id)
                  }}
                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-line bg-panel px-2 text-[10.5px] font-semibold text-ink-body hover:border-accent/40 hover:text-accent-text"
                >
                  <Play size={10} />
                  <span>Gọi API</span>
                  <ArrowUpRight size={10} />
                </button>
              </div>
            )
          })}
        </div>
      </DialogContent>
    </Dialog>
  )
}
