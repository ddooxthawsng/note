import type { RightTab } from './SkillsToolPage'
import {
  Edit3,
  ExternalLink, FileText, Loader2
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import { isSafeAnchorHref } from '@/shared/utils/sanitizeHtml'
import {
  type SkillItem
} from './types'


interface Props {
  loading: boolean
  groupedFilteredSkills: { category: string; items: SkillItem[]; }[]
  setSearch: React.Dispatch<React.SetStateAction<string>>
  setActiveDomain: React.Dispatch<React.SetStateAction<string>>
  openSkillContextMenu: (e: React.MouseEvent, skill: SkillItem) => void
  handleInspectSkillInFiles: (skill: SkillItem, openReference?: boolean) => void
  setActiveTab: React.Dispatch<React.SetStateAction<RightTab>>
  setExpandedFolders: React.Dispatch<React.SetStateAction<Set<string>>>
  ensureSkillLoadedForPreview: (targetPath: string) => Promise<void>
  setEditingSkill: React.Dispatch<React.SetStateAction<SkillItem | null>>
  setModalOpen: React.Dispatch<React.SetStateAction<boolean>>
}

export function SkillCatalog({
  loading,
  groupedFilteredSkills,
  setSearch,
  setActiveDomain,
  openSkillContextMenu,
  handleInspectSkillInFiles,
  setActiveTab,
  setExpandedFolders,
  ensureSkillLoadedForPreview,
  setEditingSkill,
  setModalOpen,
}: Props) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto pr-1 space-y-4">
      {loading ? (
        <div className="flex h-48 items-center justify-center gap-2 text-sm text-ink-muted">
          <Loader2 size={18} className="animate-spin text-accent-text" />
          <span>Đang tải Static Skills Vault...</span>
        </div>
      ) : groupedFilteredSkills.length === 0 ? (
        <div className="flex h-44 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line p-4 text-sm text-ink-muted">
          <p>Không tìm thấy skill khớp từ khóa.</p>
          <button
            type="button"
            onClick={() => {
              setSearch('')
              setActiveDomain('All')
            }}
            className="rounded-lg border border-line px-3 py-1 text-xs font-medium text-ink hover:border-accent/40"
          >
            Xem tất cả
          </button>
        </div>
      ) : (
        groupedFilteredSkills.map((group) => (
          <div
            key={group.category}
            className="overflow-hidden rounded-xl border border-line bg-ground"
          >
            <div className="flex items-center justify-between border-b border-line bg-panel px-3.5 py-2">
              <h2 className="font-sans text-xs font-semibold uppercase tracking-wider text-ink">
                {group.category}
              </h2>
              <span className="rounded-full bg-accent/10 px-2 py-0.5 font-mono text-[11px] font-medium text-accent-text">
                {group.items.length} skills
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-line text-[11px] uppercase tracking-wider text-ink-muted">
                    <th className="px-3.5 py-2 font-semibold">Skill</th>
                    <th className="px-3.5 py-2 font-semibold">
                      Trigger ngắn gọn (Khớp -&gt; gọi)
                    </th>
                    <th className="px-3.5 py-2 font-semibold">File tĩnh</th>
                    <th className="px-3.5 py-2 text-right font-semibold">Nguồn</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line ">
                  {group.items.map((skill) => (
                    <tr
                      key={skill.id}
                      onContextMenu={(e) => openSkillContextMenu(e, skill)}
                      title="Chuột phải để mở thao tác nhanh"
                      className="cursor-context-menu transition hover:bg-panel"
                    >
                      <td className="px-3.5 py-2.5 align-top">
                        <div className="font-semibold text-ink">
                          {skill.name}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1">
                          <code className="rounded bg-active px-1.5 py-0.5 font-mono text-[10px] text-ink-body">
                            {skill.slug}
                          </code>
                          {skill.profile && (
                            <span className="inline-flex items-center gap-1 rounded border border-line bg-ground px-1.5 py-0.5 font-mono text-[10px] font-medium text-ink-muted">
                              <span
                                className={cn(
                                  'h-1.5 w-1.5 rounded-full',
                                  skill.profile === 'core'
                                    ? 'bg-emerald-500'
                                    : skill.profile === 'optional-style'
                                      ? 'bg-amber-500'
                                      : 'bg-sky-500',
                                )}
                              />
                              {skill.profile}
                              {skill.stack ? `:${skill.stack}` : ''}
                            </span>
                          )}
                          {skill.source === 'custom' && (
                            <span className="inline-flex items-center gap-1 rounded border border-line bg-ground px-1.5 py-0.5 text-[10px] font-medium text-ink-muted">
                              <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                              custom
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="px-3.5 py-2.5 align-top leading-relaxed text-ink-body">
                        <div>{skill.summary || skill.trigger || skill.description}</div>
                        {skill.conflictsWith && skill.conflictsWith.length > 0 && (
                          <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px] text-amber-700 dark:text-amber-300">
                            <span>Conflicts:</span>
                            {skill.conflictsWith.map((c) => (
                              <code
                                key={c}
                                className="rounded bg-amber-500/10 px-1 py-0.5 font-mono"
                              >
                                {c}
                              </code>
                            ))}
                          </div>
                        )}
                      </td>

                      <td className="px-3.5 py-2.5 align-top whitespace-nowrap">
                        <div className="flex flex-wrap items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleInspectSkillInFiles(skill, false)}
                            className="inline-flex items-center gap-1 rounded-lg border border-line bg-ground px-2 py-1 font-mono text-[11px] font-medium text-ink transition hover:border-accent/40 hover:text-accent-text"
                          >
                            <FileText size={11} className="text-ink-muted" />
                            <span>{skill.slug}/SKILL.md</span>
                          </button>
                          {skill.referenceStaticPath && (
                            <button
                              type="button"
                              onClick={() => handleInspectSkillInFiles(skill, true)}
                              className="rounded-lg border border-line bg-ground px-1.5 py-1 font-mono text-[10px] font-medium text-ink-muted transition hover:border-accent/40 hover:text-accent-text"
                            >
                              [ref]
                            </button>
                          )}
                          {skill.scripts && skill.scripts.length > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                const first = skill.scripts![0]
                                setActiveTab('files')
                                setExpandedFolders(
                                  (prev) =>
                                    new Set([
                                      ...prev,
                                      '',
                                      '.agents',
                                      '.agents/skills',
                                      `.agents/skills/${skill.slug}`,
                                      `.agents/skills/${skill.slug}/scripts`,
                                    ]),
                                )
                                void ensureSkillLoadedForPreview(
                                  `.agents/skills/${skill.slug}/scripts/${first.name}`,
                                )
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-line bg-ground px-1.5 py-1 font-mono text-[10px] font-medium text-ink-muted transition hover:border-ink/25 hover:text-ink"
                            >
                              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                              scripts ({skill.scripts.length})
                            </button>
                          )}
                        </div>
                      </td>

                      <td className="px-3.5 py-2.5 align-top text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {skill.source === 'custom' && (
                            <button
                              type="button"
                              title="Sửa Custom Skill"
                              onClick={() => {
                                setEditingSkill(skill)
                                setModalOpen(true)
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2 py-1 text-[11px] font-medium text-amber-700 transition hover:bg-amber-500/20 dark:text-amber-300"
                            >
                              <Edit3 size={11} />
                              <span>Sửa</span>
                            </button>
                          )}
                          {skill.staticPath && (
                            <a
                              href={skill.staticPath}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Mở raw static SKILL.md"
                              className="rounded-lg border border-line px-2 py-1 text-[11px] font-medium text-ink-muted transition hover:border-accent/40 hover:text-accent-text"
                            >
                              Static
                            </a>
                          )}
                          {skill.repoUrl && isSafeAnchorHref(skill.repoUrl) && (
                            <a
                              href={skill.repoUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Mở GitHub repo"
                              className="inline-flex items-center gap-1 rounded-lg border border-line px-2 py-1 text-[11px] font-medium text-ink-muted transition hover:border-accent/40 hover:text-accent-text"
                            >
                              <span>GitHub</span>
                              <ExternalLink size={10} />
                            </a>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))
      )}
    </div>
  )
}
