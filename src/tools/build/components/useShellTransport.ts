import { useShellResult } from './useShellResult'
import { createHttpRunner } from './createHttpRunner'
import { useMemo } from 'react'
import { isAgentVersionAtLeast, type AgentK8sSourceRef as K8sLogSourceRef, type AgentTransport as K8sLogTransport } from '@/shared/agent/agentTransport'
import {
  type CloudK8sConfigMeta, type OnlinePcAgent, type ShellCommandPodTarget
} from '../buildApiClient'
import type { K8sEnvConfig } from '../buildProfiles'

interface Options {
  selectedRemoteProfileId: string | null
  onlineAgents: OnlinePcAgent[]
  localAgentConnected: boolean
  currentUserId: string
  localAgentUrl: string
  localAgentToken: string
  localAgentVersion: string | undefined
  activeProfileName: string
  localAgentShell: string | null
  activeTemplateId: string
  cloudK8sConfigs: CloudK8sConfigMeta[]
  localK8sConfigs: Record<string, K8sEnvConfig>
  onRunCommand: (opts: { command: string; cwd: string; parseHttpMeta: boolean; maskedValues: string[]; signal?: AbortSignal; onOutputChunk?: (chunk: string) => void; onOutputComplete: (rawOutput: string, exitCode: number, durationMs: number, machineName: string) => void; }) => Promise<void>
  draftCwd: string
  defaultCwd: string
  isMobileMode: boolean
  onOpenPcPicker: () => void
  onConnectLocalAgent: () => void
  result: Pick<ReturnType<typeof useShellResult>,
    'streamedRawRef'
    | 'setStreamedRaw'
  >
}

export function useShellTransport({
  selectedRemoteProfileId, onlineAgents, localAgentConnected, currentUserId, localAgentUrl,
  localAgentToken, localAgentVersion, activeProfileName, localAgentShell, activeTemplateId,
  cloudK8sConfigs, localK8sConfigs, onRunCommand, draftCwd, defaultCwd, isMobileMode,
  onOpenPcPicker, onConnectLocalAgent, result,
}: Options) {
  const {
    streamedRawRef, setStreamedRaw
  } = result
  const activeRemoteAgent = selectedRemoteProfileId
    ? onlineAgents.find((a) => a.profileId === selectedRemoteProfileId) ?? null
    : null
  const hasActiveTarget = Boolean(activeRemoteAgent || localAgentConnected)
  const k8sTransport: K8sLogTransport | null = useMemo(() => {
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
  }, [activeRemoteAgent, currentUserId, localAgentConnected, localAgentToken, localAgentUrl, localAgentVersion])
  const effectiveAgentVersion = activeRemoteAgent?.agentVersion ?? localAgentVersion
  const needsPodAgentUpgrade = Boolean(
    hasActiveTarget && effectiveAgentVersion && !isAgentVersionAtLeast(effectiveAgentVersion, '2.4.0'),
  )

  const targetLabel = activeRemoteAgent
    ? `Remote: ${activeRemoteAgent.machineName}`
    : localAgentConnected
      ? `Máy này (${activeProfileName}${localAgentShell ? ` · ${localAgentShell}` : ''})`
      : 'Chưa kết nối PC'

  function buildPodSourceRef(pt: ShellCommandPodTarget): K8sLogSourceRef | null {
    const cfgId = pt.configId || activeTemplateId
    const envId = pt.envId || ''
    if (!cfgId || !envId) return null
    const hasCloud = cloudK8sConfigs.some((c) => c.configId === cfgId && c.envId === envId)
    if (hasCloud) {
      return {
        cloudK8sRef: { configId: cfgId, envId },
        ...(pt.namespace ? { namespace: pt.namespace } : {}),
      }
    }
    if (cfgId === activeTemplateId && localK8sConfigs[envId]) {
      return {
        envCfg: localK8sConfigs[envId],
        ...(pt.namespace ? { namespace: pt.namespace } : {}),
      }
    }
    return null
  }

  const runSingleHttpRequest = createHttpRunner({
    k8sTransport,
    buildPodSourceRef,
    activeRemoteAgent,
    activeProfileName,
    onRunCommand,
    draftCwd,
    defaultCwd,
    streamedRawRef,
    setStreamedRaw,
  })

  function handleTargetClick() {
    if (hasActiveTarget) {
      if (onlineAgents.length > 0 || isMobileMode) onOpenPcPicker()
      else onConnectLocalAgent()
    } else if (isMobileMode || onlineAgents.length > 0) {
      onOpenPcPicker()
    } else {
      onConnectLocalAgent()
    }
  }

  return {
    hasActiveTarget, runSingleHttpRequest, handleTargetClick, activeRemoteAgent, targetLabel,
    k8sTransport, needsPodAgentUpgrade,
  }
}
