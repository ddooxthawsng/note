import { useVaultCatalog } from './useVaultCatalog'
import { useVaultSelection } from './useVaultSelection'
import { useCatalogFilters } from './useCatalogFilters'
import { useVaultPreview } from './useVaultPreview'
import { useVaultExport } from './useVaultExport'
import { VaultHeader } from './VaultHeader'
import { VaultSidebar } from './VaultSidebar'
import { VaultPreview } from './VaultPreview'
import { SkillMenu } from './SkillMenu'
import { useState } from 'react'
import SkillModal from './SkillModal'
import ManageCustomSkillsModal from './components/ManageCustomSkillsModal'
import {
  type SkillItem
} from './types'

export type RightTab = 'conflict-tree' | 'files' | 'wiki'

export default function SkillsToolPage() {
  const {
    skills, setSkills, customSkills, loading, handleDeleteCustomSkill, handleSaveSkill,
  } = useVaultCatalog()
  const [activeTab, setActiveTab] = useState<RightTab>('conflict-tree')

  const selection = useVaultSelection({ skills })
  const {
    exportedSkills, options, feBeSplit, setOptions, handleResetSkillsSelection,
    handleToggleSkillLeaf,
  } = selection

  const [modalOpen, setModalOpen] = useState(false)
  const [editingSkill, setEditingSkill] = useState<SkillItem | null>(null)
  const [customModalOpen, setCustomModalOpen] = useState(false)
  const [skillCtxMenu, setSkillCtxMenu] = useState<{
    skill: SkillItem
    x: number
    y: number
  } | null>(null)

  function openSkillContextMenu(e: React.MouseEvent, skill: SkillItem) {
    e.preventDefault()
    e.stopPropagation()
    setSkillCtxMenu({ skill, x: e.clientX, y: e.clientY })
  }

  const catalog = useCatalogFilters({ exportedSkills })
  const { treeFilter } = catalog

  const preview = useVaultPreview({
    options, exportedSkills, treeFilter, skills, setSkills, feBeSplit, setActiveTab,
    setOptions, openSkillContextMenu,
  })
  const { generatedFiles, handleSelectExportLayout, handleInspectSkillInFiles } = preview

  const actions = useVaultExport({ exportedSkills, setSkills, options, feBeSplit })
  const { handleCopyText } = actions

  const originPrefix = typeof window !== 'undefined' ? window.location.origin : ''

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:overflow-hidden px-2 py-2 sm:px-3 sm:py-3 animate-fade-in-up">
      <div className="flex w-full min-h-0 flex-1 flex-col gap-3">
        {/* Header Bar — single solid primary CTA (Tải ZIP) + secondary DropdownMenu */}
        <VaultHeader
          exportedSkills={exportedSkills}
          skills={skills}
          generatedFiles={generatedFiles}
          setEditingSkill={setEditingSkill}
          setModalOpen={setModalOpen}
          customSkills={customSkills}
          setCustomModalOpen={setCustomModalOpen}
          setActiveTab={setActiveTab}
          activeTab={activeTab}
          originPrefix={originPrefix}
          handleResetSkillsSelection={handleResetSkillsSelection}
          actions={actions}
        />

        {/* 2-Column Static Vault & Config Workbench */}
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-12">
          {/* Left Panel: Domain Summary + Static Endpoints + Export Vault */}
          <VaultSidebar
            selection={selection}
            setActiveTab={setActiveTab}
            activeTab={activeTab}
            originPrefix={originPrefix}
            skills={skills}
            customSkills={customSkills}
            handleSelectExportLayout={handleSelectExportLayout}
            generatedFiles={generatedFiles}
            catalog={catalog}
            actions={actions}
          />

          {/* Right Panel: Tab 1 = Abstract Conflict Tree, Tab 2 = Folder Tree & Config Viewer, Tab 3 = Wiki Router */}
          <VaultPreview
            selection={selection}
            activeTab={activeTab}
            setActiveTab={setActiveTab}
            handleCopyText={handleCopyText}
            loading={loading}
            openSkillContextMenu={openSkillContextMenu}
            setEditingSkill={setEditingSkill}
            setModalOpen={setModalOpen}
            catalog={catalog}
            preview={preview}
          />
        </div>
      </div>

      <SkillMenu
        skillCtxMenu={skillCtxMenu}
        setSkillCtxMenu={setSkillCtxMenu}
        exportedSkills={exportedSkills}
        handleInspectSkillInFiles={handleInspectSkillInFiles}
        handleCopyText={handleCopyText}
        handleToggleSkillLeaf={handleToggleSkillLeaf}
        setEditingSkill={setEditingSkill}
        setModalOpen={setModalOpen}
        handleDeleteCustomSkill={handleDeleteCustomSkill}
      />

      <SkillModal
        open={modalOpen}
        editingSkill={editingSkill}
        onClose={() => setModalOpen(false)}
        onSave={handleSaveSkill}
      />

      <ManageCustomSkillsModal
        open={customModalOpen}
        customSkills={customSkills}
        onClose={() => setCustomModalOpen(false)}
        onEdit={(skill) => {
          setCustomModalOpen(false)
          setEditingSkill(skill)
          setModalOpen(true)
        }}
        onDelete={(skill) => void handleDeleteCustomSkill(skill)}
      />
    </div>
  )
}
