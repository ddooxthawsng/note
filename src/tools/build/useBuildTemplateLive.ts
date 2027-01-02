import { useEffect } from 'react'
import toast from 'react-hot-toast'
import { CLIENT_TAB_ID } from '@/shared/lib/localCache'
import type { Note } from '@/tools/notes/types/note'
import {
  parseStructuredTemplateJson,
  patchSchemaVariables,serializeBuildTemplateSchema
} from './buildTemplateSchema'
import {
  fetchBuildBootstrap,fetchTemplateVersionsFast,type CloudK8sConfigMeta
} from './buildApiClient'
import {
  connectBuildTemplateLive,type ActiveBuildPresence
} from './buildHubSocket'
import {
  type K8sDiscoveredImage
} from './k8sVersionCheck'
import type { RemoteTemplateVarChange } from './buildSyncEngine'
interface Options {
  activeNoteId: string
  userId: string | null
  versionsEtagRef: React.MutableRefObject<string | null>
  setActiveBuilds: React.Dispatch<React.SetStateAction<ActiveBuildPresence[]>>
  loadNote: (targetId: string, silent?: boolean, bypassCache?: boolean) => Promise<void>
  buildFinishFallbackTimerRef: React.MutableRefObject<number | null>
  lastVersionEventAtRef: React.MutableRefObject<number>
  setCloudK8sConfigs: React.Dispatch<React.SetStateAction<CloudK8sConfigMeta[]>>
  noteRef: React.MutableRefObject<Note | null>
  setNote: React.Dispatch<React.SetStateAction<Note | null>>
  reconcileIncomingTemplateVars: (nextVars: Record<string, string>) => RemoteTemplateVarChange[]
  handleScanK8sRef: React.MutableRefObject<(onlyEnvIds?: string | string[], opts?: { openModal?: boolean; silent?: boolean; showLoading?: boolean; }) => Promise<Record<string, K8sDiscoveredImage[]>>>
}

export function useBuildTemplateLive({
  activeNoteId,
  userId,
  versionsEtagRef,
  setActiveBuilds,
  loadNote,
  buildFinishFallbackTimerRef,
  lastVersionEventAtRef,
  setCloudK8sConfigs,
  noteRef,
  setNote,
  reconcileIncomingTemplateVars,
  handleScanK8sRef,
}: Options) {
  useEffect(() => {
    if (!activeNoteId || !userId) return
    versionsEtagRef.current = null
    setActiveBuilds([])
    let wasDisconnected = false
    const unsubTpl = connectBuildTemplateLive(activeNoteId, {
      onConnectionChange: (connected) => {
        if (!connected) {
          wasDisconnected = true
          return
        }
        if (wasDisconnected) {
          wasDisconnected = false
          void loadNote(activeNoteId, true, true)
        }
      },
      onActiveBuildsSnapshot: (builds) => setActiveBuilds(builds),
      onBuildStarted: (build) =>
        setActiveBuilds((prev) => [
          ...prev.filter((b) => !(b.projectId === build.projectId && b.envId === build.envId)),
          build,
        ]),
      onBuildFinished: ({ projectId, envId, status }) => {
        setActiveBuilds((prev) =>
          prev.filter((b) => !(b.projectId === projectId && b.envId === envId)),
        )
        if (status === 'success') {
          const finishedAt = Date.now()
          if (buildFinishFallbackTimerRef.current !== null) {
            window.clearTimeout(buildFinishFallbackTimerRef.current)
          }
          buildFinishFallbackTimerRef.current = window.setTimeout(() => {
            buildFinishFallbackTimerRef.current = null
            if (lastVersionEventAtRef.current >= finishedAt) return
            void fetchTemplateVersionsFast(activeNoteId, versionsEtagRef.current)
              .then((fast) => {
                if (!fast.notModified) {
                  versionsEtagRef.current = fast.etag
                  void loadNote(activeNoteId, true, true)
                }
              })
              .catch(() => {})
          }, 1500)
        }
      },
      onVersionUpdated: (payload) => {
        if (payload.reason === 'k8s-config-updated' || payload.reason === 'k8s-config-deleted') {
          void fetchBuildBootstrap(userId, { force: true })
            .then((fresh) => {
              setCloudK8sConfigs(fresh.k8sConfigs || [])
            })
            .catch(() => {})
          return
        }
        lastVersionEventAtRef.current = Date.now()
        if (buildFinishFallbackTimerRef.current !== null) {
          window.clearTimeout(buildFinishFallbackTimerRef.current)
          buildFinishFallbackTimerRef.current = null
        }
        versionsEtagRef.current = null
        if (payload.actorClientId === CLIENT_TAB_ID) return
        if (payload.variables && Object.keys(payload.variables).length > 0 && noteRef.current?.id === activeNoteId) {
          const currentNote = noteRef.current
          if ((payload.updatedAt ?? 0) >= (currentNote.updatedAt ?? 0)) {
            const parsed = parseStructuredTemplateJson(currentNote.content || '')
            if (parsed) {
              const patched = patchSchemaVariables(parsed, payload.variables)
              if (patched.changedCount > 0) {
                const optimisticNote: Note = {
                  ...currentNote,
                  content: serializeBuildTemplateSchema(patched.schema),
                  updatedAt: payload.updatedAt ?? currentNote.updatedAt,
                  lastEditedBy: payload.lastEditedBy ?? currentNote.lastEditedBy,
                }
                setNote(optimisticNote)
              }
            }
            const changed = reconcileIncomingTemplateVars(payload.variables)
            if (payload.reason === 'revert') {
              toast('Một máy khác vừa hoàn tác version — đã tự đồng bộ!', { icon: '↩️' })
            } else if (changed.length > 0) {
              const preview = changed
                .slice(0, 3)
                .map((c) => `${c.key}=${c.nextValue}`)
                .join(', ')
              const extra = changed.length > 3 ? ` +${changed.length - 3}` : ''
              toast(`Đã đồng bộ version mới: ${preview}${extra}`, { icon: '🔄' })
            }
          }
        } else if (payload.reason === 'revert') {
          toast('Một máy khác vừa hoàn tác version — đã tự đồng bộ!', { icon: '↩️' })
        }
        void loadNote(activeNoteId, true, true)
      },
      onK8sSynced: (payload) => {
        if (payload.actorClientId === CLIENT_TAB_ID) return
        toast(`K8s ${payload.envId.toUpperCase()} đã đồng bộ ${payload.versionTag || ''}`, { icon: '✓' })
        void handleScanK8sRef.current(payload.envId, { openModal: false, silent: true })
      },
    })
    return () => {
      if (buildFinishFallbackTimerRef.current !== null) {
        window.clearTimeout(buildFinishFallbackTimerRef.current)
        buildFinishFallbackTimerRef.current = null
      }
      unsubTpl()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeNoteId, userId])
}
