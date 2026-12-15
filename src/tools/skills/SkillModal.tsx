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
  const [stack, setStack] = useState('')
  const [conflictsText, setConflictsText] = useState('')
  const [tagsText, setTagsText] = useState('')
  const [cachedSkillMd, setCachedSkillMd] = useState('')
  const [fetching, setFetching] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    if (editingSkill) {
      setRepoUrl(editingSkill.repoUrl)
      setSkillMdUrl(editingSkill.skillMdUrl)
      setSlug(editingSkill.slug)
      setName(editingSkill.name)
      setDescription(editingSkill.trigger || editingSkill.description)
      setCategory(editingSkill.category || 'Custom')
      setStack(editingSkill.stack || '')
      setConflictsText((editingSkill.conflictsWith ?? []).join(', '))
      setTagsText(editingSkill.tags.join(', '))
      setCachedSkillMd(editingSkill.cachedSkillMd)
    } else {
      setRepoUrl('')
      setSkillMdUrl('')
      setSlug('')
      setName('')
      setDescription('')
      setCategory('Custom')
      setStack('')
      setConflictsText('')
      setTagsText('')
      setCachedSkillMd('')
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
    if (!cleanSlug || !name.trim()) {
      toast.error('Cần điền Slug và Display Name')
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
          trigger: description.trim(),
          category: category.trim() || 'Custom',
          stack: stack.trim().toLowerCase(),
          conflictsWith: conflictsText
            .split(',')
            .map((c) => c.trim().toLowerCase())
            .filter(Boolean),
          tags: tagsText
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean),
          cachedSkillMd,
          defaultSelected: true,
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
              {editingSkill ? 'Sửa Custom Skill' : 'Thêm / Kéo GitHub Skill'}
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
              GitHub Repository / SKILL.md URL (Tùy chọn — bỏ trống cho Custom nội bộ)
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="url"
                value={repoUrl}
                onChange={(e) => setRepoUrl(e.target.value)}
                placeholder="https://github.com/obra/superpowers/... (hoặc để trống)"
                className="flex-1 rounded-xl border border-hairline bg-canvas-card/50 px-3 py-2 text-sm text-ink outline-none transition focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
              />
              <button
                type="button"
                disabled={fetching}
                onClick={() => void handleFetchGithub()}
                className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border border-primary/40 bg-primary/10 px-3.5 py-2 text-sm font-medium text-primary transition hover:bg-primary/20 disabled:opacity-50"
              >
                {fetching ? <Loader2 size={15} className="animate-spin" /> : <DownloadCloud size={15} />}
                <span>Kéo từ GitHub</span>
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
                Domain / Category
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

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Tech Stack ID (tùy chọn)
              </label>
              <input
                type="text"
                value={stack}
                onChange={(e) => setStack(e.target.value)}
                placeholder="angular, react, typescript, java, oracle, architecture, security..."
                className="w-full rounded-xl border border-hairline bg-canvas-card/50 px-3 py-2 font-mono text-xs text-ink outline-none transition focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-ink-muted">
                Conflicts With Slugs (cách dấu phẩy)
              </label>
              <input
                type="text"
                value={conflictsText}
                onChange={(e) => setConflictsText(e.target.value)}
                placeholder="vd: requesting-code-review, ecc-api-design"
                className="w-full rounded-xl border border-hairline bg-canvas-card/50 px-3 py-2 font-mono text-xs text-ink outline-none transition focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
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
              Trigger / Mô tả ngắn (Khớp -&gt; gọi skill)
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="VD: Khi refactor hoặc fix bug phức tạp: đối chiếu root cause trước khi sửa..."
              className="w-full rounded-xl border border-hairline bg-canvas-card/50 px-3 py-2 text-sm text-ink outline-none transition focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-ink-muted">
              Nội dung SKILL.md tĩnh
            </label>
            <textarea
              rows={8}
              value={cachedSkillMd}
              onChange={(e) => setCachedSkillMd(e.target.value)}
              placeholder="Dán hoặc kéo nội dung SKILL.md Markdown..."
              className="w-full rounded-xl border border-hairline bg-canvas-card/50 p-3 font-mono text-xs text-ink outline-none transition focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
            />
          </div>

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
