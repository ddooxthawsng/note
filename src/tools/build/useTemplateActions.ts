import type { SetURLSearchParams } from 'react-router-dom'
import type { BuildSubTab } from './BuildToolPage'
import { useCallback, useMemo, useState } from 'react'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import toast from 'react-hot-toast'
import { confirmDialog } from '@/shared/utils/dialog'
import type { ShareSelectionChange } from '@/tools/notes/components/CollaboratorPicker'
import { createNote, getNote, softDeleteNote, updateNote } from '@/tools/notes/services/noteService'
import type { Note } from '@/tools/notes/types/note'
import {
  DEFAULT_BUILD_NOTE_ID, extractNoteIdFromInput
} from './buildNoteParser'
import {
  createStarterSchema,
  isStructuredTemplateContent, parseStructuredTemplateJson, serializeBuildTemplateSchema,
  type BuildTemplateSchema,
  type TemplateProject
} from './buildTemplateSchema'
import {
  getActiveProfile, updateProfile
} from './localBuildAgentClient'
import {
  type K8sDiscoveredImage
} from './k8sVersionCheck'
import { type K8sEnvScanStatus } from './components/K8sCheckPanel'
import type { AppUser } from '@/shared/types/user'
import type { useBuildStore } from './useBuildStore'
import type { useBuildTemplate } from './useBuildTemplate'
import type { useBuildFilters } from './useBuildFilters'

interface Options {
  setSearchParams: SetURLSearchParams
  buildTemplates: Note[]
  isAdmin: boolean
  user: AppUser | null
  setPathStatuses: React.Dispatch<React.SetStateAction<Record<string, { fullPath: string; exists: boolean; }>>>
  setK8sImagesByEnv: React.Dispatch<React.SetStateAction<Record<string, K8sDiscoveredImage[]>>>
  setK8sScanStatuses: React.Dispatch<React.SetStateAction<Record<string, K8sEnvScanStatus>>>
  setSubTab: React.Dispatch<React.SetStateAction<BuildSubTab>>
  profiles: Pick<ReturnType<typeof useBuildStore>,
    'updateStore' | 'activeNoteId' | 'effectiveProfile'
    | 'activeProfile'
  >
  template: Pick<ReturnType<typeof useBuildTemplate>,
    'note' | 'isStructured' | 'isOwner' | 'setVarOverrides' | 'setEnvDrafts'
    | 'noteInput' | 'schema' | 'canEditNote' | 'versionsEtagRef' | 'setNote'
    | 'loadNote'
  >
  filters: Pick<ReturnType<typeof useBuildFilters>,
    'setKindFilter'
    | 'setGroupFilter'
  >
}

