import {
  Loader2, Sparkles,
  Trash2
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import {
  type BuildTemplateSchema
} from '../buildTemplateSchema'
import {
  ENV_COLOR_STYLES,
  PROJECT_KIND_BADGE
} from '../buildEnvColors'


interface Props {
  configSelectorBar: React.ReactNode
  converting: boolean
  handleConvertClick: () => Promise<void>
  onDelete: (() => void) | undefined
  draft: BuildTemplateSchema
}

export function LegacyTemplate({ configSelectorBar, converting, handleConvertClick, onDelete, draft }: Props) {

  return (
    <section className="space-y-4">
      {configSelectorBar}
      <div className="rounded-xl border border-accent/25 bg-accent-soft p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1">
            <span className="inline-flex items-center gap-1 rounded-full bg-accent/15 px-2.5 py-0.5 text-[11px] font-semibold text-accent-text">
              <Sparkles size={12} /> Chuẩn hoá thành Cấu hình tường minh
            </span>
            <h2 className="font-sans text-base font-semibold text-ink">
              Note gốc này đang lưu dạng HTML tự do — không thể tách chắc chắn lệnh Chuẩn bị và lệnh Build bằng tay
            </h2>
            <p className="max-w-2xl text-xs leading-relaxed text-ink-muted">
              Bấm nút bên phải để <strong>chuyển thành Cấu hình JSON chuẩn (Schema v2)</strong> tách riêng từng mục <strong>Tab</strong>, <strong>Môi trường</strong>, <strong>Dự án Build</strong>, <strong>Lệnh chuẩn bị 1 lần</strong> và <strong>Biến Env</strong>. Bạn có thể chọn chính xác mục nào hiển thị ở trang chủ; note gốc trong Notes vẫn được giữ nguyên và tự đồng bộ version!
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            <button
              type="button"
              disabled={converting}
              onClick={() => void handleConvertClick()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-accent-hover disabled:opacity-50"
            >
              {converting ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
              <span>Chuẩn hoá thành Cấu hình (tự sync Note gốc)</span>
            </button>
            {onDelete && (
              <button
                type="button"
                onClick={onDelete}
                className="inline-flex items-center gap-1.5 rounded-xl border border-status-err/40 bg-status-err/10 px-3.5 py-2.5 text-xs font-semibold text-status-err transition hover:bg-status-err hover:text-white"
                title="Xoá cấu hình thừa này"
              >
                <Trash2 size={14} />
                <span>Xoá cấu hình này</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Read-only preview of parsed schema */}
      <div className="rounded-2xl border border-line bg-panel p-5">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
          Xem trước cấu trúc nhận diện được ({draft.environments.length} môi trường · {draft.projects.length} dự án · {draft.variables.length} biến)
        </h3>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {draft.environments.map((env) => (
            <span
              key={env.id}
              className={cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold', ENV_COLOR_STYLES[env.color].badge)}
            >
              <span className={cn('h-2 w-2 rounded-full', ENV_COLOR_STYLES[env.color].dot)} />
              {env.label} ({env.id})
            </span>
          ))}
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {draft.projects.map((p) => (
            <div key={p.id} className="rounded-xl border border-line bg-ground p-3 text-xs">
              <div className="flex items-center gap-1.5">
                <span className={cn('rounded px-1.5 py-0.5 text-[10px] font-bold uppercase', PROJECT_KIND_BADGE[p.kind])}>
                  {p.kind}
                </span>
                <span className="truncate font-semibold text-ink">{p.name}</span>
              </div>
              <p className="mt-1 truncate font-mono text-[11px] text-ink-muted">
                Nhóm: {p.group} · {p.relativePath || '(root)'}
              </p>
              <p className="mt-0.5 text-[10px] text-ink-muted">
                {p.envs.length} môi trường · {p.combos.length} combo
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
