import {
  ArrowDown,
  ArrowUp, Eye,
  EyeOff, Layers, Plus, X
} from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '@/shared/components/CustomSelect'
import { cn } from '@/shared/utils/cn'
import {
  isVisibleOnHome, resolveSchemaTabs, type BuildConfigType,
  type BuildTemplateSchema,
  type EnvBadgeColor, type TemplateTabConfig
} from '../buildTemplateSchema'
import {
  CONFIG_TYPE_META,
  CONFIG_TYPE_OPTIONS,
  ENV_COLOR_OPTIONS,
  ENV_COLOR_STYLES
} from '../buildEnvColors'


interface Props {
  newTabLabel: string
  draft: BuildTemplateSchema
  newTabConfigType: BuildConfigType
  newTabColor: EnvBadgeColor
  mutateSchema: (updater: (prev: BuildTemplateSchema) => BuildTemplateSchema) => void
  setNewTabLabel: React.Dispatch<React.SetStateAction<string>>
  setAddingTab: React.Dispatch<React.SetStateAction<boolean>>
  schemaTabs: TemplateTabConfig[]
  canEdit: boolean
  addingTab: boolean
  setNewTabConfigType: React.Dispatch<React.SetStateAction<BuildConfigType>>
  setNewTabColor: React.Dispatch<React.SetStateAction<EnvBadgeColor>>
}

