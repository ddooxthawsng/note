import { useShellDraft } from './useShellDraft'
import CustomSelect from '@/shared/components/CustomSelect'

interface Props {
  groupSuggestions: string[]
  draft: Pick<ReturnType<typeof useShellDraft>,
    'draftName' | 'setDraftName' | 'draftKind' | 'draftGroup' | 'setDraftGroup'
    | 'draftScope'
    | 'setDraftScope'
  >
}

export function ShellMetadata({ groupSuggestions, draft }: Props) {
  const {
    draftName, setDraftName, draftKind, draftGroup, setDraftGroup, draftScope,
    setDraftScope
  } = draft

  return (
    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
      <label className="flex flex-col gap-1 sm:col-span-6">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
          Tên lệnh
        </span>
        <input
          type="text"
          value={draftName}
          onChange={(e) => setDraftName(e.target.value)}
          placeholder={
            draftKind === 'curl'
              ? 'VD: Login SIT, Lấy thông tin user...'
              : 'VD: Kiểm tra pod SIT, Git status...'
          }
          className="min-h-[38px] rounded-lg border border-line bg-ground px-3 py-1.5 text-xs font-semibold outline-none focus:border-accent sm:min-h-0"
        />
      </label>

      <label className="flex flex-col gap-1 sm:col-span-3">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
          Nhóm / Tag
        </span>
        <input
          type="text"
          list="shell-group-suggestions"
          value={draftGroup}
          onChange={(e) => setDraftGroup(e.target.value.toUpperCase())}
          placeholder="API, K8S..."
          className="min-h-[38px] rounded-lg border border-line bg-ground px-2.5 py-1.5 text-xs uppercase outline-none focus:border-accent sm:min-h-0"
        />
        <datalist id="shell-group-suggestions">
          {groupSuggestions.map((g) => (
            <option key={g} value={g} />
          ))}
        </datalist>
      </label>

      <div className="flex flex-col gap-1 sm:col-span-3">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
          Ngăn lưu
        </span>
        <CustomSelect
          size="sm"
          ariaLabel="Ngăn lưu lệnh"
          value={draftScope}
          onChange={(v) => setDraftScope(v === 'shared' ? 'shared' : 'personal')}
          options={[
            { value: 'personal', label: 'Cá nhân' },
            { value: 'shared', label: 'Dùng chung (team)' },
          ]}
          className="w-full"
        />
      </div>
    </div>
  )
}
