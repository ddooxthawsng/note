import { useState } from 'react'
import { Calendar, Loader2, Plus, Repeat, Sparkles, Tag, Wand2, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { Button, Input, Textarea } from '@/shared/ui'
import CustomSelect from '@/shared/components/CustomSelect'
import { askGeminiToParseTasks } from '@/shared/utils/ai'
import { cn } from '@/shared/utils/cn'
import { createTask } from '@/tools/notes/tasks/services/taskService'
import { scheduleTaskNotification } from '@/shared/utils/notifications'
import type { TaskPriority, TaskRecurrence } from '@/tools/notes/tasks/types/task'
import { normalizeTagInput, presetToDateTimeLocal } from '@/tools/notes/tasks/utils/taskHelpers'

interface TaskQuickAddProps {
  userId: string
  defaultExpanded?: boolean
  onCreated?: (taskId: string) => void
}

export default function TaskQuickAdd({ userId, onCreated }: TaskQuickAddProps) {
  const [title, setTitle] = useState('')
  const [priority, setPriority] = useState<TaskPriority>('medium')
  const [dueDate, setDueDate] = useState('')
  const [recurrence, setRecurrence] = useState<TaskRecurrence | ''>('')
  const [tags, setTags] = useState<string[]>([])
  const [tagInput, setTagInput] = useState('')
  const [showMeta, setShowMeta] = useState(false)
  const [adding, setAdding] = useState(false)

  // AI Task Builder
  const [showAiBuilder, setShowAiBuilder] = useState(false)
  const [aiPrompt, setAiPrompt] = useState('')
  const [aiGenerating, setAiGenerating] = useState(false)

  function addTagFromRaw(raw: string) {
    const clean = normalizeTagInput(raw)
    if (!clean) return
    setTags((prev) => (prev.includes(clean) || prev.length >= 20 ? prev : [...prev, clean]))
    setTagInput('')
  }

  function handleTagKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault()
      addTagFromRaw(tagInput)
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    const cleanTitle = title.trim()
    if (!cleanTitle) {
      toast.error('Tên công việc không được để trống')
      return
    }
    const pendingTag = normalizeTagInput(tagInput)
    const finalTags =
      pendingTag && !tags.includes(pendingTag) && tags.length < 20 ? [...tags, pendingTag] : tags

    setAdding(true)
    try {
      const taskId = await createTask(userId, {
        title: cleanTitle,
        dueDate: dueDate || null,
        priority,
        recurrence: recurrence || null,
        tags: finalTags,
      })
      if (dueDate) {
        await scheduleTaskNotification(taskId, cleanTitle, dueDate)
      }
      toast.success('Đã tạo công việc')
      setTitle('')
      setDueDate('')
      setPriority('medium')
      setRecurrence('')
      setTags([])
      setTagInput('')
      onCreated?.(taskId)
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setAdding(false)
    }
  }

  async function handleAiGenerate() {
    if (!aiPrompt.trim()) return
    setAiGenerating(true)
    try {
      const parsedTasks = await askGeminiToParseTasks(aiPrompt.trim())
      if (parsedTasks.length === 0) {
        toast.error('AI chưa tách được công việc nào. Hãy thử mô tả rõ hơn.')
        return
      }
      let createdCount = 0
      for (const t of parsedTasks) {
        const subtasks = (t.subtasks ?? []).map((st) => ({
          id: crypto.randomUUID(),
          title: st,
          done: false,
        }))
        const taskId = await createTask(userId, {
          title: t.title,
          dueDate: t.dueDate,
          priority: t.priority ?? 'medium',
          tags: t.tags ?? [],
          subtasks,
        })
        if (t.dueDate) {
          await scheduleTaskNotification(taskId, t.title, t.dueDate)
        }
        createdCount += 1
      }
      toast.success(`Đã tạo ${createdCount} công việc bằng AI`)
      setAiPrompt('')
      setShowAiBuilder(false)
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setAiGenerating(false)
    }
  }

  return (
    <div className="flex flex-col gap-2.5">
      <form
        onSubmit={(e) => void handleCreate(e)}
        className="flex flex-col gap-2.5 rounded-xl border border-line bg-panel p-3"
      >
        <div className="flex flex-col gap-2 md:flex-row md:items-center">
          <Input
            type="text"
            placeholder="Thêm công việc mới... (VD: Hoàn thiện báo cáo Sprint 12)"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onFocus={() => setShowMeta(true)}
            className="h-9 flex-1 bg-ground"
          />
          <div className="flex flex-wrap items-center gap-2">
            <CustomSelect
              size="sm"
              value={priority}
              onChange={(val) => setPriority(val as TaskPriority)}
              ariaLabel="Mức độ ưu tiên"
              options={[
                { value: 'high', label: 'Cao' },
                { value: 'medium', label: 'Trung bình' },
                { value: 'low', label: 'Thấp' },
              ]}
              className="min-w-[110px]"
            />
            <input
              type="datetime-local"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              aria-label="Hạn hoàn thành"
              className="h-8 rounded-md border border-line bg-ground px-2.5 text-xs text-ink outline-none focus:border-accent"
            />
            <Button type="submit" variant="primary" size="sm" disabled={adding || !title.trim()}>
              {adding ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
              Thêm
            </Button>
          </div>
        </div>

        {(showMeta || dueDate || recurrence || tags.length > 0) && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-muted">
                <Calendar size={12} /> Hạn nhanh:
              </span>
              {(
                [
                  { id: 'today', label: 'Hôm nay' },
                  { id: 'tomorrow', label: 'Ngày mai' },
                  { id: 'nextWeek', label: 'Tuần sau' },
                ] as const
              ).map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setDueDate(presetToDateTimeLocal(preset.id))}
                  className="rounded-md border border-line bg-ground px-2 py-0.5 text-[11px] font-medium text-ink-body transition hover:border-accent/40 hover:text-accent-text"
                >
                  {preset.label}
                </button>
              ))}
              {dueDate && (
                <button
                  type="button"
                  onClick={() => setDueDate('')}
                  className="rounded-md border border-line bg-ground px-2 py-0.5 text-[11px] font-medium text-ink-muted transition hover:border-status-err/40 hover:text-status-err"
                >
                  Xóa hạn
                </button>
              )}

              <div className="mx-1 h-4 w-px bg-line" />

              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-muted">
                <Repeat size={12} />
              </span>
              <CustomSelect
                size="sm"
                value={recurrence}
                onChange={(val) => setRecurrence(val as TaskRecurrence | '')}
                ariaLabel="Lặp lại"
                options={[
                  { value: '', label: 'Không lặp' },
                  { value: 'daily', label: 'Hàng ngày' },
                  { value: 'weekly', label: 'Hàng tuần' },
                  { value: 'monthly', label: 'Hàng tháng' },
                ]}
                className="min-w-[112px]"
              />

              <div className="mx-1 h-4 w-px bg-line" />

              <div className="flex flex-wrap items-center gap-1">
                <Tag size={12} className="text-ink-muted" />
                {tags.map((t) => (
                  <span
                    key={t}
                    className="inline-flex items-center gap-1 rounded-md border border-line bg-subtle px-1.5 py-0.5 text-[11px] text-ink-body"
                  >
                    #{t}
                    <button
                      type="button"
                      onClick={() => setTags((prev) => prev.filter((item) => item !== t))}
                      aria-label={`Xóa nhãn ${t}`}
                      className="text-ink-muted hover:text-status-err"
                    >
                      <X size={10} />
                    </button>
                  </span>
                ))}
                <input
                  type="text"
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={handleTagKeyDown}
                  onBlur={() => {
                    if (tagInput.trim()) addTagFromRaw(tagInput)
                  }}
                  placeholder="+ Nhãn (Enter)"
                  className="h-6 w-28 rounded-md border border-line bg-ground px-2 text-[11px] text-ink outline-none focus:border-accent"
                />
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowAiBuilder((prev) => !prev)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium transition',
                showAiBuilder
                  ? 'bg-accent-soft text-accent-text'
                  : 'text-ink-muted hover:bg-subtle hover:text-accent-text',
              )}
            >
              <Sparkles size={13} />
              AI Task Builder
            </button>
          </div>
        )}
      </form>

      {!showMeta && !dueDate && !recurrence && tags.length === 0 && (
        <div className="flex items-center justify-end">
          <button
            type="button"
            onClick={() => setShowAiBuilder((prev) => !prev)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-accent-text transition hover:opacity-80"
          >
            <Sparkles size={13} />
            {showAiBuilder ? 'Ẩn AI Task Builder' : 'Dùng AI tách công việc từ mô tả'}
          </button>
        </div>
      )}

      {showAiBuilder && (
        <div className="rounded-xl border border-dashed border-accent/40 bg-accent-soft/40 p-3.5">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-accent-text">
              <Sparkles size={14} /> AI Task Builder (tách ưu tiên, nhãn & checklist)
            </h3>
            <button
              type="button"
              onClick={() => setShowAiBuilder(false)}
              className="rounded p-1 text-ink-muted hover:bg-subtle hover:text-ink"
              aria-label="Đóng AI Task Builder"
            >
              <X size={13} />
            </button>
          </div>
          <p className="mb-2.5 text-xs text-ink-muted">
            VD: &quot;Gấp: review PR thanh toán hôm nay 15h tag backend gồm kiểm tra test và log; viết tài liệu API ngày mai 10h&quot;
          </p>
          <Textarea
            value={aiPrompt}
            onChange={(e) => setAiPrompt(e.target.value)}
            placeholder="Nhập các việc cần làm bằng ngôn ngữ tự nhiên..."
            rows={2}
            className="bg-ground"
          />
          <div className="mt-2.5 flex justify-end">
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => void handleAiGenerate()}
              disabled={aiGenerating || !aiPrompt.trim()}
            >
              {aiGenerating ? <Loader2 size={14} className="animate-spin" /> : <Wand2 size={14} />}
              {aiGenerating ? 'Đang tách...' : 'Tạo công việc'}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