export function TemplateTabs({
  newTabLabel, draft, newTabConfigType, newTabColor, mutateSchema, setNewTabLabel,
  setAddingTab, schemaTabs, canEdit, addingTab, setNewTabConfigType, setNewTabColor,
}: Props) {


  function handleAddTab(e: React.FormEvent) {
    e.preventDefault()
    const label = newTabLabel.trim()
    if (!label) {
      toast.error('Nhập tên Tab (vd: Frontend, Backend, K8s Ops)')
      return
    }
    const baseId = label
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'tab'
    const currentTabs = resolveSchemaTabs(draft)
    let id = baseId
    let counter = 2
    while (currentTabs.some((t) => t.id === id)) {
      id = `${baseId}-${counter}`
      counter += 1
    }
    const nextTab: TemplateTabConfig = {
      id,
      label,
      configType: newTabConfigType,
      color: newTabColor,
    }
    mutateSchema((prev) => ({
      ...prev,
      schemaVersion: 2,
      tabs: [...resolveSchemaTabs(prev), nextTab],
    }))
    setNewTabLabel('')
    setAddingTab(false)
    toast.success(`Đã thêm Tab "${label}"`)
  }

  function handleRemoveTab(tabId: string) {
    const currentTabs = resolveSchemaTabs(draft)
    if (currentTabs.length <= 1) {
      toast.error('Cần giữ lại ít nhất 1 Tab.')
      return
    }
    const remaining = currentTabs.filter((t) => t.id !== tabId)
    const fallback = remaining[0]
    mutateSchema((prev) => ({
      ...prev,
      schemaVersion: 2,
      tabs: remaining,
      projects: prev.projects.map((p) =>
        p.tabId === tabId ? { ...p, tabId: fallback.id } : p,
      ),
    }))
  }

  function moveTab(tabId: string, delta: -1 | 1) {
    mutateSchema((prev) => {
      const currentTabs = resolveSchemaTabs(prev)
      const idx = currentTabs.findIndex((t) => t.id === tabId)
      const targetIdx = idx + delta
      if (idx < 0 || targetIdx < 0 || targetIdx >= currentTabs.length) return prev
      const next = [...currentTabs]
      const [item] = next.splice(idx, 1)
      next.splice(targetIdx, 0, item)
      return { ...prev, schemaVersion: 2, tabs: next }
    })
  }
  return (
    <div className="space-y-2 rounded-xl border border-line bg-rail p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-ink">
          <Layers size={13} className="text-accent-text" />
          Tab hiển thị ({schemaTabs.length})
        </h3>
        {canEdit && (
          <button
            type="button"
            onClick={() => setAddingTab((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md border border-accent/30 bg-accent/10 px-2 py-0.5 text-[10px] font-semibold text-accent-text hover:bg-accent-hover hover:text-white"
          >
            <Plus size={10} /> Tab
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {schemaTabs.map((tab, tIdx) => {
          const shown = isVisibleOnHome(tab)
          return (
            <span
              key={tab.id}
              className={cn(
                'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold transition',
                ENV_COLOR_STYLES[tab.color].pill,
                !shown && 'opacity-55',
              )}
            >
              <span className={cn('h-1.5 w-1.5 rounded-full', ENV_COLOR_STYLES[tab.color].dot)} />
              <span>{tab.label}</span>
              <span className={cn('rounded px-1 py-0 text-[8px] font-bold uppercase', CONFIG_TYPE_META[tab.configType].badge)}>
                {CONFIG_TYPE_META[tab.configType].shortLabel}
              </span>
              {canEdit && schemaTabs.length > 1 && (
                <span className="inline-flex items-center">
                  <button
                    type="button"
                    disabled={tIdx === 0}
                    onClick={() => moveTab(tab.id, -1)}
                    className="rounded p-0.5 text-ink-muted hover:text-accent-text disabled:opacity-25"
                    title="Di chuyển Tab lên trước"
                  >
                    <ArrowUp size={10} />
                  </button>
                  <button
                    type="button"
                    disabled={tIdx === schemaTabs.length - 1}
                    onClick={() => moveTab(tab.id, 1)}
                    className="rounded p-0.5 text-ink-muted hover:text-accent-text disabled:opacity-25"
                    title="Di chuyển Tab ra sau"
                  >
                    <ArrowDown size={10} />
                  </button>
                </span>
              )}
              {canEdit && (
                <button
                  type="button"
                  onClick={() =>
                    mutateSchema((prev) => ({
                      ...prev,
                      schemaVersion: 2,
                      tabs: resolveSchemaTabs(prev).map((t) =>
                        t.id === tab.id ? { ...t, showOnHome: !shown } : t,
                      ),
                    }))
                  }
                  className={cn(
                    'rounded-full p-0.5 transition',
                    shown ? 'text-emerald-600 hover:bg-emerald-500/15 dark:text-emerald-400' : 'text-ink-muted hover:text-accent-text',
                  )}
                  title={shown ? 'Đang hiện ở trang chủ (bấm để ẩn)' : 'Đang ẩn khỏi trang chủ (bấm để hiện)'}
                >
                  {shown ? <Eye size={10} /> : <EyeOff size={10} />}
                </button>
              )}
              {canEdit && schemaTabs.length > 1 && (
                <button
                  type="button"
                  onClick={() => handleRemoveTab(tab.id)}
                  className="rounded-full p-0.5 text-ink-muted hover:text-status-err"
                  title={`Xoá Tab ${tab.label}`}
                >
                  <X size={10} />
                </button>
              )}
            </span>
          )
        })}
      </div>

      {addingTab && (
        <form
          onSubmit={handleAddTab}
          className="flex flex-wrap items-center gap-1.5 rounded-lg border border-accent/30 bg-accent/5 p-2"
        >
          <input
            type="text"
            autoFocus
            value={newTabLabel}
            onChange={(e) => setNewTabLabel(e.target.value)}
            placeholder="Tên Tab (vd: Frontend, Scripts)"
            className="min-w-[130px] flex-1 rounded-lg border border-line bg-ground px-2 py-1 text-[11px] outline-none focus:border-accent"
          />
          <CustomSelect
            size="sm"
            ariaLabel="Loại cấu hình của Tab"
            value={newTabConfigType}
            onChange={(v) => setNewTabConfigType(v as BuildConfigType)}
            options={CONFIG_TYPE_OPTIONS}
            className="min-w-[180px]"
          />
          <CustomSelect
            size="sm"
            ariaLabel="Màu Tab"
            value={newTabColor}
            onChange={(v) => setNewTabColor(v as EnvBadgeColor)}
            options={ENV_COLOR_OPTIONS}
            className="min-w-[115px]"
          />
          <button type="submit" className="rounded-lg bg-accent px-2.5 py-1 text-[11px] font-semibold text-white">
            Thêm
          </button>
          <button type="button" onClick={() => setAddingTab(false)} className="rounded-lg border border-line bg-ground px-2 py-1 text-[11px] text-ink-muted">
            Huỷ
          </button>
        </form>
      )}
    </div>
  )
}
