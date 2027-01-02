import { resolveShellTarget } from '../shellTarget'
import { useMemo, useState } from 'react'
import toast from 'react-hot-toast'
import {
  type CloudApiTokenPreset, type CloudShellCommand
} from '../buildApiClient'
import {
  buildResolvedExternalHttpCommands,
  buildTokenCurlFromTemplate, extractTokenByPath
} from '../podHttpValidator'
import { copyTextToClipboard } from '@/shared/utils/clipboard'
import {
  maskSecretsInText, parseCurlOutput
} from '../curlParser'
import type { useShellDraft } from './useShellDraft'
import type { useShellVariables } from './useShellVariables'
import type { useTokenCache } from './useTokenCache'
import type { useShellTransport } from './useShellTransport'

interface Options {
  tokenPresetMap: Map<string, CloudApiTokenPreset>
  draft: Pick<ReturnType<typeof useShellDraft>,
    'draftKind' | 'draftCommand' | 'targetMode'
    | 'podTarget'
  >
  variables: Pick<ReturnType<typeof useShellVariables>,
    'mergedVars'
    | 'secretValues'
  >
  tokens: ReturnType<typeof useTokenCache>
  transport: Pick<ReturnType<typeof useShellTransport>,
    'hasActiveTarget'
    | 'runSingleHttpRequest'
  >
}

