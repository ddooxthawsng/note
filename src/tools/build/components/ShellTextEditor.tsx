import { useShellDraft } from './useShellDraft'
import { FolderOpen } from 'lucide-react'
import CustomSelect from '@/shared/components/CustomSelect'

interface Props {
  cwdOptions: { label: string; value: string; }[]
  draft: Pick<ReturnType<typeof useShellDraft>,
    'draftCwd' | 'setDraftCwd' | 'textareaRef' | 'draftCommand'
    | 'handleRawCommandChange'
  >
}

export function ShellTextEditor({ cwdOptions, draft }: Props) {
  const {
    draftCwd, setDraftCwd, textareaRef, draftCommand, handleRawCommandChange
  } = draft

  return (
    <div className="space-y-2.5">
      <div className="flex flex-col gap-1.5 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            <FolderOpen size={12} className="text-emerald-600 dark:text-emerald-400" />
            Thư mục chạy (Working Directory)
          </span>
          <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center">
            <CustomSelect
              size="sm"
              ariaLabel="Thư mục chạy lệnh"
              value={draftCwd}
              onChange={setDraftCwd}
              options={cwdOptions.length ? cwdOptions : [{ value: '', label: '(home)' }]}
              className="w-full sm:w-auto sm:min-w-[220px]"
            />
            <code
              className="truncate font-mono text-[11px] text-emerald-700 dark:text-emerald-400"
              title={draftCwd || '(home)'}
            >
              {draftCwd || '(Thư mục home của PC Agent)'}
            </code>
          </div>
        </div>
      </div>

      <textarea
        ref={textareaRef}
        rows={6}
        value={draftCommand}
        onChange={(e) => handleRawCommandChange(e.target.value)}
        placeholder={
          'Ví dụ (hiện đang trống — nhập lệnh terminal):\nkubectl get pods -n sit\n# hoặc: git status -sb'
        }
        className="w-full rounded-xl border border-line bg-[#0d1117] p-3 font-mono text-xs leading-relaxed text-gray-100 placeholder:text-gray-500 outline-none focus:border-accent"
      />
    </div>
  )
}
