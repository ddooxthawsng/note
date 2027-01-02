import { useEffect, useMemo, useRef, useState } from 'react'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import toast from 'react-hot-toast'
import {
  type CloudShellCommand, type ShellCommandPodTarget
} from '../buildApiClient'
import {
  type StructuredRequestTab,
} from './StructuredHttpParamsEditor'
import {
  detectCommandKind
} from '../curlParser'

interface Options {
  controlledEnvFilter: "ALL" | "sit" | "uat" | undefined
  mode: "all" | "shell-only" | "api-only"
  defaultCwd: string
  activeTemplateId: string
  initialDraftCommand: string | null | undefined
  setSelectedHistoryIdx: React.Dispatch<React.SetStateAction<number | null>>
  onConsumeInitialDraft: (() => void) | undefined
  commands: CloudShellCommand[]
  currentUserId: string
  isAdmin: boolean
  cwdOptions: { label: string; value: string; }[]
}

export function useShellDraft({
  controlledEnvFilter, mode, defaultCwd, activeTemplateId, initialDraftCommand,
  setSelectedHistoryIdx, onConsumeInitialDraft, commands, currentUserId, isAdmin,
  cwdOptions,
}: Options) {
  const loadedCmdSnapshotRef = useRef<CloudShellCommand | null>(null)
  const prevControlledEnvRef = useRef<'ALL' | 'sit' | 'uat' | undefined>(controlledEnvFilter)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const structuredInsertRef = useRef<((token: string) => boolean) | null>(null)
  const pasteCurlFnRef = useRef<(() => Promise<void>) | null>(null)

  const remotePodPrefs = useUserPrefsStore((s) => s.prefs.podApi)
  const prefsHydratedUid = useUserPrefsStore((s) => s.hydratedUid)

  const [scopeFilter, setScopeFilter] = useState<'personal' | 'shared'>(() =>
    remotePodPrefs?.scopeFilter === 'shared' ? 'shared' : 'personal',
  )
  const [envFilter, setEnvFilter] = useState<'ALL' | 'sit' | 'uat'>(() =>
    remotePodPrefs?.envFilter === 'ALL' || remotePodPrefs?.envFilter === 'uat'
      ? remotePodPrefs.envFilter
      : 'sit',
  )
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [mobilePane, setMobilePane] = useState<'library' | 'editor'>('editor')

  // Editor state
  const [draftScope, setDraftScope] = useState<'personal' | 'shared'>('personal')
  const [draftName, setDraftName] = useState('')
  const [draftGroup, setDraftGroup] = useState(mode === 'shell-only' ? 'SHELL' : 'API')
  const [draftKind, setDraftKind] = useState<'curl' | 'shell'>(
    mode === 'shell-only' ? 'shell' : 'curl',
  )
  const [curlInputMode, setCurlInputMode] = useState<'raw' | 'form'>(() =>
    remotePodPrefs?.curlInputMode === 'raw'
      ? 'raw'
      : remotePodPrefs?.curlInputMode === 'form'
        ? 'form'
        : mode === 'api-only'
          ? 'form'
          : 'raw',
  )
  const [requestTab, setRequestTab] = useState<StructuredRequestTab>(() =>
    remotePodPrefs?.curlInputMode === 'raw' ? 'curl' : 'params',
  )
  const [draftCommand, setDraftCommand] = useState('')
  const [draftCwd, setDraftCwd] = useState(defaultCwd)
  const [showApiCwd, setShowApiCwd] = useState(false)
  const [showPreview, setShowPreview] = useState(false)
  const [varsExpanded, setVarsExpanded] = useState(() =>
    typeof remotePodPrefs?.varsExpanded === 'boolean'
      ? remotePodPrefs.varsExpanded
      : mode !== 'api-only',
  )
  const [splitLayout, setSplitLayout] = useState<'side' | 'stack'>(() => {
    try {
      return window.localStorage.getItem('tool-note:pod-api-layout') === 'stack' ? 'stack' : 'side'
    } catch {
      return 'side'
    }
  })
  const [wideResponse, setWideResponse] = useState(() => Boolean(remotePodPrefs?.wideResponse))

  useEffect(() => {
    if (!prefsHydratedUid || !remotePodPrefs) return
    if (remotePodPrefs.scopeFilter === 'personal' || remotePodPrefs.scopeFilter === 'shared') {
      setScopeFilter(remotePodPrefs.scopeFilter)
    }
    if (
      remotePodPrefs.envFilter === 'ALL' ||
      remotePodPrefs.envFilter === 'sit' ||
      remotePodPrefs.envFilter === 'uat'
    ) {
      setEnvFilter(remotePodPrefs.envFilter)
    }
    if (remotePodPrefs.curlInputMode === 'raw' || remotePodPrefs.curlInputMode === 'form') {
      setCurlInputMode(remotePodPrefs.curlInputMode)
    }
    if (typeof remotePodPrefs.varsExpanded === 'boolean') {
      setVarsExpanded(remotePodPrefs.varsExpanded)
    }
    if (typeof remotePodPrefs.wideResponse === 'boolean') {
      setWideResponse(remotePodPrefs.wideResponse)
    }
  }, [prefsHydratedUid, remotePodPrefs])
  const [varTab, setVarTab] = useState<'all' | 'shared' | 'template' | 'path'>('all')

  // Pod API execution & Auto Get Token state
  const [targetMode, setTargetMode] = useState<'pc' | 'pod'>(mode === 'api-only' ? 'pod' : 'pc')
  const [podTarget, setPodTarget] = useState<ShellCommandPodTarget>({
    configId: activeTemplateId,
    envId: '',
    namespace: '',
    selectionMode: 'workload',
    workload: '',
    podName: '',
    container: '',
  })
  const [resolvedPodName, setResolvedPodName] = useState<string | null>(null)
  const [selectedTokenPresetId, setSelectedTokenPresetId] = useState<string>('')

  useEffect(() => {
    if (initialDraftCommand) {
      const detected =
        mode === 'api-only' ? 'curl' : mode === 'shell-only' ? 'shell' : detectCommandKind(initialDraftCommand)
      setSelectedId(null)
      setDraftCommand(initialDraftCommand)
      setDraftKind(detected)
      setDraftGroup(detected === 'curl' ? 'API' : 'SHELL')
      setDraftName('')
      setDraftScope(scopeFilter)
      setCurlInputMode('raw')
      setMobilePane('editor')
      setSelectedHistoryIdx(null)
      onConsumeInitialDraft?.()
    }
  }, [initialDraftCommand, mode, onConsumeInitialDraft, scopeFilter])

  // Keep default cwd updated when profile changes on blank draft
  useEffect(() => {
    if (!selectedId && !draftCwd && defaultCwd) {
      setDraftCwd(defaultCwd)
    }
  }, [defaultCwd, draftCwd, selectedId])

  const visibleCommands = useMemo(() => {
    if (mode === 'api-only') return commands.filter((c) => c.kind === 'curl')
    if (mode === 'shell-only') return commands.filter((c) => c.kind === 'shell')
    return commands
  }, [commands, mode])

  const selectedCmd = useMemo(
    () => visibleCommands.find((c) => c.id === selectedId) ?? null,
    [visibleCommands, selectedId],
  )

  const canModifySelected = useMemo(() => {
    if (!selectedCmd) return true
    if (selectedCmd.scope === 'personal') return selectedCmd.userId === currentUserId
    return selectedCmd.userId === currentUserId || isAdmin
  }, [currentUserId, isAdmin, selectedCmd])

  const isDirty = useMemo(() => {
    const snap = loadedCmdSnapshotRef.current
    if (!selectedCmd || !snap) return Boolean(draftCommand.trim())
    const snapMeta = snap.meta ?? {}
    return (
      draftName !== snap.name ||
      draftGroup !== snap.groupTag ||
      draftScope !== snap.scope ||
      draftCommand !== snap.command ||
      (draftCwd || '') !== (snap.cwdOverride || defaultCwd || '') ||
      (draftKind === 'curl' && targetMode !== (snapMeta.targetMode === 'pod' ? 'pod' : 'pc')) ||
      (draftKind === 'curl' && (selectedTokenPresetId || '') !== (snapMeta.tokenPresetId || ''))
    )
  }, [
    defaultCwd,
    draftCommand,
    draftCwd,
    draftGroup,
    draftKind,
    draftName,
    draftScope,
    selectedCmd,
    selectedTokenPresetId,
    targetMode,
  ])

  const activeCwdLabel = useMemo(() => {
    const match = cwdOptions.find((o) => o.value === draftCwd)
    return match ? match.label : draftCwd || '(home)'
  }, [cwdOptions, draftCwd])
  const isSideBySide = mode === 'api-only' && splitLayout === 'side'

  function toggleSplitLayout() {
    setSplitLayout((prev) => {
      const next = prev === 'side' ? 'stack' : 'side'
      try {
        window.localStorage.setItem('tool-note:pod-api-layout', next)
      } catch {
        // ignore storage errors
      }
      useUserPrefsStore.getState().patchPrefs('podApi', { splitLayout: next })
      return next
    })
  }

  function handleRawCommandChange(val: string) {
    const wasEmpty = !draftCommand.trim()
    setDraftCommand(val)
    if (mode === 'all' && wasEmpty && val.trim()) {
      const detected = detectCommandKind(val)
      setDraftKind(detected)
      if (detected === 'shell') {
        setCurlInputMode('raw')
      }
    }
  }

  function handleInsertVarAtCursor(key: string) {
    const token = `{{${key}}}`
    const isUsingStructured =
      mode === 'api-only'
        ? draftKind === 'curl' && requestTab !== 'curl'
        : draftKind === 'curl' && curlInputMode === 'form'
    if (isUsingStructured) {
      if (structuredInsertRef.current?.(token)) return
      void navigator.clipboard
        .writeText(token)
        .then(() => toast.success(`Đã copy ${token} — dán vào ô URL, Param hoặc Header`))
        .catch(() => toast.error('Không copy được biến'))
      return
    }
    const el = textareaRef.current
    if (!el) {
      setDraftCommand((prev) => `${prev}${token}`)
      return
    }
    const start = el.selectionStart ?? draftCommand.length
    const end = el.selectionEnd ?? draftCommand.length
    const next = draftCommand.slice(0, start) + token + draftCommand.slice(end)
    setDraftCommand(next)
    requestAnimationFrame(() => {
      el.focus()
      const caret = start + token.length
      el.setSelectionRange(caret, caret)
    })
  }

  return {
    visibleCommands, setScopeFilter, scopeFilter, envFilter, draftKind, selectedCmd,
    draftName, draftCommand, selectedTokenPresetId, targetMode, podTarget, draftGroup,
    selectedId, varTab, isSideBySide, setDraftKind, setVarTab, setCurlInputMode,
    loadedCmdSnapshotRef, setSelectedId, setDraftScope, setDraftName, setDraftGroup,
    setDraftCommand, setDraftCwd, setRequestTab, setTargetMode, setPodTarget,
    setSelectedTokenPresetId, setMobilePane, prevControlledEnvRef, setEnvFilter, draftScope,
    canModifySelected, draftCwd, resolvedPodName, mobilePane, isDirty, pasteCurlFnRef,
    requestTab, structuredInsertRef, setResolvedPodName, textareaRef, handleRawCommandChange,
    setShowApiCwd, showApiCwd, activeCwdLabel, setVarsExpanded, varsExpanded,
    handleInsertVarAtCursor, setShowPreview, showPreview, curlInputMode, wideResponse,
    setWideResponse, toggleSplitLayout,
  }
}
