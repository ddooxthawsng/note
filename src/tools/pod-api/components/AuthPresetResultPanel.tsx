import { type ReactNode } from 'react'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Zap,
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import type { CloudApiTokenPreset } from '@/tools/build/buildApiClient'
import JsonResponseViewer from '@/tools/build/components/JsonResponseViewer'
import type { ParsedCurlOutput } from '@/tools/build/curlParser'
import type { TokenPresetDraft } from '@/tools/build/components/ApiTokenPresetBar'
import { maskTokenMiddle, type DecodedJwtResult } from '../jwtPreview'

export interface AuthPresetResultPanelProps {
  mobilePane: 'list' | 'editor' | 'result'
  draft: TokenPresetDraft
  testing: boolean
  testRaw: string
  testParsed: ParsedCurlOutput | null
  testStderr: string
  testExitCode: number | null
  testDurationMs: number | null
  testPodLabel: string | null
  testMachineName: string | null
  extractedToken: string | null
  extractedPath: string | null
  extractError: string | null
  revealToken: boolean
  onToggleRevealToken: () => void
  decodedJwt: DecodedJwtResult
  jwtExpiryInfo: { text: string; expired: boolean } | null
  resultTab: 'body' | 'jwt' | 'headers' | 'raw' | 'stderr'
  onSelectResultTab: (tab: 'body' | 'jwt' | 'headers' | 'raw' | 'stderr') => void
  isJsonBodyActive: boolean
  extractedJsonBody: { ok: true; value: unknown; pretty: string; prefixNote?: string } | { ok: false }
  jwtJsonPayload: { value: unknown; pretty: string } | null
  headerEntries: Array<[string, string]>
  displayBodyText: string
  displayRawText: string
  responseTabsSlot: ReactNode
  copiedKey: string | null
  onCopy: (text: string, key: string, label: string) => Promise<void>
  onCopyActiveResult: () => void
  onTestGetToken: (overridePreset?: CloudApiTokenPreset) => Promise<void>
}

