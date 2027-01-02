import {
  Copy,GitBranch,
  Laptop,Terminal,
  Trash2
} from 'lucide-react'
import toast from 'react-hot-toast'
import { Badge,Button } from '@/shared/ui'
import { copyTextToClipboard } from '@/shared/utils/clipboard'
import { confirmDialog } from '@/shared/utils/dialog'
import { workspaceApi } from './workspaceApi'
import { resolveWorkspaceMode,WORKSPACE_MODE_MAP } from './workspaceModes'

const card = 'min-w-0 rounded-xl border border-line bg-panel'

function CopyLine({ value, label }: { value: string; label: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-md border border-line bg-subtle py-1 pl-3 pr-1">
      <code className="min-w-0 flex-1 break-all font-mono text-xs text-ink">{value}</code>
      <Button
        variant="ghost"
        size="icon"
        aria-label={label}
        onClick={async () => {
          if (await copyTextToClipboard(value)) toast.success('Đã sao chép')
          else toast.error('Hãy chọn và sao chép thủ công.')
        }}
      >
        <Copy size={15} />
      </Button>
    </div>
  )
}

import type { ProjectsPanelProps } from './ProjectsTab'

export function PairedMachines({ data, disabled, submit, origin }: ProjectsPanelProps & { origin: string }) {
  return (
    <div className="space-y-4 xl:sticky xl:top-4">
    <section className={card}>
      <h2 className="border-b border-line px-5 py-4 font-semibold text-ink">Máy đã ghép trên tài khoản</h2>
      {data.machines.length === 0 && (
        <p className="p-5 text-sm text-ink-muted">Chưa có máy nào được ghép với tài khoản này.</p>
      )}
      {data.machines.map((machine) => {
        const bindings = data.bindings.filter((b) => b.machineId === machine.id)
        const online = data.online.includes(machine.id)
        const caps = (data.capabilities ?? []).find((c) => c.machineId === machine.id)
        const writeSet = new Set(caps?.writeEnabledBindings ?? [])
        return (
          <section className="space-y-3 border-b border-line p-5 last:border-b-0" key={machine.id}>
            <div className="flex flex-wrap items-center gap-2">
              <Laptop size={17} />
              <strong className="break-all text-ink">{machine.alias}</strong>
              <Badge variant={online ? 'success' : 'default'}>{online ? 'Trực tuyến' : 'Ngoại tuyến'}</Badge>
              {caps && <Badge variant="info">{caps.agentVersion}</Badge>}
            </div>

            {caps && caps.providers.length > 0 && (
              <div className="space-y-1.5 rounded-lg border border-line bg-ground p-3 text-xs">
                <p className="flex items-center gap-1.5 font-medium text-ink">
                  <Terminal size={13} className="text-accent-text" /> CLI providers
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {caps.providers.map((p) => (
                    <Badge key={p.id} variant={p.ready ? 'success' : 'default'}>
                      {p.id}
                      {!p.supportsWrite ? ' · ro' : ''}
                      {!p.ready ? ' · thiếu' : ''}
                    </Badge>
                  ))}
                </div>
                {caps.presets.length > 0 && (
                  <p className="font-mono text-[11px] text-ink-muted">Preset: {caps.presets.join(', ')}</p>
                )}
              </div>
            )}

            {bindings.map((b) => {
              const allowWrite = writeSet.has(b.id)
              return (
                <div key={b.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <div className="flex flex-wrap items-center gap-2 break-all">
                    <GitBranch size={14} />
                    <span>{b.alias}</span>
                    {b.branch && <Badge variant="info">{b.branch}</Badge>}
                    <Badge variant={WORKSPACE_MODE_MAP[resolveWorkspaceMode(b.workspaceMode)].badgeVariant}>
                      {WORKSPACE_MODE_MAP[resolveWorkspaceMode(b.workspaceMode)].shortLabel}
                    </Badge>
                    <Badge variant={allowWrite ? 'warning' : 'default'}>
                      {allowWrite ? 'Ghi CLI: Bật' : 'Ghi CLI: Tắt'}
                    </Badge>
                    {(b.dirtyCount ?? 0) > 0 && <Badge variant="warning">{b.dirtyCount} sửa dở</Badge>}
                    {(b.presets ?? []).length > 0 && (
                      <span className="font-mono text-[11px] text-ink-muted">[{(b.presets ?? []).join(', ')}]</span>
                    )}
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={disabled}
                    onClick={() =>
                      void submit(async () => {
                        if (!(await confirmDialog(`Gỡ dự án "${b.alias}" khỏi máy ${machine.alias}?`, 'Các Run cũ vẫn được giữ lịch sử.', 'Gỡ dự án'))) return
                        await workspaceApi.deleteBinding(b.id)
                        toast.success(`Đã gỡ dự án ${b.alias}`)
                      })
                    }
                  >
                    <Trash2 size={13} />
                  </Button>
                </div>
              )
            })}
            {!bindings.length && <p className="text-xs text-ink-muted">Chưa đăng ký dự án Git.</p>}
            <Button
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={() =>
                void submit(async () => {
                  if (
                    !(await confirmDialog(
                      'Thu hồi ' + machine.alias + '?',
                      'Hủy các phiên chạy/chờ duyệt trên máy này và vô hiệu hóa mã máy. Muốn dùng lại cần ghép mới.',
                      'Thu hồi',
                    ))
                  )
                    return
                  await workspaceApi.revoke(machine.id)
                  toast.success('Đã thu hồi máy')
                })
              }
            >
              Thu hồi máy
            </Button>
          </section>
        )
      })}
    </section>

    {/* 3. Collapsed Advanced CLI Mode (for headless SSH servers without a browser) */}
    <details className={card + ' p-4 text-xs'}>
      <summary className="cursor-pointer font-semibold text-ink">
        Chế độ dòng lệnh nâng cao (dành cho máy chủ SSH không có trình duyệt)
      </summary>
      <div className="mt-3 space-y-2.5 text-ink-muted">
        <CopyLine label="Sao chép lệnh ghép máy" value={'node workspace-agent.mjs pair ' + origin} />
        <CopyLine label="Sao chép lệnh đăng ký" value={'node workspace-agent.mjs bind "Demo" "D:\\Projects\\Demo" --presets unit --allow-write'} />
        <CopyLine
          label="Sao chép lệnh đăng ký CLI tùy chỉnh"
          value='node workspace-agent.mjs provider add aider --kind generic-cli --cmd aider --read-args "[\"--message-file\",\"{{promptFile}}\",\"--yes\"]"'
        />
        <CopyLine label="Sao chép lệnh khởi động" value="node workspace-agent.mjs start" />
      </div>
    </details>
    </div>
  )
}
