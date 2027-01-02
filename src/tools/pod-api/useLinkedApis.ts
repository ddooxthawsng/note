import type { PresetContextMenuState } from './PodAuthConfigTab'
import { useMemo, useState } from 'react'
import toast from 'react-hot-toast'
import { confirmDialog } from '@/shared/utils/dialog'
import {
  patchShellCommand, type CloudApiTokenPreset, type CloudShellCommand
} from '@/tools/build/buildApiClient'
import {
  extractShortEndpointPath
} from '@/tools/build/podApiTokenLinks'

interface Options {
  commands: CloudShellCommand[]
  selectedPreset: CloudApiTokenPreset | null
  onCommandsChange: (next: CloudShellCommand[]) => void
  presetCtxMenu: PresetContextMenuState | null
  canModifyPreset: (preset: CloudApiTokenPreset) => boolean
}

export function useLinkedApis({ commands, selectedPreset, onCommandsChange, presetCtxMenu, canModifyPreset }: Options) {
  const [attachApiId, setAttachApiId] = useState('')
  const [linkingApi, setLinkingApi] = useState(false)
  const [linkedApiFilter, setLinkedApiFilter] = useState('')

  const apiCommands = useMemo(() => commands.filter((c) => c.kind === 'curl'), [commands])

  const linkedCommandsByPresetId = useMemo(() => {
    const map = new Map<string, CloudShellCommand[]>()
    for (const cmd of apiCommands) {
      const pid = cmd.meta?.tokenPresetId
      if (!pid) continue
      const list = map.get(pid)
      if (list) list.push(cmd)
      else map.set(pid, [cmd])
    }
    return map
  }, [apiCommands])

  const linkedApisForSelected = useMemo(
    () => (selectedPreset ? linkedCommandsByPresetId.get(selectedPreset.id) ?? [] : []),
    [linkedCommandsByPresetId, selectedPreset],
  )

  const visibleLinkedApis = useMemo(() => {
    const q = linkedApiFilter.trim().toLowerCase()
    if (!q) return linkedApisForSelected
    return linkedApisForSelected.filter(
      (cmd) =>
        cmd.name.toLowerCase().includes(q) ||
        extractShortEndpointPath(cmd.command).toLowerCase().includes(q),
    )
  }, [linkedApiFilter, linkedApisForSelected])

  const handleAttachApi = async () => {
    if (!selectedPreset || !attachApiId) return
    const targetCmd = commands.find((c) => c.id === attachApiId)
    if (!targetCmd) return
    setLinkingApi(true)
    try {
      const nextMeta = { ...(targetCmd.meta || {}), tokenPresetId: selectedPreset.id }
      const updated = await patchShellCommand(targetCmd.id, { meta: nextMeta })
      onCommandsChange(commands.map((c) => (c.id === updated.id ? updated : c)))
      setAttachApiId('')
      toast.success(`Đã gắn "${selectedPreset.name}" vào API "${targetCmd.name}"`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không gắn được API')
    } finally {
      setLinkingApi(false)
    }
  }

  const handleDetachApi = async (cmd: CloudShellCommand) => {
    const ok = await confirmDialog(
      'Gỡ liên kết Authen?',
      `Gỡ cấu hình Authen khỏi API "${cmd.name}"?`,
      'Gỡ',
    )
    if (!ok) return
    setLinkingApi(true)
    try {
      const nextMeta = { ...(cmd.meta || {}) }
      delete nextMeta.tokenPresetId
      const updated = await patchShellCommand(cmd.id, { meta: nextMeta })
      onCommandsChange(commands.map((c) => (c.id === updated.id ? updated : c)))
      toast.success(`Đã gỡ liên kết khỏi "${cmd.name}"`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không gỡ được liên kết')
    } finally {
      setLinkingApi(false)
    }
  }

  const ctxMenuPreset = presetCtxMenu?.preset ?? null
  const ctxMenuLinkedCount = ctxMenuPreset
    ? linkedCommandsByPresetId.get(ctxMenuPreset.id)?.length ?? 0
    : 0
  const ctxMenuCanModify = ctxMenuPreset ? canModifyPreset(ctxMenuPreset) : false

  return {
    setLinkedApiFilter, apiCommands, linkedCommandsByPresetId, linkedApisForSelected,
    linkedApiFilter, attachApiId, setAttachApiId, linkingApi, handleAttachApi,
    visibleLinkedApis, handleDetachApi, ctxMenuPreset, ctxMenuLinkedCount, ctxMenuCanModify,
  }
}
