import { useState } from 'react'
import toast from 'react-hot-toast'
import {
  hydrateVaultSkills
} from './skillService'
import {
  downloadStackZip,
  exportStackToDirectory,
  generateStackFiles,
} from './stackExporter'
import {
  type SkillItem, type StackExportOptions
} from './types'

interface Options {
  exportedSkills: SkillItem[]
  setSkills: React.Dispatch<React.SetStateAction<SkillItem[]>>
  options: StackExportOptions
  feBeSplit: { frontend: SkillItem[]; backend: SkillItem[]; }
}

export function useVaultExport({ exportedSkills, setSkills, options, feBeSplit }: Options) {
  const [exportingAction, setExportingAction] = useState<'zip' | 'dir' | null>(null)

  async function handleDownloadZip() {
    setExportingAction('zip')
    try {
      const hydratedSubset = await hydrateVaultSkills(exportedSkills)
      const byId = new Map(hydratedSubset.map((s) => [s.id, s]))
      setSkills((prev) => prev.map((s) => byId.get(s.id) ?? s))
      const fullFiles = generateStackFiles(options, hydratedSubset)
      const isSplit = (options.exportLayout ?? 'single') === 'split-fe-be'
      const zipBase = isSplit ? `${options.projectName}-fe-be` : options.projectName
      const ok = await downloadStackZip(fullFiles, zipBase)
      if (ok) {
        toast.success(
          isSplit
            ? `Đã đóng gói ${fullFiles.length} file tách frontend/ (${feBeSplit.frontend.length}) + backend/ (${feBeSplit.backend.length}) (.zip)`
            : `Đã đóng gói ${fullFiles.length} file (${hydratedSubset.length} skills) (.zip)`,
        )
      }
    } finally {
      setExportingAction(null)
    }
  }

  async function handleExportFolder() {
    setExportingAction('dir')
    try {
      const hydratedSubset = await hydrateVaultSkills(exportedSkills)
      const byId = new Map(hydratedSubset.map((s) => [s.id, s]))
      setSkills((prev) => prev.map((s) => byId.get(s.id) ?? s))
      const fullFiles = generateStackFiles(options, hydratedSubset)
      const count = await exportStackToDirectory(fullFiles)
      if (count > 0) {
        const isSplit = (options.exportLayout ?? 'single') === 'split-fe-be'
        toast.success(
          isSplit
            ? `Đã ghi ${count} file vào 2 thư mục frontend/ & backend/`
            : `Đã ghi ${count} file (${hydratedSubset.length} skills) vào thư mục đã chọn`,
        )
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        toast.error((err as Error).message || 'Xuất thư mục thất bại')
      }
    } finally {
      setExportingAction(null)
    }
  }

  async function handleCopyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(`Đã copy ${label}`)
    } catch {
      toast.error('Không thể copy vào clipboard')
    }
  }

  return { exportingAction, handleExportFolder, handleCopyText, handleDownloadZip }
}
