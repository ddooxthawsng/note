import { useMemo, useState } from 'react'
import toast from 'react-hot-toast'
import { cn } from '@/shared/utils/cn'
import { tryExtractJsonPayload } from '@/tools/build/components/JsonResponseViewer'
import {
  maskSecretsInText, type ParsedCurlOutput
} from '@/tools/build/curlParser'
import { copyTextToClipboard } from '@/shared/utils/clipboard'
import { decodeJwtPayloadSafe } from './jwtPreview'
import { formatExpiryLabel } from './podAuthDefaults'

export function useAuthResults() {
  // Live Test Response state
  const [testRaw, setTestRaw] = useState('')
  const [testParsed, setTestParsed] = useState<ParsedCurlOutput | null>(null)
  const [testStderr, setTestStderr] = useState('')
  const [testExitCode, setTestExitCode] = useState<number | null>(null)
  const [testDurationMs, setTestDurationMs] = useState<number | null>(null)
  const [testPodLabel, setTestPodLabel] = useState<string | null>(null)
  const [testMachineName, setTestMachineName] = useState<string | null>(null)
  const [extractedToken, setExtractedToken] = useState<string | null>(null)
  const [extractedPath, setExtractedPath] = useState<string | null>(null)
  const [extractError, setExtractError] = useState<string | null>(null)
  const [revealToken, setRevealToken] = useState(false)
  const [resultTab, setResultTab] = useState<'body' | 'jwt' | 'headers' | 'raw' | 'stderr'>('body')
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  const clearTestResult = () => {
    setTestRaw('')
    setTestParsed(null)
    setTestStderr('')
    setTestExitCode(null)
    setTestDurationMs(null)
    setTestPodLabel(null)
    setTestMachineName(null)
    setExtractedToken(null)
    setExtractedPath(null)
    setExtractError(null)
    setRevealToken(false)
  }

  const decodedJwt = useMemo(
    () => (extractedToken ? decodeJwtPayloadSafe(extractedToken) : { isJwt: false as const }),
    [extractedToken],
  )

  const jwtExpiryInfo = useMemo(
    () => (decodedJwt.isJwt ? formatExpiryLabel(decodedJwt.summary.expiresAtMs) : null),
    [decodedJwt],
  )

  const handleCopy = async (text: string, key: string, label: string) => {
    if (!text) {
      toast.error(`Chưa có dữ liệu ${label} để copy`)
      return
    }
    const ok = await copyTextToClipboard(text)
    if (ok) {
      setCopiedKey(key)
      toast.success(`Đã copy ${label}`)
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1600)
    } else {
      toast.error('Không copy được vào clipboard')
    }
  }

  const displayBodyText = useMemo(() => {
    const raw = testParsed?.body || testRaw
    if (!raw) return ''
    if (extractedToken && !revealToken) {
      return maskSecretsInText(raw, [extractedToken])
    }
    return raw
  }, [extractedToken, revealToken, testParsed?.body, testRaw])

  const displayRawText = useMemo(() => {
    if (!testRaw) return ''
    if (extractedToken && !revealToken) {
      return maskSecretsInText(testRaw, [extractedToken])
    }
    return testRaw
  }, [extractedToken, revealToken, testRaw])

  const extractedJsonBody = useMemo(
    () => (displayBodyText ? tryExtractJsonPayload(displayBodyText) : { ok: false as const }),
    [displayBodyText],
  )
  const jwtJsonPayload = useMemo(() => {
    if (!decodedJwt.isJwt) return null
    const value = { header: decodedJwt.header, payload: decodedJwt.payload }
    return { value, pretty: JSON.stringify(value, null, 2) }
  }, [decodedJwt])

  const headerEntries = testParsed ? Object.entries(testParsed.headers) : []

  const handleCopyActiveResult = () => {
    if (resultTab === 'jwt' && jwtJsonPayload) {
      void handleCopy(jwtJsonPayload.pretty, 'result-copy', 'JWT Payload')
      return
    }
    if (resultTab === 'headers') {
      const txt = headerEntries.map(([k, v]) => `${k}: ${v}`).join('\n')
      void handleCopy(txt, 'result-copy', 'Headers')
      return
    }
    if (resultTab === 'stderr') {
      void handleCopy(testStderr, 'result-copy', 'Stderr')
      return
    }
    if (resultTab === 'raw') {
      void handleCopy(displayRawText, 'result-copy', 'Raw output')
      return
    }
    const bodyOut = extractedJsonBody.ok ? extractedJsonBody.pretty : displayBodyText
    void handleCopy(bodyOut, 'result-copy', extractedJsonBody.ok ? 'JSON response' : 'Response body')
  }

  const responseTabsSlot = testRaw ? (
    <div className="flex flex-wrap items-center gap-0.5 text-[10px] font-semibold">
      {(
        [
          { id: 'body', label: 'BODY JSON', show: true },
          { id: 'jwt', label: 'JWT PAYLOAD', show: decodedJwt.isJwt },
          { id: 'headers', label: `HEADERS (${headerEntries.length})`, show: true },
          { id: 'raw', label: 'RAW', show: true },
          { id: 'stderr', label: 'STDERR', show: Boolean(testStderr) },
        ] as const
      )
        .filter((t) => t.show)
        .map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setResultTab(t.id)}
            className={cn(
              'rounded px-2 py-1 transition',
              resultTab === t.id
                ? 'bg-gray-800 text-white'
                : 'text-gray-400 hover:bg-gray-800/50 hover:text-gray-200',
            )}
          >
            {t.label}
          </button>
        ))}
    </div>
  ) : null

  const isJsonBodyActive =
    (resultTab === 'body' && extractedJsonBody.ok) || (resultTab === 'jwt' && Boolean(jwtJsonPayload))

  return {
    clearTestResult, setTestRaw, setTestParsed, setTestStderr, setTestExitCode,
    setTestDurationMs, setTestMachineName, setTestPodLabel, setExtractedToken,
    setExtractedPath, setExtractError, setResultTab, copiedKey, handleCopy, extractedToken,
    extractedPath, revealToken, decodedJwt, jwtExpiryInfo, testRaw, testParsed, testStderr,
    testExitCode, testDurationMs, testPodLabel, testMachineName, extractError, setRevealToken,
    resultTab, isJsonBodyActive, extractedJsonBody, jwtJsonPayload, headerEntries,
    displayBodyText, displayRawText, responseTabsSlot, handleCopyActiveResult,
  }
}
