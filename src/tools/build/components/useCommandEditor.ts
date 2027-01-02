import { useShellResult } from './useShellResult'
import { useEffect, useRef } from 'react'
import toast from 'react-hot-toast'
import {
  type CloudShellCommand
} from '../buildApiClient'
import { findEnvTwinCommand } from '@/tools/pod-api/podEnvVariables'
import {
  parseCurlToStructured
} from '../curlParser'
import { detectCommandEnv } from './shellTemplates'
import type { QuickTemplate } from './shellTemplates'
import type { useShellDraft } from './useShellDraft'
import type { useCommandLibrary } from './useCommandLibrary'

interface Options {
  mode: "all" | "shell-only" | "api-only"
  varCounts: { all: number; shared: number; template: number; path: number; }
  defaultCwd: string
  activeTemplateId: string
  controlledEnvFilter: "ALL" | "sit" | "uat" | undefined
  externalSelectCommandId: string | null | undefined
  commands: CloudShellCommand[]
  onControlledEnvFilterChange: ((next: "ALL" | "sit" | "uat") => void) | undefined
  onConsumeExternalSelectCommand: (() => void) | undefined
  result: Pick<ReturnType<typeof useShellResult>,
    'clearResult'
    | 'running'
  >
  draft: Pick<ReturnType<typeof useShellDraft>,
    'selectedId' | 'draftCommand' | 'setDraftKind' | 'setVarTab' | 'setCurlInputMode'
    | 'loadedCmdSnapshotRef' | 'setSelectedId' | 'setDraftScope' | 'setDraftName'
    | 'setDraftGroup' | 'setDraftCommand' | 'setDraftCwd' | 'setRequestTab'
    | 'setTargetMode' | 'setPodTarget' | 'setSelectedTokenPresetId' | 'setMobilePane'
    | 'selectedCmd' | 'draftName' | 'prevControlledEnvRef' | 'setEnvFilter'
    | 'visibleCommands' | 'setScopeFilter' | 'envFilter' | 'scopeFilter'
    | 'draftKind'
  >
  library: Pick<ReturnType<typeof useCommandLibrary>,
    'filteredList' | 'setGroupFilter' | 'setTokenFilter' | 'setReturnToCmdId'
    | 'returnToCmdId'
  >
}

