import { Copy, Play, ShieldCheck, X } from 'lucide-react'
import CustomSelect from '@/shared/components/CustomSelect'
import { Sheet, SheetContent, SheetTitle } from '@/shared/ui'
import { maskSecretCommand } from '../buildNoteParser'
import {
  interpolateCommandVars,
  type BuildTemplateSchema,
  type TemplateProject,
} from '../buildTemplateSchema'
import { resolveTargetCwd, type BuildMachineProfile } from '../localBuildAgentClient'

interface BuildSetupDrawerProps {
  open: boolean
  onClose: () => void
  setupItems: BuildTemplateSchema['setupItems']
  allProjects: TemplateProject[]
  feProjects: TemplateProject[]
  selectedSetupProjectId: string
  onChangeSelectedSetupProjectId: (projectId: string) => void
  profile: BuildMachineProfile
  resolvedBuildVars: Record<string, string>
  onCopyText: (text: string, label: string) => void
  onRunSetup: (name: string, commands: string[], cwd: string, allowHomeFallback: boolean) => void
}

export default function BuildSetupDrawer({
  open,
  onClose,
  setupItems,
  allProjects,
  feProjects,
  selectedSetupProjectId,
  onChangeSelectedSetupProjectId,
  profile,
  resolvedBuildVars,
  onCopyText,
  onRunSetup,
}: BuildSetupDrawerProps) {
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <SheetContent
        side="right"
        responsiveBottom
        hideCloseButton
        className="bg-panel"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-line px-4 py-3">
          <SheetTitle className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
            <ShieldCheck size={16} className="text-amber-500" />
            Lệnh chuẩn bị / Setup ({setupItems.length})
          </SheetTitle>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="rounded-lg p-1 text-ink-muted hover:bg-rail hover:text-ink"
          >
            <X size={16} />
          </button>
        </div>
        <div className="flex-1 space-y-2.5 overflow-y-auto p-3">
          {setupItems.map((item) => {
            const candidates = item.cwdMode === 'pick-fe' ? feProjects : allProjects
            const selectedProj = candidates.find((p) => p.id === selectedSetupProjectId) ?? candidates[0]
            const cwd =
              item.cwdMode !== 'root' && selectedProj
                ? resolveTargetCwd(
                    profile.workspaceRoot,
                    selectedProj.relativePath,
                    profile.pathOverrides[selectedProj.id],
                    profile.envVars,
                  )
                : profile.workspaceRoot.trim()
            const rawText = item.commands.map((c) => interpolateCommandVars(c, resolvedBuildVars)).join('\n')
            return (
              <div
                key={item.id}
                className="space-y-2 rounded-xl border border-line bg-ground p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-xs font-semibold text-ink">
                    {item.name}
                  </p>
                  <button
                    type="button"
                    onClick={() => onCopyText(rawText, item.name)}
                    className="inline-flex items-center gap-1 rounded border border-line px-2 py-0.5 text-[10px] font-medium text-ink-muted hover:text-accent-text"
                  >
                    <Copy size={10} /> Copy
                  </button>
                </div>
                <pre className="max-h-32 overflow-auto rounded bg-rail p-2 font-mono text-[10px] text-ink-body">
                  {item.maskSecrets ? maskSecretCommand(rawText) : rawText}
                </pre>
                {item.cwdMode !== 'root' && candidates.length > 0 && (
                  <CustomSelect
                    size="sm"
                    ariaLabel="Chọn project chạy lệnh"
                    title={cwd || undefined}
                    value={selectedProj?.id ?? ''}
                    onChange={onChangeSelectedSetupProjectId}
                    options={candidates.map((p) => ({
                      value: p.id,
                      label: p.relativePath ? `${p.name} (${p.relativePath})` : p.name,
                    }))}
                    className="w-full"
                  />
                )}
                <button
                  type="button"
                  onClick={() => {
                    onClose()
                    onRunSetup(item.name, item.commands, cwd, item.cwdMode === 'root')
                  }}
                  className="inline-flex w-full items-center justify-center gap-1 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
                >
                  <Play size={12} /> Chạy lệnh
                </button>
              </div>
            )
          })}
        </div>
      </SheetContent>
    </Sheet>
  )
}