export default function AuthPresetResultPanel({
  mobilePane,
  draft,
  testing,
  testRaw,
  testParsed,
  testStderr,
  testExitCode,
  testDurationMs,
  testPodLabel,
  testMachineName,
  extractedToken,
  extractedPath,
  extractError,
  revealToken,
  onToggleRevealToken,
  decodedJwt,
  jwtExpiryInfo,
  resultTab,
  onSelectResultTab,
  isJsonBodyActive,
  extractedJsonBody,
  jwtJsonPayload,
  headerEntries,
  displayBodyText,
  displayRawText,
  responseTabsSlot,
  copiedKey,
  onCopy,
  onCopyActiveResult,
  onTestGetToken,
}: AuthPresetResultPanelProps) {
  return (
    <section
      className={cn(
        'min-h-0 flex-col overflow-hidden rounded-2xl border border-gray-800 bg-[#0d1117] text-gray-100 shadow-sm lg:flex lg:w-[37%] lg:shrink-0 xl:w-[38%]',
        mobilePane === 'result' ? 'flex flex-1 lg:flex-none' : 'hidden lg:flex',
      )}
    >
      {/* Result Header with single Copy button */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-gray-800 px-3 py-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-[11px]">
          <KeyRound size={13} className="text-gray-400" />
          <span className="font-semibold text-gray-100">Kết quả Test</span>
          {testParsed && testParsed.statusCode > 0 && (
            <span
              className={cn(
                'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold',
                testParsed.statusCode >= 200 && testParsed.statusCode < 300
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-red-500/30 bg-red-500/10 text-red-300',
              )}
            >
              <span
                className={cn(
                  'h-1.5 w-1.5 rounded-full',
                  testParsed.statusCode >= 200 && testParsed.statusCode < 300
                    ? 'bg-emerald-500'
                    : 'bg-red-500',
                )}
              />
              {testParsed.statusCode} {testParsed.statusText}
            </span>
          )}
          {testExitCode !== null && (!testParsed || testParsed.statusCode === 0) && (
            <span
              className={cn(
                'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold',
                testExitCode === 0
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-red-500/30 bg-red-500/10 text-red-300',
              )}
            >
              exit {testExitCode}
            </span>
          )}
          {testDurationMs !== null && (
            <span className="font-mono text-[10px] text-gray-400">{testDurationMs}ms</span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {testRaw && (
            <button
              type="button"
              onClick={onCopyActiveResult}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-gray-700 bg-[#161b22] px-2 text-[10.5px] font-semibold text-gray-200 transition hover:border-gray-500 hover:text-white"
              title="Copy nội dung tab đang xem"
            >
              {copiedKey === 'result-copy' ? (
                <Check size={11} className="text-emerald-400" />
              ) : (
                <Copy size={11} />
              )}
              <span>Copy</span>
            </button>
          )}
          {testRaw && (
            <button
              type="button"
              disabled={testing || !draft.config.url.trim()}
              onClick={() => void onTestGetToken()}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-gray-700 bg-[#161b22] px-2 text-[10.5px] font-semibold text-gray-200 transition hover:border-gray-500 hover:text-white disabled:opacity-45"
              title="Chạy lại test lấy Token"
            >
              {testing ? <Loader2 size={11} className="animate-spin" /> : <Zap size={11} />}
              <span>Test lại</span>
            </button>
          )}
        </div>
      </div>

      {(testPodLabel || testMachineName) && (
        <div className="shrink-0 truncate border-b border-gray-800/80 bg-[#161b22] px-3 py-1 font-mono text-[10px] text-gray-400">
          {testPodLabel ? `Pod: ${testPodLabel}` : `PC: ${testMachineName}`}
        </div>
      )}

      {/* Extracted Token & JWT Claims Summary */}
      {(extractedToken || extractError) && (
        <div className="shrink-0 space-y-2 border-b border-gray-800 bg-[#111827]/90 p-3">
          {extractedToken ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300">
                  <CheckCircle2 size={13} /> Đã lấy Token{' '}
                  <code className="rounded bg-emerald-500/15 px-1 font-mono text-[10px]">
                    {extractedPath || 'auto'}
                  </code>
                </span>
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onClick={onToggleRevealToken}
                    className="inline-flex h-6 items-center gap-1 rounded border border-gray-700 bg-gray-800 px-1.5 text-[10px] text-gray-200 hover:bg-gray-700"
                  >
                    {revealToken ? <EyeOff size={10} /> : <Eye size={10} />}
                    {revealToken ? 'Ẩn' : 'Hiện'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void onCopy(extractedToken, 'tok', 'Token')}
                    className="inline-flex h-6 items-center gap-1 rounded border border-gray-700 bg-gray-800 px-2 text-[10px] font-semibold text-gray-100 hover:bg-gray-700"
                  >
                    {copiedKey === 'tok' ? <Check size={10} className="text-emerald-400" /> : <Copy size={10} />}
                    Token
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void onCopy(
                        `${draft.config.injectHeaderName || 'Authorization'}: ${draft.config.injectPrefix ?? 'Bearer '}${extractedToken}`,
                        'hdr',
                        'Header Authorization',
                      )
                    }
                    className="inline-flex h-6 items-center gap-1 rounded border border-gray-700 bg-gray-800 px-2 text-[10px] font-semibold text-gray-100 hover:bg-gray-700"
                  >
                    {copiedKey === 'hdr' ? <Check size={10} className="text-emerald-400" /> : <Copy size={10} />}
                    Header
                  </button>
                </div>
              </div>

              <div className="break-all rounded-lg border border-gray-800 bg-[#0d1117] px-2.5 py-1.5 font-mono text-[10.5px] text-emerald-200">
                {revealToken ? extractedToken : maskTokenMiddle(extractedToken)}
              </div>

              {decodedJwt.isJwt && (
                <div className="space-y-1.5 rounded-lg border border-gray-700/80 bg-[#161b22] p-2.5 text-[10.5px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-gray-200">JWT Claims (client-side)</span>
                    <button
                      type="button"
                      onClick={() => onSelectResultTab('jwt')}
                      className="text-[10px] font-semibold text-sky-300 hover:underline"
                    >
                      Xem JSON →
                    </button>
                  </div>
                  <div className="grid grid-cols-1 gap-1 font-mono sm:grid-cols-2">
                    <div className="truncate">
                      <span className="text-gray-400">client/sub:</span>{' '}
                      <span className="font-semibold text-white">
                        {decodedJwt.summary.clientId || decodedJwt.summary.subject || '—'}
                      </span>
                    </div>
                    <div className="truncate">
                      <span className="text-gray-400">aud:</span>{' '}
                      <span className="font-semibold text-amber-200">
                        {decodedJwt.summary.audiences.length > 0
                          ? decodedJwt.summary.audiences.join(', ')
                          : '—'}
                      </span>
                    </div>
                    {decodedJwt.summary.issuer && (
                      <div className="truncate sm:col-span-2">
                        <span className="text-gray-400">iss:</span>{' '}
                        <span className="text-gray-200">{decodedJwt.summary.issuer}</span>
                      </div>
                    )}
                    {jwtExpiryInfo && (
                      <div className="sm:col-span-2">
                        <span className="text-gray-400">exp:</span>{' '}
                        <span className={jwtExpiryInfo.expired ? 'text-red-300' : 'text-emerald-300'}>
                          {jwtExpiryInfo.text}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="flex items-start gap-2 rounded-lg border border-red-500/35 bg-red-500/10 p-2.5 text-[11px] text-red-200">
              <AlertTriangle size={14} className="mt-0.5 shrink-0 text-red-400" />
              <span className="break-words">{extractError}</span>
            </div>
          )}
        </div>
      )}

      {/* Result Body */}
      {testRaw ? (
        <>
          {!isJsonBodyActive && (
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-gray-800/90 bg-[#12171f] px-3 py-1.5">
              {responseTabsSlot}
            </div>
          )}

          {resultTab === 'body' && extractedJsonBody.ok ? (
            <JsonResponseViewer
              value={extractedJsonBody.value}
              pretty={extractedJsonBody.pretty}
              prefixNote={extractedJsonBody.prefixNote}
              fillHeight
              compactToolbar
              hideCopyButton
              leadingSlot={responseTabsSlot}
            />
          ) : resultTab === 'jwt' && jwtJsonPayload ? (
            <JsonResponseViewer
              value={jwtJsonPayload.value}
              pretty={jwtJsonPayload.pretty}
              fillHeight
              compactToolbar
              hideCopyButton
              leadingSlot={responseTabsSlot}
            />
          ) : (
            <div className="min-h-0 flex-1 overflow-auto p-3">
              {resultTab === 'headers' ? (
                <div className="space-y-1 font-mono text-[11px]">
                  {headerEntries.length === 0 ? (
                    <p className="text-gray-500">Không có response headers.</p>
                  ) : (
                    headerEntries.map(([k, v]) => (
                      <div key={k} className="flex gap-2 border-b border-gray-800/60 pb-1">
                        <span className="shrink-0 font-semibold text-sky-300">{k}:</span>
                        <span className="break-all text-gray-200">{v}</span>
                      </div>
                    ))
                  )}
                </div>
              ) : resultTab === 'stderr' ? (
                <pre className="whitespace-pre-wrap break-words font-mono text-[11px] text-amber-200">
                  {testStderr}
                </pre>
              ) : (
                <pre className="whitespace-pre-wrap break-words font-mono text-[11px] text-gray-200">
                  {resultTab === 'body' ? displayBodyText : displayRawText}
                </pre>
              )}
            </div>
          )}
        </>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-gray-800 bg-[#161b22] text-gray-400">
            <KeyRound size={20} />
          </div>
          <div className="max-w-xs space-y-1">
            <p className="text-sm font-semibold text-gray-100">Test lấy Token trực tiếp</p>
            <p className="text-xs leading-relaxed text-gray-400">
              Bấm <strong className="text-gray-200">Test lấy Token</strong> để chạy thử trong Pod K8s
              (hoặc PC), xem cây JSON và giải mã claims <code className="font-mono">aud / exp</code>.
            </p>
          </div>
          <button
            type="button"
            disabled={testing || !draft.config.url.trim()}
            onClick={() => void onTestGetToken()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-gray-700 bg-[#161b22] px-3 text-xs font-semibold text-gray-100 transition hover:border-gray-500 hover:bg-gray-800 disabled:opacity-45"
          >
            {testing ? <Loader2 size={12} className="animate-spin" /> : <Zap size={12} />}
            <span>Chạy Test ngay</span>
          </button>
        </div>
      )}
    </section>
  )
}
