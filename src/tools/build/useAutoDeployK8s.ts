import { useCallback } from 'react'
import toast from 'react-hot-toast'
import {
  type BuildTemplateSchema,
  type TemplateProject
} from './buildTemplateSchema'
import {
  updateK8sWorkloadImage,type BuildMachineProfile
} from './localBuildAgentClient'
import {
  fetchCloudK8sMaterialFallback,type CloudK8sConfigMeta
} from './buildApiClient'
import {
  isBuildHubConnected,
  sendBuildRpc,
  sendTemplateLiveMessage
} from './buildHubSocket'
import {
  resolveTargetedK8sFastPath
} from './buildSyncEngine'
import {
  applyOptimisticK8sImageUpdate,
  clearRecentBuild,
  compareSchemaWithK8sImages,loadRecentBuilds,type K8sDiscoveredImage,
  type K8sDriftItem,type RecentBuildRecord
} from './k8sVersionCheck'

interface Dependencies {
  autoDeployK8s: boolean
  k8sDriftByProject: Record<string, Record<string, K8sDriftItem>>
  handleScanK8sRef: React.MutableRefObject<(onlyEnvIds?: string | string[], opts?: { openModal?: boolean; silent?: boolean; showLoading?: boolean; }) => Promise<Record<string, K8sDiscoveredImage[]>>>
  templateCurrentVars: Record<string, string>
  schema: BuildTemplateSchema
  activeNoteId: string
  effectiveProfile: BuildMachineProfile
  cloudK8sByEnv: Record<string, CloudK8sConfigMeta>
  selectedRemoteProfileId: string | null
  setRecentBuilds: React.Dispatch<React.SetStateAction<Record<string, RecentBuildRecord>>>
  setK8sImagesByEnv: React.Dispatch<React.SetStateAction<Record<string, K8sDiscoveredImage[]>>>
}

export function useAutoDeployK8s({
  autoDeployK8s,
  k8sDriftByProject,
  handleScanK8sRef,
  templateCurrentVars,
  schema,
  activeNoteId,
  effectiveProfile,
  cloudK8sByEnv,
  selectedRemoteProfileId,
  setRecentBuilds,
  setK8sImagesByEnv,
}: Dependencies) {
  const autoDeployCompletedEnv = useCallback(
    async (
      project: TemplateProject,
      envId: string,
      builtFullTag: string,
      updatedVars?: Record<string, string>,
    ) => {
      if (!autoDeployK8s) return
      let drift: K8sDriftItem | undefined = k8sDriftByProject[project.id]?.[envId]
      let fastPath = resolveTargetedK8sFastPath(drift)
      let scannedThisCall = false
      if (!fastPath.canSkipScan || !fastPath.workload) {
        const scannedByEnv = await handleScanK8sRef.current(envId, {
          openModal: false,
          silent: true,
          showLoading: true,
        })
        scannedThisCall = true
        if (scannedByEnv[envId]?.length) {
          const mergedVars = { ...templateCurrentVars, ...(updatedVars ?? {}) }
          const freshDrifts = compareSchemaWithK8sImages(
            schema,
            mergedVars,
            { [envId]: scannedByEnv[envId] },
            { recentBuilds: loadRecentBuilds(activeNoteId) },
          )
          drift = freshDrifts.find((d) => d.projectId === project.id && d.envId === envId)
          fastPath = resolveTargetedK8sFastPath(drift)
        }
        if (!fastPath.canSkipScan || !fastPath.workload) {
          toast(
            `Tự đẩy K8s: đã quét ${envId.toUpperCase()} nhưng chưa tìm thấy workload khớp với ${project.name}.`,
            { icon: '⚠️' },
          )
          return
        }
      }
      const envCfg = effectiveProfile.k8sConfigs?.[envId] ?? { path: '', sourceType: 'auto' as const }
      const cloudMeta = cloudK8sByEnv[envId]
      const hasLocal = Boolean((envCfg.fileContent || '').trim() || (envCfg.path || '').trim())
      if (!hasLocal && !cloudMeta?.hasContent) return
      const targetImage = drift?.k8sRepo ? `${drift.k8sRepo}:${builtFullTag}` : drift?.targetImage
      if (!targetImage) return
      try {
        let res: { alreadySynced?: boolean; syncState?: string; workload: string; image: string }
        if (selectedRemoteProfileId && isBuildHubConnected()) {
          const effectiveCfg = hasLocal ? envCfg : { path: '', sourceType: 'auto' as const }
          res = await sendBuildRpc(selectedRemoteProfileId, {
            type: 'k8s_set_image',
            ...effectiveCfg,
            envCfg: effectiveCfg,
            cloudK8sRef: !hasLocal && cloudMeta?.hasContent ? { configId: activeNoteId, envId } : undefined,
            workload: fastPath.workload,
            namespace: fastPath.namespace || envCfg.namespace,
            container: fastPath.container,
            image: targetImage,
          })
        } else {
          let deployCfg = envCfg
          if (!hasLocal && cloudMeta?.hasContent) {
            const mat = await fetchCloudK8sMaterialFallback(activeNoteId, envId)
            deployCfg = {
              path: mat.sourceType === 'web-api' ? mat.filePathHint || '' : '',
              sourceType: mat.sourceType,
              fileName: mat.fileName || undefined,
              fileContent: mat.fileContent,
              namespace: mat.namespace || undefined,
              context: mat.context || undefined,
            }
          }
          res = await updateK8sWorkloadImage(effectiveProfile, deployCfg, {
            workload: fastPath.workload,
            namespace: fastPath.namespace || deployCfg.namespace,
            container: fastPath.container,
            image: targetImage,
          })
        }
        const state = res.syncState || (res.alreadySynced ? 'already-synced' : 'updated')
        if (state === 'already-synced') {
          toast.success(`Ver ${builtFullTag} đã đồng bộ K8s ✓ (không patch lại)`)
        } else if (state === 'cluster-ahead') {
          toast(`K8s đang chạy bản mới hơn (${res.image}), bỏ qua tự đẩy!`, { icon: '⚠️' })
        } else {
          toast.success(`Đã tự đẩy K8s: ${res.workload} → ${builtFullTag} ✓`)
        }
        if (drift?.varKey) {
          clearRecentBuild(activeNoteId, drift.varKey)
          setRecentBuilds(loadRecentBuilds(activeNoteId))
        }
        sendTemplateLiveMessage({
          type: 'k8s_synced',
          projectId: project.id,
          envId,
          versionTag: builtFullTag,
          syncState: state,
          machineName: effectiveProfile.name,
        })
        setK8sImagesByEnv((prev) => ({
          ...prev,
          [envId]: applyOptimisticK8sImageUpdate(prev[envId] ?? [], {
            workload: fastPath.workload!,
            namespace: fastPath.namespace || envCfg.namespace,
            container: fastPath.container,
            image: res.image || targetImage,
          }),
        }))
        void handleScanK8sRef.current(envId, { openModal: false, silent: true })
      } catch (err) {
        toast.error(`Tự đẩy K8s lỗi: ${err instanceof Error ? err.message : 'không rõ lỗi'}`)
        if (!scannedThisCall) {
          void handleScanK8sRef.current(envId, { openModal: false, silent: true, showLoading: true })
        }
      }
    },
    [activeNoteId, autoDeployK8s, cloudK8sByEnv, effectiveProfile, k8sDriftByProject, schema, selectedRemoteProfileId, templateCurrentVars],
  )

  return autoDeployCompletedEnv
}
