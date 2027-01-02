import { useShellResult } from './useShellResult'
import { resolveShellTarget } from '../shellTarget'
import { useState } from 'react'
import toast from 'react-hot-toast'
import {
  recordShellCommandRun,
  type CloudApiTokenPreset, type CloudShellCommand,
  type OnlinePcAgent
} from '../buildApiClient'
import {
  buildTokenCurlFromTemplate,
  compileCurlToPodHttpSpec,
  extractTokenByPath,
  injectAuthHeaderIntoSpec
} from '../podHttpValidator'
import { type TokenPresetDraft } from './ApiTokenPresetBar'
import { tryExtractJsonPayload } from './JsonResponseViewer'
import {
  maskSecretsInText,
  normalizeMultilineForExec,
  parseCurlOutput, prepareCurlForMetadataCapture,
  resolveCommandVariables,
  type ParsedCurlOutput
} from '../curlParser'
import type { useShellDraft } from './useShellDraft'
import type { useShellVariables } from './useShellVariables'
import type { useTokenCache } from './useTokenCache'
import type { useShellTransport } from './useShellTransport'

interface Options {
  scrollResultIntoViewIfNeeded: () => void
  isMobileMode: boolean
  onlineAgents: OnlinePcAgent[]
  onOpenPcPicker: () => void
  onConnectLocalAgent: () => void
  tokenPresets: CloudApiTokenPreset[]
  activeProfileName: string
  onCommandsChange: (next: CloudShellCommand[]) => void
  commandsRef: React.MutableRefObject<CloudShellCommand[]>
  defaultCwd: string
  onRunCommand: (opts: { command: string; cwd: string; parseHttpMeta: boolean; maskedValues: string[]; signal?: AbortSignal; onOutputChunk?: (chunk: string) => void; onOutputComplete: (rawOutput: string, exitCode: number, durationMs: number, machineName: string) => void; }) => Promise<void>
  result: Pick<ReturnType<typeof useShellResult>,
    'running' | 'clearResult' | 'setLastKind' | 'setLastParsed' | 'setLastExitCode'
    | 'setLastDurationMs' | 'setLastMachineName' | 'setLastStderr' | 'setLastPodLabel'
    | 'setLastRaw' | 'setStepTimeline' | 'setResponseTab' | 'abortControllerRef'
    | 'setRunning' | 'streamedRawRef' | 'setStreamedRaw'
    | 'setSelectedHistoryIdx'
  >
  draft: Pick<ReturnType<typeof useShellDraft>,
    'targetMode' | 'podTarget' | 'draftCommand' | 'draftKind' | 'selectedTokenPresetId'
    | 'setMobilePane' | 'selectedCmd'
    | 'draftCwd'
  >
  variables: Pick<ReturnType<typeof useShellVariables>,
    'secretValues' | 'mergedVars'
    | 'secretKeySet'
  >
  tokens: Pick<ReturnType<typeof useTokenCache>,
    'tokenCacheRef'
    | 'setTokenCacheVersion'
  >
  transport: Pick<ReturnType<typeof useShellTransport>,
    'hasActiveTarget' | 'handleTargetClick' | 'runSingleHttpRequest'
    | 'activeRemoteAgent'
  >
}

