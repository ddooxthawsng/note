import {
  ChevronDown,
  ChevronUp,Eye,
  EyeOff,Plus,ShieldCheck,Trash2
} from 'lucide-react'
import CustomSelect from '@/shared/components/CustomSelect'
import { cn } from '@/shared/utils/cn'
import {
  isVisibleOnHome,type BuildTemplateSchema,type TemplateSetupItem
} from '../buildTemplateSchema'

interface Props {
  setSetupOpen: React.Dispatch<React.SetStateAction<boolean>>
  visibleSetupCount: number
  draft: BuildTemplateSchema
  setupOpen: boolean
  canEdit: boolean
  mutateSchema: (updater: (prev: BuildTemplateSchema) => BuildTemplateSchema) => void
}

export function BuildSetupEditor({
  setSetupOpen,
  visibleSetupCount,
  draft,
  setupOpen,
  canEdit,
  mutateSchema,
}: Props) {
  return (
    <div className="overflow-hidden rounded-xl border border-line">
      <button
        type="button"
        onClick={() => setSetupOpen((v) => !v)}
        className="flex w-full items-center justify-between px-3.5 py-2.5 text-left hover:bg-rail"
      >
        <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-ink-muted">
          <ShieldCheck size={14} className="text-amber-500" />
          3. Lệnh chuẩn bị 1 lần ({visibleSetupCount}/{draft.setupItems.length} hiện trang chủ)
        </span>
        {setupOpen ? <ChevronUp size={15} className="text-ink-muted" /> : <ChevronDown size={15} className="text-ink-muted" />}
      </button>
      {setupOpen && (
        <div className="space-y-3 border-t border-line p-3.5">
          {draft.setupItems.map((item, idx) => (
            <div key={item.id} className="space-y-2 rounded-xl border border-line bg-ground p-3">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  readOnly={!canEdit}
                  value={item.name}
                  onChange={(e) =>
                    mutateSchema((prev) => ({
                      ...prev,
                      setupItems: prev.setupItems.map((s, i) => (i === idx ? { ...s, name: e.target.value } : s)),
                    }))
                  }
                  className="min-w-[180px] flex-1 rounded-lg border border-line bg-rail px-2.5 py-1 text-xs font-semibold outline-none"
                />
                <CustomSelect
                  size="sm"
                  disabled={!canEdit}
                  value={item.cwdMode}
                  onChange={(val) =>
                    mutateSchema((prev) => ({
                      ...prev,
                      setupItems: prev.setupItems.map((s, i) =>
                        i === idx ? { ...s, cwdMode: val as TemplateSetupItem['cwdMode'] } : s,
                      ),
                    }))
                  }
                  options={[
                    { value: 'root', label: 'Chạy tại Workspace Root' },
                    { value: 'pick-fe', label: 'Chọn repo FE' },
                    { value: 'pick-project', label: 'Chọn bất kỳ project' },
                  ]}
                  className="min-w-[180px]"
                />
                <label className="inline-flex items-center gap-1 text-[11px] text-ink-muted">
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={item.maskSecrets}
                    onChange={(e) =>
                      mutateSchema((prev) => ({
                        ...prev,
                        setupItems: prev.setupItems.map((s, i) =>
                          i === idx ? { ...s, maskSecrets: e.target.checked } : s,
                        ),
                      }))
                    }
                    className="rounded border-line text-accent-text"
                  />
                  Che mật khẩu
                </label>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => {
                      const shown = isVisibleOnHome(item)
                      mutateSchema((prev) => ({
                        ...prev,
                        setupItems: prev.setupItems.map((s, i) =>
                          i === idx ? { ...s, showOnHome: !shown } : s,
                        ),
                      }))
                    }}
                    className={cn(
                      'rounded p-1 transition',
                      isVisibleOnHome(item)
                        ? 'text-emerald-600 hover:bg-emerald-500/15 dark:text-emerald-400'
                        : 'text-ink-muted hover:text-accent-text',
                    )}
                    title={isVisibleOnHome(item) ? 'Đang hiện ở trang chủ (bấm để ẩn)' : 'Đang ẩn khỏi trang chủ (bấm để hiện)'}
                  >
                    {isVisibleOnHome(item) ? <Eye size={13} /> : <EyeOff size={13} />}
                  </button>
                )}
                {canEdit && (
                  <button
                    type="button"
                    onClick={() =>
                      mutateSchema((prev) => ({
                        ...prev,
                        setupItems: prev.setupItems.filter((_, i) => i !== idx),
                      }))
                    }
                    className="rounded p-1 text-ink-muted hover:text-status-err"
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
              <textarea
                rows={2}
                readOnly={!canEdit}
                value={item.commands.join('\n')}
                onChange={(e) =>
                  mutateSchema((prev) => ({
                    ...prev,
                    setupItems: prev.setupItems.map((s, i) =>
                      i === idx ? { ...s, commands: e.target.value.split('\n') } : s,
                    ),
                  }))
                }
                className="w-full rounded-lg border border-line bg-rail p-2 font-mono text-[11px] outline-none"
              />
            </div>
          ))}
          {canEdit && (
            <button
              type="button"
              onClick={() =>
                mutateSchema((prev) => ({
                  ...prev,
                  setupItems: [
                    ...prev.setupItems,
                    {
                      id: `setup-${Date.now()}`,
                      name: 'Lệnh chuẩn bị mới',
                      cwdMode: 'root',
                      commands: [''],
                      maskSecrets: false,
                    },
                  ],
                }))
              }
              className="inline-flex items-center gap-1 rounded-lg border border-accent/30 bg-accent/10 px-2.5 py-1 text-[11px] font-semibold text-accent-text hover:bg-accent-hover hover:text-white"
            >
              <Plus size={11} /> Thêm lệnh chuẩn bị
            </button>
          )}
        </div>
      )}
    </div>
  )
}