export function useExternalCommand({ tokenPresetMap, draft, variables, tokens, transport }: Options) {
  const {
    draftKind, draftCommand, targetMode, podTarget
  } = draft
  const {
    mergedVars, secretValues
  } = variables
  const {
    tokenCacheVersion, selectedTokenPreset, findCachedTokenForPreset,
    tokenCacheRef, getTokenCacheKey, setTokenCacheVersion
  } = tokens
  const {
    hasActiveTarget, runSingleHttpRequest
  } = transport
  const [copyingExternalFmt, setCopyingExternalFmt] = useState<'curl' | 'wget' | null>(null)
  const [copiedExternalFmt, setCopiedExternalFmt] = useState<'curl' | 'wget' | null>(null)
  const [previewHttpFmt, setPreviewHttpFmt] = useState<'curl' | 'wget'>('curl')
  const [revealPreviewValues, setRevealPreviewValues] = useState(false)

  const externalPreviewInfo = useMemo(() => {
    if (draftKind !== 'curl' || !draftCommand.trim()) return null
    void tokenCacheVersion
    const cachedTok = selectedTokenPreset ? findCachedTokenForPreset(selectedTokenPreset) : ''
    const runtimeVars = {
      ...mergedVars,
      ...(cachedTok ? { AUTO_TOKEN: cachedTok } : {}),
    }
    const built = buildResolvedExternalHttpCommands({
      rawCommand: draftCommand,
      vars: runtimeVars,
      authHeader: selectedTokenPreset
        ? {
            name: selectedTokenPreset.config?.injectHeaderName || 'Authorization',
            value: cachedTok || '<AUTO_TOKEN_KHI_CHAY>',
            prefix: selectedTokenPreset.config?.injectPrefix ?? 'Bearer ',
          }
        : null,
    })
    const rawText = built.ok
      ? previewHttpFmt === 'wget'
        ? built.wget
        : built.curl
      : built.fallbackCommand
    const maskList = Array.from(
      new Set([
        ...secretValues,
        ...(selectedTokenPreset?.secret && selectedTokenPreset.secret.length >= 3
          ? [selectedTokenPreset.secret]
          : []),
        ...(cachedTok && cachedTok.length >= 3 ? [cachedTok] : []),
      ]),
    )
    return {
      text: revealPreviewValues ? rawText : maskSecretsInText(rawText, maskList),
      unresolvedVars: built.unresolvedVars,
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    draftCommand,
    draftKind,
    mergedVars,
    previewHttpFmt,
    revealPreviewValues,
    secretValues,
    selectedTokenPreset,
    tokenCacheVersion,
  ])

  async function handleCopyExternalCommand(format: 'curl' | 'wget', targetCmd?: CloudShellCommand) {
    const rawCmd = targetCmd ? targetCmd.command : draftCommand
    if (!rawCmd.trim()) {
      toast.error('Chưa có lệnh API để copy.')
      return
    }
    if (copyingExternalFmt) return

    const effectivePreset = targetCmd
      ? targetCmd.meta?.tokenPresetId
        ? tokenPresetMap.get(targetCmd.meta.tokenPresetId) ?? null
        : null
      : selectedTokenPreset
    const { mode: effectiveTargetMode, pod: effectivePodTarget } = resolveShellTarget(targetCmd, targetMode, podTarget)

    let tokenValue = ''
    try {
      if (effectivePreset) {
        tokenValue = findCachedTokenForPreset(effectivePreset)
        if (!tokenValue && hasActiveTarget) {
          setCopyingExternalFmt(format)
          const runtimeSecrets = Array.from(
            new Set([
              ...secretValues,
              ...(effectivePreset.secret && effectivePreset.secret.length >= 3
                ? [effectivePreset.secret]
                : []),
            ]),
          )
          const tokenRunInPod =
            effectivePreset.config?.executeTarget === 'pc' ? false : effectiveTargetMode === 'pod'
          const tokenCurl = buildTokenCurlFromTemplate({
            method: effectivePreset.config.method,
            url: effectivePreset.config.url,
            placement: effectivePreset.config.placement,
            headers: effectivePreset.config.headers,
            bodyTemplate: effectivePreset.config.bodyTemplate,
            senderApp: effectivePreset.senderApp,
            receiverApp: effectivePreset.receiverApp,
            secret: effectivePreset.secret,
            vars: mergedVars,
            insecure: effectivePreset.config.insecure,
          })
          const tokenRes = await runSingleHttpRequest({
            curlCommand: tokenCurl,
            runInPod: tokenRunInPod,
            pt: effectivePodTarget,
            maskedValues: runtimeSecrets,
          })
          const tokenParsed = parseCurlOutput(tokenRes.rawOutput, tokenRes.durationMs)
          const extracted = extractTokenByPath(
            tokenParsed.body,
            effectivePreset.config.tokenJsonPath,
          )
          if (tokenParsed.statusCode >= 200 && tokenParsed.statusCode < 300 && extracted.token) {
            tokenValue = extracted.token
            tokenCacheRef.current.set(getTokenCacheKey(effectivePreset), {
              token: tokenValue,
              fetchedAt: Date.now(),
              matchedPath: extracted.matchedPath,
            })
            setTokenCacheVersion((n) => n + 1)
          }
        }
      }

      const runtimeVars: Record<string, string> = {
        ...mergedVars,
        ...(tokenValue ? { AUTO_TOKEN: tokenValue } : {}),
      }
      const built = buildResolvedExternalHttpCommands({
        rawCommand: rawCmd,
        vars: runtimeVars,
        authHeader: effectivePreset
          ? {
              name: effectivePreset.config?.injectHeaderName || 'Authorization',
              value: tokenValue || '<BEARER_TOKEN>',
              prefix: effectivePreset.config?.injectPrefix ?? 'Bearer ',
            }
          : null,
      })

      let textToCopy = ''
      if (built.ok) {
        textToCopy = format === 'wget' ? built.wget : built.curl
      } else if (format === 'curl') {
        textToCopy = built.fallbackCommand
      } else {
        toast.error(built.errorVi)
        return
      }

      const ok = await copyTextToClipboard(textToCopy)
      if (!ok) {
        toast.error('Không copy được vào clipboard — hãy mở phần Xem trước và copy thủ công.')
        return
      }
      setCopiedExternalFmt(format)
      window.setTimeout(() => setCopiedExternalFmt((prev) => (prev === format ? null : prev)), 1800)

      if (effectivePreset && !tokenValue) {
        toast(
          `Đã copy ${format.toUpperCase()} (đã điền URL & param; chỗ <BEARER_TOKEN> chưa lấy tự động vì Agent chưa kết nối hoặc lỗi lấy token)`,
          { icon: '⚠️' },
        )
      } else if (built.unresolvedVars.length > 0) {
        toast(
          `Đã copy ${format.toUpperCase()} (lưu ý biến chưa có giá trị: ${built.unresolvedVars.join(', ')})`,
          { icon: '⚠️' },
        )
      } else {
        toast.success(
          `Đã copy lệnh ${format.toUpperCase()} đầy đủ (URL, param${effectivePreset ? ' & Bearer Token' : ''}) để paste ngoài!`,
        )
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Lỗi tạo lệnh ${format.toUpperCase()}`)
    } finally {
      setCopyingExternalFmt(null)
    }
  }

  return {
    handleCopyExternalCommand, copyingExternalFmt, setPreviewHttpFmt, previewHttpFmt,
    setRevealPreviewValues, revealPreviewValues, externalPreviewInfo, copiedExternalFmt,
  }
}
