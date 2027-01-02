import { PLACEMENT_TEMPLATES } from './authPlacements'
import { type Dispatch, type SetStateAction } from 'react'
import {
  Eye,
  EyeOff
} from 'lucide-react'
import CustomSelect from '@/shared/components/CustomSelect'
import {
  TabsContent
} from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import type {
  CloudApiTokenPreset
} from '@/tools/build/buildApiClient'
import type { TokenPresetDraft } from '@/tools/build/components/ApiTokenPresetBar'


interface Props {
  canModifySelected: boolean
  draft: TokenPresetDraft
  setDraft: Dispatch<SetStateAction<TokenPresetDraft>>
  handleApplyPlacement: (tpl: "iam-basic" | "form" | "json" | "headers") => void
  showSecret: boolean
  selectedPreset: CloudApiTokenPreset | null
  setShowSecret: Dispatch<SetStateAction<boolean>>
}

export function AuthPlacement({
  canModifySelected,
  draft,
  setDraft,
  handleApplyPlacement,
  showSecret,
  selectedPreset,
  setShowSecret,
}: Props) {
  return (
    <TabsContent
      value="credentials"
      className="mt-0 min-h-0 flex-1 space-y-3 overflow-y-auto p-3.5"
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
        <label className="flex flex-col gap-1 sm:col-span-8">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            Tên cấu hình Authen
          </span>
          <input
            type="text"
            disabled={!canModifySelected}
            value={draft.name}
            onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
            placeholder="VD: [SIT] QLKSGTC → QLDTXDCB Đầu tư XDCB"
            className="min-h-[36px] rounded-lg border border-line bg-ground px-2.5 py-1.5 text-xs font-semibold outline-none focus:border-accent disabled:opacity-60"
          />
        </label>

        <div className="flex flex-col gap-1 sm:col-span-4">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            Phạm vi lưu
          </span>
          <CustomSelect
            size="sm"
            disabled={!canModifySelected}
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
      </div>

      <div className="space-y-1.5">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
          Mẫu truyền thông tin xác thực
        </span>
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          {(['iam-basic', 'form', 'json', 'headers'] as const).map((tplId) => {
            const tpl = PLACEMENT_TEMPLATES[tplId]
            const active = draft.config.placement === tplId
            return (
              <button
                key={tplId}
                type="button"
                disabled={!canModifySelected}
                onClick={() => handleApplyPlacement(tplId)}
                className={cn(
                  'flex flex-col items-start rounded-lg border px-2.5 py-2 text-left transition disabled:opacity-60',
                  active
                    ? 'border-accent/55 bg-accent/10 text-ink'
                    : 'border-line bg-ground text-ink-body hover:border-line hover:bg-rail',
                )}
              >
                <span className="text-[11px] font-semibold">{tpl.label}</span>
                <span className="line-clamp-1 text-[9.5px] text-ink-muted">{tpl.shortDesc}</span>
              </button>
            )
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
        <label className="flex flex-col gap-1 sm:col-span-4">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            App gửi (Client ID)
          </span>
          <input
            type="text"
            disabled={!canModifySelected}
            value={draft.senderApp}
            onChange={(e) => setDraft((prev) => ({ ...prev, senderApp: e.target.value }))}
            placeholder="VD: APP_012"
            className="min-h-[36px] rounded-lg border border-line bg-ground px-2.5 py-1.5 font-mono text-xs outline-none focus:border-accent disabled:opacity-60"
          />
        </label>

        <label className="flex flex-col gap-1 sm:col-span-4">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            App nhận (Audience)
          </span>
          <input
            type="text"
            disabled={!canModifySelected}
            value={draft.receiverApp}
            onChange={(e) => setDraft((prev) => ({ ...prev, receiverApp: e.target.value }))}
            placeholder="VD: GSGDCK, APP_011"
            className="min-h-[36px] rounded-lg border border-line bg-ground px-2.5 py-1.5 font-mono text-xs outline-none focus:border-accent disabled:opacity-60"
          />
        </label>

        <label className="flex flex-col gap-1 sm:col-span-4">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            Secret (AES-256-GCM)
          </span>
          <div className="flex items-center gap-1">
            <input
              type={showSecret ? 'text' : 'password'}
              disabled={!canModifySelected}
              value={draft.secret}
              onChange={(e) => setDraft((prev) => ({ ...prev, secret: e.target.value }))}
              placeholder={selectedPreset?.hasSecret ? '•••••• (đã lưu)' : 'Nhập client secret'}
              className="min-h-[36px] min-w-0 flex-1 rounded-lg border border-line bg-ground px-2.5 py-1.5 font-mono text-xs outline-none focus:border-accent disabled:opacity-60"
            />
            <button
              type="button"
              onClick={() => setShowSecret((v) => !v)}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line bg-ground text-ink-muted hover:text-ink"
              title={showSecret ? 'Ẩn Secret' : 'Hiện Secret'}
              aria-label={showSecret ? 'Ẩn Secret' : 'Hiện Secret'}
            >
              {showSecret ? <EyeOff size={13} /> : <Eye size={13} />}
            </button>
          </div>
        </label>
      </div>

      <div className="rounded-lg border border-line bg-ground px-3 py-2 text-[11px] text-ink-muted">
        Biến tự động trong Headers / Body:{' '}
        <code className="font-mono text-accent-text">{'{{APP_SEND}}'}</code>,{' '}
        <code className="font-mono text-accent-text">{'{{APP_RECV}}'}</code>,{' '}
        <code className="font-mono text-accent-text">{'{{APP_SECRET}}'}</code>,{' '}
        <code className="font-mono text-accent-text">{'{{BASIC_AUTH}}'}</code> (Base64 của{' '}
        <code className="font-mono">APP_SEND:APP_SECRET</code>).
      </div>
    </TabsContent>
  )
}
