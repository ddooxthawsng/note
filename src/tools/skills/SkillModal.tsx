import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import { DownloadCloud, Loader2, Save, Sparkles, X } from 'lucide-react'
import CustomSelect from '@/shared/components/CustomSelect'
import { fetchGithubSkill, normalizeCategory } from './skillService'
import { SKILL_CATEGORIES, type SkillItem, type SkillPayload } from './types'

interface SkillModalProps {
  open: boolean
  editingSkill: SkillItem | null
  onClose: () => void
  onSave: (payload: SkillPayload, existingId?: string) => Promise<void>
}

export default function SkillModal({ open, editingSkill, onClose, onSave }: SkillModalProps) {
  const [repoUrl, setRepoUrl] = useState('')
  const [skillMdUrl, setSkillMdUrl] = useState('')
  const [slug, setSlug] = useState('')
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [category, setCategory] = useState('Custom')
  const [tagsText, setTagsText] = useState('')
  const [cachedSkillMd, setCachedSkillMd] = useState('')
  const [defaultSelected, setDefaultSelected] = useState(false)
  const [fetching, setFetching] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    if (editingSkill) {
      setRepoUrl(editingSkill.repoUrl)
      setSkillMdUrl(editingSkill.skillMdUrl)
      setSlug(editingSkill.slug)
      setName(editingSkill.name)
      setDescription(editingSkill.description)
      setCategory(editingSkill.category || 'Custom')
      setTagsText(editingSkill.tags.join(', '))
      setCachedSkillMd(editingSkill.cachedSkillMd)
      setDefaultSelected(editingSkill.defaultSelected)
    } else {
      setRepoUrl('')
      setSkillMdUrl('')
      setSlug('')
      setName('')
      setDescription('')
      setCategory('Custom')
      setTagsText('')
      setCachedSkillMd('')
      setDefaultSelected(false)
    }
  }, [open, editingSkill])

  if (!open) return null

  async function handleFetchGithub() {
    if (!repoUrl.trim()) {
      toast.error('Nhập GitHub repo hoặc SKILL.md URL trước')
      return
    }
    setFetching(true)
    try {
      const preview = await fetchGithubSkill(repoUrl)
      setSlug(preview.slug || slug)
      setName(preview.name || name)
      setRepoUrl(preview.repoUrl || repoUrl)
      setSkillMdUrl(preview.skillMdUrl || skillMdUrl)
      setDescription(preview.description || description)
      if (preview.category) setCategory(normalizeCategory(preview.category))
      if (preview.tags.length > 0) setTagsText(preview.tags.join(', '))
      setCachedSkillMd(preview.cachedSkillMd || cachedSkillMd)
      toast.success('Đã lấy metadata & SKILL.md từ GitHub')
    } catch (err) {
      toast.error((err as Error).message || 'Không thể tải skill từ GitHub')
    } finally {
      setFetching(false)
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const cleanSlug = slug
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-+|-+$/g, '')
    if (!cleanSlug || !name.trim() || !repoUrl.trim()) {
      toast.error('Cần điền Slug, Name và GitHub URL')
      return
    }

    setSaving(true)
    try {
      await onSave(
        {
          slug: cleanSlug,
          name: name.trim(),
          repoUrl: repoUrl.trim(),
          skillMdUrl: skillMdUrl.trim(),
          description: description.trim(),
          category: category.trim() || 'Custom',
          tags: tagsText
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean),
          cachedSkillMd,
          defaultSelected,
        },
        editingSkill?.id,
      )
      onClose()
    } catch (err) {
      toast.error((err as Error).message || 'Lưu skill thất bại')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4 backdrop-blur-sm animate-fade-in"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-hairline bg-canvas shadow-2xl dark:border-gray-800 dark:bg-dark-elevated animate-scale-in">
        <div className="flex items-center justify-between border-b border-hairline px-5 py-3.5 dark:border-gray-800">
          <div className="flex items-center gap-2">
            <Sparkles size={18} className="text-primary" />
            <h2 className="font-serif text-xl font-normal text-ink dark:text-gray-100">
              {editingSkill ? 'Edit GitHub Skill' : 'Add GitHub Skill'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-ink-muted transition hover:bg-canvas-card hover:text-ink dark:hover:bg-dark"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-1 flex-col gap-4 overflow-y-auto p-5">
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-ink-muted">
              GitHub Repository / Folder / SKILL.md URL
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="url"
                value={repoUrl}
                onChange={(e) => setRepoUrl(e.target.value)}
                placeholder="https://github.com/obra/superpowers/tree/main/skills/brainstorming"
                required
                className="flex-1 rounded-xl border border-hairline bg-canvas-card/50 px-3 py-2 text-sm text-ink outline-none transition focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
              />
              <button
                type="button"
                disabled={fetching}
                onClick={() => void handleFetchGithub()}
                className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border border-primary/40 bg-primary/10 px-3.5 py-2 text-sm font-medium text-primary transition hover:bg-primary/20 disabled:opacity-50"
              >
                {fetching ? <Loader2 size={15} className="animate-spin" /> : <DownloadCloud size={15} />}
                <span>Fetch from GitHub</span>
              </button>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Slug
              </label>
              <input
                type="text"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                placeholder="brainstorming"
                required
                className="w-full rounded-xl border border-hairline bg-canvas-card/50 px-3 py-2 font-mono text-sm text-ink outline-none transition focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Display Name
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Brainstorming"
                required
                className="w-full rounded-xl border border-hairline bg-canvas-card/50 px-3 py-2 text-sm text-ink outline-none transition focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Category
              </label>
              <CustomSelect
                ariaLabel="Category"
                value={category}
                onChange={(val) => setCategory(val)}
                options={SKILL_CATEGORIES.map((cat) => ({ value: cat, label: cat }))}
                className="w-full"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Tags (comma separated)
              </label>
              <input
                type="text"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="workflow, planning, tdd"
                className="w-full rounded-xl border border-hairline bg-canvas-card/50 px-3 py-2 text-sm text-ink outline-none transition focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-ink-muted">
              Raw SKILL.md URL
            </label>
            <input
              type="url"
              value={skillMdUrl}
              onChange={(e) => setSkillMdUrl(e.target.value)}
              placeholder="https://raw.githubusercontent.com/obra/superpowers/main/skills/brainstorming/SKILL.md"
              className="w-full rounded-xl border border-hairline bg-canvas-card/50 px-3 py-2 font-mono text-xs text-ink outline-none transition focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-ink-muted">
              Description
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Short summary of when agents should use this skill..."
              className="w-full rounded-xl border border-hairline bg-canvas-card/50 px-3 py-2 text-sm text-ink outline-none transition focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-ink-muted">
              Cached SKILL.md Content
            </label>
            <textarea
              rows={8}
              value={cachedSkillMd}
              onChange={(e) => setCachedSkillMd(e.target.value)}
              placeholder="Paste or fetch SKILL.md Markdown..."
              className="w-full rounded-xl border border-hairline bg-canvas-card/50 p-3 font-mono text-xs text-ink outline-none transition focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
            />
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-ink-body dark:text-gray-300">
            <input
              type="checkbox"
              checked={defaultSelected}
              onChange={(e) => setDefaultSelected(e.target.checked)}
              className="h-4 w-4 rounded accent-[#cc785c]"
            />
            <span>Pre-select by default when opening Skills Builder</span>
          </label>

          <div className="flex items-center justify-end gap-2 border-t border-hairline pt-4 dark:border-gray-800">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-hairline px-4 py-2 text-sm font-medium text-ink-body transition hover:bg-canvas-card dark:border-gray-700 dark:text-gray-300 dark:hover:bg-dark"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-primary-hover disabled:opacity-50"
            >
              {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
              <span>Save Skill</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
