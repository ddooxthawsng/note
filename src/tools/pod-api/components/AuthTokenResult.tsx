import { type Dispatch, type SetStateAction } from 'react'
import type { TokenPresetDraft } from '@/tools/build/components/ApiTokenPresetBar'
import { maskTokenMiddle, type DecodedJwtResult } from '../jwtPreview'


interface Props {
  canModifySelected: boolean
  draft: TokenPresetDraft
  setDraft: Dispatch<SetStateAction<TokenPresetDraft>>
  extractedToken: string | null
  extractedPath: string | null
  setResultTab: (tab: "body" | "jwt" | "headers" | "raw" | "stderr") => void
  decodedJwt: DecodedJwtResult
  setMobilePane: (pane: "list" | "editor" | "result") => void
  revealToken: boolean
  jwtExpiryInfo: { text: string; expired: boolean; } | null
}

export function AuthTokenResult({
  canModifySelected,
  draft,
  setDraft,
  extractedToken,
  extractedPath,
  setResultTab,
  decodedJwt,
  setMobilePane,
  revealToken,
  jwtExpiryInfo,
}: Props) {
  return (
    <div className="space-y-2.5 rounded-xl border border-line bg-ground p-3">
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
        <label className="flex flex-col gap-1 sm:col-span-5">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            JSON Path lấy Token (trống = tự dò)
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
            placeholder="access_token"
            className="min-h-[34px] rounded-lg border border-line bg-panel px-2.5 py-1 font-mono text-xs outline-none focus:border-accent disabled:opacity-60"
          />
        </label>

        <label className="flex flex-col gap-1 sm:col-span-4">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            Header gắn vào API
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
            className="min-h-[34px] rounded-lg border border-line bg-panel px-2.5 py-1 font-mono text-xs outline-none focus:border-accent disabled:opacity-60"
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
            className="min-h-[34px] rounded-lg border border-line bg-panel px-2.5 py-1 font-mono text-xs outline-none focus:border-accent disabled:opacity-60"
          />
        </label>
      </div>

      <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-2.5 py-1.5 font-mono text-[10.5px] text-emerald-800 dark:text-emerald-200">
        Tự chèn vào API: <strong>{draft.config.injectHeaderName || 'Authorization'}:</strong>{' '}
        {draft.config.injectPrefix ?? 'Bearer '}
        &lt;token&gt; <span className="text-ink-muted">· hoặc dùng biến {'{{AUTO_TOKEN}}'}</span>
      </div>

      {extractedToken && (
        <div className="space-y-1.5 rounded-lg border border-line bg-panel p-2.5 text-[11px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              Token mới nhất ({extractedPath || 'auto'})
            </span>
            <button
              type="button"
              onClick={() => {
                setResultTab(decodedJwt.isJwt ? 'jwt' : 'body')
                setMobilePane('result')
              }}
              className="text-[10.5px] font-semibold text-accent-text hover:underline"
            >
              Xem đầy đủ ở cột Kết quả →
            </button>
          </div>
          <p className="break-all font-mono text-[10.5px] text-ink-muted">
            {revealToken ? extractedToken : maskTokenMiddle(extractedToken)}
          </p>
          {decodedJwt.isJwt && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px] text-ink-muted">
              <span>
                sub/client:{' '}
                <strong className="text-ink">
                  {decodedJwt.summary.clientId || decodedJwt.summary.subject || '—'}
                </strong>
              </span>
              <span>
                aud:{' '}
                <strong className="text-ink">
                  {decodedJwt.summary.audiences.join(', ') || '—'}
                </strong>
              </span>
              {jwtExpiryInfo && (
                <span className={jwtExpiryInfo.expired ? 'text-red-500' : 'text-emerald-600 dark:text-emerald-400'}>
                  {jwtExpiryInfo.text}
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
