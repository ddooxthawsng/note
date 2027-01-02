import type { TokenPresetDraft } from './ApiTokenPresetBar'
import {
  Trash2
} from 'lucide-react'
import CustomSelect from '@/shared/components/CustomSelect'
import { cn } from '@/shared/utils/cn'

interface Props {
  canModifySelected: boolean
  draft: TokenPresetDraft
  setDraft: React.Dispatch<React.SetStateAction<TokenPresetDraft>>
  isPodMode: boolean
  handleApplyPlacementTemplate: (tpl: "iam-basic" | "json" | "headers" | "form") => void
}

export function TokenPlacementEditor({
  canModifySelected,
  draft,
  setDraft,
  isPodMode,
  handleApplyPlacementTemplate,
}: Props) {
  return (
    <div className="space-y-2.5 rounded-xl border border-line bg-panel p-3">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
        <label className="flex flex-col gap-1 sm:col-span-6">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            Tên cấu hình Preset
          </span>
          <input
            type="text"
            disabled={!canModifySelected}
            value={draft.name}
            onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
            placeholder="VD: KHSK → KSG (SIT)"
            className="min-h-[34px] rounded-lg border border-line bg-ground px-2.5 py-1 text-xs outline-none focus:border-accent"
          />
        </label>

        <div className="flex flex-col gap-1 sm:col-span-3">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            Phạm vi
          </span>
          <CustomSelect
            size="sm"
            value={draft.scope}
            onChange={(v) =>
              setDraft((prev) => ({ ...prev, scope: v === 'shared' ? 'shared' : 'personal' }))
            }
            options={[
              { value: 'personal', label: 'Cá nhân' },
              { value: 'shared', label: 'Dùng chung team' },
            ]}
            className="w-full"
          />
        </div>

        <div className="flex flex-col gap-1 sm:col-span-3">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            Nơi gọi lấy Token
          </span>
          <CustomSelect
            size="sm"
            value={draft.config.executeTarget || 'same'}
            onChange={(v) =>
              setDraft((prev) => ({
                ...prev,
                config: { ...prev.config, executeTarget: v === 'pc' ? 'pc' : 'same' },
              }))
            }
            options={[
              { value: 'same', label: isPodMode ? 'Cùng Pod đích' : 'Cùng PC Agent' },
              { value: 'pc', label: 'Luôn từ PC Agent' },
            ]}
            className="w-full"
          />
        </div>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="w-full shrink-0 sm:w-24">
          <CustomSelect
            size="sm"
            value={draft.config.method}
            onChange={(v) =>
              setDraft((prev) => ({
                ...prev,
                config: { ...prev.config, method: v === 'GET' ? 'GET' : 'POST' },
              }))
            }
            options={[
              { value: 'POST', label: 'POST' },
              { value: 'GET', label: 'GET' },
            ]}
            className="w-full"
          />
        </div>
        <input
          type="text"
          disabled={!canModifySelected}
          value={draft.config.url}
          onChange={(e) =>
            setDraft((prev) => ({
              ...prev,
              config: { ...prev.config, url: e.target.value },
            }))
          }
          placeholder="http://auth-service:8080/api/token hoặc {{AUTH_URL}}/token"
          className="min-h-[34px] min-w-0 flex-1 rounded-lg border border-line bg-ground px-2.5 py-1 font-mono text-xs outline-none focus:border-accent"
        />
      </div>

      {/* 1-click placement templates */}
      <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
        <span className="font-semibold uppercase tracking-wider text-ink-muted">
          Mẫu truyền thông tin:
        </span>
        {(
          [
            { id: 'iam-basic', label: 'IAM Viettel (Basic)' },
            { id: 'json', label: 'JSON Body' },
            { id: 'headers', label: 'Headers' },
            { id: 'form', label: 'OAuth2 Form' },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            disabled={!canModifySelected}
            onClick={() => handleApplyPlacementTemplate(t.id)}
            className={cn(
              'rounded-md border px-2 py-0.5 font-semibold transition',
              draft.config.placement === t.id
                ? 'border-accent bg-accent text-white'
                : 'border-line bg-ground text-ink-muted hover:text-ink',
            )}
          >
            {t.label}
          </button>
        ))}
        <span className="text-ink-muted">
          Biến sẵn có:{' '}
          <code className="font-mono text-accent-text">{'{{APP_SEND}}'}</code>,{' '}
          <code className="font-mono text-accent-text">{'{{APP_RECV}}'}</code>,{' '}
          <code className="font-mono text-accent-text">{'{{APP_SECRET}}'}</code>,{' '}
          <code className="font-mono text-accent-text">{'{{BASIC_AUTH}}'}</code>
        </span>
      </div>

      {/* Headers list */}
      <div className="space-y-1">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            Headers gọi lấy Token
          </span>
          {canModifySelected && (
            <button
              type="button"
              onClick={() =>
                setDraft((prev) => ({
                  ...prev,
                  config: {
                    ...prev.config,
                    headers: [...(prev.config.headers || []), { key: '', value: '' }],
                  },
                }))
              }
              className="text-[10px] font-semibold text-accent-text hover:underline"
            >
              + Thêm header
            </button>
          )}
        </div>
        {(draft.config.headers || []).map((h, idx) => (
          <div key={idx} className="grid grid-cols-1 gap-1.5 sm:grid-cols-12">
            <input
              type="text"
              disabled={!canModifySelected}
              value={h.key}
              onChange={(e) => {
                const next = [...(draft.config.headers || [])]
                next[idx] = { ...next[idx], key: e.target.value }
                setDraft((prev) => ({ ...prev, config: { ...prev.config, headers: next } }))
              }}
              placeholder="Header Key"
              className="rounded-lg border border-line bg-ground px-2 py-1 font-mono text-[11px] outline-none focus:border-accent sm:col-span-4"
            />
            <div className="flex items-center gap-1 sm:col-span-8">
              <input
                type="text"
                disabled={!canModifySelected}
                value={h.value}
                onChange={(e) => {
                  const next = [...(draft.config.headers || [])]
                  next[idx] = { ...next[idx], value: e.target.value }
                  setDraft((prev) => ({ ...prev, config: { ...prev.config, headers: next } }))
                }}
                placeholder="Header Value (vd: {{APP_SECRET}})"
                className="min-w-0 flex-1 rounded-lg border border-line bg-ground px-2 py-1 font-mono text-[11px] outline-none focus:border-accent"
              />
              {canModifySelected && (
                <button
                  type="button"
                  onClick={() => {
                    const next = (draft.config.headers || []).filter((_, i) => i !== idx)
                    setDraft((prev) => ({ ...prev, config: { ...prev.config, headers: next } }))
                  }}
                  className="rounded p-1 text-ink-muted hover:text-status-err"
                >
                  <Trash2 size={12} />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {draft.config.method !== 'GET' && (
        <label className="flex flex-col gap-1">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            Body template gọi lấy Token
          </span>
          <textarea
            rows={2}
            disabled={!canModifySelected}
            value={draft.config.bodyTemplate || ''}
            onChange={(e) =>
              setDraft((prev) => ({
                ...prev,
                config: { ...prev.config, bodyTemplate: e.target.value, placement: 'custom' },
              }))
            }
            placeholder='{"senderApp":"{{APP_SEND}}","receiverApp":"{{APP_RECV}}","secret":"{{APP_SECRET}}"}'
            className="rounded-lg border border-line bg-[#0d1117] p-2 font-mono text-[11px] text-gray-100 outline-none focus:border-accent"
          />
        </label>
      )}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
        <label className="flex flex-col gap-1 sm:col-span-5">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            JSON Path lấy token (để trống = tự dò)
          </span>
          <input
            type="text"
            disabled={!canModifySelected}
            value={draft.config.tokenJsonPath || ''}
            onChange={(e) =>
              setDraft((prev) => ({
                ...prev,
                config: { ...prev.config, tokenJsonPath: e.target.value },
              }))
            }
            placeholder="data.accessToken / access_token / token"
            className="rounded-lg border border-line bg-ground px-2.5 py-1 font-mono text-[11px] outline-none focus:border-accent"
          />
        </label>
        <label className="flex flex-col gap-1 sm:col-span-4">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            Header gắn vào API chính
          </span>
          <input
            type="text"
            disabled={!canModifySelected}
            value={draft.config.injectHeaderName || 'Authorization'}
            onChange={(e) =>
              setDraft((prev) => ({
                ...prev,
                config: { ...prev.config, injectHeaderName: e.target.value },
              }))
            }
            placeholder="Authorization"
            className="rounded-lg border border-line bg-ground px-2.5 py-1 font-mono text-[11px] outline-none focus:border-accent"
          />
        </label>
        <label className="flex flex-col gap-1 sm:col-span-3">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            Prefix
          </span>
          <input
            type="text"
            disabled={!canModifySelected}
            value={draft.config.injectPrefix ?? 'Bearer '}
            onChange={(e) =>
              setDraft((prev) => ({
                ...prev,
                config: { ...prev.config, injectPrefix: e.target.value },
              }))
            }
            placeholder="Bearer "
            className="rounded-lg border border-line bg-ground px-2.5 py-1 font-mono text-[11px] outline-none focus:border-accent"
          />
        </label>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-ink-muted">
        <label className="inline-flex cursor-pointer items-center gap-1.5">
          <input
            type="checkbox"
            disabled={!canModifySelected}
            checked={Boolean(draft.config.insecure)}
            onChange={(e) =>
              setDraft((prev) => ({
                ...prev,
                config: { ...prev.config, insecure: e.target.checked },
              }))
            }
          />
          <span>
            <code className="font-mono">-k</code> Bỏ qua lỗi SSL nội bộ khi lấy token
          </span>
        </label>
        <span>
          Cũng hỗ trợ chèn trực tiếp biến <code className="font-mono text-accent-text">{'{{AUTO_TOKEN}}'}</code> vào Body / Query của API chính.
        </span>
      </div>
    </div>
  )
}
