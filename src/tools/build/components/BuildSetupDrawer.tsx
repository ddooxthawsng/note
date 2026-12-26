import { Copy, Play, ShieldCheck, X } from 'lucide-react'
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
  profile,
  resolvedBuildVars,
  onCopyText,
  onRunSetup,
}: BuildSetupDrawerProps) {
  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-end bg-black/50 backdrop-blur-sm sm:items-stretch"
      onClick={onClose}
    >
      <div
        className="flex max-h-[85vh] w-full flex-col overflow-hidden rounded-t-2xl border-l border-hairline bg-canvas-card shadow-2xl sm:max-h-full sm:w-[420px] sm:rounded-none dark:border-gray-800 dark:bg-dark-elevated"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-hairline px-4 py-3 dark:border-gray-800">
          <span className="inline-flex items-center gap-2 text-sm font-semibold text-ink dark:text-gray-100">
            <ShieldCheck size={16} className="text-amber-500" />
            Lệnh chuẩn bị / Setup ({setupItems.length})
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-ink-muted hover:bg-canvas-soft hover:text-ink dark:hover:bg-dark"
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
                className="space-y-2 rounded-xl border border-hairline bg-canvas p-3 dark:border-gray-800 dark:bg-dark"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-xs font-semibold text-ink dark:text-gray-100">
                    {item.name}
                  </p>
                  <button
                    type="button"
                    onClick={() => onCopyText(rawText, item.name)}
                    className="inline-flex items-center gap-1 rounded border border-hairline px-2 py-0.5 text-[10px] font-medium text-ink-muted hover:text-primary dark:border-gray-700"
                  >
                    <Copy size={10} /> Copy
                  </button>
                </div>
                <pre className="max-h-32 overflow-auto rounded bg-canvas-soft p-2 font-mono text-[10px] text-ink-body dark:bg-dark-elevated dark:text-gray-300">
                  {item.maskSecrets ? maskSecretCommand(rawText) : rawText}
                </pre>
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
      </div>
    </div>
  )
}
