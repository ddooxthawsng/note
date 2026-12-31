import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import toast from 'react-hot-toast'
import { confirmDialog } from '@/shared/utils/dialog'
import {
  collectK8sImages,
  collectK8sImagesFromWebApi,
  updateK8sWorkloadImage,
  updateNoteEnvVarsSafely,
  type AgentHealthResponse,
  type BuildMachineProfile,
  type K8sEnvConfig,
  type ProfileConfigBinding,
} from '../localBuildAgentClient'
import {
  fetchCloudK8sMaterialFallback,
  type CloudK8sConfigMeta,
} from '../buildApiClient'
import {
  isBuildHubConnected,
  sendBuildRpc,
  sendTemplateLiveMessage,
} from '../buildHubSocket'
import {
  appendK8sVersionLog,
  applyOptimisticK8sImageUpdate,
  buildKubectlSetImageCommand,
  buildPreOverwriteLogEntry,
  buildRollbackPatchFromLog,
  clearK8sVersionLogs,
  clearRecentBuild,
  isLikelyKubeconfigContent,
  loadRecentBuilds,
  parseYamlImagesFromText,
  type K8sDiscoveredImage,
  type K8sDriftItem,
  type K8sVersionLogEntry,
  type RecentBuildRecord,
} from '../k8sVersionCheck'
import type { BuildTemplateSchema } from '../buildTemplateSchema'
import type { K8sEnvScanStatus } from '../components/K8sCheckPanel'

export interface UseBuildK8sManagerParams {
  activeNoteId: string
  activeProfile: BuildMachineProfile
  effectiveProfile: BuildMachineProfile
  schema: BuildTemplateSchema
  cloudK8sByEnv: Record<string, CloudK8sConfigMeta>
  agentHealth: AgentHealthResponse | null
  selectedRemoteProfileId: string | null
  isMobileMode: boolean
  canEditNote: boolean
  user: { email?: string | null; displayName?: string | null } | null
  templateCurrentVars: Record<string, string>
  k8sScanStatuses: Record<string, K8sEnvScanStatus>
  k8sScanSeqRef: MutableRefObject<Record<string, number>>
  handleScanK8sRef: MutableRefObject<
    (
      onlyEnvIds?: string | string[],
      opts?: { openModal?: boolean; silent?: boolean; showLoading?: boolean },
    ) => Promise<Record<string, K8sDiscoveredImage[]>>
  >
  updateActiveConfigBinding: (patch: Partial<ProfileConfigBinding>) => void
  setK8sDrawerOpen: (open: boolean) => void
  setK8sModalTab: (tab: string) => void
  setK8sModalOpen: (open: boolean) => void
  setK8sScanStatuses: Dispatch<SetStateAction<Record<string, K8sEnvScanStatus>>>
  setK8sImagesByEnv: Dispatch<SetStateAction<Record<string, K8sDiscoveredImage[]>>>
  setK8sLogs: (next: K8sVersionLogEntry[]) => void
  setSavingK8sOverwrite: (saving: boolean) => void
  setRecentBuilds: (next: Record<string, RecentBuildRecord>) => void
  setVarOverrides: Dispatch<SetStateAction<Record<string, string>>>
  setDeployingK8sKeys: Dispatch<SetStateAction<Set<string>>>
  loadNote: (targetId: string, silent?: boolean, bypassCache?: boolean) => Promise<void>
  handleCopyText: (text: string, label: string) => Promise<void>
}

