import { useState } from 'react'
import toast from 'react-hot-toast'
import { confirmDialog, promptDialog } from '@/shared/utils/dialog'
import {
  createShellCommand,
  deleteShellCommand,
  patchShellCommand, type CloudApiTokenPreset, type CloudShellCommand, type ShellCommandMeta
} from '../buildApiClient'
import {
  formatShortTokenPresetLabel
} from '../podApiTokenLinks'
import type { useShellDraft } from './useShellDraft'

interface Options {
  onCommandsChange: (next: CloudShellCommand[]) => void
  commandsRef: React.MutableRefObject<CloudShellCommand[]>
  handleNewDraft: (presetGroupTag?: string, sourceLabel?: string) => void
  tokenPresetMap: Map<string, CloudApiTokenPreset>
  draft: Pick<ReturnType<typeof useShellDraft>,
    'draftCommand' | 'draftScope' | 'draftName' | 'draftKind' | 'selectedCmd'
    | 'draftGroup' | 'targetMode' | 'podTarget' | 'selectedTokenPresetId'
    | 'canModifySelected' | 'draftCwd' | 'setScopeFilter' | 'setSelectedId'
    | 'setDraftScope' | 'setDraftName' | 'setDraftGroup' | 'selectedId'
    | 'loadedCmdSnapshotRef'
    | 'setSelectedTokenPresetId'
  >
}

export function useShellCommands({ onCommandsChange, commandsRef, handleNewDraft, tokenPresetMap, draft }: Options) {
  const {
    draftCommand, draftScope, draftName, draftKind, selectedCmd, draftGroup,
    targetMode, podTarget, selectedTokenPresetId, canModifySelected, draftCwd,
    setScopeFilter, setSelectedId, setDraftScope, setDraftName, setDraftGroup,
    selectedId, loadedCmdSnapshotRef, setSelectedTokenPresetId
  } = draft
  const [saving, setSaving] = useState(false)

  async function handleSave(forceAsNewPersonal = false) {
    const cmdText = draftCommand.trim()
    if (!cmdText) {
      toast.error('Nhập lệnh shell hoặc cURL trước khi lưu.')
      return
    }
    setSaving(true)
    try {
      const targetScope = forceAsNewPersonal ? 'personal' : draftScope
      const baseName =
        draftName.trim() || `${draftKind.toUpperCase()} ${new Date().toLocaleTimeString('vi-VN')}`
      const finalName =
        forceAsNewPersonal && selectedCmd && baseName === selectedCmd.name
          ? `${baseName} (bản sao)`
          : baseName
      const finalGroup = (draftGroup.trim() || (draftKind === 'curl' ? 'API' : 'SHELL')).toUpperCase()
      const meta: ShellCommandMeta =
        draftKind === 'curl'
          ? {
              targetMode,
              ...(targetMode === 'pod' ? { podTarget } : {}),
              tokenMode: selectedTokenPresetId ? 'preset' : 'none',
              ...(selectedTokenPresetId ? { tokenPresetId: selectedTokenPresetId } : {}),
            }
          : {}

      if (!forceAsNewPersonal && selectedCmd && canModifySelected) {
        const updated = await patchShellCommand(selectedCmd.id, {
          scope: targetScope,
          name: finalName,
          groupTag: finalGroup,
          kind: draftKind,
          command: cmdText,
          cwdOverride: draftCwd || null,
          meta,
        })
        onCommandsChange(commandsRef.current.map((c) => (c.id === updated.id ? updated : c)))
        setScopeFilter(updated.scope)
        toast.success('Đã cập nhật lệnh!')
      } else {
        const created = await createShellCommand({
          scope: targetScope,
          name: finalName,
          groupTag: finalGroup,
          kind: draftKind,
          command: cmdText,
          cwdOverride: draftCwd || undefined,
          meta,
        })
        onCommandsChange([created, ...commandsRef.current])
        setSelectedId(created.id)
        setScopeFilter(created.scope)
        setDraftScope(created.scope)
        setDraftName(created.name)
        setDraftGroup(created.groupTag)
        toast.success(`Đã lưu vào ngăn ${created.scope === 'shared' ? 'Dùng chung' : 'Cá nhân'}!`)
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không lưu được lệnh')
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(cmd: CloudShellCommand) {
    const ok = await confirmDialog('Xoá lệnh đã lưu?', `Xoá "${cmd.name}" khỏi kho lệnh?`, 'Xoá')
    if (!ok) return
    try {
      await deleteShellCommand(cmd.id)
      onCommandsChange(commandsRef.current.filter((c) => c.id !== cmd.id))
      if (selectedId === cmd.id) handleNewDraft()
      toast.success('Đã xoá lệnh')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không xoá được lệnh')
    }
  }

  async function handleRenameCommand(cmd: CloudShellCommand) {
    const nextNameRaw = await promptDialog('Đổi tên lệnh API', 'Nhập tên mới:', cmd.name)
    const nextName = nextNameRaw?.trim()
    if (!nextName || nextName === cmd.name) return
    try {
      const updated = await patchShellCommand(cmd.id, { name: nextName })
      onCommandsChange(commandsRef.current.map((c) => (c.id === updated.id ? updated : c)))
      if (selectedId === cmd.id) {
        setDraftName(updated.name)
        loadedCmdSnapshotRef.current = updated
      }
      toast.success('Đã đổi tên lệnh!')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không đổi tên được lệnh')
    }
  }

  async function handleTogglePin(cmd: CloudShellCommand) {
    try {
      const updated = await patchShellCommand(cmd.id, { isPinned: !cmd.isPinned })
      onCommandsChange(commandsRef.current.map((c) => (c.id === updated.id ? updated : c)))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không cập nhật được ghim')
    }
  }

  async function handleSelectAndPersistTokenPreset(nextPresetId: string) {
    setSelectedTokenPresetId(nextPresetId)
    if (!selectedCmd || !canModifySelected || draftKind !== 'curl') return
    const nextMeta: ShellCommandMeta = {
      targetMode,
      ...(targetMode === 'pod' ? { podTarget } : {}),
      tokenMode: nextPresetId ? 'preset' : 'none',
      ...(nextPresetId ? { tokenPresetId: nextPresetId } : {}),
    }
    try {
      const updated = await patchShellCommand(selectedCmd.id, { meta: nextMeta })
      loadedCmdSnapshotRef.current = updated
      onCommandsChange(commandsRef.current.map((c) => (c.id === updated.id ? updated : c)))
      const preset = nextPresetId ? tokenPresetMap.get(nextPresetId) : null
      toast.success(
        preset
          ? `Đã liên kết API với Token "${formatShortTokenPresetLabel(preset)}"!`
          : 'Đã gỡ liên kết Token khỏi API.',
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không lưu được liên kết Token')
    }
  }

  return {
    handleSave, saving, handleTogglePin, handleDelete, handleRenameCommand,
    handleSelectAndPersistTokenPreset,
  }
}
