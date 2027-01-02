import { useMemo } from 'react'
import {
  type CloudSharedEnvItem, type OnlinePcAgent
} from '@/tools/build/buildApiClient'
import type { TokenPresetDraft } from '@/tools/build/components/ApiTokenPresetBar'
import { isAgentVersionAtLeast, type AgentTransport as K8sLogTransport } from '@/shared/agent/agentTransport'

interface Options {
  selectedRemoteProfileId: string | null
  onlineAgents: OnlinePcAgent[]
  localAgentConnected: boolean
  currentUserId: string
  localAgentUrl: string
  localAgentToken: string
  localAgentVersion: string | undefined
  sharedEnv: CloudSharedEnvItem[]
  templateVars: Record<string, string>
  profileEnvVars: Record<string, string>
  draft: TokenPresetDraft
}

export function useAuthTransport({
  selectedRemoteProfileId, onlineAgents, localAgentConnected, currentUserId, localAgentUrl,
  localAgentToken, localAgentVersion, sharedEnv, templateVars, profileEnvVars, draft,
}: Options) {
  const activeRemoteAgent = useMemo(
    () =>
      selectedRemoteProfileId
        ? onlineAgents.find((a) => a.profileId === selectedRemoteProfileId) ?? null
        : null,
    [onlineAgents, selectedRemoteProfileId],
  )
  const hasActiveTarget = Boolean(activeRemoteAgent || localAgentConnected)

  const k8sTransport = useMemo<K8sLogTransport | null>(() => {
    if (activeRemoteAgent) {
      return {
        kind: 'cloud-relay',
        userId: currentUserId,
        profileId: activeRemoteAgent.profileId,
        machineName: activeRemoteAgent.machineName,
        agentVersion: activeRemoteAgent.agentVersion ?? undefined,
      }
    }
    if (localAgentConnected) {
      return {
        kind: 'local',
        agentUrl: localAgentUrl,
        token: localAgentToken,
        agentVersion: localAgentVersion,
      }
    }
    return null
  }, [
    activeRemoteAgent,
    currentUserId,
    localAgentConnected,
    localAgentToken,
    localAgentUrl,
    localAgentVersion,
  ])

  const effectiveAgentVersion = activeRemoteAgent?.agentVersion ?? localAgentVersion
  const needsPodAgentUpgrade = Boolean(
    hasActiveTarget && effectiveAgentVersion && !isAgentVersionAtLeast(effectiveAgentVersion, '2.4.0'),
  )

  const mergedVars = useMemo(() => {
    const out: Record<string, string> = {}
    for (const item of sharedEnv) {
      if (item.envKey && item.envValue) out[item.envKey] = item.envValue
    }
    for (const [k, v] of Object.entries(templateVars)) {
      if (v) out[k] = v
    }
    for (const [k, v] of Object.entries(profileEnvVars)) {
      if (v) out[k] = v
    }
    return out
  }, [profileEnvVars, sharedEnv, templateVars])

  const secretValues = useMemo(() => {
    const list: string[] = []
    for (const item of sharedEnv) {
      if (item.isSecret && item.envValue && item.envValue.length >= 3) {
        list.push(item.envValue)
      }
    }
    if (draft.secret && draft.secret.length >= 3) {
      list.push(draft.secret)
    }
    return Array.from(new Set(list))
  }, [draft.secret, sharedEnv])

  return {
    mergedVars, secretValues, hasActiveTarget, activeRemoteAgent, k8sTransport,
    needsPodAgentUpgrade,
  }
}
