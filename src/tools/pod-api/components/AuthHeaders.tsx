import { type Dispatch, type SetStateAction } from 'react'
import CustomSelect from '@/shared/components/CustomSelect'
import type { TokenPresetDraft } from '@/tools/build/components/ApiTokenPresetBar'


interface Props {
  canModifySelected: boolean
  draft: TokenPresetDraft
  setDraft: Dispatch<SetStateAction<TokenPresetDraft>>
}

export function AuthHeaders({
  canModifySelected,
  draft,
  setDraft,
}: Props) {
  return (
    <div className="space-y-1.5">
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="w-full shrink-0 sm:w-24">
          <CustomSelect
            size="sm"
            disabled={!canModifySelected}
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
          placeholder="http://iam-be.cdt-qtht.svc.cluster.local:3012/iam-be/oauth2/token"
          className="min-h-[34px] min-w-0 flex-1 rounded-lg border border-line bg-ground px-2.5 py-1 font-mono text-xs outline-none focus:border-accent disabled:opacity-60"
        />
      </div>

      <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
        <span className="font-medium text-ink-muted">Điền nhanh:</span>
        {['{{IAM_K8S_URL_SIT}}/oauth2/token', '{{IAM_K8S_URL_UAT}}/oauth2/token'].map(
          (urlTpl) => (
            <button
              key={urlTpl}
              type="button"
              disabled={!canModifySelected}
              onClick={() =>
                setDraft((prev) => ({
                  ...prev,
                  config: { ...prev.config, url: urlTpl },
                }))
              }
              className="rounded border border-line bg-ground px-1.5 py-0.5 font-mono text-ink-body hover:border-accent/50 hover:text-accent-text"
            >
              {urlTpl}
            </button>
          ),
        )}
      </div>
    </div>
  )
}
