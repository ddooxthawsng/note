import type { EnvCtxMenuState } from './BuildEnvTab'
import {
  Copy, MoreHorizontal
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import type { BuildMachineProfile, ProfilePathEnvEntry } from '../buildProfiles'


interface Props {
  activeProfile: BuildMachineProfile
  pathEnvEntries: ProfilePathEnvEntry[]
  shouldSkipContextMenu: (e: React.MouseEvent<HTMLElement>) => boolean
  setCtxMenu: React.Dispatch<React.SetStateAction<EnvCtxMenuState | null>>
  pathInputRefs: React.MutableRefObject<Record<string, HTMLInputElement | null>>
  onChangeWorkspaceRoot: (nextRoot: string) => void
  onSavePathOverride: (projectId: string, nextPath: string) => void
  handleCopyPlaceholder: (key: string) => void
}

export function WorkspacePathsTable({
  activeProfile,
  pathEnvEntries,
  shouldSkipContextMenu,
  setCtxMenu,
  pathInputRefs,
  onChangeWorkspaceRoot,
  onSavePathOverride,
  handleCopyPlaceholder,
}: Props) {
  return (
    <div className="mt-4 overflow-x-auto">
      <table className="w-full min-w-[720px] text-left text-xs">
        <thead>
          <tr className="border-b border-line text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            <th className="py-2 pr-3">Tên biến Env</th>
            <th className="py-2 pr-3">Phạm vi / Dự án</th>
            <th className="py-2 pr-3">Giá trị trên {activeProfile.name}</th>
            <th className="py-2 text-right">Đường dẫn chạy (cwd)</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line ">
          {pathEnvEntries.map((entry) => {
            const isRoot = entry.scope === 'workspace-root'
            const hasCustomOverride = !isRoot && Boolean(entry.overrideValue)
            const cwdOk =
              Boolean(entry.resolvedPath) &&
              (isRoot || Boolean(activeProfile.workspaceRoot.trim()) || hasCustomOverride)
            const kindDot =
              entry.projectKind === 'fe'
                ? 'bg-sky-500'
                : entry.projectKind === 'be'
                  ? 'bg-purple-500'
                  : entry.projectKind === 'mobile'
                    ? 'bg-rose-500'
                    : entry.projectKind === 'infra'
                      ? 'bg-amber-500'
                      : 'bg-emerald-500'
            return (
              <tr
                key={entry.key}
                onContextMenu={(e) => {
                  if (shouldSkipContextMenu(e)) return
                  e.preventDefault()
                  setCtxMenu({
                    section: 'path',
                    x: e.clientX,
                    y: e.clientY,
                    align: 'start',
                    entry,
                    isRoot,
                    hasCustomOverride,
                  })
                }}
                className="group transition hover:bg-rail"
              >
                <td className="py-2.5 pr-3">
                  <code className="font-mono font-semibold text-ink">
                    {entry.key}
                  </code>
                </td>
                <td className="py-2.5 pr-3">
                  {isRoot ? (
                    <span className="font-semibold text-ink">
                      Workspace Root (cấu hình này)
                    </span>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      {entry.projectKind && (
                        <span className="inline-flex items-center gap-1 rounded border border-line bg-ground px-1.5 py-0.5 text-[9px] font-medium uppercase text-ink-body">
                          <span className={cn('h-1.5 w-1.5 rounded-full', kindDot)} />
                          {entry.projectKind}
                        </span>
                      )}
                      <span className="truncate font-medium text-ink">
                        {entry.projectName}
                      </span>
                      {entry.projectGroup && (
                        <span className="rounded-full border border-line bg-ground px-1.5 py-0.5 text-[10px] text-ink-muted">
                          {entry.projectGroup}
                        </span>
                      )}
                    </div>
                  )}
                </td>
                <td className="py-2.5 pr-3">
                  <input
                    ref={(el) => {
                      pathInputRefs.current[entry.key] = el
                    }}
                    type="text"
                    value={isRoot ? activeProfile.workspaceRoot : entry.overrideValue}
                    onChange={(e) => {
                      if (isRoot) {
                        onChangeWorkspaceRoot(e.target.value)
                      } else if (entry.projectId) {
                        onSavePathOverride(entry.projectId, e.target.value)
                      }
                    }}
                    placeholder={
                      isRoot
                        ? 'vd: C:\\Work\\du-an-nay'
                        : `Mặc định: ${entry.defaultRelativePath || '(Workspace Root)'}`
                    }
                    className={cn(
                      'w-full min-w-[220px] rounded-lg border bg-ground px-2.5 py-1 font-mono text-xs text-ink outline-none focus:border-accent',
                      hasCustomOverride
                        ? 'border-amber-500/50'
                        : 'border-line',
                    )}
                  />
                </td>
                <td className="py-2.5 text-right">
                  <div className="flex items-center justify-end gap-1">
                    <code
                      className={cn(
                        'max-w-[240px] truncate font-mono text-[11px]',
                        cwdOk
                          ? 'text-ink-body'
                          : 'text-amber-600 dark:text-amber-400',
                      )}
                      title={entry.resolvedPath || undefined}
                    >
                      {isRoot
                        ? entry.resolvedPath || '(chưa đặt)'
                        : entry.resolvedPath
                          ? `${!activeProfile.workspaceRoot.trim() && !hasCustomOverride ? '(chưa có ROOT) ' : ''}${entry.resolvedPath}`
                          : '(chưa đặt WORKSPACE_ROOT)'}
                    </code>
                    <button
                      type="button"
                      onClick={() => handleCopyPlaceholder(entry.key)}
                      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-muted transition hover:bg-panel hover:text-accent-text"
                      title={`Copy {{${entry.key}}}`}
                      aria-label={`Copy {{${entry.key}}}`}
                    >
                      <Copy size={12} />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect()
                        setCtxMenu({
                          section: 'path',
                          x: rect.right,
                          y: rect.bottom + 4,
                          align: 'end',
                          entry,
                          isRoot,
                          hasCustomOverride,
                        })
                      }}
                      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-muted transition hover:bg-panel hover:text-ink sm:opacity-0 sm:focus-visible:opacity-100 sm:group-hover:opacity-100"
                      title="Thêm tác vụ"
                      aria-label={`Tác vụ cho ${entry.key}`}
                    >
                      <MoreHorizontal size={13} />
                    </button>
                  </div>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
