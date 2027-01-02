import {
  Layers, Plus, X
} from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '@/shared/components/CustomSelect'
import { cn } from '@/shared/utils/cn'
import {
  ENV_BADGE_COLORS, type BuildTemplateSchema,
  type EnvBadgeColor, type TemplateEnvironment
} from '../buildTemplateSchema'
import {
  ENV_COLOR_OPTIONS,
  ENV_COLOR_STYLES
} from '../buildEnvColors'


interface Props {
  newEnvId: string
  draft: BuildTemplateSchema
  newEnvLabel: string
  newEnvColor: EnvBadgeColor
  mutateSchema: (updater: (prev: BuildTemplateSchema) => BuildTemplateSchema) => void
  setNewEnvId: React.Dispatch<React.SetStateAction<string>>
  setNewEnvLabel: React.Dispatch<React.SetStateAction<string>>
  setAddingEnv: React.Dispatch<React.SetStateAction<boolean>>
  canEdit: boolean
  addingEnv: boolean
  setNewEnvColor: React.Dispatch<React.SetStateAction<EnvBadgeColor>>
}

export function TemplateEnvironments({
  newEnvId, draft, newEnvLabel, newEnvColor, mutateSchema, setNewEnvId, setNewEnvLabel,
  setAddingEnv, canEdit, addingEnv, setNewEnvColor,
}: Props) {


  function handleAddEnvironment(e: React.FormEvent) {
    e.preventDefault()
    const id = newEnvId.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '')
    if (!id) {
      toast.error('Nhập mã môi trường (vd: dev, staging, prod)')
      return
    }
    if (draft.environments.some((env) => env.id === id)) {
      toast.error(`Môi trường "${id}" đã tồn tại.`)
      return
    }
    const env: TemplateEnvironment = {
      id,
      label: newEnvLabel.trim() || id.toUpperCase(),
      color: ENV_BADGE_COLORS.includes(newEnvColor) ? newEnvColor : 'sky',
    }
    mutateSchema((prev) => ({ ...prev, environments: [...prev.environments, env] }))
    setNewEnvId('')
    setNewEnvLabel('')
    setAddingEnv(false)
    toast.success(`Đã thêm môi trường ${env.label}`)
  }

  function handleRemoveEnvironment(envId: string) {
    mutateSchema((prev) => ({
      ...prev,
      environments: prev.environments.filter((e) => e.id !== envId),
      projects: prev.projects.map((p) => ({
        ...p,
        envs: p.envs.filter((pe) => pe.envId !== envId),
        combos: p.combos.map((c) => ({
          ...c,
          envIds: c.envIds.filter((id) => id !== envId),
        })),
      })),
    }))
  }
  return (
    <div className="space-y-2 rounded-xl border border-line bg-rail p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-ink">
          <Layers size={13} className="text-accent-text" />
          Môi trường ({draft.environments.length})
        </h3>
        {canEdit && (
          <button
            type="button"
            onClick={() => setAddingEnv((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md border border-accent/30 bg-accent/10 px-2 py-0.5 text-[10px] font-semibold text-accent-text hover:bg-accent-hover hover:text-white"
          >
            <Plus size={10} /> Môi trường
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {draft.environments.map((env) => (
          <span
            key={env.id}
            className={cn(
              'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold',
              ENV_COLOR_STYLES[env.color].pill,
            )}
          >
            <span className={cn('h-1.5 w-1.5 rounded-full', ENV_COLOR_STYLES[env.color].dot)} />
            <span>{env.label}</span>
            <code className="font-mono text-[9px] text-ink-muted">({env.id})</code>
            {canEdit && draft.environments.length > 1 && (
              <button
                type="button"
                onClick={() => handleRemoveEnvironment(env.id)}
                className="rounded-full p-0.5 text-ink-muted hover:text-status-err"
                title={`Xoá môi trường ${env.label}`}
              >
                <X size={10} />
              </button>
            )}
          </span>
        ))}
      </div>

      {addingEnv && (
        <form
          onSubmit={handleAddEnvironment}
          className="flex flex-wrap items-center gap-1.5 rounded-lg border border-accent/30 bg-accent/5 p-2"
        >
          <input
            type="text"
            autoFocus
            value={newEnvId}
            onChange={(e) => setNewEnvId(e.target.value)}
            placeholder="ID (vd: prod)"
            className="w-24 rounded-lg border border-line bg-ground px-2 py-1 font-mono text-[11px] outline-none focus:border-accent"
          />
          <input
            type="text"
            value={newEnvLabel}
            onChange={(e) => setNewEnvLabel(e.target.value)}
            placeholder="Nhãn (vd: PROD)"
            className="w-28 rounded-lg border border-line bg-ground px-2 py-1 text-[11px] outline-none focus:border-accent"
          />
          <CustomSelect
            size="sm"
            value={newEnvColor}
            onChange={(v) => setNewEnvColor(v as EnvBadgeColor)}
            options={ENV_COLOR_OPTIONS}
            className="min-w-[115px]"
          />
          <button type="submit" className="rounded-lg bg-accent px-2.5 py-1 text-[11px] font-semibold text-white">
            Thêm
          </button>
          <button type="button" onClick={() => setAddingEnv(false)} className="rounded-lg border border-line bg-ground px-2 py-1 text-[11px] text-ink-muted">
            Huỷ
          </button>
        </form>
      )}
    </div>
  )
}
