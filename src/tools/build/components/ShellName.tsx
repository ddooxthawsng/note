import {
  ChevronDown, ClipboardPaste,
  Code2,
  Copy, Loader2, MoreHorizontal, Plus, Save, Terminal as TerminalIcon,
  Trash2,
  Variable
} from 'lucide-react'
import CustomSelect from '@/shared/components/CustomSelect'
import {
  DropdownMenu, DropdownMenuContent,
  DropdownMenuItem, DropdownMenuSeparator,
  DropdownMenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger
} from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import type { useShellDraft } from './useShellDraft'
import type { useShellCommands } from './useShellCommands'
import type { useExternalCommand } from './useExternalCommand'

interface Props {
  metaPopoverOpen: boolean
  setMetaPopoverOpen: React.Dispatch<React.SetStateAction<boolean>>
  groupSuggestions: string[]
  handleNewDraft: (presetGroupTag?: string, sourceLabel?: string) => void
  onGoToEnvTab: () => void
  draft: Pick<ReturnType<typeof useShellDraft>,
    'draftName' | 'setDraftName' | 'draftGroup' | 'draftScope' | 'setDraftGroup'
    | 'setDraftScope' | 'selectedCmd' | 'canModifySelected' | 'draftCommand' | 'isDirty'
    | 'pasteCurlFnRef'
    | 'setRequestTab'
  >
  actions: Pick<ReturnType<typeof useShellCommands>,
    'handleDelete' | 'saving'
    | 'handleSave'
  >
  external: Pick<ReturnType<typeof useExternalCommand>,
    'copyingExternalFmt'
    | 'handleCopyExternalCommand'
  >
}