export function useShellExecution({
  scrollResultIntoViewIfNeeded, isMobileMode, onlineAgents, onOpenPcPicker,
  onConnectLocalAgent, tokenPresets, activeProfileName, onCommandsChange, commandsRef,
  defaultCwd, onRunCommand, result, draft, variables, tokens, transport,
}: Options) {
  const {
    running, clearResult, setLastKind, setLastParsed, setLastExitCode,
    setLastDurationMs, setLastMachineName, setLastStderr, setLastPodLabel,
    setLastRaw, setStepTimeline, setResponseTab, abortControllerRef, setRunning,
    streamedRawRef, setStreamedRaw, setSelectedHistoryIdx
  } = result
  const {
    targetMode, podTarget, draftCommand, draftKind, selectedTokenPresetId,
    setMobilePane, selectedCmd, draftCwd
  } = draft
  const {
    secretValues, mergedVars, secretKeySet
  } = variables
  const {
    tokenCacheRef, setTokenCacheVersion
  } = tokens
  const {
    hasActiveTarget, handleTargetClick, runSingleHttpRequest, activeRemoteAgent
  } = transport
  const [testingToken, setTestingToken] = useState(false)

  async function handleTestGetToken(draftPreset: TokenPresetDraft) {
    if (running || testingToken) return
    if (!hasActiveTarget) {
      handleTargetClick()
      return
    }
    const runInPod = draftPreset.config.executeTarget === 'pc' ? false : targetMode === 'pod'
    const allSecrets = Array.from(
      new Set([...secretValues, ...(draftPreset.secret.length >= 3 ? [draftPreset.secret] : [])]),
    )
    setTestingToken(true)
    clearResult()
    setLastKind('curl')
    scrollResultIntoViewIfNeeded()
    try {
      const tokenCurl = buildTokenCurlFromTemplate({
        method: draftPreset.config.method,
        url: draftPreset.config.url,
        placement: draftPreset.config.placement,
        headers: draftPreset.config.headers,
        bodyTemplate: draftPreset.config.bodyTemplate,
        senderApp: draftPreset.senderApp,
        receiverApp: draftPreset.receiverApp,
        secret: draftPreset.secret,
        vars: mergedVars,
        insecure: draftPreset.config.insecure,
      })
      const res = await runSingleHttpRequest({
        curlCommand: tokenCurl,
        runInPod,
        pt: podTarget,
        maskedValues: allSecrets,
      })
      const parsed = parseCurlOutput(res.rawOutput, res.durationMs)
      setLastParsed(parsed)
      setLastExitCode(res.exitCode)
      setLastDurationMs(res.durationMs)
      setLastMachineName(res.machineName)
      setLastStderr(res.stderr)
      setLastPodLabel(res.podName ?? null)
      const maskedBody = maskSecretsInText(res.rawOutput, allSecrets)
      setLastRaw(maskedBody)
      const extracted = extractTokenByPath(parsed.body, draftPreset.config.tokenJsonPath)
      if (parsed.statusCode >= 200 && parsed.statusCode < 300 && extracted.token) {
        const redactedToken = maskSecretsInText(maskedBody, [extracted.token])
        setLastRaw(redactedToken)
        setLastParsed(parseCurlOutput(redactedToken, res.durationMs))
        setStepTimeline([
          {
            step: 1,
            label: `Test Get Token (${extracted.matchedPath || 'ok'})`,
            status: `${parsed.statusCode} ${parsed.statusText || 'OK'}`.trim(),
            durationMs: res.durationMs,
            ok: true,
          },
        ])
        setResponseTab(parsed.isJson ? 'body' : 'raw')
        toast.success(`Lấy token thành công! (đường dẫn: ${extracted.matchedPath})`)
      } else {
        setStepTimeline([
          {
            step: 1,
            label: 'Test Get Token (thất bại)',
            status: parsed.statusCode > 0 ? `${parsed.statusCode}` : `exit ${res.exitCode}`,
            durationMs: res.durationMs,
            ok: false,
          },
        ])
        setResponseTab(parsed.isJson ? 'body' : 'raw')
        toast.error(extracted.errorVi || `API Get Token trả lỗi HTTP ${parsed.statusCode || res.exitCode}`)
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Lỗi test lấy token')
    } finally {
      setTestingToken(false)
    }
  }

  async function handleExecute(targetCmd?: CloudShellCommand) {
    if (running) return
    const rawCmd = targetCmd ? targetCmd.command : draftCommand
    if (!rawCmd.trim()) {
      toast.error('Nhập lệnh trước khi chạy.')
      return
    }
    if (!hasActiveTarget) {
      if (isMobileMode || onlineAgents.length > 0) onOpenPcPicker()
      else onConnectLocalAgent()
      return
    }

    const kind = targetCmd ? targetCmd.kind : draftKind
    const cmdMeta = targetCmd ? targetCmd.meta ?? {} : {}
    const { mode: savedMode, pod: effectivePodTarget } = resolveShellTarget(targetCmd, targetMode, podTarget)
    const effectiveTargetMode = kind === 'curl' ? savedMode : 'pc'
    const effectivePresetId = targetCmd ? cmdMeta.tokenPresetId || '' : selectedTokenPresetId
    const effectivePreset =
      kind === 'curl' && effectivePresetId
        ? tokenPresets.find((p) => p.id === effectivePresetId) ?? null
        : null

    if (targetCmd) {
      setMobilePane('editor')
    }

    const controller = new AbortController()
    abortControllerRef.current = controller
    const startedAt = Date.now()
    setRunning(true)
    streamedRawRef.current = ''
    setStreamedRaw('')
    setLastRaw('')
    setLastParsed(null)
    setLastExitCode(null)
    setLastKind(kind)
    setLastDurationMs(null)
    setLastMachineName(activeRemoteAgent?.machineName ?? activeProfileName)
    setLastStderr('')
    setLastPodLabel(null)
    setStepTimeline([])
    setSelectedHistoryIdx(null)
    setResponseTab('raw')
    scrollResultIntoViewIfNeeded()

    const runtimeSecretValues = Array.from(
      new Set([
        ...secretValues,
        ...(effectivePreset?.secret && effectivePreset.secret.length >= 3 ? [effectivePreset.secret] : []),
      ]),
    )
    const runtimeVars: Record<string, string> = { ...mergedVars }
    const timeline: Array<{ step: number; label: string; status: string; durationMs: number; ok: boolean }> = []

    try {
      // Step 1: Optional Auto Get Token (App gửi -> App nhận + Secret)
      let fetchedTokenValue = ''
      if (effectivePreset) {
        const cacheKey = [
          effectivePreset.id,
          effectivePreset.updatedAt,
          effectivePreset.senderApp,
          effectivePreset.receiverApp,
          effectivePreset.config?.executeTarget === 'pc' ? 'pc' : effectiveTargetMode,
          effectiveTargetMode === 'pod'
            ? `${effectivePodTarget.configId || ''}:${effectivePodTarget.envId || ''}:${effectivePodTarget.namespace || ''}:${effectivePodTarget.workload || effectivePodTarget.podName || ''}`
            : 'pc',
        ].join('|')
        const cached = tokenCacheRef.current.get(cacheKey)
        if (cached) {
          fetchedTokenValue = cached.token
          timeline.push({
            step: 1,
            label: `Get Token (${effectivePreset.name} · cache)`,
            status: 'CACHED',
            durationMs: 0,
            ok: true,
          })
          setStepTimeline([...timeline])
        } else {
          const tokenRunInPod =
            effectivePreset.config.executeTarget === 'pc' ? false : effectiveTargetMode === 'pod'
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
            maskedValues: runtimeSecretValues,
            signal: controller.signal,
          })
          const tokenParsed = parseCurlOutput(tokenRes.rawOutput, tokenRes.durationMs)
          const extracted = extractTokenByPath(tokenParsed.body, effectivePreset.config.tokenJsonPath)
          if (tokenParsed.statusCode < 200 || tokenParsed.statusCode >= 300 || !extracted.token) {
            timeline.push({
              step: 1,
              label: `Get Token (${effectivePreset.name})`,
              status: tokenParsed.statusCode > 0 ? `${tokenParsed.statusCode}` : `exit ${tokenRes.exitCode}`,
              durationMs: tokenRes.durationMs,
              ok: false,
            })
            setStepTimeline([...timeline])
            const maskedErr = maskSecretsInText(tokenRes.rawOutput, runtimeSecretValues)
            setLastRaw(maskedErr)
            setLastParsed(tokenParsed)
            setLastExitCode(tokenRes.exitCode || 1)
            setLastDurationMs(tokenRes.durationMs)
            setLastStderr(tokenRes.stderr)
            setLastPodLabel(tokenRes.podName ?? null)
            setResponseTab(tokenParsed.isJson ? 'body' : 'raw')
            toast.error(extracted.errorVi || `Bước 1 Get Token thất bại (HTTP ${tokenParsed.statusCode || tokenRes.exitCode}).`)
            return
          }
          fetchedTokenValue = extracted.token
          tokenCacheRef.current.set(cacheKey, {
            token: fetchedTokenValue,
            fetchedAt: Date.now(),
            matchedPath: extracted.matchedPath,
          })
          setTokenCacheVersion((n) => n + 1)
          timeline.push({
            step: 1,
            label: `Get Token (${effectivePreset.name})`,
            status: `${tokenParsed.statusCode} ${tokenParsed.statusText || 'OK'}`.trim(),
            durationMs: tokenRes.durationMs,
            ok: true,
          })
          setStepTimeline([...timeline])
        }
        runtimeVars.AUTO_TOKEN = fetchedTokenValue
        if (fetchedTokenValue.length >= 3) runtimeSecretValues.push(fetchedTokenValue)
      }

      // Step 2: Execute Main API (Pod K8s or PC Agent) or Shell Command
      const runtimeSecretKeys = new Set(secretKeySet)
      if (fetchedTokenValue) runtimeSecretKeys.add('AUTO_TOKEN')
      const resolved = resolveCommandVariables(
        rawCmd,
        runtimeVars,
        runtimeSecretKeys,
        runtimeSecretValues,
      )

      const recordRun = (
        rawOut: string,
        exitCode: number,
        durationMs: number,
        machineName: string,
        parsed: ParsedCurlOutput | null,
      ) => {
        const savedTarget = targetCmd ?? selectedCmd
        if (!savedTarget) return
        const statusLabel =
          kind === 'curl' && parsed && parsed.statusCode > 0
            ? String(parsed.statusCode)
            : `exit ${exitCode}`
        void recordShellCommandRun(savedTarget.id, {
          status: statusLabel,
          durationMs,
          machineName,
          snippet: rawOut.slice(0, 4000),
        })
          .then((res) => {
            onCommandsChange(
              commandsRef.current.map((c) =>
                c.id === savedTarget.id
                  ? {
                      ...c,
                      lastStatus: res.lastStatus,
                      lastDurationMs: res.lastDurationMs,
                      lastRunAt: res.lastRunAt,
                      history: res.history,
                    }
                  : c,
              ),
            )
          })
          .catch(() => undefined)
      }

      if (kind === 'curl' && effectiveTargetMode === 'pod') {
        const compiled = compileCurlToPodHttpSpec(resolved.execCommand)
        if (!compiled.ok) {
          toast.error(compiled.errorVi)
          setLastRaw(`⛔ Bị chặn bởi Rule Bảo mật Pod (${compiled.ruleCode}):\n${compiled.errorVi}`)
          setLastExitCode(1)
          return
        }
        const finalSpec =
          effectivePreset && fetchedTokenValue
            ? injectAuthHeaderIntoSpec(
                compiled.spec,
                effectivePreset.config.injectHeaderName || 'Authorization',
                fetchedTokenValue,
                effectivePreset.config.injectPrefix ?? 'Bearer ',
              )
            : compiled.spec
        const podRes = await runSingleHttpRequest({
          curlCommand: resolved.execCommand,
          runInPod: true,
          pt: effectivePodTarget,
          specOverride: finalSpec,
          maskedValues: runtimeSecretValues,
          signal: controller.signal,
        })
        const maskedOut = maskSecretsInText(podRes.rawOutput, runtimeSecretValues)
        const parsed = parseCurlOutput(maskedOut, podRes.durationMs)
        const hasJson = parsed.isJson || tryExtractJsonPayload(maskedOut).ok
        if (timeline.length > 0) {
          timeline.push({
            step: 2,
            label: `Call API (Pod ${podRes.podName || ''})`,
            status: parsed.statusCode > 0 ? `${parsed.statusCode}` : `exit ${podRes.exitCode}`,
            durationMs: podRes.durationMs,
            ok: podRes.exitCode === 0 && parsed.statusCode < 400,
          })
          setStepTimeline([...timeline])
        }
        setLastRaw(maskedOut)
        setStreamedRaw(maskedOut)
        setLastExitCode(podRes.exitCode)
        setLastKind('curl')
        setLastDurationMs(podRes.durationMs)
        setLastMachineName(podRes.machineName)
        setLastStderr(maskSecretsInText(podRes.stderr, runtimeSecretValues))
        setLastPodLabel(podRes.podName ?? null)
        setLastParsed(parsed)
        setResponseTab(hasJson ? 'body' : 'raw')
        recordRun(
          maskedOut,
          podRes.exitCode,
          podRes.durationMs,
          `${podRes.machineName}${podRes.podName ? ` → Pod ${podRes.podName}` : ''}`,
          parsed,
        )
        return
      }

      // PC Agent execution path (cURL or Shell)
      let commandForExec = resolved.execCommand
      if (kind === 'curl' && effectivePreset && fetchedTokenValue) {
        const hdrName = (effectivePreset.config.injectHeaderName || 'Authorization').trim()
        const hdrPrefix = effectivePreset.config.injectPrefix ?? 'Bearer '
        const alreadyInCmd = new RegExp(`-H\\s+['"]${hdrName}\\s*:`, 'i').test(commandForExec)
        if (!alreadyInCmd && hdrName) {
          const escapedVal = `${hdrName}: ${hdrPrefix}${fetchedTokenValue}`.replace(/"/g, '\\"')
          commandForExec = `${normalizeMultilineForExec(commandForExec)} -H "${escapedVal}"`
        }
      }
      const finalCommand =
        kind === 'curl'
          ? prepareCurlForMetadataCapture(commandForExec)
          : normalizeMultilineForExec(commandForExec)
      const cwd = (targetCmd?.cwdOverride || draftCwd || defaultCwd || '').trim()

      await onRunCommand({
        command: finalCommand,
        cwd,
        parseHttpMeta: kind === 'curl',
        maskedValues: runtimeSecretValues,
        signal: controller.signal,
        onOutputChunk: (chunk) => {
          const maskedChunk = maskSecretsInText(chunk, runtimeSecretValues)
          const MAX_PREVIEW = 256 * 1024
          if (streamedRawRef.current.length < MAX_PREVIEW) {
            streamedRawRef.current += maskedChunk.slice(0, MAX_PREVIEW - streamedRawRef.current.length)
            setStreamedRaw(streamedRawRef.current)
          }
        },
        onOutputComplete: (rawOutput, exitCode, durationMs, machineName) => {
          const maskedOut = maskSecretsInText(rawOutput, runtimeSecretValues)
          const effectiveDuration = durationMs || Date.now() - startedAt
          streamedRawRef.current = maskedOut
          setLastRaw(maskedOut)
          setStreamedRaw(maskedOut)
          setLastExitCode(exitCode)
          setLastKind(kind)
          setLastDurationMs(effectiveDuration)
          setLastMachineName(machineName)
          const parsed = kind === 'curl' ? parseCurlOutput(maskedOut, effectiveDuration) : null
          setLastParsed(parsed)
          const hasJson = Boolean(parsed?.isJson || tryExtractJsonPayload(maskedOut).ok)
          setResponseTab(hasJson ? 'body' : 'raw')
          if (timeline.length > 0) {
            timeline.push({
              step: 2,
              label: `Call API (${machineName})`,
              status: parsed && parsed.statusCode > 0 ? `${parsed.statusCode}` : `exit ${exitCode}`,
              durationMs: effectiveDuration,
              ok: exitCode === 0 && (!parsed || parsed.statusCode < 400),
            })
            setStepTimeline([...timeline])
          }
          recordRun(maskedOut, exitCode, effectiveDuration, machineName, parsed)
        },
      })
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setLastRaw((prev) => prev || streamedRawRef.current)
        setLastExitCode(130)
        setLastDurationMs(Date.now() - startedAt)
        toast('Đã dừng lệnh trên PC Agent.', { icon: '⏹' })
      } else {
        toast.error(err instanceof Error ? err.message : 'Lỗi chạy lệnh')
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null
      }
      setRunning(false)
    }
  }

  return { handleExecute, testingToken, handleTestGetToken }
}
