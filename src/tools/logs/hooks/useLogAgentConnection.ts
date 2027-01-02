import { useCallback, useEffect, useMemo, useState } from 'react'
import toast from 'react-hot-toast'
import {
  fetchBuildBootstrap,
  getCachedBuildBootstrap,
  type CloudK8sConfigMeta,
  type OnlinePcAgent,
} from '@/tools/build/buildApiClient'
import { connectBuildHub } from '@/tools/build/buildHubSocket'
import {
  connectOrAutoPairAgent,
  getActiveProfile,
  loadBuildToolStore,
} from '@/tools/build/localBuildAgentClient'
import {
  isAgentVersionAtLeast, type K8sLogTransport
} from '../k8sLogClient'

import type { UseLogK8sStreamParams } from './useLogK8sStream'

export function useLogAgentConnection(
  user: UseLogK8sStreamParams['user'],
  hasBuildToolPerm: boolean,
  setSelectedConfigId: React.Dispatch<React.SetStateAction<string>>,
) {
  const [k8sConfigs, setK8sConfigs] = useState<CloudK8sConfigMeta[]>([])
  const [onlineAgents, setOnlineAgents] = useState<OnlinePcAgent[]>([])
  const [selectedRelayProfileId, setSelectedRelayProfileId] = useState('')
  const [localAgentHealth, setLocalAgentHealth] = useState<{
    connected: boolean
    agentUrl: string
    token: string
    version?: string
  }>({ connected: false, agentUrl: 'http://127.0.0.1:17420', token: '' })
  const [needsAgentUpgrade, setNeedsAgentUpgrade] = useState(false)

  const connectLocal = useCallback(async () => {
    const store = loadBuildToolStore(user?.uid)
    const active = getActiveProfile(store)
    try {
      const { health, pairedToken } = await connectOrAutoPairAgent(active)
      const token = pairedToken || active.token
      setLocalAgentHealth({
        connected: true,
        agentUrl: active.agentUrl,
        token,
        version: health.version,
      })
      setNeedsAgentUpgrade(!isAgentVersionAtLeast(health.version, '2.1.0'))
      toast.success(`Đã kết nối Local Agent v${health.version}`)
    } catch (err) {
      setLocalAgentHealth((prev) => ({ ...prev, connected: false }))
      toast.error(`Không kết nối được Local Agent: ${(err as Error).message}`)
    }
  }, [user?.uid])

  const userId = user?.uid ?? null
  useEffect(() => {
    if (!userId || !hasBuildToolPerm) return
    let cancelled = false

    const applyConfigs = (configs: CloudK8sConfigMeta[]) => {
      setK8sConfigs(configs)
      setSelectedConfigId((prev) =>
        prev && configs.some((c) => c.configId === prev) ? prev : configs[0]?.configId || '',
      )
    }

    void getCachedBuildBootstrap(userId).then((cached) => {
      if (!cancelled && cached) applyConfigs(cached.k8sConfigs || [])
    })
    void fetchBuildBootstrap(userId)
      .then((boot) => {
        if (cancelled) return
        applyConfigs(boot.k8sConfigs || [])
        setOnlineAgents(boot.onlineAgents || [])
        if (boot.onlineAgents?.length > 0) {
          setSelectedRelayProfileId((prev) => prev || boot.onlineAgents[0].profileId)
        }
      })
      .catch(() => undefined)

    // Probe local agent silently
    const store = loadBuildToolStore(userId)
    const active = getActiveProfile(store)
    if (active.token) {
      void connectOrAutoPairAgent(active)
        .then(({ health, pairedToken }) => {
          if (cancelled) return
          setLocalAgentHealth({
            connected: true,
            agentUrl: active.agentUrl,
            token: pairedToken || active.token,
            version: health.version,
          })
          setNeedsAgentUpgrade(!isAgentVersionAtLeast(health.version, '2.1.0'))
        })
        .catch(() => undefined)
    }

    const unsubHub = connectBuildHub(userId, {
      onAgentsOnline: (agents) => {
        setOnlineAgents(agents)
        setSelectedRelayProfileId((prev) =>
          agents.some((a) => a.profileId === prev) ? prev : agents[0]?.profileId || '',
        )
      },
    })

    return () => {
      cancelled = true
      unsubHub()
    }
  }, [hasBuildToolPerm, userId])

  const transport: K8sLogTransport | null = useMemo(() => {
    if (localAgentHealth.connected) {
      return {
        kind: 'local',
        agentUrl: localAgentHealth.agentUrl,
        token: localAgentHealth.token,
        agentVersion: localAgentHealth.version,
      }
    }
    if (user && selectedRelayProfileId && onlineAgents.some((a) => a.profileId === selectedRelayProfileId)) {
      const a = onlineAgents.find((x) => x.profileId === selectedRelayProfileId)!
      return {
        kind: 'cloud-relay',
        userId: user.uid,
        profileId: a.profileId,
        machineName: a.machineName,
        agentVersion: a.agentVersion ?? undefined,
      }
    }
    return null
  }, [localAgentHealth, onlineAgents, selectedRelayProfileId, user])

  const transportMode: 'local' | 'cloud-relay' | 'none' = transport ? transport.kind : 'none'

  const activeRelayAgent = useMemo(
    () => onlineAgents.find((a) => a.profileId === selectedRelayProfileId) ?? null,
    [onlineAgents, selectedRelayProfileId],
  )

  const connDotClass =
    transportMode === 'local'
      ? 'bg-emerald-500'
      : transportMode === 'cloud-relay'
        ? 'bg-sky-500'
        : 'bg-amber-500'

  const connAgentShort =
    transportMode === 'local'
      ? `Local${localAgentHealth.version ? ` v${localAgentHealth.version.split('.').slice(0, 2).join('.')}` : ''}`
      : transportMode === 'cloud-relay'
        ? activeRelayAgent?.machineName || 'Relay'
        : 'Offline'

  return {
    k8sConfigs, onlineAgents, selectedRelayProfileId, setSelectedRelayProfileId,
    localAgentHealth, setLocalAgentHealth, needsAgentUpgrade, setNeedsAgentUpgrade,
    transport, transportMode, activeRelayAgent, connectLocal, connDotClass, connAgentShort,
  }
}
