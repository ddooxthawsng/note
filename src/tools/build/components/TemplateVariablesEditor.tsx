import {
  Minus, Plus, Trash2, X
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import {
  incrementNumericString
} from '../buildNoteParser'
import {
  type BuildTemplateSchema, type TemplateEnvironment, type TemplateVariable
} from '../buildTemplateSchema'
import {
  ENV_COLOR_STYLES
} from '../buildEnvColors'
import {
  type BuildMachineProfile
} from '../localBuildAgentClient'


interface Props {
  addingVar: boolean
  handleAddVariable: (e: React.FormEvent) => void
  newVarKey: string
  setNewVarKey: React.Dispatch<React.SetStateAction<string>>
  newVarValue: string
  setNewVarValue: React.Dispatch<React.SetStateAction<string>>
  newVarNumeric: boolean
  setNewVarNumeric: React.Dispatch<React.SetStateAction<boolean>>
  activeProfile: BuildMachineProfile | undefined
  visiblePathEnvEntries: import("src/tools/build/localBuildAgentClient").ProfilePathEnvEntry[]
  onChangeWorkspaceRoot: ((root: string) => void) | undefined
  onSavePathOverride: ((projectId: string, nextPath: string) => void) | undefined
  groupedVariables: { totalShown: number; groups: { id: string; label: string; isGlobal: boolean; items: TemplateVariable[]; }[]; }
  envMap: Map<string, TemplateEnvironment>
  canEdit: boolean
  handleRenameVarInDraft: (oldKey: string, nextRawKey: string) => void
  mutateSchema: (updater: (prev: BuildTemplateSchema) => BuildTemplateSchema) => void
}

export function TemplateVariablesEditor({
  addingVar,
  handleAddVariable,
  newVarKey,
  setNewVarKey,
  newVarValue,
  setNewVarValue,
  newVarNumeric,
  setNewVarNumeric,
  activeProfile,
  visiblePathEnvEntries,
  onChangeWorkspaceRoot,
  onSavePathOverride,
  groupedVariables,
  envMap,
  canEdit,
  handleRenameVarInDraft,
  mutateSchema,
}: Props) {
  return (
    <div className="flex-1 space-y-2.5 overflow-y-auto p-2.5">
      {addingVar && (
        <form
          onSubmit={handleAddVariable}
          className="space-y-1.5 rounded-lg border border-accent/30 bg-accent/5 p-2"
        >
          <input
            type="text"
            autoFocus
            value={newVarKey}
            onChange={(e) => setNewVarKey(e.target.value)}
            placeholder="KEY (vd: REGISTRY)"
            className="w-full rounded-md border border-line bg-ground px-2 py-1 font-mono text-[11px] outline-none"
          />
          <input
            type="text"
            value={newVarValue}
            onChange={(e) => setNewVarValue(e.target.value)}
            placeholder="Giá trị"
            className="w-full rounded-md border border-line bg-ground px-2 py-1 font-mono text-[11px] outline-none"
          />
          <div className="flex items-center justify-between">
            <label className="inline-flex items-center gap-1 text-[10px] text-ink-muted">
              <input
                type="checkbox"
                checked={newVarNumeric}
                onChange={(e) => setNewVarNumeric(e.target.checked)}
                className="rounded border-line text-accent-text"
              />
              Số (+1 được)
            </label>
            <button type="submit" className="rounded-md bg-accent px-2 py-0.5 text-[10px] font-semibold text-white">
              Thêm
            </button>
          </div>
        </form>
      )}

      {activeProfile && visiblePathEnvEntries.length > 0 && (
        <div className="space-y-1">
          <p className="px-0.5 text-[9px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
            Đường dẫn ({activeProfile.name}) ({visiblePathEnvEntries.length})
          </p>
          {visiblePathEnvEntries.map((entry) => {
            const isRoot = entry.scope === 'workspace-root'
            const hasOverride = !isRoot && Boolean(entry.overrideValue)
            return (
              <div
                key={entry.key}
                className="flex items-center gap-1 rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-2 py-1.5 dark:bg-emerald-500/10"
                title={`cwd: ${entry.resolvedPath || '(chưa đặt)'}`}
              >
                <span className="shrink-0 rounded bg-emerald-500/20 px-1 py-0.5 text-[8px] font-bold uppercase text-emerald-800 dark:text-emerald-200">
                  {isRoot ? 'ROOT' : 'PATH'}
                </span>
                <code
                  className="min-w-0 max-w-[110px] shrink-0 truncate font-mono text-[10px] font-semibold text-ink"
                  title={entry.key}
                >
                  {entry.key}
                </code>
                <input
                  type="text"
                  value={isRoot ? activeProfile.workspaceRoot : entry.overrideValue}
                  onChange={(e) => {
                    if (isRoot) onChangeWorkspaceRoot?.(e.target.value)
                    else if (entry.projectId) onSavePathOverride?.(entry.projectId, e.target.value)
                  }}
                  placeholder={isRoot ? 'C:\\Work\\...' : entry.defaultRelativePath || '(root)'}
                  className="min-w-0 flex-1 rounded border border-line bg-ground px-1.5 py-0.5 font-mono text-[10px] text-ink outline-none focus:border-accent"
                />
                {hasOverride && entry.projectId && (
                  <button
                    type="button"
                    onClick={() => onSavePathOverride?.(entry.projectId!, '')}
                    className="shrink-0 rounded p-0.5 text-ink-muted hover:text-status-err"
                    title="Xoá override"
                  >
                    <X size={10} />
                  </button>
                )}
              </div>
            )
          })}
        </div>
      )}

      {groupedVariables.groups.length === 0 ? (
        <p className="py-4 text-center text-[11px] text-ink-muted">Không có biến phù hợp.</p>
      ) : (
        groupedVariables.groups.map((grp) => (
          <div key={grp.id} className="space-y-1">
            <p className="px-0.5 text-[9px] font-bold uppercase tracking-wider text-ink-muted">
              {grp.label} ({grp.items.length})
            </p>
            {grp.items.map((v) => {
              const envMeta = v.envId ? envMap.get(v.envId) : undefined
              return (
                <div
                  key={v.key}
                  className="flex items-center gap-1 rounded-lg border border-line bg-ground px-2 py-1.5"
                >
                  {envMeta && (
                    <span className={cn('shrink-0 rounded px-1 py-0.5 text-[8px] font-bold uppercase', ENV_COLOR_STYLES[envMeta.color].badge)}>
                      {envMeta.label}
                    </span>
                  )}
                  <input
                    type="text"
                    readOnly={!canEdit}
                    defaultValue={v.key}
                    onBlur={(e) => {
                      if (e.target.value !== v.key) handleRenameVarInDraft(v.key, e.target.value)
                    }}
                    title={v.key}
                    className="min-w-0 flex-1 bg-transparent font-mono text-[10px] font-semibold text-ink outline-none focus:text-accent-text"
                  />
                  {v.prefix && (
                    <span className="shrink-0 font-mono text-[10px] text-ink-muted">{v.prefix}</span>
                  )}
                  <input
                    type="text"
                    readOnly={!canEdit}
                    value={v.value}
                    onChange={(e) =>
                      mutateSchema((prev) => ({
                        ...prev,
                        variables: prev.variables.map((item) =>
                          item.key === v.key
                            ? { ...item, value: e.target.value, isNumeric: /^-?\d+$/.test(e.target.value.trim()) }
                            : item,
                        ),
                      }))
                    }
                    className={cn(
                      'rounded border border-line bg-rail px-1.5 py-0.5 font-mono text-[11px] font-semibold outline-none focus:border-accent',
                      v.isNumeric ? 'w-12 text-center' : 'w-20',
                    )}
                  />
                  {canEdit && v.isNumeric && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const next = incrementNumericString(v.value, -1)
                          if (next !== null) {
                            mutateSchema((prev) => ({
                              ...prev,
                              variables: prev.variables.map((item) => (item.key === v.key ? { ...item, value: next } : item)),
                            }))
                          }
                        }}
                        className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded border border-line bg-rail text-ink-muted hover:text-accent-text"
                        title="Giảm 1"
                      >
                        <Minus size={9} />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const next = incrementNumericString(v.value, 1)
                          if (next !== null) {
                            mutateSchema((prev) => ({
                              ...prev,
                              variables: prev.variables.map((item) => (item.key === v.key ? { ...item, value: next } : item)),
                            }))
                          }
                        }}
                        className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded border border-accent/30 bg-accent/10 text-accent-text hover:bg-accent-hover hover:text-white"
                        title="Tăng 1"
                      >
                        <Plus size={9} />
                      </button>
                    </>
                  )}
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() =>
                        mutateSchema((prev) => ({
                          ...prev,
                          variables: prev.variables.filter((item) => item.key !== v.key),
                        }))
                      }
                      className="shrink-0 rounded p-0.5 text-ink-muted hover:text-status-err"
                      title="Xoá biến"
                    >
                      <Trash2 size={10} />
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        ))
      )}
    </div>
  )
}
