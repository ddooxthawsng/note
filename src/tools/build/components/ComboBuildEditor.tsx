import {
  Plus,Trash2,X
} from 'lucide-react'
import CustomSelect from '@/shared/components/CustomSelect'
import {
  type BuildTemplateSchema,type TemplateComboBuild,
  type TemplateEnvironment,
  type TemplateProject
} from '../buildTemplateSchema'

interface Props {
  project: TemplateProject
  canEdit: boolean
  updateProject: (projectId: string, updater: (p: TemplateProject) => TemplateProject) => void
  envMap: Map<string, TemplateEnvironment>
  draft: BuildTemplateSchema
}

export function ComboBuildEditor({
  project,
  canEdit,
  updateProject,
  envMap,
  draft,
}: Props) {
  return (
    <div className="space-y-2.5">
      {project.combos.map((combo) => (
        <div key={combo.id} className="space-y-2 rounded-xl border border-line bg-rail p-3">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              readOnly={!canEdit}
              value={combo.label}
              onChange={(e) =>
                updateProject(project.id, (p) => ({
                  ...p,
                  combos: p.combos.map((c) => (c.id === combo.id ? { ...c, label: e.target.value } : c)),
                }))
              }
              className="min-w-[160px] flex-1 rounded-lg border border-line bg-ground px-2.5 py-1 text-xs font-semibold text-ink outline-none"
            />
            <CustomSelect
              size="sm"
              disabled={!canEdit}
              value={combo.mode}
              onChange={(mode) =>
                updateProject(project.id, (p) => ({
                  ...p,
                  combos: p.combos.map((c) =>
                    c.id === combo.id
                      ? { ...c, mode: mode as TemplateComboBuild['mode'] }
                      : c,
                  ),
                }))
              }
              options={[
                { value: 'sequential', label: 'Chạy tuần tự từng môi trường' },
                { value: 'custom-steps', label: 'Lệnh gộp / Multi-tag tùy chỉnh' },
              ]}
              className="min-w-[200px]"
            />
            {canEdit && (
              <button
                type="button"
                onClick={() =>
                  updateProject(project.id, (p) => ({
                    ...p,
                    combos: p.combos.filter((c) => c.id !== combo.id),
                  }))
                }
                className="rounded p-1 text-ink-muted hover:text-status-err"
              >
                <Trash2 size={13} />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="font-semibold text-ink-muted">Môi trường áp dụng:</span>
            {project.envs.map((pe) => {
              const checked = combo.envIds.includes(pe.envId)
              return (
                <label key={pe.envId} className="inline-flex cursor-pointer items-center gap-1">
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={checked}
                    onChange={() =>
                      updateProject(project.id, (p) => ({
                        ...p,
                        combos: p.combos.map((c) =>
                          c.id === combo.id
                            ? {
                                ...c,
                                envIds: checked
                                  ? c.envIds.filter((id) => id !== pe.envId)
                                  : [...c.envIds, pe.envId],
                              }
                            : c,
                        ),
                      }))
                    }
                    className="rounded border-line text-accent-text focus:ring-accent"
                  />
                  <span>{envMap.get(pe.envId)?.label || pe.envId}</span>
                </label>
              )
            })}
          </div>

          {combo.mode === 'custom-steps' && (
            <div className="space-y-1.5 pt-1">
              {combo.steps.map((step, sIdx) => (
                <div key={step.id} className="grid gap-1.5 rounded-lg border border-line bg-ground p-2 md:grid-cols-12">
                  <input
                    type="text"
                    readOnly={!canEdit}
                    value={step.label}
                    onChange={(e) =>
                      updateProject(project.id, (p) => ({
                        ...p,
                        combos: p.combos.map((c) =>
                          c.id === combo.id
                            ? {
                                ...c,
                                steps: c.steps.map((st, idx) =>
                                  idx === sIdx ? { ...st, label: e.target.value } : st,
                                ),
                              }
                            : c,
                        ),
                      }))
                    }
                    placeholder="Nhãn bước"
                    className="rounded-md border border-line bg-rail px-2 py-1 text-[11px] outline-none md:col-span-3"
                  />
                  <input
                    type="text"
                    readOnly={!canEdit}
                    value={step.command}
                    onChange={(e) =>
                      updateProject(project.id, (p) => ({
                        ...p,
                        combos: p.combos.map((c) =>
                          c.id === combo.id
                            ? {
                                ...c,
                                steps: c.steps.map((st, idx) =>
                                  idx === sIdx ? { ...st, command: e.target.value } : st,
                                ),
                              }
                            : c,
                        ),
                      }))
                    }
                    placeholder="Lệnh thực thi..."
                    className="rounded-md border border-line bg-rail px-2 py-1 font-mono text-[11px] outline-none md:col-span-6"
                  />
                  <div className="flex items-center gap-1 md:col-span-3">
                    <CustomSelect
                      size="sm"
                      disabled={!canEdit}
                      value={step.completesEnvId || ''}
                      onChange={(val) =>
                        updateProject(project.id, (p) => ({
                          ...p,
                          combos: p.combos.map((c) =>
                            c.id === combo.id
                              ? {
                                  ...c,
                                  steps: c.steps.map((st, idx) =>
                                    idx === sIdx
                                      ? { ...st, completesEnvId: val || undefined }
                                      : st,
                                  ),
                                }
                              : c,
                          ),
                        }))
                      }
                      options={[
                        { value: '', label: 'Không cập nhật ver' },
                        ...draft.environments.map((env) => ({
                          value: env.id,
                          label: `Hoàn tất: ${env.label}`,
                        })),
                      ]}
                      className="min-w-0 flex-1"
                    />
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() =>
                          updateProject(project.id, (p) => ({
                            ...p,
                            combos: p.combos.map((c) =>
                              c.id === combo.id
                                ? { ...c, steps: c.steps.filter((_, idx) => idx !== sIdx) }
                                : c,
                            ),
                          }))
                        }
                        className="rounded p-1 text-ink-muted hover:text-status-err"
                      >
                        <X size={12} />
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {canEdit && (
                <button
                  type="button"
                  onClick={() =>
                    updateProject(project.id, (p) => ({
                      ...p,
                      combos: p.combos.map((c) =>
                        c.id === combo.id
                          ? {
                              ...c,
                              steps: [
                                ...c.steps,
                                {
                                  id: `step-${Date.now()}`,
                                  label: `Bước ${c.steps.length + 1}`,
                                  command: '',
                                },
                              ],
                            }
                          : c,
                      ),
                    }))
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-accent/30 px-2 py-1 text-[11px] font-semibold text-accent-text hover:bg-accent/10"
                >
                  <Plus size={11} /> Thêm bước
                </button>
              )}
            </div>
          )}
        </div>
      ))}
      {canEdit && (
        <button
          type="button"
          onClick={() =>
            updateProject(project.id, (p) => ({
              ...p,
              combos: [
                ...p.combos,
                {
                  id: `${project.id}-combo-${Date.now()}`,
                  label: 'Build gộp',
                  envIds: p.envs.map((pe) => pe.envId),
                  mode: 'sequential',
                  steps: [],
                },
              ],
            }))
          }
          className="inline-flex items-center gap-1 rounded-lg border border-accent/30 bg-accent/10 px-2.5 py-1 text-[11px] font-semibold text-accent-text hover:bg-accent-hover hover:text-white"
        >
          <Plus size={11} /> Thêm nút Build gộp (Combo)
        </button>
      )}
    </div>
  )
}
