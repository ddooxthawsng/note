import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import {
  ChevronDown,
  ChevronRight, Eye,
  EyeOff,
  FolderOpen, Variable
} from 'lucide-react'
import CustomSelect from '@/shared/components/CustomSelect'
import { cn } from '@/shared/utils/cn'
import type { useShellDraft } from './useShellDraft'
import type { useShellVariables } from './useShellVariables'
import type { useExternalCommand } from './useExternalCommand'

interface Props {
  cwdOptions: { label: string; value: string; }[]
  onGoToEnvTab: () => void
  draft: Pick<ReturnType<typeof useShellDraft>,
    'targetMode' | 'setShowApiCwd' | 'showApiCwd' | 'activeCwdLabel' | 'draftCwd'
    | 'setDraftCwd' | 'setVarsExpanded' | 'varsExpanded' | 'setVarTab' | 'varTab'
    | 'handleInsertVarAtCursor' | 'draftCommand' | 'setShowPreview'
    | 'showPreview'
  >
  variables: Pick<ReturnType<typeof useShellVariables>,
    'varMetaList' | 'filteredVars' | 'activeEnvForVars' | 'setShowAllEnvVars'
    | 'showAllEnvVars' | 'varCounts'
    | 'resolvedPreview'
  >
  external: Pick<ReturnType<typeof useExternalCommand>,
    'setPreviewHttpFmt' | 'previewHttpFmt' | 'setRevealPreviewValues'
    | 'revealPreviewValues'
    | 'externalPreviewInfo'
  >
}

