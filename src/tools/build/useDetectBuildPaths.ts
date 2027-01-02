import { useCallback } from 'react'
import toast from 'react-hot-toast'
import { callGemini } from '@/shared/utils/ai'
import {
  type BuildTemplateSchema
} from './buildTemplateSchema'
import {
  checkWorkspacePaths,type AgentHealthResponse,
  type BuildMachineProfile
} from './localBuildAgentClient'
import {
  type OnlinePcAgent
} from './buildApiClient'
import {
  isBuildHubConnected,
  sendBuildRpc
} from './buildHubSocket'
import {
  detectWorkspacePathsWithAi,
  type PathMatchSuggestion,
  type ProjectPathMatchInput,
  type ScannedWorkspaceDir,
} from './workspacePathAi'

interface Dependencies {
  selectedRemoteProfileId: string | null
  agentHealth: AgentHealthResponse | null
  isMobileMode: boolean
  onlineAgents: OnlinePcAgent[]
  setPcPickerOpen: React.Dispatch<React.SetStateAction<boolean>>
  effectiveProfile: BuildMachineProfile
  schema: BuildTemplateSchema
  setAiDetectingPaths: React.Dispatch<React.SetStateAction<boolean>>
  setPathStatuses: React.Dispatch<React.SetStateAction<Record<string, { fullPath: string; exists: boolean; }>>>
  setAiPathModal: React.Dispatch<React.SetStateAction<{ open: boolean; workspaceRoot: string; usedAi: boolean; aiError?: string; suggestions: PathMatchSuggestion[]; scannedDirs: ScannedWorkspaceDir[]; } | null>>
}

export function useDetectBuildPaths({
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
}: Dependencies) {
  const handleAiDetectPaths = useCallback(async () => {
    const useRemote = Boolean(selectedRemoteProfileId && isBuildHubConnected())
    if (!useRemote && !agentHealth) {
      if (isMobileMode || onlineAgents.length > 0) {
        setPcPickerOpen(true)
        toast('Hãy chọn PC đang Online để quét thư mục.', { icon: '💻' })
        return
      }
      toast.error('Cần kết nối Local Agent hoặc chọn PC đang Online trước.')
      return
    }
    if (!effectiveProfile.workspaceRoot.trim()) {
      toast.error('Nhập Workspace Root trước (vd: C:\\Work\\a1-factory).')
      return
    }
    if (schema.projects.length === 0) {
      toast.error('Template chưa có dự án nào để đối chiếu đường dẫn.')
      return
    }
    setAiDetectingPaths(true)
    try {
      const pathsToCheck = schema.projects.map((p) => effectiveProfile.pathOverrides[p.id] || p.relativePath).filter(Boolean)
      const scanRes = useRemote && selectedRemoteProfileId
        ? await sendBuildRpc<{
            workspaceRoot: string
            workspaceRootExists: boolean
            results: Record<string, { fullPath: string; exists: boolean }>
            scannedDirs?: ScannedWorkspaceDir[]
          }>(selectedRemoteProfileId, {
            type: 'check_paths',
            workspaceRoot: effectiveProfile.workspaceRoot,
            paths: pathsToCheck,
            scanDirs: true,
            maxDepth: 3,
            maxDirs: 200,
          })
        : await checkWorkspacePaths(effectiveProfile, pathsToCheck, {
            scanDirs: true,
            maxDepth: 3,
            maxDirs: 200,
          })

      setPathStatuses(scanRes.results)
      if (!scanRes.workspaceRootExists) {
        toast.error(`Workspace Root không tồn tại: ${scanRes.workspaceRoot}`)
        return
      }
      const scannedDirs = scanRes.scannedDirs || []
      if (scannedDirs.length === 0) {
        toast.error('Agent chưa trả về danh sách thư mục con — hãy cập nhật tool-build-agent.mjs mới nhất.')
        return
      }

      const projectInputs: ProjectPathMatchInput[] = schema.projects.map((p) => ({
        id: p.id,
        name: p.name,
        kind: p.kind,
        group: p.group || '',
        defaultRelativePath: p.relativePath || '',
        sampleCommand: p.envs[0]?.commands?.[0],
      }))

      const detected = await detectWorkspacePathsWithAi(
        projectInputs,
        scannedDirs,
        (systemPrompt, userContent) =>
          callGemini(systemPrompt, userContent, { temperature: 0.1, maxTokens: 1200 }),
      )

      setAiPathModal({
        open: true,
        workspaceRoot: scanRes.workspaceRoot,
        usedAi: detected.usedAi,
        aiError: detected.aiError,
        suggestions: detected.suggestions,
        scannedDirs,
      })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Lỗi AI quét đường dẫn')
    } finally {
      setAiDetectingPaths(false)
    }
  }, [agentHealth, effectiveProfile, isMobileMode, onlineAgents.length, schema.projects, selectedRemoteProfileId])

  return handleAiDetectPaths
}