export function useTemplateActions({
  setSearchParams, buildTemplates, isAdmin, user, setPathStatuses, setK8sImagesByEnv,
  setK8sScanStatuses, setSubTab, profiles, template, filters,
}: Options) {
  const {
    updateStore, activeNoteId, effectiveProfile, activeProfile
  } = profiles
  const {
    note, isStructured, isOwner, setVarOverrides, setEnvDrafts, noteInput, schema,
    canEditNote, versionsEtagRef, setNote, loadNote
  } = template
  const {
    setKindFilter, setGroupFilter
  } = filters
  const [creatingTemplate, setCreatingTemplate] = useState(false)
  const [newTemplateTitle, setNewTemplateTitle] = useState('')
  const [newTemplatePreset, setNewTemplatePreset] = useState<'convert-current' | 'dual-docker' | 'blank'>('dual-docker')
  const [creatingTemplateBusy, setCreatingTemplateBusy] = useState(false)
  const [shareModalOpen, setShareModalOpen] = useState(false)
  const [importLinkOpen, setImportLinkOpen] = useState(false)

  function handlePinConfigToHome(configId: string) {
    if (!configId) return
    updateStore((prev) => {
      const activeId = getActiveProfile(prev).id
      return updateProfile({ ...prev, noteId: configId }, activeId, {
        defaultTemplateId: configId,
      })
    })
    if (configId !== activeNoteId) {
      setSearchParams({ note: configId })
    }
    toast.success('Đã chọn cấu hình hiển thị ở trang chủ!')
  }

  const allConfigsList = useMemo(() => {
    const items = buildTemplates.map((t) => ({
      id: t.id,
      title: t.title || 'Untitled',
      isStructured: isStructuredTemplateContent(t.content || ''),
      canDelete: (isAdmin || t.userId === user?.uid) && t.type === 'build',
    }))
    if (note && !items.some((i) => i.id === note.id)) {
      items.unshift({
        id: note.id,
        title: note.title || `Cấu hình (${note.id.slice(0, 8)})`,
        isStructured,
        canDelete: (isAdmin || isOwner) && note.type === 'build',
      })
    }
    return items
  }, [buildTemplates, isAdmin, isOwner, isStructured, note, user?.uid])

  function handleSelectTemplate(nextId: string) {
    if (!nextId) return
    updateStore((prev) => ({
      ...prev,
      noteId: nextId,
    }))
    useUserPrefsStore.getState().patchPrefs('build', { activeNoteId: nextId })
    setSearchParams({ note: nextId })
    setPathStatuses({})
    setVarOverrides({})
    setEnvDrafts({})
    setKindFilter('all')
    setGroupFilter('ALL')
    setK8sImagesByEnv({})
    setK8sScanStatuses({})
  }

  function handleLoadNoteByInput(e: React.FormEvent) {
    e.preventDefault()
    const extracted = extractNoteIdFromInput(noteInput)
    if (!extracted) {
      toast.error('Nhập ID hoặc link /share/... hợp lệ')
      return
    }
    handleSelectTemplate(extracted)
    setImportLinkOpen(false)
  }

  async function handleConvertToStructured(nextSchema: BuildTemplateSchema) {
    if (!user || !note) return
    try {
      const title = `${note.title || 'Build'} (Structured)`
      const createdId = await createNote(user.uid, {
        title,
        content: serializeBuildTemplateSchema(nextSchema),
        type: 'build',
      })
      handleSelectTemplate(createdId)
      setSubTab('editor')
      toast.success('Đã tạo Build Template cấu trúc chuẩn & liên kết đồng bộ về Note gốc!')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể tạo template cấu trúc chuẩn')
    }
  }

  async function handleCreateTemplate(e: React.FormEvent) {
    e.preventDefault()
    if (!user) return
    const title = newTemplateTitle.trim()
    if (!title) {
      toast.error('Nhập tên template build mới')
      return
    }
    setCreatingTemplateBusy(true)
    try {
      const nextSchema =
        newTemplatePreset === 'convert-current' && note
          ? { ...schema, linkedNoteId: !isStructured ? note.id : schema.linkedNoteId }
          : createStarterSchema(newTemplatePreset === 'blank' ? 'blank' : 'dual-docker', title)
      const createdId = await createNote(user.uid, {
        title,
        content: serializeBuildTemplateSchema(nextSchema),
        type: 'build',
      })
      setNewTemplateTitle('')
      setCreatingTemplate(false)
      handleSelectTemplate(createdId)
      setSubTab('editor')
      toast.success(`Đã tạo template "${title}"`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể tạo template')
    } finally {
      setCreatingTemplateBusy(false)
    }
  }

  async function handleDeleteConfigById(configId: string, configTitle: string) {
    const target = buildTemplates.find((t) => t.id === configId) ?? (note?.id === configId ? note : null)
    const canDeleteTarget = isAdmin || (Boolean(user?.uid) && target?.userId === user?.uid)
    if (!canDeleteTarget) {
      toast.error('Bạn chỉ có thể xoá bộ cấu hình do bạn tạo (hoặc quyền Admin).')
      return
    }
    if (target && target.type !== 'build') {
      toast.error('Không thể xoá Note gốc (type: note) từ Build Tool — chỉ xoá được cấu hình type: build.')
      return
    }
    const ok = await confirmDialog(
      'Xoá bộ cấu hình?',
      `Xoá "${configTitle}"? Cấu hình sẽ được chuyển vào thùng rác.`,
      'Xoá cấu hình',
    )
    if (!ok) return
    try {
      await softDeleteNote(configId)
      const fallback = buildTemplates.find((t) => t.id !== configId)?.id ?? DEFAULT_BUILD_NOTE_ID
      updateStore((prev) => ({
        ...prev,
        noteId: prev.noteId === configId ? fallback : prev.noteId,
        profiles: prev.profiles.map((p) =>
          p.defaultTemplateId === configId ? { ...p, defaultTemplateId: fallback } : p,
        ),
      }))
      if (configId === activeNoteId) {
        handleSelectTemplate(fallback)
      }
      toast.success(`Đã xoá cấu hình "${configTitle}"`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể xoá cấu hình')
    }
  }

  const handleDeleteProject = useCallback(
    async (project: TemplateProject) => {
      if (!canEditNote || !isStructured || !note) {
        toast.error('Bạn không có quyền xoá service trong template này.')
        return
      }
      const ok = await confirmDialog(
        'Xoá service?',
        `Xoá "${project.name}" khỏi template "${note.title || 'Build'}"?`,
        'Xoá',
      )
      if (!ok) return
      try {
        const fresh = await getNote(activeNoteId, { bypassCache: true })
        if (!fresh) throw new Error('Không tìm thấy template')
        const baseSchema = parseStructuredTemplateJson(fresh.content || '') ?? schema
        const nextProjects = baseSchema.projects.filter((p) => p.id !== project.id)
        if (nextProjects.length === baseSchema.projects.length) return
        const nextSchema: BuildTemplateSchema = {
          ...baseSchema,
          projects: nextProjects,
        }
        const saved = await updateNote(
          activeNoteId,
          {
            content: serializeBuildTemplateSchema(nextSchema),
            lastEditedBy: user?.email ?? user?.displayName ?? null,
          },
          {
            expectedUpdatedAt: fresh.updatedAt ?? undefined,
            notifyBuildTemplate: true,
            reason: 'project-deleted',
          },
        )
        versionsEtagRef.current = null
        if (saved) setNote(saved)
        else await loadNote(activeNoteId, true, true)
        toast.success(`Đã xoá service "${project.name}"`)
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Không thể xoá service')
      }
    },
    [activeNoteId, canEditNote, isStructured, loadNote, note, schema, user?.displayName, user?.email],
  )

  async function handleUpdateShare(next: ShareSelectionChange) {
    if (!note || !isOwner) return
    try {
      const saved = await updateNote(note.id, {
        sharedWith: next.sharedWith,
        sharedPermissions: next.sharedPermissions,
      })
      if (saved) setNote(saved)
      else await loadNote(note.id, true)
      toast.success('Đã cập nhật chia sẻ template')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể cập nhật chia sẻ')
    }
  }

  async function handleTogglePublicShare() {
    if (!note || !isOwner) return
    const nextShared = !note.isShared
    try {
      const saved = await updateNote(note.id, { isShared: nextShared })
      if (saved) setNote(saved)
      else await loadNote(note.id, true)
      if (nextShared) {
        await navigator.clipboard.writeText(`${window.location.origin}/share/${note.id}`)
        toast.success('Đã bật link xem công khai & copy link!')
      } else {
        toast.success('Đã tắt link công khai.')
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể cập nhật link chia sẻ')
    }
  }

  async function handleCopyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(`Đã copy ${label}!`)
    } catch {
      toast.error('Không thể copy vào clipboard')
    }
  }

  const templateSelectOptions = [
    ...(!buildTemplates.some((t) => t.id === activeNoteId)
      ? [{ value: activeNoteId, label: note?.title || `Template (${activeNoteId.slice(0, 8)})` }]
      : []),
    ...buildTemplates.map((t) => ({
      value: t.id,
      label: t.type === 'build' ? `${t.title || 'Untitled'}` : `${t.title || 'Untitled'} (Note gốc)`,
    })),
  ]

  const legacyEnvVarsCount = useMemo(() => {
    const keys = new Set<string>(Object.keys(effectiveProfile.envVars ?? {}))
    for (const k of Object.keys(activeProfile.envVars ?? {})) keys.add(k)
    return keys.size
  }, [activeProfile.envVars, effectiveProfile.envVars])

  return {
    templateSelectOptions, handleSelectTemplate, setNewTemplatePreset, setCreatingTemplate,
    setShareModalOpen, setImportLinkOpen, creatingTemplate, handleCreateTemplate,
    newTemplateTitle, setNewTemplateTitle, newTemplatePreset, creatingTemplateBusy,
    importLinkOpen, handleLoadNoteByInput, handleCopyText, handleDeleteProject,
    allConfigsList, handlePinConfigToHome, handleConvertToStructured, handleDeleteConfigById,
    legacyEnvVarsCount, shareModalOpen, handleTogglePublicShare, handleUpdateShare,
  }
}