export function useCommandEditor({
  mode, varCounts, defaultCwd, activeTemplateId, controlledEnvFilter,
  externalSelectCommandId, commands, onControlledEnvFilterChange,
  onConsumeExternalSelectCommand, result, draft, library,
}: Options) {
  const {
    clearResult, running
  } = result
  const {
    selectedId, draftCommand, setDraftKind, setVarTab, setCurlInputMode,
    loadedCmdSnapshotRef, setSelectedId, setDraftScope, setDraftName,
    setDraftGroup, setDraftCommand, setDraftCwd, setRequestTab, setTargetMode,
    setPodTarget, setSelectedTokenPresetId, setMobilePane, selectedCmd, draftName,
    prevControlledEnvRef, setEnvFilter, visibleCommands, setScopeFilter, envFilter,
    scopeFilter, draftKind
  } = draft
  const {
    filteredList, setGroupFilter, setTokenFilter, setReturnToCmdId, returnToCmdId
  } = library
  const didAutoSelectInitialCmdRef = useRef(false)

  // Auto-select first visible API command on initial load in standalone Pod API tool
  useEffect(() => {
    if (mode !== 'api-only' || didAutoSelectInitialCmdRef.current) return
    if (selectedId || draftCommand.trim()) {
      didAutoSelectInitialCmdRef.current = true
      return
    }
    if (filteredList.length > 0) {
      didAutoSelectInitialCmdRef.current = true
      loadCommandIntoEditor(filteredList[0], false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filteredList, mode, selectedId, draftCommand])

  function switchEditorMode(nextKind: 'curl' | 'shell') {
    setDraftKind(nextKind)
    if (nextKind === 'curl') {
      if (varCounts.shared > 0) setVarTab('shared')
      else setVarTab('all')
    } else {
      setCurlInputMode('raw')
      if (varCounts.path > 0) setVarTab('path')
      else setVarTab('all')
    }
  }

  function loadCommandIntoEditor(cmd: CloudShellCommand, switchMobile = true, preserveResult = false) {
    loadedCmdSnapshotRef.current = cmd
    setSelectedId(cmd.id)
    setDraftScope(cmd.scope)
    setDraftName(cmd.name)
    setDraftGroup(cmd.groupTag)
    setDraftKind(cmd.kind)
    setDraftCommand(cmd.command)
    setDraftCwd(cmd.cwdOverride || defaultCwd)
    if (cmd.kind === 'shell') {
      setCurlInputMode('raw')
    } else if (mode === 'api-only') {
      const parsed = parseCurlToStructured(cmd.command)
      if (parsed.hasUnsupportedFlags) {
        setRequestTab('curl')
      } else if (
        (parsed.method === 'POST' || parsed.method === 'PUT' || parsed.method === 'PATCH') &&
        parsed.body.trim() &&
        !parsed.url.includes('?')
      ) {
        setRequestTab('body')
      } else {
        setRequestTab('params')
      }
    }
    const meta = cmd.meta ?? {}
    setTargetMode(cmd.kind === 'curl' && meta.targetMode === 'pod' ? 'pod' : 'pc')
    setPodTarget(
      meta.podTarget
        ? { selectionMode: 'workload', ...meta.podTarget }
        : {
            configId: activeTemplateId,
            envId: '',
            namespace: '',
            selectionMode: 'workload',
            workload: '',
            podName: '',
            container: '',
          },
    )
    setSelectedTokenPresetId(cmd.kind === 'curl' && meta.tokenPresetId ? meta.tokenPresetId : '')
    setVarTab(
      cmd.kind === 'curl'
        ? varCounts.shared > 0
          ? 'shared'
          : 'all'
        : varCounts.path > 0
          ? 'path'
          : 'all',
    )
    if (!preserveResult) clearResult()
    if (switchMobile) setMobilePane('editor')
  }

  // Upgrade clean editor state when fresh /api/build/bootstrap replaces stale IndexedDB SWR snapshot
  useEffect(() => {
    const snap = loadedCmdSnapshotRef.current
    if (!selectedCmd || !snap) return
    if (selectedCmd.id !== snap.id || selectedCmd.updatedAt === snap.updatedAt) return
    const isClean = draftCommand === snap.command && draftName === snap.name
    if (isClean) {
      loadCommandIntoEditor(selectedCmd, false, running)
    } else {
      loadedCmdSnapshotRef.current = selectedCmd
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCmd?.id, selectedCmd?.updatedAt])

  // Sync global controlled environment & auto-switch open command to its SIT/UAT twin
  useEffect(() => {
    if (controlledEnvFilter === undefined) return
    const prevEnv = prevControlledEnvRef.current
    prevControlledEnvRef.current = controlledEnvFilter
    setEnvFilter(controlledEnvFilter)
    if (
      prevEnv !== undefined &&
      prevEnv !== controlledEnvFilter &&
      (controlledEnvFilter === 'sit' || controlledEnvFilter === 'uat')
    ) {
      const snap = loadedCmdSnapshotRef.current
      if (selectedCmd && snap && draftCommand === snap.command) {
        const twin = findEnvTwinCommand(selectedCmd, controlledEnvFilter, visibleCommands)
        if (twin) {
          loadCommandIntoEditor(twin, false, false)
          return
        }
      }
      if (!selectedCmd) {
        setPodTarget((prev) => ({ ...prev, envId: controlledEnvFilter }))
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [controlledEnvFilter])

  // Select a specific command when jumped here from another tab (e.g., PodAuthConfigTab)
  useEffect(() => {
    if (!externalSelectCommandId) return
    const target = commands.find((c) => c.id === externalSelectCommandId)
    if (!target) return
    setScopeFilter(target.scope)
    const targetEnv = detectCommandEnv(target)
    if (targetEnv && envFilter !== 'ALL' && envFilter !== targetEnv) {
      setEnvFilter(targetEnv)
      onControlledEnvFilterChange?.(targetEnv)
    }
    setGroupFilter('ALL')
    setTokenFilter('ALL')
    loadCommandIntoEditor(target, true, false)
    onConsumeExternalSelectCommand?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalSelectCommandId, commands])

  function handleNewDraft(presetGroupTag?: string, sourceLabel?: string) {
    loadedCmdSnapshotRef.current = null
    setSelectedId(null)
    setDraftScope(scopeFilter)
    const defaultEnv =
      mode === 'api-only' && (envFilter === 'sit' || envFilter === 'uat') ? envFilter : ''
    const envPrefix = defaultEnv ? `[${defaultEnv.toUpperCase()}] ` : ''
    const srcPrefix = sourceLabel ? `[${sourceLabel.toUpperCase()}] ` : ''
    setDraftName(`${envPrefix}${srcPrefix}`)
    setDraftGroup(
      presetGroupTag || (mode === 'shell-only' ? 'SHELL' : draftKind === 'curl' ? 'API' : 'SHELL'),
    )
    if (mode === 'api-only') setDraftKind('curl')
    if (mode === 'shell-only') setDraftKind('shell')
    setDraftCommand('')
    setDraftCwd(defaultCwd)
    if (mode !== 'api-only') setCurlInputMode('raw')
    setTargetMode(mode === 'api-only' ? 'pod' : 'pc')
    if (mode === 'api-only' && defaultEnv) {
      setPodTarget((prev) => ({
        ...prev,
        configId: prev.configId || activeTemplateId,
        envId: defaultEnv,
      }))
    }
    setSelectedTokenPresetId('')
    clearResult()
    setMobilePane('editor')
  }

  function handleDuplicateCommand(cmd: CloudShellCommand) {
    loadedCmdSnapshotRef.current = null
    setSelectedId(null)
    setDraftScope('personal')
    setDraftName(`${cmd.name} (bản sao)`)
    setDraftGroup(cmd.groupTag || 'API')
    setDraftKind(cmd.kind)
    setDraftCommand(cmd.command)
    setDraftCwd(cmd.cwdOverride || defaultCwd)
    if (cmd.kind === 'shell') {
      setCurlInputMode('raw')
    } else if (mode === 'api-only') {
      const parsed = parseCurlToStructured(cmd.command)
      if (parsed.hasUnsupportedFlags) {
        setRequestTab('curl')
      } else if (
        (parsed.method === 'POST' || parsed.method === 'PUT' || parsed.method === 'PATCH') &&
        parsed.body.trim() &&
        !parsed.url.includes('?')
      ) {
        setRequestTab('body')
      } else {
        setRequestTab('params')
      }
    }
    const meta = cmd.meta ?? {}
    setTargetMode(cmd.kind === 'curl' && meta.targetMode === 'pod' ? 'pod' : 'pc')
    if (meta.podTarget) setPodTarget({ selectionMode: 'workload', ...meta.podTarget })
    setSelectedTokenPresetId(meta.tokenPresetId || '')
    clearResult()
    setMobilePane('editor')
    toast.success('Đã mở bản sao nháp — bấm "Lưu lệnh" để lưu vào ngăn Cá nhân.')
  }

  function handleApplyTemplate(tpl: QuickTemplate) {
    loadedCmdSnapshotRef.current = null
    setSelectedId(null)
    setDraftScope(scopeFilter)
    setDraftName(tpl.name)
    setDraftGroup(tpl.groupTag)
    setDraftKind(tpl.kind)
    setDraftCommand(tpl.command)
    setDraftCwd(defaultCwd)
    setCurlInputMode('raw')
    setVarTab(tpl.kind === 'curl' ? (varCounts.shared > 0 ? 'shared' : 'all') : varCounts.path > 0 ? 'path' : 'all')
    clearResult()
    setMobilePane('editor')
  }

  function handleJumpToCommand(target: CloudShellCommand, rememberCurrent = false) {
    if (rememberCurrent && selectedCmd && selectedCmd.id !== target.id) {
      setReturnToCmdId(selectedCmd.id)
    } else if (!rememberCurrent && target.id === returnToCmdId) {
      setReturnToCmdId(null)
    }
    if (target.scope !== scopeFilter) setScopeFilter(target.scope)
    loadCommandIntoEditor(target, true)
  }

  return {
    handleNewDraft, switchEditorMode, handleApplyTemplate, loadCommandIntoEditor,
    handleDuplicateCommand, handleJumpToCommand,
  }
}
