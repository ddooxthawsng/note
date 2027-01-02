import type { TokenPresetDraft } from './ApiTokenPresetBar'
import { TokenPlacementEditor } from './TokenPlacementEditor'
import {
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff, Loader2, Save,
  Settings2,
  Trash2,
  Zap
} from 'lucide-react'
import CustomSelect from '@/shared/components/CustomSelect'
import {
  type CloudApiTokenPreset
} from '../buildApiClient'


interface Props {
  creating: boolean
  draft: TokenPresetDraft
  setDraft: React.Dispatch<React.SetStateAction<TokenPresetDraft>>
  canModifySelected: boolean
  showSecret: boolean
  selectedPreset: CloudApiTokenPreset | null
  setShowSecret: React.Dispatch<React.SetStateAction<boolean>>
  setShowEndpointCfg: React.Dispatch<React.SetStateAction<boolean>>
  showEndpointCfg: boolean
  testingToken: boolean
  onTestGetToken: (draft: TokenPresetDraft) => void
  saving: boolean
  handleSavePreset: () => Promise<void>
  handleDeletePreset: () => Promise<void>
  setCreating: React.Dispatch<React.SetStateAction<boolean>>
  isPodMode: boolean
  handleApplyPlacementTemplate: (tpl: "iam-basic" | "json" | "headers" | "form") => void
}

export function TokenPresetFields({
  creating,
  draft,
  setDraft,
  canModifySelected,
  showSecret,
  selectedPreset,
  setShowSecret,
  setShowEndpointCfg,
  showEndpointCfg,
  testingToken,
  onTestGetToken,
  saving,
  handleSavePreset,
  handleDeletePreset,
  setCreating,
  isPodMode,
  handleApplyPlacementTemplate,
}: Props) {
  return (
    <div className="space-y-2.5 border-t border-amber-500/20 pt-2.5">
      {creating && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
          <label className="flex flex-col gap-1 sm:col-span-8">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              Tên cấu hình Preset
            </span>
            <input
              type="text"
              value={draft.name}
              onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
              placeholder="VD: [SIT] QLKSGTC → QLDTXDCB (để trống sẽ tự đặt theo App gửi → App nhận)"
              className="min-h-[34px] rounded-lg border border-line bg-panel px-2.5 py-1 text-xs outline-none focus:border-accent"
            />
          </label>
          <div className="flex flex-col gap-1 sm:col-span-4">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              Phạm vi lưu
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
        </div>
      )}

      {/* Top 3 core fields for end-users */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
        <label className="flex flex-col gap-1 sm:col-span-4">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            App gửi (Sender)
          </span>
          <input
            type="text"
            disabled={!canModifySelected}
            value={draft.senderApp}
            onChange={(e) => setDraft((prev) => ({ ...prev, senderApp: e.target.value }))}
            placeholder="VD: gsgdck, GDTCK, app_012, app_019"
            className="min-h-[36px] rounded-lg border border-line bg-panel px-2.5 py-1 font-mono text-xs outline-none focus:border-accent disabled:opacity-60 sm:min-h-0"
          />
        </label>

        <label className="flex flex-col gap-1 sm:col-span-4">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            App nhận (Receiver)
          </span>
          <input
            type="text"
            disabled={!canModifySelected}
            value={draft.receiverApp}
            onChange={(e) => setDraft((prev) => ({ ...prev, receiverApp: e.target.value }))}
            placeholder="VD: APP_011, APP_025, GSGDCK, IAM"
            className="min-h-[36px] rounded-lg border border-line bg-panel px-2.5 py-1 font-mono text-xs outline-none focus:border-accent disabled:opacity-60 sm:min-h-0"
          />
        </label>

        <label className="flex flex-col gap-1 sm:col-span-4">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            Secret (mã hóa D1)
          </span>
          <div className="flex items-center gap-1">
            <input
              type={showSecret ? 'text' : 'password'}
              disabled={!canModifySelected}
              value={draft.secret}
              onChange={(e) => setDraft((prev) => ({ ...prev, secret: e.target.value }))}
              placeholder={selectedPreset?.hasSecret ? '•••••• (giữ nguyên hoặc nhập mới)' : 'Nhập secret app'}
              className="min-h-[36px] min-w-0 flex-1 rounded-lg border border-line bg-panel px-2.5 py-1 font-mono text-xs outline-none focus:border-accent disabled:opacity-60 sm:min-h-0"
            />
            <button
              type="button"
              onClick={() => setShowSecret((v) => !v)}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-panel text-ink-muted hover:text-ink"
              title={showSecret ? 'Ẩn secret' : 'Hiện secret'}
            >
              {showSecret ? <EyeOff size={13} /> : <Eye size={13} />}
            </button>
          </div>
        </label>
      </div>

      {/* Toggle Endpoint Config */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setShowEndpointCfg((v) => !v)}
          className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 hover:underline dark:text-amber-200"
        >
          {showEndpointCfg ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          <Settings2 size={12} />
          <span>Cấu hình Endpoint lấy Token &amp; Cách gắn Header</span>
        </button>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={testingToken || !draft.config.url.trim()}
            onClick={() => onTestGetToken(draft)}
            className="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 text-[11px] font-semibold text-sky-700 hover:bg-sky-600 hover:text-white disabled:opacity-45 dark:text-sky-300"
          >
            {testingToken ? <Loader2 size={12} className="animate-spin" /> : <Zap size={12} />}
            <span>Test lấy Token</span>
          </button>

          {canModifySelected && (
            <>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSavePreset()}
                className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-700 disabled:opacity-45"
              >
                {saving ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />}
                <span>{creating ? 'Lưu Preset' : 'Cập nhật Preset'}</span>
              </button>
              {!creating && selectedPreset && (
                <button
                  type="button"
                  onClick={() => void handleDeletePreset()}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-line text-ink-muted hover:text-status-err"
                  title="Xoá preset"
                >
                  <Trash2 size={12} />
                </button>
              )}
            </>
          )}
          {creating && (
            <button
              type="button"
              onClick={() => setCreating(false)}
              className="rounded-lg border border-line px-2 py-1 text-[11px] text-ink-muted hover:text-ink"
            >
              Huỷ
            </button>
          )}
        </div>
      </div>

      {showEndpointCfg && (
        <TokenPlacementEditor
          canModifySelected={canModifySelected}
          draft={draft}
          setDraft={setDraft}
          isPodMode={isPodMode}
          handleApplyPlacementTemplate={handleApplyPlacementTemplate}
        />
      )}
    </div>
  )
}
