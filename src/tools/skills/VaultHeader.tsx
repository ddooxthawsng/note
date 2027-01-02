import type { RightTab } from './SkillsToolPage'
import {
  BookOpen, ChevronDown, Copy, ExternalLink, FileArchive, FolderOutput, GitBranch,
  Info,
  Loader2, MoreHorizontal,
  Plus,
  RotateCcw, Sparkles, Terminal, Wrench
} from 'lucide-react'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger, Tooltip,
  TooltipContent,
  TooltipTrigger
} from '@/shared/ui'
import {
  type SkillItem
} from './types'
import type { GeneratedStackFile } from '@/tools/skills/types'
import type { useVaultExport } from './useVaultExport'

interface Props {
  exportedSkills: SkillItem[]
  skills: SkillItem[]
  generatedFiles: GeneratedStackFile[]
  setEditingSkill: React.Dispatch<React.SetStateAction<SkillItem | null>>
  setModalOpen: React.Dispatch<React.SetStateAction<boolean>>
  customSkills: SkillItem[]
  setCustomModalOpen: React.Dispatch<React.SetStateAction<boolean>>
  setActiveTab: React.Dispatch<React.SetStateAction<RightTab>>
  activeTab: RightTab
  originPrefix: string
  handleResetSkillsSelection: () => void
  actions: ReturnType<typeof useVaultExport>
}

export function VaultHeader({
  exportedSkills, skills, generatedFiles, setEditingSkill, setModalOpen, customSkills,
  setCustomModalOpen, setActiveTab, activeTab, originPrefix, handleResetSkillsSelection,
  actions,
}: Props) {
  const {
    exportingAction, handleExportFolder, handleCopyText, handleDownloadZip
  } = actions

  return (
    <div className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-line bg-panel px-4 py-2.5 shadow-sm">
      <div className="flex min-w-0 flex-wrap items-center gap-2.5">
        <div className="flex items-center gap-2">
          <Sparkles size={16} className="shrink-0 text-accent-text" />
          <h1 className="font-display text-xl font-medium tracking-normal text-ink sm:text-2xl">
            Skills Vault
          </h1>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-label="Thông tin Static Skills Vault"
                className="rounded-md p-1 text-ink-muted transition hover:bg-ground hover:text-ink"
              >
                <Info size={14} />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom" align="start" className="max-w-xs leading-relaxed">
              Static Coding Skills Vault &amp; Config Tree — Verbatim gốc kèm Progressive Disclosure 2 tầng (Root → Branch → Skill). Chuột phải vào skill để mở menu nhanh.
            </TooltipContent>
          </Tooltip>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-ground px-2.5 py-0.5 text-[11px] font-medium text-ink-muted">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
          <span className="font-mono">{exportedSkills.length}/{skills.length}</span>
          <span>skills · {generatedFiles.length} files</span>
        </span>
      </div>

      <div className="flex items-center gap-2">
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="gap-1.5">
              <MoreHorizontal size={15} />
              <span className="hidden sm:inline">Thao tác</span>
              <ChevronDown size={13} className="opacity-70" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            <DropdownMenuLabel>Tạo &amp; Export</DropdownMenuLabel>
            <DropdownMenuItem
              disabled={exportingAction !== null || generatedFiles.length === 0}
              onSelect={() => void handleExportFolder()}
            >
              <FolderOutput size={14} className="text-ink-muted" />
              <span>Export ra thư mục local</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                setEditingSkill(null)
                setModalOpen(true)
              }}
            >
              <Plus size={14} className="text-ink-muted" />
              <span>Thêm / Kéo Skill mới</span>
            </DropdownMenuItem>
            {customSkills.length > 0 && (
              <DropdownMenuItem onSelect={() => setCustomModalOpen(true)}>
                <Wrench size={14} className="text-ink-muted" />
                <span>Quản lý Skill tùy chỉnh ({customSkills.length})</span>
              </DropdownMenuItem>
            )}

            <DropdownMenuSeparator />
            <DropdownMenuLabel>Tiện ích &amp; CLI</DropdownMenuLabel>
            <DropdownMenuItem
              onSelect={() =>
                setActiveTab((prev) => (prev === 'conflict-tree' ? 'files' : 'conflict-tree'))
              }
            >
              <GitBranch size={14} className="text-ink-muted" />
              <span>
                {activeTab === 'conflict-tree' ? 'Xem cấu trúc file' : 'Mở Conflict Tree'}
              </span>
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() =>
                void handleCopyText(
                  'node .agents/skills/_scripts/route-skill.mjs --list-scripts',
                  'lệnh route-skill CLI',
                )
              }
            >
              <Terminal size={14} className="text-ink-muted" />
              <span>Copy lệnh route-skill CLI</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() =>
                void handleCopyText(`${originPrefix}/skills/manifest.json`, 'URL manifest.json')
              }
            >
              <Copy size={14} className="text-ink-muted" />
              <span>Copy URL manifest.json</span>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <a href="/skills/INDEX.md" target="_blank" rel="noopener noreferrer">
                <BookOpen size={14} className="text-ink-muted" />
                <span className="flex-1">Mở INDEX.md tĩnh</span>
                <ExternalLink size={12} className="text-ink-muted" />
              </a>
            </DropdownMenuItem>

            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={handleResetSkillsSelection}>
              <RotateCcw size={14} className="text-ink-muted" />
              <span>Đặt lại lựa chọn export</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <Button
          variant="primary"
          size="sm"
          disabled={exportingAction !== null || generatedFiles.length === 0}
          onClick={() => void handleDownloadZip()}
        >
          {exportingAction === 'zip' ? (
            <Loader2 size={14} className="animate-spin" />
          ) : (
            <FileArchive size={14} />
          )}
          <span>Tải ZIP</span>
        </Button>
      </div>
    </div>
  )
}
