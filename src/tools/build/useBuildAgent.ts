import { useCallback, useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { confirmDialog } from '@/shared/utils/dialog'
import {
  buildUnixInstallCommand,
  buildWindowsInstallCommand,
  checkAgentHealth, connectOrAutoPairAgent, fetchLatestAgentVersion, loadAgentEnabled, saveAgentEnabled, triggerAgentSelfUpdate,
  triggerLocalAgentProtocol, updateProfile, type AgentHealthResponse,
  type BuildMachineProfile,
  type BuildToolStoreState
} from './localBuildAgentClient'
import { useBuildRuntimeStore } from './buildRuntimeStore'
import {
  isAgentVersionAtLeast,
  isAgentVersionNewer
} from './buildSyncEngine'
import type { NavigateFunction } from 'react-router-dom'

interface Options {
  activeProfile: BuildMachineProfile
  updateStore: (updater: (prev: BuildToolStoreState) => BuildToolStoreState) => void
  isMobileMode: boolean
  navigate: NavigateFunction
}

export function useBuildAgent({ activeProfile, updateStore, isMobileMode, navigate }: Options) {
  const [agentHealth, setAgentHealth] = useState<AgentHealthResponse | null>(null)
  const [agentEnabled, setAgentEnabled] = useState<boolean>(() => loadAgentEnabled())
  const [checkingAgent, setCheckingAgent] = useState(false)
  const [openingAgent, setOpeningAgent] = useState(false)
  const [latestAgentVersion, setLatestAgentVersion] = useState<string | null>(null)
  const [updatingAgent, setUpdatingAgent] = useState(false)
  const [dismissedAgentUpdateVersion, setDismissedAgentUpdateVersion] = useState<string | null>(null)
  const agentEnabledRef = useRef(agentEnabled)
  agentEnabledRef.current = agentEnabled
  const connectSeqRef = useRef(0)
  const lastLocalProbeAtRef = useRef(0)
  const agentHealthRef = useRef<AgentHealthResponse | null>(null)
  agentHealthRef.current = agentHealth
  const activeProfileRef = useRef<BuildMachineProfile>(activeProfile)
  activeProfileRef.current = activeProfile

  const probeAgent = useCallback(
    async (silent = false, targetProfile?: BuildMachineProfile, allowWhenDisabled = false) => {
      if (!allowWhenDisabled && !agentEnabledRef.current) return null
      lastLocalProbeAtRef.current = Date.now()
      const seq = ++connectSeqRef.current
      const profile = targetProfile ?? activeProfile
      if (!silent) setCheckingAgent(true)
      try {
        const { health, pairedToken } = await connectOrAutoPairAgent(profile)
        if (seq !== connectSeqRef.current || !agentEnabledRef.current) return null
        setAgentHealth(health)
        const patch: Partial<Omit<BuildMachineProfile, 'id'>> = {}
        if (pairedToken) patch.token = pairedToken
        if (health.hostname && health.hostname !== profile.hostname) patch.hostname = health.hostname
        if (health.platform && health.platform !== profile.platform) patch.platform = health.platform
        if (Object.keys(patch).length > 0) {
          updateStore((prev) => updateProfile(prev, profile.id, patch))
        }
        if (!silent) {
          toast.success(
            pairedToken
              ? `Đã tự động ghép nối Local Agent (${health.defaultShell})!`
              : `Đã kết nối Local Agent (${health.defaultShell})`,
          )
        }
        return health
      } catch (err) {
        if (seq !== connectSeqRef.current) return null
        setAgentHealth(null)
        const msg = err instanceof Error ? err.message : 'Local Agent đang Offline'
        if (!silent) {
          toast.error(msg)
        }
        return null
      } finally {
        if (!silent && seq === connectSeqRef.current) setCheckingAgent(false)
      }
    },
    [activeProfile, updateStore],
  )

  useEffect(() => {
    if (!isMobileMode && agentEnabledRef.current) {
      void probeAgent(true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMobileMode])

  // Desktop local-agent liveness: re-probe on visibility/focus/online (3s throttle) + 15s heartbeat while connected
  useEffect(() => {
    if (isMobileMode || !agentEnabled) return
    const triggerProbe = () => {
      if (!agentEnabledRef.current) return
      if (typeof document !== 'undefined' && document.hidden) return
      if (Date.now() - lastLocalProbeAtRef.current < 3000) return
      void probeAgent(true, activeProfileRef.current)
    }
    const onVisibility = () => {
      if (typeof document !== 'undefined' && !document.hidden) triggerProbe()
    }
    window.addEventListener('focus', triggerProbe)
    window.addEventListener('online', triggerProbe)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('focus', triggerProbe)
      window.removeEventListener('online', triggerProbe)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [agentEnabled, isMobileMode, probeAgent])

  const isLocalAgentConnected = Boolean(agentHealth)
  useEffect(() => {
    if (isMobileMode || !isLocalAgentConnected) return
    let cancelled = false
    void fetchLatestAgentVersion().then((ver) => {
      if (!cancelled && ver) setLatestAgentVersion(ver)
    })
    return () => {
      cancelled = true
    }
  }, [isLocalAgentConnected, isMobileMode])

  const hasAgentUpdate = Boolean(
    agentHealth && latestAgentVersion && isAgentVersionNewer(latestAgentVersion, agentHealth.version),
  )

  const handleSelfUpdateAgent = useCallback(async () => {
    if (updatingAgent || !latestAgentVersion) return
    const targetVer = latestAgentVersion
    const currentVer = agentHealth?.version || '?'
    setUpdatingAgent(true)
    const toastId = toast.loading(`Đang cập nhật Local Agent v${currentVer} → v${targetVer}...`)
    try {
      const res = await triggerAgentSelfUpdate(activeProfile)
      if (!res.supported) {
        const isMacOrLinux = /mac|linux/i.test(agentHealth?.platform || '')
        const cmd = isMacOrLinux ? buildUnixInstallCommand() : buildWindowsInstallCommand()
        try {
          await navigator.clipboard.writeText(cmd)
        } catch {
          // ignore clipboard permission errors
        }
        toast.dismiss(toastId)
        toast(`Đã copy lệnh cập nhật Agent lên v${targetVer} — dán vào terminal để hoàn tất 1 lần này.`, {
          icon: '📋',
          duration: 6000,
        })
        await confirmDialog(
          `Cập nhật Local Agent lên v${targetVer}`,
          `Agent đang chạy (v${currentVer}) là bản cũ chưa hỗ trợ tự cập nhật từ giao diện.\n\nLệnh đã được copy sẵn:\n${cmd}\n\nDán lệnh này vào ${isMacOrLinux ? 'Terminal' : 'PowerShell'} rồi Enter. Từ bản v${targetVer} trở đi bạn có thể bấm nút Cập nhật ngay trên web!`,
          'Đã hiểu',
        )
        return
      }
      if (!res.ok) {
        toast.error(res.error || 'Không thể cập nhật Local Agent.', { id: toastId })
        return
      }
      const expectedVer = res.toVersion || targetVer
      for (let attempt = 0; attempt < 22; attempt += 1) {
        await new Promise((r) => window.setTimeout(r, 700))
        try {
          const fresh = await checkAgentHealth(activeProfile)
          if (fresh && isAgentVersionAtLeast(fresh.version, expectedVer)) {
            setAgentHealth(fresh)
            toast.success(`Đã cập nhật Local Agent lên v${fresh.version} ✓`, { id: toastId })
            return
          }
        } catch {
          // agent is restarting
        }
      }
      toast('Đã gửi lệnh cập nhật — hãy bấm kiểm tra lại sau vài giây.', { id: toastId, icon: '⏳' })
      void probeAgent(true, activeProfile)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Lỗi cập nhật Local Agent', { id: toastId })
    } finally {
      setUpdatingAgent(false)
    }
  }, [activeProfile, agentHealth?.platform, agentHealth?.version, latestAgentVersion, probeAgent, updatingAgent])

  useEffect(() => {
    if (isMobileMode || !agentEnabled || !isLocalAgentConnected) return
    const timer = window.setInterval(() => {
      if (!agentEnabledRef.current) return
      if (typeof document !== 'undefined' && document.hidden) return
      void probeAgent(true, activeProfileRef.current)
    }, 15_000)
    return () => window.clearInterval(timer)
  }, [agentEnabled, isLocalAgentConnected, isMobileMode, probeAgent])

  const handleDisconnectAgent = useCallback(() => {
    connectSeqRef.current += 1
    agentEnabledRef.current = false
    setAgentEnabled(false)
    saveAgentEnabled(false)
    setAgentHealth(null)
    setCheckingAgent(false)
    setOpeningAgent(false)
    useBuildRuntimeStore.getState().stopLocalRunsOnDisconnect()
    toast('Đã tắt kết nối Terminal Build', { icon: '🔌' })
  }, [])

  const handleOpenLocalAgent = useCallback(async () => {
    if (openingAgent) return
    agentEnabledRef.current = true
    setAgentEnabled(true)
    saveAgentEnabled(true)
    const seq = ++connectSeqRef.current
    setOpeningAgent(true)
    try {
      const direct = await probeAgent(true, undefined, true)
      if (direct) {
        toast.success(`Đã kết nối Terminal local (${direct.defaultShell})!`)
        return
      }
      if (!agentEnabledRef.current) return
      triggerLocalAgentProtocol()
      toast('Đang mở Local Terminal Agent...', { icon: '🚀' })

      const deadline = Date.now() + 8000
      while (Date.now() < deadline) {
        await new Promise((r) => window.setTimeout(r, 600))
        if (!agentEnabledRef.current || connectSeqRef.current > seq + 1) return
        try {
          const { health, pairedToken } = await connectOrAutoPairAgent(activeProfile)
          if (!agentEnabledRef.current) return
          setAgentHealth(health)
          const patch: Partial<Omit<BuildMachineProfile, 'id'>> = {}
          if (pairedToken) patch.token = pairedToken
          if (health.hostname) patch.hostname = health.hostname
          if (health.platform) patch.platform = health.platform
          if (Object.keys(patch).length > 0) {
            updateStore((prev) => updateProfile(prev, activeProfile.id, patch))
          }
          toast.success(`Đã mở & tự kết nối Terminal (${health.defaultShell})!`)
          return
        } catch {
          // continue polling
        }
      }

      if (!agentEnabledRef.current) return
      navigate('/settings?tab=agent')
      toast.error('Chưa thấy Agent phản hồi — đã mở Cài đặt → Local Agent.')
    } finally {
      setOpeningAgent(false)
    }
  }, [activeProfile, navigate, openingAgent, probeAgent, updateStore])

  return {
    agentHealthRef, agentEnabledRef, activeProfileRef, lastLocalProbeAtRef, probeAgent,
    agentHealth, setAgentHealth, handleOpenLocalAgent, hasAgentUpdate, updatingAgent,
    handleSelfUpdateAgent, latestAgentVersion, handleDisconnectAgent, openingAgent,
    checkingAgent, agentEnabled, dismissedAgentUpdateVersion, setDismissedAgentUpdateVersion,
  }
}