export function ShellOptions({ cwdOptions, onGoToEnvTab, draft, variables, external }: Props) {
  const {
    targetMode, setShowApiCwd, showApiCwd, activeCwdLabel, draftCwd, setDraftCwd,
    setVarsExpanded, varsExpanded, setVarTab, varTab, handleInsertVarAtCursor,
    draftCommand, setShowPreview, showPreview
  } = draft
  const {
    varMetaList, filteredVars, activeEnvForVars, setShowAllEnvVars, showAllEnvVars,
    varCounts, resolvedPreview
  } = variables
  const {
    setPreviewHttpFmt, previewHttpFmt, setRevealPreviewValues, revealPreviewValues,
    externalPreviewInfo
  } = external

  return (
    <div className="space-y-2.5">
      {targetMode !== 'pod' && (
        <div className="space-y-1.5">
          <button
            type="button"
            onClick={() => setShowApiCwd((v) => !v)}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-muted hover:text-ink"
          >
            {showApiCwd ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            <FolderOpen size={12} />
            <span>Thư mục chạy trên PC: {activeCwdLabel}</span>
          </button>
          {showApiCwd && (
            <div className="flex flex-wrap items-center gap-2">
              <CustomSelect
                size="sm"
                ariaLabel="Thư mục chạy lệnh"
                value={draftCwd}
                onChange={setDraftCwd}
                options={cwdOptions.length ? cwdOptions : [{ value: '', label: '(home)' }]}
                className="min-w-[200px] max-w-full"
              />
              {draftCwd && (
                <code className="truncate font-mono text-[11px] text-ink-muted" title={draftCwd}>
                  {draftCwd}
                </code>
              )}
            </div>
          )}
        </div>
      )}

      {varMetaList.length > 0 && (
        <div className="rounded-xl border border-line bg-ground">
          <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5">
            <button
              type="button"
              onClick={() => {
                setVarsExpanded((v) => {
                  const next = !v
                  useUserPrefsStore.getState().patchPrefs('podApi', { varsExpanded: next })
                  return next
                })
              }}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-ink-muted hover:text-ink"
            >
              {varsExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <Variable size={12} className="text-accent-text" />
              <span>
                Chèn biến {'{{...}}'} ({filteredVars.length}
                {filteredVars.length !== varMetaList.length ? `/${varMetaList.length}` : ''})
              </span>
            </button>
            <div className="flex items-center gap-2">
              {varsExpanded && (activeEnvForVars === 'sit' || activeEnvForVars === 'uat') && (
                <button
                  type="button"
                  onClick={() => setShowAllEnvVars((v) => !v)}
                  className="text-[10px] font-medium text-ink-muted hover:text-accent-text"
                >
                  {showAllEnvVars ? `Chỉ ${activeEnvForVars.toUpperCase()}` : 'Hiện cả SIT+UAT'}
                </button>
              )}
              <button
                type="button"
                onClick={onGoToEnvTab}
                className="text-[10px] font-semibold text-accent-text hover:underline"
              >
                Quản lý Env →
              </button>
            </div>
          </div>

          {varsExpanded && (
            <div className="space-y-1.5 border-t border-line px-2.5 pb-2.5 pt-2">
              {varCounts.template > 0 || varCounts.path > 0 ? (
                <div className="flex flex-wrap items-center gap-1">
                  {(
                    [
                      { id: 'all', label: `Tất cả (${varCounts.all})` },
                      { id: 'shared', label: `Env chung (${varCounts.shared})` },
                      { id: 'template', label: `Template (${varCounts.template})` },
                      { id: 'path', label: `Đường dẫn (${varCounts.path})` },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setVarTab(t.id)}
                      className={cn(
                        'rounded-md px-2 py-0.5 text-[10px] font-semibold transition',
                        varTab === t.id
                          ? 'bg-accent text-white'
                          : 'text-ink-muted hover:bg-panel hover:text-ink',
                      )}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              ) : null}

              <div className="flex max-h-28 flex-wrap items-center gap-1 overflow-y-auto pr-0.5">
                {filteredVars.length === 0 ? (
                  <span className="text-[11px] text-ink-muted">Không có biến trong nhóm này.</span>
                ) : (
                  filteredVars.map((meta) => (
                    <button
                      key={meta.key}
                      type="button"
                      onClick={() => handleInsertVarAtCursor(meta.key)}
                      title={
                        meta.isSecret
                          ? `${meta.key} = •••••• (Secret · ${meta.source})`
                          : `${meta.key} = ${meta.value || '(trống)'} (${meta.source})`
                      }
                      className={cn(
                        'rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold transition',
                        meta.isSecret
                          ? 'bg-amber-500/15 text-amber-800 hover:bg-amber-500 hover:text-white dark:text-amber-200'
                          : meta.source === 'path'
                            ? 'bg-emerald-500/15 text-emerald-700 hover:bg-emerald-600 hover:text-white dark:text-emerald-300'
                            : meta.source === 'template'
                              ? 'bg-sky-500/15 text-sky-700 hover:bg-sky-600 hover:text-white dark:text-sky-300'
                              : 'bg-accent/10 text-accent-text hover:bg-accent-hover hover:text-white',
                      )}
                    >
                      {`{{${meta.key}}}`}
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {draftCommand.trim() && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setShowPreview((v) => !v)}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-muted hover:text-ink"
            >
              {showPreview ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <Eye size={12} />
              <span>Xem trước lệnh thực tế sau khi thay biến</span>
            </button>

            {showPreview && (
              <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                <div className="inline-flex rounded-md border border-line bg-ground p-0.5">
                  {(['curl', 'wget'] as const).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => setPreviewHttpFmt(fmt)}
                      className={cn(
                        'rounded px-1.5 py-0.5 font-mono font-semibold transition',
                        previewHttpFmt === fmt
                          ? 'bg-accent text-white'
                          : 'text-ink-muted hover:text-ink',
                      )}
                    >
                      {fmt === 'curl' ? 'cURL' : 'wget'}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setRevealPreviewValues((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-md border border-line bg-ground px-1.5 py-0.5 font-semibold text-ink-muted hover:text-ink"
                >
                  {revealPreviewValues ? <EyeOff size={10} /> : <Eye size={10} />}
                  <span>{revealPreviewValues ? 'Ẩn Secret' : 'Hiện đủ'}</span>
                </button>
              </div>
            )}
          </div>
          {showPreview && (
            <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-xl border border-line bg-[#0d1117] p-2.5 font-mono text-[11px] text-emerald-300">
              {externalPreviewInfo?.text || resolvedPreview.previewCommand}
            </pre>
          )}
        </div>
      )}
    </div>
  )
}