export function ShellName({
  metaPopoverOpen, setMetaPopoverOpen, groupSuggestions, handleNewDraft, onGoToEnvTab,
  draft, actions, external,
}: Props) {
  const {
    draftName, setDraftName, draftGroup, draftScope, setDraftGroup, setDraftScope,
    selectedCmd, canModifySelected, draftCommand, isDirty, pasteCurlFnRef,
    setRequestTab
  } = draft
  const {
    handleDelete, saving, handleSave
  } = actions
  const {
    copyingExternalFmt, handleCopyExternalCommand
  } = external

  return (
    <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-3 py-2">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <input
          type="text"
          value={draftName}
          onChange={(e) => setDraftName(e.target.value)}
          placeholder="Tên lệnh API (vd: [SIT] Lấy thông tin...)"
          aria-label="Tên lệnh API"
          className="min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1.5 py-1 text-[13px] font-semibold text-ink outline-none transition hover:border-line focus:border-accent/60 focus:bg-ground"
        />

        <Popover open={metaPopoverOpen} onOpenChange={setMetaPopoverOpen} modal={false}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-line bg-ground px-2 text-[10.5px] font-medium text-ink-muted transition hover:border-accent/50 hover:text-ink"
              title="Sửa Nhóm / Tag & Ngăn lưu"
            >
              <span className="max-w-[90px] truncate font-mono font-semibold uppercase">
                {draftGroup || 'API'}
              </span>
              <span className="opacity-50">·</span>
              <span>{draftScope === 'shared' ? 'Chung' : 'Cá nhân'}</span>
              <ChevronDown size={10} className="shrink-0 opacity-70" />
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-72 space-y-2.5 p-3">
            <label className="flex flex-col gap-1">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                Nhóm / Tag
              </span>
              <input
                type="text"
                list="shell-group-suggestions"
                value={draftGroup}
                onChange={(e) => setDraftGroup(e.target.value.toUpperCase())}
                placeholder="API, K8S..."
                className="h-8 rounded-lg border border-line bg-ground px-2.5 text-xs uppercase outline-none focus:border-accent"
              />
              <datalist id="shell-group-suggestions">
                {groupSuggestions.map((g) => (
                  <option key={g} value={g} />
                ))}
              </datalist>
            </label>

            <div className="flex flex-col gap-1">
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

            <div className="space-y-1 border-t border-line pt-2 text-[10px] text-ink-muted">
              <p>
                Phím tắt: <code className="rounded bg-ground px-1">Ctrl+Enter</code> chạy ·{' '}
                <code className="rounded bg-ground px-1">Ctrl+S</code> lưu
              </p>
              {selectedCmd && (
                <p className="truncate font-mono" title={selectedCmd.id}>
                  ID: {selectedCmd.id}
                </p>
              )}
            </div>

            {selectedCmd && canModifySelected && (
              <button
                type="button"
                onClick={() => {
                  setMetaPopoverOpen(false)
                  void handleDelete(selectedCmd)
                }}
                className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-red-500/35 bg-red-500/5 text-xs font-semibold text-red-600 transition hover:bg-red-500/15 dark:text-red-400"
              >
                <Trash2 size={12} /> Xoá API này...
              </button>
            )}
          </PopoverContent>
        </Popover>

        {selectedCmd && !canModifySelected && (
          <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-200">
            Chỉ xem
          </span>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          disabled={saving || !draftCommand.trim()}
          onClick={() => void handleSave(Boolean(selectedCmd && !canModifySelected))}
          className={cn(
            'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-semibold transition disabled:opacity-45',
            isDirty
              ? 'border-accent/50 bg-accent/10 text-accent-text hover:bg-accent-hover hover:text-white'
              : 'border-line bg-ground text-ink-body hover:border-accent/40 hover:text-accent-text',
          )}
          title={selectedCmd && !canModifySelected ? 'Lưu bản sao vào Cá nhân (Ctrl+S)' : 'Lưu thay đổi (Ctrl+S)'}
        >
          {saving ? (
            <Loader2 size={12} className="animate-spin" />
          ) : isDirty ? (
            <span className="h-1.5 w-1.5 rounded-full bg-accent" />
          ) : (
            <Save size={12} />
          )}
          <span>
            {selectedCmd && !canModifySelected
              ? 'Lưu bản sao'
              : selectedCmd
                ? 'Lưu'
                : 'Lưu mới'}
          </span>
        </button>

        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-ground text-ink-muted transition hover:border-accent/50 hover:text-ink"
              title="Thêm thao tác"
              aria-label="Thêm thao tác"
            >
              <MoreHorizontal size={14} />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuItem
              disabled={!draftCommand.trim() || copyingExternalFmt !== null}
              onSelect={() => void handleCopyExternalCommand('curl')}
            >
              <Copy size={13} className="text-ink-muted" />
              <span>Copy cURL (đủ value)</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!draftCommand.trim() || copyingExternalFmt !== null}
              onSelect={() => void handleCopyExternalCommand('wget')}
            >
              <TerminalIcon size={13} className="text-ink-muted" />
              <span>Copy wget (BusyBox)</span>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void pasteCurlFnRef.current?.()}>
              <ClipboardPaste size={13} className="text-ink-muted" />
              <span>Dán cURL từ clipboard</span>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => handleNewDraft()}>
              <Plus size={13} className="text-ink-muted" />
              <span>Tạo API mới</span>
            </DropdownMenuItem>
            {selectedCmd && (
              <DropdownMenuItem onSelect={() => void handleSave(true)}>
                <Copy size={13} className="text-ink-muted" />
                <span>Lưu bản sao vào Cá nhân</span>
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => setRequestTab('curl')}>
              <Code2 size={13} className="text-ink-muted" />
              <span>Mở tab cURL gốc &amp; biến</span>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onGoToEnvTab}>
              <Variable size={13} className="text-ink-muted" />
              <span>Quản lý Env →</span>
            </DropdownMenuItem>
            {selectedCmd && canModifySelected && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={() => void handleDelete(selectedCmd)}
                  className="text-red-600 focus:bg-red-500/10 focus:text-red-600 dark:text-red-400"
                >
                  <Trash2 size={13} />
                  <span>Xoá API này...</span>
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )
}
