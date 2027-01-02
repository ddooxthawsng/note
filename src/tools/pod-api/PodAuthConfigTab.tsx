import { useLinkedApis } from './useLinkedApis'
import { usePresetActions } from './usePresetActions'
import { useAuthResults } from './useAuthResults'
import { useAuthFilters } from './useAuthFilters'
import { useAuthTransport } from './useAuthTransport'
import { useAuthBody } from './useAuthBody'
import { AuthPresetFilters } from './AuthPresetFilters'
import { AuthPresetList } from './AuthPresetList'
import { AuthPresetMenu } from './AuthPresetMenu'
import { useTokenCommands } from './useTokenCommands'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import {
  Plus
} from 'lucide-react'
import toast from 'react-hot-toast'
import { cn } from '@/shared/utils/cn'
import {
  type CloudApiTokenPreset,
  type CloudK8sConfigMeta,
  type CloudSharedEnvItem,
  type CloudShellCommand,
  type OnlinePcAgent,
  type ShellCommandPodTarget
} from '@/tools/build/buildApiClient'
import type { K8sEnvConfig } from '@/tools/build/buildProfiles'
import type { TokenPresetDraft } from '@/tools/build/components/ApiTokenPresetBar'
import {
  maskSecretsInText,
  parseCurlOutput,
  prepareCurlForMetadataCapture
} from '@/tools/build/curlParser'
import {
  detectPresetEnv
} from '@/tools/build/podApiTokenLinks'
import { executePodHttpRequest } from '@/tools/build/podHttpClient'
import {
  buildTokenCurlFromTemplate,
  compileCurlToPodHttpSpec,
  extractTokenByPath,
  rewriteSelfServicePodHttpSpec
} from '@/tools/build/podHttpValidator'
import { type AgentK8sSourceRef as K8sLogSourceRef } from '@/shared/agent/agentTransport'
import { findEnvTwinPreset } from './podEnvVariables'
import AuthPresetEditorPanel from './components/AuthPresetEditorPanel'
import AuthPresetResultPanel from './components/AuthPresetResultPanel'
import { DEFAULT_TOKEN_HEADERS, DEFAULT_TOKEN_CONFIG, buildDefaultPodTarget, presetToDraft, serializeDraftForDirty } from './podAuthDefaults'

export interface PodAuthConfigTabProps {
  presets: CloudApiTokenPreset[]
  onPresetsChange: (next: CloudApiTokenPreset[]) => void
  commands: CloudShellCommand[]
  onCommandsChange: (next: CloudShellCommand[]) => void
  sharedEnv: CloudSharedEnvItem[]
  templateVars: Record<string, string>
  profileEnvVars: Record<string, string>
  currentUserId: string
  isAdmin: boolean
  activeTemplateId: string
  activeTemplateTitle: string
  allTemplateOptions: Array<{ id: string; title: string }>
  cloudK8sConfigs: CloudK8sConfigMeta[]
  localK8sConfigs: Record<string, K8sEnvConfig>
  onlineAgents: OnlinePcAgent[]
  selectedRemoteProfileId: string | null
  activeProfileName: string
  localAgentConnected: boolean
  localAgentUrl: string
  localAgentToken: string
  localAgentVersion?: string
  isMobileMode: boolean
  onUpgradeAgent: () => void
  onOpenK8sSetup: () => void
  onOpenPcPicker: () => void
  onConnectLocalAgent: () => void
  onRunPcCommand: (opts: {
    command: string
    cwd: string
    parseHttpMeta: boolean
    maskedValues: string[]
    signal?: AbortSignal
    onOutputChunk?: (chunk: string) => void
    onOutputComplete: (rawOutput: string, exitCode: number, durationMs: number, machineName: string) => void
  }) => Promise<void>
  initialSelectedPresetId?: string | null
  initialCreateNew?: boolean
  initialEnvFilter?: 'ALL' | 'SIT' | 'UAT'
  controlledEnv?: 'ALL' | 'SIT' | 'UAT'
  onControlledEnvChange?: (next: 'ALL' | 'SIT' | 'UAT') => void
  onConsumeInitialIntent?: () => void
  onOpenApiInCallTab: (commandId: string) => void
}