export function useBuildK8sManager({
  activeNoteId,
  activeProfile,
  effectiveProfile,
  schema,
  cloudK8sByEnv,
  agentHealth,
  selectedRemoteProfileId,
  isMobileMode,
  canEditNote,
  user,
  templateCurrentVars,
  k8sScanStatuses,
  k8sScanSeqRef,
  handleScanK8sRef,
  updateActiveConfigBinding,
  setK8sDrawerOpen,
  setK8sModalTab,
  setK8sModalOpen,
  setK8sScanStatuses,
  setK8sImagesByEnv,
  setK8sLogs,
  setSavingK8sOverwrite,
  setRecentBuilds,
  setVarOverrides,
  setDeployingK8sKeys,
  loadNote,
  handleCopyText,
}: UseBuildK8sManagerParams) {
  const handleUpdateK8sEnvConfig = useCallback(
    (envId: string, patch: Partial<K8sEnvConfig>) => {
      const current = effectiveProfile.k8sConfigs?.[envId] ?? { path: '', sourceType: 'auto' as const }
      const nextConfigs: Record<string, K8sEnvConfig> = {
        ...(effectiveProfile.k8sConfigs ?? {}),
        [envId]: {
          ...current,
          ...patch,
        },
      }
      updateActiveConfigBinding({ k8sConfigs: nextConfigs })
    },
    [effectiveProfile.k8sConfigs, updateActiveConfigBinding],
  )

  const handleSaveK8sFiles = useCallback(
    async (envId: string, files: FileList) => {
      const fileArr = Array.from(files)
      if (fileArr.length === 0) return
      try {
        const parts: string[] = []
        let totalSize = 0
        for (const file of fileArr) {
          totalSize += file.size
          if (totalSize > 512 * 1024) {
            toast.error('File quá lớn (giới hạn 512 KB để lưu trong trình duyệt).')
            return
          }
          parts.push(await file.text())
        }
        const fileContent = parts.join('\n---\n')
        const fileName =
          fileArr.length === 1
            ? fileArr[0].name
            : `${fileArr.length} files (${fileArr[0].name}...)`
        handleUpdateK8sEnvConfig(envId, {
          fileName,
          fileContent,
          sourceType: 'auto',
        })
        const isKube = isLikelyKubeconfigContent(fileContent)
        const envLabel = schema.environments.find((e) => e.id === envId)?.label || envId
        toast.success(
          `Đã lưu ${isKube ? 'Kubeconfig' : 'Manifest YAML'} "${fileName}" cho ${envLabel} (chỉ lưu local).`,
        )
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Không đọc được file')
      }
    },
    [handleUpdateK8sEnvConfig, schema.environments],
  )

  const handleClearK8sFile = useCallback(
    (envId: string) => {
      handleUpdateK8sEnvConfig(envId, { fileName: undefined, fileContent: undefined })
      toast.success('Đã xoá file đã lưu.')
    },
    [handleUpdateK8sEnvConfig],
  )

  const handleScanK8s = useCallback(
    async (
      onlyEnvIds?: string | string[],
      opts?: { openModal?: boolean; silent?: boolean; showLoading?: boolean },
    ): Promise<Record<string, K8sDiscoveredImage[]>> => {
      const openModal = opts?.openModal !== false
      const silent = Boolean(opts?.silent)
      const showLoading = opts?.showLoading ?? !silent
      const requestedEnvIdList =
        onlyEnvIds === undefined
          ? null
          : Array.from(new Set((Array.isArray(onlyEnvIds) ? onlyEnvIds : [onlyEnvIds]).filter(Boolean)))
      const requestedEnvIdSet = requestedEnvIdList ? new Set(requestedEnvIdList) : null
      const targetEnvs = requestedEnvIdSet
        ? schema.environments.filter((e) => requestedEnvIdSet.has(e.id))
        : schema.environments
      const configured = targetEnvs.filter((e) => {
        const cfg = effectiveProfile.k8sConfigs?.[e.id]
        const cloud = cloudK8sByEnv[e.id]
        return Boolean((cfg?.fileContent || '').trim() || (cfg?.path || '').trim() || cloud?.hasContent)
      })
      if (configured.length === 0) {
        if (!silent) {
          setK8sDrawerOpen(true)
          toast('Hãy nhập file .kubeconfig / .yml cho môi trường trước khi quét.', {
            icon: '📌',
          })
        }
        return {}
      }

      if (openModal) {
        setK8sDrawerOpen(true)
        setK8sModalTab(
          requestedEnvIdList && requestedEnvIdList.length === 1 ? requestedEnvIdList[0] : 'all',
        )
        setK8sModalOpen(true)
      }

      const seqByEnv: Record<string, number> = {}
      for (const env of configured) {
        const nextSeq = (k8sScanSeqRef.current[env.id] ?? 0) + 1
        k8sScanSeqRef.current[env.id] = nextSeq
        seqByEnv[env.id] = nextSeq
      }

      if (showLoading) {
        setK8sScanStatuses((prev) => {
          const next = { ...prev }
          for (const env of configured) {
            next[env.id] = {
              ...(prev[env.id] ?? {}),
              loading: true,
              ...(!silent ? { error: undefined } : {}),
            }
          }
          return next
        })
      }

      const markEnvFailed = (envId: string, envSeq: number, msg: string) => {
        if (k8sScanSeqRef.current[envId] !== envSeq) return
        if (!silent) {
          setK8sScanStatuses((prev) => ({
            ...prev,
            [envId]: { ...(prev[envId] ?? {}), loading: false, error: msg },
          }))
        } else if (showLoading) {
          setK8sScanStatuses((prev) => ({
            ...prev,
            [envId]: { ...(prev[envId] ?? {}), loading: false },
          }))
        }
      }

      const collectedByEnv: Record<string, K8sDiscoveredImage[]> = {}
      let okEnvs = 0
      await Promise.all(
        configured.map(async (env) => {
          const envSeq = seqByEnv[env.id]
          const cfg: K8sEnvConfig = effectiveProfile.k8sConfigs?.[env.id] ?? { path: '', sourceType: 'auto' }
          const cloudMeta = cloudK8sByEnv[env.id]
          const hasLocalFile = Boolean((cfg.fileContent || '').trim())
          const hasLocalPath = Boolean((cfg.path || '').trim())
          const isCfgLocalManifestFile =
            hasLocalFile &&
            cfg.sourceType !== 'kubeconfig' &&
            cfg.sourceType !== 'web-api' &&
            !isLikelyKubeconfigContent(cfg.fileContent || '')

          const shouldUseRemoteCloud = Boolean(
            selectedRemoteProfileId &&
              isBuildHubConnected() &&
              !hasLocalFile &&
              !hasLocalPath &&
              cloudMeta?.hasContent,
          )
          const shouldUseRemoteLocal = Boolean(
            selectedRemoteProfileId &&
              isBuildHubConnected() &&
              !agentHealth &&
              (hasLocalFile || hasLocalPath) &&
              !isCfgLocalManifestFile &&
              cfg.sourceType !== 'web-api',
          )
          if (shouldUseRemoteCloud || shouldUseRemoteLocal) {
            try {
              const res = await sendBuildRpc<{
                detectedSourceType: 'kubeconfig' | 'manifest' | 'web-api'
                transport?: string
                resolvedPath: string
                contexts?: string[]
                images: K8sDiscoveredImage[]
              }>(selectedRemoteProfileId!, {
                type: 'k8s_collect',
                ...cfg,
                envCfg: cfg,
                ...(shouldUseRemoteCloud ? { cloudK8sRef: { configId: activeNoteId, envId: env.id } } : {}),
              })
              const images = res.images || []
              okEnvs += 1
              collectedByEnv[env.id] = images
              if (k8sScanSeqRef.current[env.id] === envSeq) {
                setK8sImagesByEnv((prev) => ({ ...prev, [env.id]: images }))
                setK8sScanStatuses((prev) => ({
                  ...prev,
                  [env.id]: {
                    loading: false,
                    detectedSourceType: res.detectedSourceType,
                    transport: res.transport,
                    resolvedPath: res.resolvedPath,
                    imageCount: images.length,
                    contexts: res.contexts,
                    scannedAt: Date.now(),
                  },
                }))
              }
              return
            } catch (err) {
              const msg = err instanceof Error ? err.message : 'Lỗi quét K8s từ xa'
              markEnvFailed(env.id, envSeq, msg)
              return
            }
          }

          let effectiveCfg = cfg
          if (!hasLocalFile && !hasLocalPath && cloudMeta?.hasContent && agentHealth) {
            try {
              const mat = await fetchCloudK8sMaterialFallback(activeNoteId, env.id)
              effectiveCfg = {
                path: mat.sourceType === 'web-api' ? mat.filePathHint || '' : '',
                sourceType: mat.sourceType,
                fileName: mat.fileName || undefined,
                fileContent: mat.fileContent,
                namespace: mat.namespace || undefined,
                context: mat.context || undefined,
              }
            } catch (err) {
              markEnvFailed(
                env.id,
                envSeq,
                err instanceof Error ? err.message : 'Không tải được kubeconfig cloud',
              )
              return
            }
          }

          const hasFile = Boolean((effectiveCfg.fileContent || '').trim())
          const isLocalManifestFile =
            hasFile &&
            effectiveCfg.sourceType !== 'kubeconfig' &&
            effectiveCfg.sourceType !== 'web-api' &&
            !isLikelyKubeconfigContent(effectiveCfg.fileContent || '')

          if (isLocalManifestFile) {
            try {
              const images = parseYamlImagesFromText(effectiveCfg.fileContent || '', effectiveCfg.fileName || 'saved.yml')
              okEnvs += 1
              collectedByEnv[env.id] = images
              if (k8sScanSeqRef.current[env.id] === envSeq) {
                setK8sImagesByEnv((prev) => ({ ...prev, [env.id]: images }))
                setK8sScanStatuses((prev) => ({
                  ...prev,
                  [env.id]: {
                    loading: false,
                    detectedSourceType: 'web-file',
                    transport: 'saved-file',
                    resolvedPath: effectiveCfg.fileName || 'saved.yml',
                    imageCount: images.length,
                    scannedAt: Date.now(),
                  },
                }))
              }
            } catch (err) {
              const msg = err instanceof Error ? err.message : 'Không đọc được file YAML đã lưu'
              markEnvFailed(env.id, envSeq, msg)
            }
            return
          }

          if (effectiveCfg.sourceType !== 'web-api' && !agentHealth) {
            markEnvFailed(
              env.id,
              envSeq,
              'Local Agent đang Offline. Hãy bấm "Mở Terminal" hoặc chọn PC Online để quét kubeconfig nội bộ.',
            )
            return
          }

          try {
            const res =
              effectiveCfg.sourceType === 'web-api'
                ? await collectK8sImagesFromWebApi(effectiveCfg)
                : await collectK8sImages(effectiveProfile, effectiveCfg)
            const images = res.images || []
            okEnvs += 1
            collectedByEnv[env.id] = images
            if (k8sScanSeqRef.current[env.id] === envSeq) {
              setK8sImagesByEnv((prev) => ({ ...prev, [env.id]: images }))
              setK8sScanStatuses((prev) => ({
                ...prev,
                [env.id]: {
                  loading: false,
                  detectedSourceType: res.detectedSourceType,
                  transport: res.transport,
                  resolvedPath: res.resolvedPath,
                  imageCount: images.length,
                  contexts: res.contexts,
                  scannedAt: Date.now(),
                },
              }))
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Lỗi quét K8s'
            markEnvFailed(env.id, envSeq, msg)
          }
        }),
      )

      if (!silent) {
        if (okEnvs > 0) {
          toast.success(`Đã quét K8s xong (${okEnvs}/${configured.length} môi trường)`)
        } else {
          toast.error('Không quét được môi trường K8s nào — xem chi tiết lỗi trong modal.')
        }
      }
      return collectedByEnv
    },
    [
      activeNoteId,
      agentHealth,
      cloudK8sByEnv,
      effectiveProfile,
      k8sScanSeqRef,
      schema.environments,
      selectedRemoteProfileId,
      setK8sDrawerOpen,
      setK8sImagesByEnv,
      setK8sModalOpen,
      setK8sModalTab,
      setK8sScanStatuses,
    ],
  )
  handleScanK8sRef.current = handleScanK8s

  const handleOverwriteFromK8s = useCallback(
    async (items: K8sDriftItem[]): Promise<boolean> => {
      if (!canEditNote) {
        toast.error('Bạn chỉ có quyền xem template này.')
        return false
      }
      const valid = items.filter((i) => i.k8sExtractedValue && i.status !== 'match' && i.status !== 'not-found')
      if (valid.length === 0) return false

      const revertOrPendingItems = valid.filter((i) => i.isRevertRisk || i.status === 'pending-deploy')
      if (revertOrPendingItems.length > 0) {
        const preview = revertOrPendingItems
          .map((i) => `${i.varKey}: ${i.templateValue} → ${i.k8sExtractedValue}`)
          .join(', ')
        const hasPendingOnly = revertOrPendingItems.every((i) => i.status === 'pending-deploy')
        const confirmed = await confirmDialog(
          hasPendingOnly
            ? 'Xác nhận ghi đè bản vừa build?'
            : 'Cảnh báo: Nguy cơ K8s bị rollback/revert!',
          hasPendingOnly
            ? `Có ${revertOrPendingItems.length} mục vừa build xong, chưa đẩy lên K8s (${preview}). Ghi đè sẽ đưa version về bản cũ đang chạy trên K8s (hệ thống vẫn lưu snapshot log). Bạn vẫn muốn tiếp tục?`
            : `Có ${revertOrPendingItems.length} mục template đang cao hơn K8s (${preview}). Hệ thống sẽ lưu snapshot log version cũ trước khi ghi đè. Bạn vẫn muốn tiếp tục?`,
          'Vẫn ghi đè',
        )
        if (!confirmed) return false
      }

      const sources = Array.from(
        new Set(
          valid
            .map((i) => k8sScanStatuses[i.envId]?.resolvedPath || effectiveProfile.k8sConfigs?.[i.envId]?.path || '')
            .filter(Boolean),
        ),
      )

      const logEntry = buildPreOverwriteLogEntry({
        action: 'k8s-overwrite',
        profileId: effectiveProfile.id,
        profileName: effectiveProfile.name,
        noteId: activeNoteId,
        sources,
        items: valid,
      })
      setK8sLogs(appendK8sVersionLog(logEntry))

      const updates: Record<string, string> = {}
      for (const item of valid) {
        if (item.k8sExtractedValue) updates[item.varKey] = item.k8sExtractedValue
      }

      setSavingK8sOverwrite(true)
      try {
        const res = await updateNoteEnvVarsSafely(
          activeNoteId,
          updates,
          user?.email ?? user?.displayName ?? null,
        )
        for (const k of Object.keys(updates)) {
          clearRecentBuild(activeNoteId, k)
        }
        setRecentBuilds(loadRecentBuilds(activeNoteId))
        setVarOverrides((prev) => {
          const next = { ...prev }
          for (const k of Object.keys(updates)) delete next[k]
          return next
        })
        await loadNote(activeNoteId, true)
        toast.success(
          `Đã lưu log ver trước & ghi đè ${res.changedCount} biến từ K8s${res.linkedSynced ? ' (+ đồng bộ Note gốc)' : ''}!`,
        )
        return true
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Lỗi ghi đè version từ K8s (đã giữ snapshot log)')
        return false
      } finally {
        setSavingK8sOverwrite(false)
      }
    },
    [
      activeNoteId,
      canEditNote,
      effectiveProfile.id,
      effectiveProfile.k8sConfigs,
      effectiveProfile.name,
      k8sScanStatuses,
      loadNote,
      setK8sLogs,
      setRecentBuilds,
      setSavingK8sOverwrite,
      setVarOverrides,
      user?.displayName,
      user?.email,
    ],
  )

  const handleRestoreK8sLog = useCallback(
    async (entry: K8sVersionLogEntry) => {
      if (!canEditNote) {
        toast.error('Bạn chỉ có quyền xem template này.')
        return
      }
      const patch = buildRollbackPatchFromLog(entry)
      const keys = Object.keys(patch)
      if (keys.length === 0) return

      const confirmed = await confirmDialog(
        'Khôi phục version trước?',
        `Khôi phục ${keys.length} biến về giá trị trước bản ghi lúc ${new Date(entry.createdAt).toLocaleString('vi-VN')}? Hệ thống sẽ lưu thêm 1 bản ghi rollback trước khi ghi lại.`,
        'Khôi phục',
      )
      if (!confirmed) return

      const restoreLog = buildPreOverwriteLogEntry({
        action: 'rollback-restore',
        profileId: activeProfile.id,
        profileName: activeProfile.name,
        noteId: activeNoteId,
        sources: entry.sources,
        changes: entry.changes.map((ch) => ({
          varKey: ch.varKey,
          projectName: ch.projectName,
          envId: ch.envId,
          envLabel: ch.envLabel,
          previousValue: templateCurrentVars[ch.varKey] ?? ch.nextValue,
          nextValue: ch.previousValue,
          wasRevertRisk: false,
        })),
      })
      setK8sLogs(appendK8sVersionLog(restoreLog))

      setSavingK8sOverwrite(true)
      try {
        const res = await updateNoteEnvVarsSafely(
          activeNoteId,
          patch,
          user?.email ?? user?.displayName ?? null,
        )
        await loadNote(activeNoteId, true)
        toast.success(
          `Đã khôi phục ${res.changedCount} biến về version trước${res.linkedSynced ? ' (+ đồng bộ Note gốc)' : ''}!`,
        )
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Lỗi khôi phục version trước')
      } finally {
        setSavingK8sOverwrite(false)
      }
    },
    [
      activeNoteId,
      activeProfile.id,
      activeProfile.name,
      canEditNote,
      loadNote,
      setK8sLogs,
      setSavingK8sOverwrite,
      templateCurrentVars,
      user?.displayName,
      user?.email,
    ],
  )

  const handleClearK8sLogs = useCallback(() => {
    clearK8sVersionLogs()
    setK8sLogs([])
    toast.success('Đã xoá lịch sử log K8s trên trình duyệt này.')
  }, [setK8sLogs])

  const handleDeployK8sImage = useCallback(
    async (item: K8sDriftItem) => {
      if (!item.workload || !item.targetImage) {
        toast.error('Thiếu thông tin workload hoặc image đích.')
        return
      }
      const envCfg = effectiveProfile.k8sConfigs?.[item.envId] ?? { path: '', sourceType: 'auto' as const }
      const cloudMeta = cloudK8sByEnv[item.envId]
      const hasKubeFile = Boolean(envCfg.fileContent?.trim() && isLikelyKubeconfigContent(envCfg.fileContent))
      const hasLocalSource = Boolean((envCfg.sourceType === 'web-api' && envCfg.path?.trim()) || envCfg.path?.trim() || hasKubeFile)
      const canDeploy = hasLocalSource || Boolean(cloudMeta?.hasContent)
      if (!canDeploy) {
        toast.error(`Môi trường ${item.envLabel} chưa nhập kubeconfig hoặc URL K8s API để cập nhật trực tiếp.`)
        return
      }
      const useRemote = Boolean(selectedRemoteProfileId && isBuildHubConnected() && (!hasLocalSource || isMobileMode))
      if (!useRemote && envCfg.sourceType !== 'web-api' && !agentHealth) {
        toast.error('Local Agent đang Offline. Hãy mở Local Agent, chọn PC Online hoặc copy lệnh kubectl.')
        return
      }

      const nsDisplay = item.namespace || envCfg.namespace || 'default'
      const containerDisplay = item.container || '(container đầu tiên)'
      const confirmed = await confirmDialog(
        'Cập nhật K8s Deployment?',
        `Cập nhật ${item.workload} (ns: ${nsDisplay}, container: ${containerDisplay})\ntừ: ${item.k8sImage || item.k8sTag || '?'}\nlên: ${item.targetImage}`,
        'Update K8s',
      )
      if (!confirmed) return

      const key = `${item.projectId}::${item.envId}::${item.varKey}`
      setDeployingK8sKeys((prev) => {
        const next = new Set(prev)
        next.add(key)
        return next
      })
      try {
        let res: {
          ok: boolean
          alreadySynced?: boolean
          syncState?: string
          transport: string
          workload: string
          image: string
        }
        if (useRemote && selectedRemoteProfileId) {
          const effectiveCfg = hasLocalSource ? envCfg : { path: '', sourceType: 'auto' as const }
          res = await sendBuildRpc(selectedRemoteProfileId, {
            type: 'k8s_set_image',
            ...effectiveCfg,
            envCfg: effectiveCfg,
            cloudK8sRef: !hasLocalSource && cloudMeta?.hasContent ? { configId: activeNoteId, envId: item.envId } : undefined,
            workload: item.workload,
            namespace: item.namespace || envCfg.namespace,
            container: item.container,
            image: item.targetImage,
          })
        } else {
          let deployCfg = envCfg
          if (!hasLocalSource && cloudMeta?.hasContent) {
            const mat = await fetchCloudK8sMaterialFallback(activeNoteId, item.envId)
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
            workload: item.workload,
            namespace: item.namespace || deployCfg.namespace,
            container: item.container,
            image: item.targetImage,
          })
        }
        const syncState = res.syncState || (res.alreadySynced ? 'already-synced' : 'updated')
        if (syncState === 'already-synced') {
          toast.success(`Ver ${item.templateFullTag} đã đồng bộ K8s ✓ (không patch lại)`)
        } else if (syncState === 'cluster-ahead') {
          toast(`K8s đang chạy bản mới hơn (${res.image}), bỏ qua để tránh hạ ver.`, { icon: '⚠️' })
        } else {
          const deployLog = buildPreOverwriteLogEntry({
            action: 'k8s-deploy',
            profileId: effectiveProfile.id,
            profileName: effectiveProfile.name,
            noteId: activeNoteId,
            sources: [envCfg.path || envCfg.fileName || cloudMeta?.fileName || ''],
            changes: [
              {
                varKey: item.varKey,
                projectName: item.projectName,
                envId: item.envId,
                envLabel: item.envLabel,
                previousValue: item.k8sTag || item.k8sExtractedValue || '?',
                nextValue: item.templateFullTag,
                k8sTag: item.templateFullTag,
                wasRevertRisk: false,
              },
            ],
          })
          setK8sLogs(appendK8sVersionLog(deployLog))
          toast.success(`Đã cập nhật ${res.workload} → ${item.templateFullTag} (${res.transport})!`)
        }
        sendTemplateLiveMessage({
          type: 'k8s_synced',
          projectId: item.projectId,
          envId: item.envId,
          versionTag: item.templateFullTag,
          syncState,
          machineName: effectiveProfile.name,
        })
        clearRecentBuild(activeNoteId, item.varKey)
        setRecentBuilds(loadRecentBuilds(activeNoteId))
        setK8sImagesByEnv((prev) => ({
          ...prev,
          [item.envId]: applyOptimisticK8sImageUpdate(prev[item.envId] ?? [], {
            workload: item.workload!,
            namespace: item.namespace || envCfg.namespace,
            container: item.container,
            image: res.image || item.targetImage!,
          }),
        }))
        void handleScanK8s(item.envId, { openModal: false, silent: true })
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Lỗi cập nhật image trên K8s')
      } finally {
        setDeployingK8sKeys((prev) => {
          if (!prev.has(key)) return prev
          const next = new Set(prev)
          next.delete(key)
          return next
        })
      }
    },
    [
      activeNoteId,
      agentHealth,
      cloudK8sByEnv,
      effectiveProfile,
      handleScanK8s,
      isMobileMode,
      selectedRemoteProfileId,
      setDeployingK8sKeys,
      setK8sImagesByEnv,
      setK8sLogs,
      setRecentBuilds,
    ],
  )

  const handleCopyKubectlCommand = useCallback(
    (item: K8sDriftItem) => {
      if (!item.workload || !item.targetImage) return
      const envCfg = effectiveProfile.k8sConfigs?.[item.envId]
      const cmd = buildKubectlSetImageCommand({
        workload: item.workload,
        container: item.container,
        image: item.targetImage,
        namespace: item.namespace || envCfg?.namespace,
        kubeconfigPath:
          envCfg && envCfg.sourceType !== 'web-api' && envCfg.sourceType !== 'web-file'
            ? envCfg.path
            : undefined,
        context: envCfg?.context,
      })
      void handleCopyText(cmd, `lệnh kubectl ${item.projectName}`)
    },
    [effectiveProfile.k8sConfigs, handleCopyText],
  )

  return {
    handleUpdateK8sEnvConfig,
    handleSaveK8sFiles,
    handleClearK8sFile,
    handleScanK8s,
    handleOverwriteFromK8s,
    handleRestoreK8sLog,
    handleClearK8sLogs,
    handleDeployK8sImage,
    handleCopyKubectlCommand,
  }
}
