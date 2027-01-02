import { useEffect, useMemo, useState } from 'react'
import toast from 'react-hot-toast'
import { confirmDialog } from '@/shared/utils/dialog'
import {
  createSkill,
  deleteSkill, loadStaticVaultSkills,
  updateSkill
} from './skillService'
import {
  type SkillItem,
  type SkillPayload
} from './types'

export function useVaultCatalog() {
  const [skills, setSkills] = useState<SkillItem[]>([])
  const [loading, setLoading] = useState(true)

  async function refreshVault() {
    setLoading(true)
    try {
      const result = await loadStaticVaultSkills()
      setSkills(result.skills)
    } catch (err) {
      toast.error((err as Error).message || 'Không thể tải static skills vault')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void refreshVault()
  }, [])

  const customSkills = useMemo(
    () => skills.filter((s) => s.source === 'custom'),
    [skills],
  )

  async function handleSaveSkill(payload: SkillPayload, existingId?: string) {
    if (existingId) {
      const updated = await updateSkill(existingId, payload)
      setSkills((prev) => prev.map((s) => (s.id === existingId ? updated : s)))
      toast.success(`Đã cập nhật skill "${updated.name}"`)
    } else {
      const created = await createSkill(payload)
      setSkills((prev) => [...prev, created])
      toast.success(`Đã thêm skill "${created.name}" vào vault`)
    }
  }

  async function handleDeleteCustomSkill(skill: SkillItem) {
    const confirmed = await confirmDialog(
      `Xóa skill tùy chỉnh "${skill.name}"?`,
      'Skill sẽ bị gỡ khỏi danh sách custom của bạn.',
      'Delete',
    )
    if (!confirmed) return
    try {
      await deleteSkill(skill.id)
      setSkills((prev) => prev.filter((s) => s.id !== skill.id))
      toast.success('Đã xóa skill tùy chỉnh')
    } catch (err) {
      toast.error((err as Error).message || 'Xóa skill thất bại')
    }
  }

  return {
    skills, setSkills, customSkills, loading, handleDeleteCustomSkill, handleSaveSkill,
  }
}
