import { Calendar, CheckCircle2, Clock, Trash2, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { Button } from '@/shared/ui'
import CustomSelect from '@/shared/components/CustomSelect'
import { confirmDialog } from '@/shared/utils/dialog'
import { batchUpdateTasks } from '@/tools/notes/tasks/services/taskService'
import { cancelTaskNotification } from '@/shared/utils/notifications'
import type { TaskPriority } from '@/tools/notes/tasks/types/task'
import { presetToDateTimeLocal } from '@/tools/notes/tasks/utils/taskHelpers'

interface TaskBulkBarProps {
  selectedIds: Set<string>
  onClear: () => void
  onSelectAllVisible?: () => void
  totalVisibleCount: number
}

export default function TaskBulkBar({
  selectedIds,
  onClear,
  onSelectAllVisible,
  totalVisibleCount,
}: TaskBulkBarProps) {
  const count = selectedIds.size
  if (count === 0) return null

  const ids = Array.from(selectedIds)

  async function runBatch(
    label: string,
    fn: () => Promise<void>,
    clearAfter = true,
  ) {
    try {
      await fn()
      toast.success(label)
      if (clearAfter) onClear()
    } catch (err) {
      toast.error((err as Error).message)
    }
  }

  async function handleBulkDelete() {
    const ok = await confirmDialog(
      `Xóa ${count} công việc?`,
      'Hành động này không thể hoàn tác.',
      'Xóa hàng loạt',
    )
    if (!ok) return
    await runBatch(`Đã xóa ${count} công việc`, async () => {
      await batchUpdateTasks('delete', ids)
      await Promise.all(ids.map((id) => cancelTaskNotification(id)))
    })
  }

  return (
    <div className="sticky top-2 z-20 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-accent/35 bg-panel px-3 py-2 shadow-popover">
      <div className="flex items-center gap-2 text-xs">
        <span className="font-semibold text-accent-text">Đã chọn {count} công việc</span>
        {onSelectAllVisible && count < totalVisibleCount && (
          <button
            type="button"
            onClick={onSelectAllVisible}
            className="text-ink-muted underline-offset-2 hover:text-ink hover:underline"
          >
            Chọn tất cả ({totalVisibleCount})
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            void runBatch(`Đã hoàn thành ${count} công việc`, async () => {
              await batchUpdateTasks('complete', ids)
              await Promise.all(ids.map((id) => cancelTaskNotification(id)))
            })
          }
        >
          <CheckCircle2 size={13} className="text-status-ok" />
          Hoàn thành
        </Button>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            void runBatch(`Đã chuyển ${count} công việc sang Đang làm`, () =>
              batchUpdateTasks('set_status', ids, { status: 'in_progress' }),
            )
          }
        >
          <Clock size={13} className="text-status-info" />
          Đang làm
        </Button>

        <CustomSelect
          size="sm"
          value=""
          placeholder="Đổi ưu tiên"
          ariaLabel="Đổi mức độ ưu tiên hàng loạt"
          onChange={(val) => {
            if (!val) return
            const p = val as TaskPriority
            void runBatch(`Đã đổi ưu tiên ${count} công việc`, () =>
              batchUpdateTasks('set_priority', ids, { priority: p }),
            )
          }}
          options={[
            { value: 'high', label: 'Ưu tiên cao' },
            { value: 'medium', label: 'Trung bình' },
            { value: 'low', label: 'Thấp' },
          ]}
          className="min-w-[112px]"
        />

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            void runBatch(`Đã dời ${count} công việc sang hôm nay`, () =>
              batchUpdateTasks('set_due_date', ids, {
                dueDate: presetToDateTimeLocal('today'),
              }),
            )
          }
        >
          <Calendar size={13} />
          Hôm nay
        </Button>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            void runBatch(`Đã dời ${count} công việc sang ngày mai`, () =>
              batchUpdateTasks('set_due_date', ids, {
                dueDate: presetToDateTimeLocal('tomorrow'),
              }),
            )
          }
        >
          <Calendar size={13} />
          Ngày mai
        </Button>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void handleBulkDelete()}
          className="border-status-err/30 text-status-err hover:bg-status-err/10"
        >
          <Trash2 size={13} />
          Xóa
        </Button>

        <button
          type="button"
          onClick={onClear}
          aria-label="Bỏ chọn"
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-ink-muted hover:bg-subtle hover:text-ink"
        >
          <X size={14} />
        </button>
      </div>
    </div>
  )
}
