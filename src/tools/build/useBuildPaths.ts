import { useDetectBuildPaths } from './useDetectBuildPaths'
import { useCallback, useMemo, useState } from 'react'
import toast from 'react-hot-toast'
import {
  type BuildTemplateSchema
} from './buildTemplateSchema'
import {
  checkWorkspacePaths, resolveTargetCwd, type AgentHealthResponse,
  type BuildMachineProfile, type ProfileConfigBinding
} from './localBuildAgentClient'
import {
  type OnlinePcAgent
} from './buildApiClient'
import {
  isBuildHubConnected,
  sendBuildRpc
} from './buildHubSocket'
import {
  type PathMatchSuggestion, type ScannedWorkspaceDir
} from './workspacePathAi'

interface Options {
  selectedRemoteProfileId: string | null
  agentHealth: AgentHealthResponse | null
  effectiveProfile: BuildMachineProfile
  schema: BuildTemplateSchema
  isMobileMode: boolean
  onlineAgents: OnlinePcAgent[]
  setPcPickerOpen: React.Dispatch<React.SetStateAction<boolean>>
  updateActiveConfigBinding: (patch: Partial<ProfileConfigBinding>) => void
}

export function useBuildPaths({
  selectedRemoteProfileId, agentHealth, effectiveProfile, schema, isMobileMode,
  onlineAgents, setPcPickerOpen, updateActiveConfigBinding,
}: Options) {
  const [pathStatuses, setPathStatuses] = useState<Record<string, { fullPath: string; exists: boolean }>>({})
  const [checkingPaths, setCheckingPaths] = useState(false)
  const [aiDetectingPaths, setAiDetectingPaths] = useState(false)
  const [aiPathModal, setAiPathModal] = useState<{
    open: boolean
    workspaceRoot: string
    usedAi: boolean
    aiError?: string
    suggestions: PathMatchSuggestion[]
    scannedDirs: ScannedWorkspaceDir[]
  } | null>(null)

  const handleCheckPaths = useCallback(async () => {
    const useRemote = Boolean(selectedRemoteProfileId && isBuildHubConnected())
    if (!useRemote && !agentHealth) {
      toast.error('Cần kết nối Local Agent hoặc chọn PC đang Online trước.')
      return
    }
    if (!effectiveProfile.workspaceRoot.trim()) {
      toast.error('Nhập Workspace Root trước (vd: C:\\Work\\a1-factory).')
      return
    }
    setCheckingPaths(true)
    try {
      const pathsToCheck = schema.projects.map((p) => effectiveProfile.pathOverrides[p.id] || p.relativePath).filter(Boolean)
      const res = useRemote && selectedRemoteProfileId
        ? await sendBuildRpc<{
            workspaceRoot: string
            workspaceRootExists: boolean
            results: Record<string, { fullPath: string; exists: boolean }>
          }>(selectedRemoteProfileId, {
            type: 'check_paths',
            workspaceRoot: effectiveProfile.workspaceRoot,
            paths: pathsToCheck,
          })
        : await checkWorkspacePaths(effectiveProfile, pathsToCheck)
      setPathStatuses(res.results)
      if (!res.workspaceRootExists) {
        toast.error(`Workspace Root không tồn tại: ${res.workspaceRoot}`)
      } else {
        const okCount = Object.values(res.results).filter((r) => r.exists).length
        toast.success(`Tìm thấy ${okCount}/${pathsToCheck.length} thư mục project`)
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Lỗi kiểm tra thư mục')
    } finally {
      setCheckingPaths(false)
    }
  }, [agentHealth, effectiveProfile, schema.projects, selectedRemoteProfileId])

  const handleAiDetectPaths = useDetectBuildPaths({
    selectedRemoteProfileId,
    agentHealth,
    isMobileMode,
    onlineAgents,
    setPcPickerOpen,
    effectiveProfile,
    schema,
    setAiDetectingPaths,
    setPathStatuses,
    setAiPathModal,
  })

  const handleApplyAiDetectedPaths = useCallback(
    (selectedMap: Record<string, string>) => {
      const entries = Object.entries(selectedMap).filter(([, rel]) => rel.trim().length > 0)
      if (entries.length === 0) return
      const nextOverrides = { ...effectiveProfile.pathOverrides }
      const nextStatuses = { ...pathStatuses }
      const rootClean = effectiveProfile.workspaceRoot.trim().replace(/[\\/]+$/, '')
      const sep = rootClean.includes('\\') ? '\\' : '/'
      for (const [projectId, relPath] of entries) {
        nextOverrides[projectId] = relPath
        nextStatuses[relPath] = {
          fullPath: rootClean ? `${rootClean}${sep}${relPath.replace(/\//g, sep)}` : relPath,
          exists: true,
        }
      }
      updateActiveConfigBinding({ pathOverrides: nextOverrides })
      setPathStatuses(nextStatuses)
      setAiPathModal(null)
      toast.success(`Đã áp dụng ${entries.length} đường dẫn dự án (đã lưu theo profile)!`)
    },
    [effectiveProfile.pathOverrides, effectiveProfile.workspaceRoot, pathStatuses, updateActiveConfigBinding],
  )

  const cwdOptions = useMemo(() => {
    const opts: Array<{ label: string; value: string }> = []
    if (effectiveProfile.workspaceRoot.trim()) {
      opts.push({ label: '(Workspace Root)', value: effectiveProfile.workspaceRoot.trim() })
    }
    for (const p of schema.projects) {
      const rel = effectiveProfile.pathOverrides[p.id] || p.relativePath
      const cwd = resolveTargetCwd(effectiveProfile.workspaceRoot, rel, effectiveProfile.pathOverrides[p.id], effectiveProfile.envVars)
      if (cwd) opts.push({ label: `${p.name} (${rel || cwd})`, value: cwd })
    }
    return opts
  }, [effectiveProfile.workspaceRoot, effectiveProfile.pathOverrides, effectiveProfile.envVars, schema.projects])

  function handleSavePathOverride(projectId: string, nextPath: string) {
    const cleaned = nextPath.trim()
    const nextOverrides = { ...effectiveProfile.pathOverrides }
    if (cleaned) nextOverrides[projectId] = cleaned
    else delete nextOverrides[projectId]
    updateActiveConfigBinding({ pathOverrides: nextOverrides })
  }

  return {
    setPathStatuses, pathStatuses, checkingPaths, aiDetectingPaths, handleCheckPaths,
    handleAiDetectPaths, handleSavePathOverride, cwdOptions, aiPathModal, setAiPathModal,
    handleApplyAiDetectedPaths,
  }
}