export interface PresetContextMenuState {
  preset: CloudApiTokenPreset
  x: number
  y: number
  align: 'start' | 'end'
}

function PodAuthConfigTabInner({
  presets,
  onPresetsChange,
  commands,
  onCommandsChange,
  sharedEnv,
  templateVars,
  profileEnvVars,
  currentUserId,
  isAdmin,
  activeTemplateId,
  activeTemplateTitle,
  allTemplateOptions,
  cloudK8sConfigs,
  localK8sConfigs,
  onlineAgents,
  selectedRemoteProfileId,
  activeProfileName,
  localAgentConnected,
  localAgentUrl,
  localAgentToken,
  localAgentVersion,
  isMobileMode,
  onUpgradeAgent,
  onOpenK8sSetup,
  onOpenPcPicker,
  onConnectLocalAgent,
  onRunPcCommand,
  initialSelectedPresetId,
  initialCreateNew,
  initialEnvFilter,
  controlledEnv,
  onControlledEnvChange,
  onConsumeInitialIntent,
  onOpenApiInCallTab,
}: PodAuthConfigTabProps) {
  const {
    prevControlledEnvRef, setEnvFilter, authTreeNodes, envFilter, filteredPresets,
    personalCount, sharedCount, scopeFilter, setScopeFilter, search, setSearch,
    filterPopoverOpen, setFilterPopoverOpen, activeFilterCount, sitCount, uatCount,
    setSecretFilter, secretFilter,
  } = useAuthFilters({ controlledEnv, presets })
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [showSecret, setShowSecret] = useState(false)
  const [testing, setTesting] = useState(false)
  const [previewFormat, setPreviewFormat] = useState<'curl' | 'wget'>('curl')
  const [revealPreviewSecret, setRevealPreviewSecret] = useState(false)
  const [openAuthFolders, setOpenAuthFolders] = useState<Record<string, boolean>>({})
  const [authExpandCtrl, setAuthExpandCtrl] = useState<{ epoch: number; open: boolean }>({
    epoch: 0,
    open: false,
  })
  const [editorTab, setEditorTab] = useState<'credentials' | 'request' | 'token'>('credentials')
  const [mobilePane, setMobilePane] = useState<'list' | 'editor' | 'result'>('list')
  const [presetCtxMenu, setPresetCtxMenu] = useState<PresetContextMenuState | null>(null)
  const linkedSectionRef = useRef<HTMLDivElement | null>(null)

  const [draft, setDraft] = useState<TokenPresetDraft>({
    scope: 'personal',
    name: '',
    senderApp: '',
    receiverApp: '',
    secret: '',
    config: {
      ...DEFAULT_TOKEN_CONFIG,
      headers: DEFAULT_TOKEN_HEADERS.map((h) => ({ ...h })),
    },
  })

  const [podTarget, setPodTarget] = useState<ShellCommandPodTarget>(() =>
    buildDefaultPodTarget(activeTemplateId, 'sit'),
  )
  const [, setResolvedPodName] = useState<string | null>(null)

  // Live Test Response state
  const {
    clearTestResult, setTestRaw, setTestParsed, setTestStderr, setTestExitCode,
    setTestDurationMs, setTestMachineName, setTestPodLabel, setExtractedToken,
    setExtractedPath, setExtractError, setResultTab, copiedKey, handleCopy, extractedToken,
    extractedPath, revealToken, decodedJwt, jwtExpiryInfo, testRaw, testParsed, testStderr,
    testExitCode, testDurationMs, testPodLabel, testMachineName, extractError, setRevealToken,
    resultTab, isJsonBodyActive, extractedJsonBody, jwtJsonPayload, headerEntries,
    displayBodyText, displayRawText, responseTabsSlot, handleCopyActiveResult,
  } = useAuthResults()

  const didAutoSelectRef = useRef(false)

  const {
    mergedVars, secretValues, hasActiveTarget, activeRemoteAgent, k8sTransport,
    needsPodAgentUpgrade,
  } = useAuthTransport({
    selectedRemoteProfileId, onlineAgents, localAgentConnected, currentUserId, localAgentUrl,
    localAgentToken, localAgentVersion, sharedEnv, templateVars, profileEnvVars, draft,
  })

  const selectedPreset = useMemo(
    () => (creating ? null : presets.find((p) => p.id === selectedId) ?? null),
    [creating, presets, selectedId],
  )

  const canModifyPreset = (preset: CloudApiTokenPreset) =>
    preset.scope === 'personal'
      ? preset.userId === currentUserId
      : preset.userId === currentUserId || isAdmin

  const canModifySelected = creating || !selectedPreset || canModifyPreset(selectedPreset)

  const isDirty = useMemo(() => {
    if (creating) {
      return Boolean(draft.senderApp.trim() || draft.receiverApp.trim() || draft.secret.trim())
    }
    if (!selectedPreset) return false
    return serializeDraftForDirty(draft) !== serializeDraftForDirty(presetToDraft(selectedPreset))
  }, [creating, draft, selectedPreset])

  // Sync global controlled environment & auto-switch open preset to its SIT/UAT twin
  const {
    setLinkedApiFilter, apiCommands, linkedCommandsByPresetId, linkedApisForSelected,
    linkedApiFilter, attachApiId, setAttachApiId, linkingApi, handleAttachApi,
    visibleLinkedApis, handleDetachApi, ctxMenuPreset, ctxMenuLinkedCount, ctxMenuCanModify,
  } = useLinkedApis({ commands, selectedPreset, onCommandsChange, presetCtxMenu, canModifyPreset })

  useEffect(() => {
    if (controlledEnv === undefined) return
    const prevEnv = prevControlledEnvRef.current
    prevControlledEnvRef.current = controlledEnv
    setEnvFilter(controlledEnv)
    if (
      prevEnv !== undefined &&
      prevEnv !== controlledEnv &&
      (controlledEnv === 'SIT' || controlledEnv === 'UAT') &&
      selectedPreset &&
      !creating
    ) {
      const twin = findEnvTwinPreset(
        selectedPreset,
        controlledEnv === 'UAT' ? 'uat' : 'sit',
        presets,
      )
      if (twin) loadPresetIntoEditor(twin, false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [controlledEnv])

  useEffect(() => {
    if (!selectedId) return
    for (const node of authTreeNodes) {
      if (node.presets.some((p) => p.id === selectedId)) {
        setOpenAuthFolders((prev) => (prev[node.id] ? prev : { ...prev, [node.id]: true }))
        return
      }
    }
  }, [authTreeNodes, selectedId])

  useEffect(() => {
    if (authExpandCtrl.epoch === 0) return
    const next: Record<string, boolean> = {}
    for (const node of authTreeNodes) next[node.id] = authExpandCtrl.open
    setOpenAuthFolders(next)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authExpandCtrl.epoch, authExpandCtrl.open])

  const syncPodTargetForEnv = (env: 'sit' | 'uat' | null) => {
    const nextEnv = env || (envFilter === 'UAT' ? 'uat' : 'sit')
    setPodTarget((prev) => ({
      ...prev,
      configId: prev.configId || activeTemplateId,
      envId: nextEnv,
      namespace: prev.namespace || 'spec-finance-asset',
      workload: prev.workload || 'Deployment/qlts-service',
      podName: prev.envId === nextEnv ? prev.podName : '',
    }))
  }

  const loadPresetIntoEditor = (preset: CloudApiTokenPreset, switchMobile = true) => {
    setCreating(false)
    setSelectedId(preset.id)
    setDraft(presetToDraft(preset))
    setShowSecret(false)
    setLinkedApiFilter('')
    syncPodTargetForEnv(detectPresetEnv(preset))
    clearTestResult()
    if (switchMobile) setMobilePane('editor')
  }

  const startCreateNew = (preferredEnv?: 'SIT' | 'UAT') => {
    const env = preferredEnv
      ? (preferredEnv.toLowerCase() as 'sit' | 'uat')
      : envFilter === 'UAT'
        ? 'uat'
        : 'sit'
    setCreating(true)
    setSelectedId(null)
    setShowSecret(false)
    setLinkedApiFilter('')
    setDraft({
      scope: 'personal',
      name: `[${env.toUpperCase()}] `,
      senderApp: '',
      receiverApp: '',
      secret: '',
      config: {
        ...DEFAULT_TOKEN_CONFIG,
        url: env === 'uat' ? '{{IAM_K8S_URL_UAT}}/oauth2/token' : '{{IAM_K8S_URL_SIT}}/oauth2/token',
        headers: DEFAULT_TOKEN_HEADERS.map((h) => ({ ...h })),
      },
    })
    syncPodTargetForEnv(env)
    clearTestResult()
    setEditorTab('credentials')
    setMobilePane('editor')
  }

  // Handle cross-tab intent (from "Cấu hình Authen →" or "+ Tạo Authen" in Tab 1)
  useEffect(() => {
    if (!initialSelectedPresetId && !initialCreateNew && !initialEnvFilter) return
    if (initialEnvFilter) {
      setEnvFilter(initialEnvFilter)
      onControlledEnvChange?.(initialEnvFilter)
    }
    if (initialCreateNew) {
      startCreateNew(initialEnvFilter === 'UAT' ? 'UAT' : initialEnvFilter === 'SIT' ? 'SIT' : undefined)
      onConsumeInitialIntent?.()
      return
    }
    if (initialSelectedPresetId) {
      const target = presets.find((p) => p.id === initialSelectedPresetId)
      if (target) {
        loadPresetIntoEditor(target, true)
        onConsumeInitialIntent?.()
      }
    } else if (initialEnvFilter) {
      onConsumeInitialIntent?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSelectedPresetId, initialCreateNew, initialEnvFilter, presets])

  // Auto-select first preset once on initial mount
  useEffect(() => {
    if (didAutoSelectRef.current || creating || selectedId || presets.length === 0) return
    if (initialCreateNew || initialSelectedPresetId) return
    didAutoSelectRef.current = true
    const first = filteredPresets[0] ?? presets[0]
    if (first) loadPresetIntoEditor(first, false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presets, filteredPresets, creating, selectedId, initialCreateNew, initialSelectedPresetId])

  // Keep draft templateId populated once bootstrap finishes
  useEffect(() => {
    if (!podTarget.configId && activeTemplateId) {
      setPodTarget((prev) => ({ ...prev, configId: activeTemplateId }))
    }
  }, [activeTemplateId, podTarget.configId])

  // Keep Auth Body Template Key-Value rows synchronized with draft.config.bodyTemplate
  const {
    bodyEditMode, setBodyEditMode, bodyKvRows, setBodyKvRows, commitBodyKvRows,
    lastBodyTplEmittedRef,
  } = useAuthBody({ draft, setDraft })

  const { liveTokenCommands, attachableApiOptions } = useTokenCommands({
    draft,
    mergedVars,
    secretValues,
    selectedPreset,
    apiCommands,
    currentUserId,
    isAdmin,
  })

  const {
    saving, handleSave, handleDuplicatePreset, handleDeletePreset, handleApplyPlacement,
  } = usePresetActions({
    setDraft, draft, setCreating, setSelectedId, clearTestResult, setEditorTab, setMobilePane,
    envFilter, creating, selectedPreset, onPresetsChange, presets, linkedCommandsByPresetId,
    selectedId,
  })

  const handleTestGetToken = async (overridePreset?: CloudApiTokenPreset) => {
    if (testing) return
    const activeDraft = overridePreset ? presetToDraft(overridePreset) : draft
    if (!activeDraft.config.url.trim()) {
      toast.error('Nhập URL API lấy Token trước khi test.')
      return
    }
    if (!hasActiveTarget) {
      if (isMobileMode || onlineAgents.length > 0) onOpenPcPicker()
      else onConnectLocalAgent()
      return
    }

    const overrideEnv = overridePreset ? detectPresetEnv(overridePreset) : null
    const effectivePodTarget: ShellCommandPodTarget = overridePreset
      ? {
          ...podTarget,
          configId: podTarget.configId || activeTemplateId,
          envId: overrideEnv || podTarget.envId || (envFilter === 'UAT' ? 'uat' : 'sit'),
          namespace: podTarget.namespace || 'spec-finance-asset',
          workload: podTarget.workload || 'Deployment/qlts-service',
          podName:
            overrideEnv && podTarget.envId !== overrideEnv ? '' : podTarget.podName,
        }
      : podTarget

    if (overridePreset) {
      setCreating(false)
      setSelectedId(overridePreset.id)
      setDraft(activeDraft)
      setShowSecret(false)
      setPodTarget(effectivePodTarget)
    }

    const runSecretValues = Array.from(
      new Set([
        ...sharedEnv
          .filter((item) => item.isSecret && item.envValue && item.envValue.length >= 3)
          .map((item) => item.envValue),
        ...(activeDraft.secret && activeDraft.secret.length >= 3 ? [activeDraft.secret] : []),
      ]),
    )

    const runInPod = activeDraft.config.executeTarget !== 'pc'
    setTesting(true)
    clearTestResult()
    setMobilePane('result')
    try {
      const tokenCurl = buildTokenCurlFromTemplate({
        method: activeDraft.config.method,
        url: activeDraft.config.url,
        placement: activeDraft.config.placement,
        headers: activeDraft.config.headers,
        bodyTemplate: activeDraft.config.bodyTemplate,
        senderApp: activeDraft.senderApp,
        receiverApp: activeDraft.receiverApp,
        secret: activeDraft.secret,
        vars: mergedVars,
        insecure: activeDraft.config.insecure,
      })

      let rawOutput = ''
      let stderr = ''
      let exitCode = 0
      let durationMs = 0
      let machineName = activeRemoteAgent?.machineName ?? activeProfileName
      let podLabel: string | null = null

      if (runInPod) {
        if (!k8sTransport) throw new Error('Agent chưa kết nối để gọi vào Pod K8s.')
        const effectiveConfigId = effectivePodTarget.configId || activeTemplateId
        const effectiveEnvId = effectivePodTarget.envId || (envFilter === 'UAT' ? 'uat' : 'sit')
        const hasCloud = cloudK8sConfigs.some(
          (c) => c.configId === effectiveConfigId && c.envId === effectiveEnvId,
        )
        const sourceRef: K8sLogSourceRef | null = hasCloud
          ? {
              cloudK8sRef: { configId: effectiveConfigId, envId: effectiveEnvId },
              ...(effectivePodTarget.namespace ? { namespace: effectivePodTarget.namespace } : {}),
            }
          : effectiveConfigId === activeTemplateId && localK8sConfigs[effectiveEnvId]
            ? {
                envCfg: localK8sConfigs[effectiveEnvId],
                ...(effectivePodTarget.namespace ? { namespace: effectivePodTarget.namespace } : {}),
              }
            : null
        if (!sourceRef) {
          throw new Error('Chưa có cấu hình K8s hợp lệ để gọi lấy Token trong Pod.')
        }
        const compiled = compileCurlToPodHttpSpec(tokenCurl)
        if (!compiled.ok) throw new Error(compiled.errorVi)
        const spec = effectivePodTarget.preferTool
          ? { ...compiled.spec, preferTool: effectivePodTarget.preferTool }
          : compiled.spec
        const targetOpts = {
          ...(effectivePodTarget.selectionMode === 'pod' && effectivePodTarget.podName
            ? { pod: effectivePodTarget.podName }
            : { workload: effectivePodTarget.workload, pod: effectivePodTarget.podName || undefined }),
          ...(effectivePodTarget.container ? { container: effectivePodTarget.container } : {}),
          maskedValues: runSecretValues,
        }
        const selfRewrite = rewriteSelfServicePodHttpSpec(spec, effectivePodTarget)
        let res = await executePodHttpRequest(k8sTransport, sourceRef, {
          ...targetOpts,
          request: selfRewrite ? selfRewrite.rewrittenSpec : spec,
        })
        if (
          selfRewrite &&
          (res.exitCode === 7 || /Connection refused/i.test(`${res.stderr || ''}\n${res.rawOutput || ''}`))
        ) {
          res = await executePodHttpRequest(k8sTransport, sourceRef, {
            ...targetOpts,
            request: spec,
          })
        }
        rawOutput = res.rawOutput
        stderr = res.stderr
        exitCode = res.exitCode
        durationMs = res.durationMs
        podLabel = `${res.podName}${res.toolUsed ? ` · ${res.toolUsed}` : ''}`
      } else {
        await onRunPcCommand({
          command: prepareCurlForMetadataCapture(tokenCurl),
          cwd: '',
          parseHttpMeta: true,
          maskedValues: runSecretValues,
          onOutputComplete: (o, code, dur, mach) => {
            rawOutput = o
            exitCode = code
            durationMs = dur
            machineName = mach
          },
        })
      }

      const maskedRaw = maskSecretsInText(rawOutput, runSecretValues)
      const parsed = parseCurlOutput(maskedRaw, durationMs)
      setTestRaw(maskedRaw)
      setTestParsed(parsed)
      setTestStderr(maskSecretsInText(stderr, runSecretValues))
      setTestExitCode(exitCode)
      setTestDurationMs(durationMs)
      setTestMachineName(machineName)
      setTestPodLabel(podLabel)

      const extracted = extractTokenByPath(parsed.body, activeDraft.config.tokenJsonPath)
      if (parsed.statusCode >= 200 && parsed.statusCode < 300 && extracted.token) {
        setExtractedToken(extracted.token)
        setExtractedPath(extracted.matchedPath || activeDraft.config.tokenJsonPath || 'auto')
        setExtractError(null)
        setResultTab('body')
        toast.success(`Lấy Token thành công! (${extracted.matchedPath || 'auto'})`)
      } else {
        setExtractedToken(null)
        setExtractedPath(null)
        setExtractError(
          extracted.errorVi ||
            (parsed.statusCode > 0
              ? `API trả lỗi HTTP ${parsed.statusCode}`
              : `Lệnh kết thúc với exit ${exitCode}`),
        )
        setResultTab(parsed.isJson ? 'body' : 'raw')
        toast.error(extracted.errorVi || `Test Authen thất bại (HTTP ${parsed.statusCode || exitCode})`)
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi test lấy Token'
      setExtractError(msg)
      setTestRaw(msg)
      setTestExitCode(1)
      toast.error(msg)
    } finally {
      setTesting(false)
    }
  }

  const openLinkedApisForPreset = (preset: CloudApiTokenPreset) => {
    loadPresetIntoEditor(preset, true)
    setEditorTab('token')
    window.setTimeout(() => {
      linkedSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }, 80)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 lg:h-full lg:overflow-hidden">
      {/* Mobile Pane Switcher */}
      <div className="flex shrink-0 items-center gap-1 rounded-xl border border-line bg-panel p-1 lg:hidden">
        {(
          [
            { id: 'list', label: `Danh sách (${filteredPresets.length})` },
            { id: 'editor', label: 'Cấu hình' },
            { id: 'result', label: 'Kết quả' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setMobilePane(tab.id)}
            className={cn(
              'flex-1 rounded-lg px-2 py-1.5 text-[11px] font-semibold transition',
              mobilePane === tab.id
                ? 'bg-ground text-ink shadow-sm ring-1 ring-line dark:ring-gray-700'
                : 'text-ink-muted hover:text-ink',
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* 3-Column Full-Height Desktop Workspace */}
      <div className="flex min-h-0 flex-1 flex-col gap-2 lg:flex-row lg:overflow-hidden">
        {/* Column 1: Preset Sidebar */}
        <aside
          className={cn(
            'min-h-0 flex-col gap-2 rounded-2xl border border-line bg-panel p-2.5 shadow-sm lg:flex lg:w-[320px] lg:shrink-0 xl:w-[345px]',
            mobilePane === 'list' ? 'flex flex-1 lg:flex-none' : 'hidden lg:flex',
          )}
        >
          {/* Compact 2-row header */}
          <div className="flex shrink-0 items-center justify-between gap-2">
            <div className="inline-flex rounded-lg border border-line bg-ground p-0.5 text-[11px]">
              {(
                [
                  { id: 'personal', label: 'Cá nhân', count: personalCount },
                  { id: 'shared', label: 'Chung', count: sharedCount },
                ] as const
              ).map((t) => {
                const active = scopeFilter === t.id
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setScopeFilter((prev) => (prev === t.id ? 'ALL' : t.id))}
                    title={active ? 'Bấm lại để hiện tất cả' : `Chỉ hiện ${t.label}`}
                    className={cn(
                      'inline-flex h-7 items-center gap-1 rounded-md px-2.5 font-semibold transition',
                      active
                        ? 'bg-panel text-ink shadow-sm ring-1 ring-line dark:ring-gray-700'
                        : 'text-ink-muted hover:text-ink',
                    )}
                  >
                    <span>{t.label}</span>
                    <span className="font-mono text-[10px] font-medium text-ink-muted">{t.count}</span>
                  </button>
                )
              })}
            </div>

            <button
              type="button"
              onClick={() => startCreateNew()}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-line bg-ground px-2.5 text-[11px] font-semibold text-ink transition hover:border-accent/50 hover:text-accent-text"
            >
              <Plus size={13} /> Mới
            </button>
          </div>

          <AuthPresetFilters
            search={search}
            setSearch={setSearch}
            filterPopoverOpen={filterPopoverOpen}
            setFilterPopoverOpen={setFilterPopoverOpen}
            activeFilterCount={activeFilterCount}
            setScopeFilter={setScopeFilter}
            scopeFilter={scopeFilter}
            sitCount={sitCount}
            uatCount={uatCount}
            setEnvFilter={setEnvFilter}
            onControlledEnvChange={onControlledEnvChange}
            envFilter={envFilter}
            setSecretFilter={setSecretFilter}
            secretFilter={secretFilter}
            controlledEnv={controlledEnv}
            setAuthExpandCtrl={setAuthExpandCtrl}
            authExpandCtrl={authExpandCtrl}
          />

          <AuthPresetList
            filteredPresets={filteredPresets}
            authTreeNodes={authTreeNodes}
            search={search}
            openAuthFolders={openAuthFolders}
            setOpenAuthFolders={setOpenAuthFolders}
            linkedCommandsByPresetId={linkedCommandsByPresetId}
            creating={creating}
            selectedId={selectedId}
            loadPresetIntoEditor={loadPresetIntoEditor}
            setPresetCtxMenu={setPresetCtxMenu}
            envFilter={envFilter}
            testing={testing}
            handleTestGetToken={handleTestGetToken}
          />
        </aside>

        {/* Column 2: Tabbed Calm Editor */}
        <AuthPresetEditorPanel
          mobilePane={mobilePane}
          setMobilePane={setMobilePane}
          creating={creating}
          selectedPreset={selectedPreset}
          canModifySelected={canModifySelected}
          isDirty={isDirty}
          testing={testing}
          saving={saving}
          copiedKey={copiedKey}
          draft={draft}
          setDraft={setDraft}
          showSecret={showSecret}
          setShowSecret={setShowSecret}
          editorTab={editorTab}
          setEditorTab={setEditorTab}
          liveTokenCommands={liveTokenCommands}
          handleTestGetToken={handleTestGetToken}
          handleSave={handleSave}
          handleCopy={handleCopy}
          handleDuplicatePreset={handleDuplicatePreset}
          startCreateNew={startCreateNew}
          handleDeletePreset={handleDeletePreset}
          handleApplyPlacement={handleApplyPlacement}
          activeTemplateId={activeTemplateId}
          activeTemplateTitle={activeTemplateTitle}
          allTemplateOptions={allTemplateOptions}
          cloudK8sConfigs={cloudK8sConfigs}
          localK8sConfigs={localK8sConfigs}
          k8sTransport={k8sTransport}
          needsPodAgentUpgrade={needsPodAgentUpgrade}
          onUpgradeAgent={onUpgradeAgent}
          onOpenK8sSetup={onOpenK8sSetup}
          podTarget={podTarget}
          setPodTarget={setPodTarget}
          setResolvedPodName={setResolvedPodName}
          bodyEditMode={bodyEditMode}
          setBodyEditMode={setBodyEditMode}
          bodyKvRows={bodyKvRows}
          setBodyKvRows={setBodyKvRows}
          commitBodyKvRows={commitBodyKvRows}
          lastBodyTplEmittedRef={lastBodyTplEmittedRef}
          previewFormat={previewFormat}
          setPreviewFormat={setPreviewFormat}
          revealPreviewSecret={revealPreviewSecret}
          setRevealPreviewSecret={setRevealPreviewSecret}
          extractedToken={extractedToken}
          extractedPath={extractedPath}
          revealToken={revealToken}
          decodedJwt={decodedJwt}
          jwtExpiryInfo={jwtExpiryInfo}
          setResultTab={setResultTab}
          linkedSectionRef={linkedSectionRef}
          linkedApisForSelected={linkedApisForSelected}
          linkedApiFilter={linkedApiFilter}
          setLinkedApiFilter={setLinkedApiFilter}
          attachableApiOptions={attachableApiOptions}
          attachApiId={attachApiId}
          setAttachApiId={setAttachApiId}
          linkingApi={linkingApi}
          handleAttachApi={handleAttachApi}
          visibleLinkedApis={visibleLinkedApis}
          currentUserId={currentUserId}
          isAdmin={isAdmin}
          onOpenApiInCallTab={onOpenApiInCallTab}
          handleDetachApi={handleDetachApi}
        />

        {/* Column 3: Live Test Output & JWT Claims Inspector */}
        <AuthPresetResultPanel
          mobilePane={mobilePane}
          draft={draft}
          testing={testing}
          testRaw={testRaw}
          testParsed={testParsed}
          testStderr={testStderr}
          testExitCode={testExitCode}
          testDurationMs={testDurationMs}
          testPodLabel={testPodLabel}
          testMachineName={testMachineName}
          extractedToken={extractedToken}
          extractedPath={extractedPath}
          extractError={extractError}
          revealToken={revealToken}
          onToggleRevealToken={() => setRevealToken((v) => !v)}
          decodedJwt={decodedJwt}
          jwtExpiryInfo={jwtExpiryInfo}
          resultTab={resultTab}
          onSelectResultTab={setResultTab}
          isJsonBodyActive={isJsonBodyActive}
          extractedJsonBody={extractedJsonBody}
          jwtJsonPayload={jwtJsonPayload}
          headerEntries={headerEntries}
          displayBodyText={displayBodyText}
          displayRawText={displayRawText}
          responseTabsSlot={responseTabsSlot}
          copiedKey={copiedKey}
          onCopy={handleCopy}
          onCopyActiveResult={handleCopyActiveResult}
          onTestGetToken={handleTestGetToken}
        />
      </div>

      {/* Right-click & "..." Preset Context Menu */}
      <AuthPresetMenu
        presetCtxMenu={presetCtxMenu}
        setPresetCtxMenu={setPresetCtxMenu}
        ctxMenuPreset={ctxMenuPreset}
        testing={testing}
        handleTestGetToken={handleTestGetToken}
        handleDuplicatePreset={handleDuplicatePreset}
        ctxMenuLinkedCount={ctxMenuLinkedCount}
        openLinkedApisForPreset={openLinkedApisForPreset}
        ctxMenuCanModify={ctxMenuCanModify}
        handleDeletePreset={handleDeletePreset}
      />
    </div>
  )
}

const PodAuthConfigTab = memo(PodAuthConfigTabInner)
export default PodAuthConfigTab
