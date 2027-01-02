import { useState } from 'react'
import toast from 'react-hot-toast'
import { confirmDialog } from '@/shared/utils/dialog'
import {
  createTokenPreset,
  deleteTokenPreset, patchTokenPreset, type CloudApiTokenPreset, type CloudShellCommand
} from '@/tools/build/buildApiClient'
import type { TokenPresetDraft } from '@/tools/build/components/ApiTokenPresetBar'
import { PLACEMENT_TEMPLATES, presetToDraft } from './podAuthDefaults'

interface Options {
  setDraft: React.Dispatch<React.SetStateAction<TokenPresetDraft>>
  draft: TokenPresetDraft
  setCreating: React.Dispatch<React.SetStateAction<boolean>>
  setSelectedId: React.Dispatch<React.SetStateAction<string | null>>
  clearTestResult: () => void
  setEditorTab: React.Dispatch<React.SetStateAction<"credentials" | "request" | "token">>
  setMobilePane: React.Dispatch<React.SetStateAction<"list" | "editor" | "result">>
  envFilter: "ALL" | "SIT" | "UAT"
  creating: boolean
  selectedPreset: CloudApiTokenPreset | null
  onPresetsChange: (next: CloudApiTokenPreset[]) => void
  presets: CloudApiTokenPreset[]
  linkedCommandsByPresetId: Map<string, CloudShellCommand[]>
  selectedId: string | null
}

export function usePresetActions({
  setDraft, draft, setCreating, setSelectedId, clearTestResult, setEditorTab, setMobilePane,
  envFilter, creating, selectedPreset, onPresetsChange, presets, linkedCommandsByPresetId,
  selectedId,
}: Options) {
  const [saving, setSaving] = useState(false)

  const handleApplyPlacement = (tpl: 'iam-basic' | 'form' | 'json' | 'headers') => {
    const patch = PLACEMENT_TEMPLATES[tpl].patch
    setDraft((prev) => ({
      ...prev,
      config: {
        ...prev.config,
        ...patch,
        headers: (patch.headers || prev.config.headers || []).map((h) => ({ ...h })),
      },
    }))
  }

  const handleDuplicatePreset = (sourcePreset?: CloudApiTokenPreset) => {
    const baseDraft = sourcePreset ? presetToDraft(sourcePreset) : draft
    const baseName = baseDraft.name.trim() || 'Authen mới'
    setCreating(true)
    setSelectedId(null)
    setDraft({
      ...baseDraft,
      id: undefined,
      scope: 'personal',
      name: `${baseName} (bản sao)`,
    })
    clearTestResult()
    setEditorTab('credentials')
    setMobilePane('editor')
    toast('Đã nhân bản sang bản nháp Cá nhân — bấm "Lưu" để lưu.', { icon: '📋' })
  }

  const handleSave = async (forceClonePersonal = false) => {
    const envHint = envFilter === 'UAT' ? 'UAT' : envFilter === 'SIT' ? 'SIT' : ''
    const autoName =
      draft.senderApp.trim() && draft.receiverApp.trim()
        ? `${envHint ? `[${envHint}] ` : ''}${draft.senderApp.trim()} → ${draft.receiverApp.trim()}`
        : ''
    const finalName = draft.name.trim() || autoName
    if (!finalName) {
      toast.error('Nhập tên cấu hình Authen (VD: [SIT] QLKSGTC → QLDTXDCB).')
      return
    }
    if (!draft.config.url.trim()) {
      toast.error('Nhập URL API lấy Token.')
      return
    }
    setSaving(true)
    try {
      if (creating || forceClonePersonal || !selectedPreset) {
        const created = await createTokenPreset({
          scope: forceClonePersonal ? 'personal' : draft.scope,
          name: forceClonePersonal ? `${finalName} (bản sao)` : finalName,
          senderApp: draft.senderApp.trim(),
          receiverApp: draft.receiverApp.trim(),
          secret: draft.secret,
          config: draft.config,
        })
        onPresetsChange([created, ...presets])
        setCreating(false)
        setSelectedId(created.id)
        setDraft(presetToDraft(created))
        toast.success('Đã lưu cấu hình Authen (Secret đã mã hóa AES-256-GCM)!')
      } else {
        const updated = await patchTokenPreset(selectedPreset.id, {
          scope: draft.scope,
          name: finalName,
          senderApp: draft.senderApp.trim(),
          receiverApp: draft.receiverApp.trim(),
          secret: draft.secret,
          config: draft.config,
        })
        onPresetsChange(presets.map((p) => (p.id === updated.id ? updated : p)))
        setDraft(presetToDraft(updated))
        toast.success('Đã cập nhật cấu hình Authen!')
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không lưu được cấu hình Authen')
    } finally {
      setSaving(false)
    }
  }

  const handleDeletePreset = async (target: CloudApiTokenPreset) => {
    const linkedCount = linkedCommandsByPresetId.get(target.id)?.length ?? 0
    const ok = await confirmDialog(
      'Xoá cấu hình Authen?',
      `Xoá preset "${target.name}"? (${linkedCount} API đang tham chiếu sẽ mất liên kết.)`,
      'Xoá',
    )
    if (!ok) return
    try {
      await deleteTokenPreset(target.id)
      const next = presets.filter((p) => p.id !== target.id)
      onPresetsChange(next)
      if (selectedId === target.id) {
        setSelectedId(null)
        setCreating(false)
        clearTestResult()
      }
      toast.success('Đã xoá cấu hình Authen.')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không xoá được cấu hình Authen')
    }
  }

  return {
    saving, handleSave, handleDuplicatePreset, handleDeletePreset, handleApplyPlacement,
  }
}
