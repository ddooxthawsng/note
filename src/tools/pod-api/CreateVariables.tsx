import type { CreateTargetMode } from './PodEnvManagerTab'
import {
  Loader2, Save, Variable
} from 'lucide-react'
import {
  Switch
} from '@/shared/ui'
import { cn } from '@/shared/utils/cn'

interface Props {
  setCreateTarget: React.Dispatch<React.SetStateAction<CreateTargetMode>>
  createTarget: CreateTargetMode
  createBaseKey: string
  setCreateBaseKey: React.Dispatch<React.SetStateAction<string>>
  createIsSecret: boolean
  createSitValue: string
  setCreateSitValue: React.Dispatch<React.SetStateAction<string>>
  createUatValue: string
  setCreateUatValue: React.Dispatch<React.SetStateAction<string>>
  createDesc: string
  setCreateDesc: React.Dispatch<React.SetStateAction<string>>
  setCreateIsSecret: React.Dispatch<React.SetStateAction<boolean>>
  setCreateOpen: React.Dispatch<React.SetStateAction<boolean>>
  creating: boolean
  handleCreateVars: () => Promise<void>
}

export function CreateVariables({
  setCreateTarget, createTarget, createBaseKey, setCreateBaseKey, createIsSecret,
  createSitValue, setCreateSitValue, createUatValue, setCreateUatValue, createDesc,
  setCreateDesc, setCreateIsSecret, setCreateOpen, creating, handleCreateVars,
}: Props) {
  return (
    <div className="shrink-0 space-y-2 rounded-xl border border-accent/40 bg-accent/5 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-accent-text">
          <Variable size={13} /> Thêm biến Env dùng chung mới
        </span>
        <div className="inline-flex rounded-lg border border-line bg-panel p-0.5 text-[10px]">
          {(
            [
              { id: 'both', label: 'Cả SIT & UAT' },
              { id: 'sit', label: 'Chỉ SIT' },
              { id: 'uat', label: 'Chỉ UAT' },
              { id: 'common', label: 'Chung' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setCreateTarget(opt.id)}
              className={cn(
                'rounded-md px-2 py-0.5 font-semibold transition',
                createTarget === opt.id
                  ? 'bg-ground text-ink shadow-sm ring-1 ring-line'
                  : 'text-ink-muted hover:text-ink',
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
        <label className="flex flex-col gap-0.5 sm:col-span-4">
          <span className="text-[10px] font-semibold uppercase text-ink-muted">
            Tên biến gốc
          </span>
          <input
            type="text"
            value={createBaseKey}
            onChange={(e) => setCreateBaseKey(e.target.value.toUpperCase())}
            placeholder="VD: PAYMENT_K8S_URL"
            className="rounded-lg border border-line bg-panel px-2.5 py-1.5 font-mono text-xs outline-none focus:border-accent"
          />
        </label>
        {(createTarget === 'both' || createTarget === 'sit' || createTarget === 'common') && (
          <label
            className={cn(
              'flex flex-col gap-0.5',
              createTarget === 'both' ? 'sm:col-span-4' : 'sm:col-span-8',
            )}
          >
            <span className="text-[10px] font-semibold uppercase text-ink-muted">
              {createTarget === 'common' ? 'Giá trị' : 'Giá trị SIT'}
            </span>
            <input
              type={createIsSecret ? 'password' : 'text'}
              value={createSitValue}
              onChange={(e) => setCreateSitValue(e.target.value)}
              placeholder={createTarget === 'common' ? 'Giá trị...' : 'http://... (SIT)'}
              className="rounded-lg border border-line bg-panel px-2.5 py-1.5 font-mono text-xs outline-none focus:border-emerald-500"
            />
          </label>
        )}
        {(createTarget === 'both' || createTarget === 'uat') && (
          <label
            className={cn(
              'flex flex-col gap-0.5',
              createTarget === 'both' ? 'sm:col-span-4' : 'sm:col-span-8',
            )}
          >
            <span className="text-[10px] font-semibold uppercase text-ink-muted">
              Giá trị UAT
            </span>
            <input
              type={createIsSecret ? 'password' : 'text'}
              value={createUatValue}
              onChange={(e) => setCreateUatValue(e.target.value)}
              placeholder="http://... (UAT)"
              className="rounded-lg border border-line bg-panel px-2.5 py-1.5 font-mono text-xs outline-none focus:border-sky-500"
            />
          </label>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <input
          type="text"
          value={createDesc}
          onChange={(e) => setCreateDesc(e.target.value)}
          placeholder="Mô tả ngắn (tuỳ chọn)"
          className="min-w-[180px] flex-1 rounded-lg border border-line bg-panel px-2.5 py-1 text-[11px] outline-none focus:border-accent"
        />
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 text-[11px] text-ink-muted">
            <Switch
              id="create-env-secret-switch"
              checked={createIsSecret}
              onCheckedChange={setCreateIsSecret}
            />
            <label htmlFor="create-env-secret-switch" className="cursor-pointer">
              Mã hóa Secret
            </label>
          </div>
          <button
            type="button"
            onClick={() => setCreateOpen(false)}
            className="h-7 rounded-lg border border-line bg-panel px-2.5 text-[11px] font-semibold text-ink-muted"
          >
            Huỷ
          </button>
          <button
            type="button"
            disabled={creating}
            onClick={() => void handleCreateVars()}
            className="inline-flex h-7 items-center gap-1 rounded-lg bg-accent px-3 text-[11px] font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
          >
            {creating ? <Loader2 size={11} className="animate-spin" /> : <Save size={11} />}
            Lưu biến
          </button>
        </div>
      </div>
    </div>
  )
}
