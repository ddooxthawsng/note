import type { EnvCtxMenuState } from './BuildEnvTab'
import {
  Copy, MoreHorizontal
} from 'lucide-react'
import type { CloudSharedEnvItem } from '../buildApiClient'


interface Props {
  filteredSharedEnv: CloudSharedEnvItem[]
  revealedKeys: Set<string>
  sharedDrafts: Record<string, string>
  shouldSkipContextMenu: (e: React.MouseEvent<HTMLElement>) => boolean
  setCtxMenu: React.Dispatch<React.SetStateAction<EnvCtxMenuState | null>>
  isAdmin: boolean
  sharedInputRefs: React.MutableRefObject<Record<string, HTMLInputElement | null>>
  onUpsertSharedEnv: ((key: string, payload: { value: string; isSecret: boolean; description?: string; }) => Promise<void>) | undefined
  focusedSharedKeyRef: React.MutableRefObject<string | null>
  setSharedDrafts: React.Dispatch<React.SetStateAction<Record<string, string>>>
  handleCopyPlaceholder: (key: string) => void
}

export function SharedEnvTable({
  filteredSharedEnv,
  revealedKeys,
  sharedDrafts,
  shouldSkipContextMenu,
  setCtxMenu,
  isAdmin,
  sharedInputRefs,
  onUpsertSharedEnv,
  focusedSharedKeyRef,
  setSharedDrafts,
  handleCopyPlaceholder,
}: Props) {
  return (
    <div className="space-y-1.5">
      {filteredSharedEnv.map((item) => {
        const revealed = revealedKeys.has(`shared:${item.envKey}`)
        const currentVal = sharedDrafts[item.envKey] ?? item.envValue
        return (
          <div
            key={item.envKey}
            onContextMenu={(e) => {
              if (shouldSkipContextMenu(e)) return
              e.preventDefault()
              setCtxMenu({
                section: 'shared',
                x: e.clientX,
                y: e.clientY,
                align: 'start',
                item,
                currentVal,
              })
            }}
            className="group flex flex-wrap items-center gap-2 rounded-xl border border-line bg-ground px-3 py-2 transition hover:border-accent/30"
          >
            <code className="w-48 shrink-0 truncate font-mono text-xs font-semibold text-ink" title={item.envKey}>
              {item.envKey}
            </code>
            {item.isSecret && (
              <span className="inline-flex items-center gap-1 rounded border border-line bg-rail px-1.5 py-0.5 text-[9px] font-medium uppercase text-ink-body">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                Secret
              </span>
            )}
            {item.hasDecryptError && (
              <span
                className="inline-flex items-center gap-1 rounded border border-red-500/35 bg-rail px-1.5 py-0.5 text-[9px] font-medium uppercase text-ink"
                title="Không giải mã được (khoá mã hoá đã thay đổi). Nhập giá trị mới nếu muốn ghi đè."
              >
                <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
                Lỗi giải mã
              </span>
            )}
            {item.isSecret && !isAdmin ? (
              <span className="min-w-[160px] flex-1 rounded-lg border border-line bg-rail px-2.5 py-1 font-mono text-xs text-ink-muted">
                {item.hasValue === false ? '(Chưa đặt giá trị)' : '•••••• (Bí mật — chỉ Admin)'}
              </span>
            ) : (
              <input
                ref={(el) => {
                  sharedInputRefs.current[item.envKey] = el
                }}
                type={item.isSecret && !revealed ? 'password' : 'text'}
                value={currentVal}
                readOnly={!isAdmin || !onUpsertSharedEnv}
                placeholder={item.hasDecryptError ? 'Không giải mã được — nhập lại để ghi đè' : undefined}
                onFocus={() => {
                  focusedSharedKeyRef.current = item.envKey
                }}
                onChange={(e) => {
                  if (!isAdmin || !onUpsertSharedEnv) return
                  const v = e.target.value
                  setSharedDrafts((prev) => ({ ...prev, [item.envKey]: v }))
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.currentTarget.blur()
                  } else if (e.key === 'Escape') {
                    setSharedDrafts((prev) => {
                      if (!(item.envKey in prev)) return prev
                      const next = { ...prev }
                      delete next[item.envKey]
                      return next
                    })
                    e.currentTarget.blur()
                  }
                }}
                onBlur={(e) => {
                  focusedSharedKeyRef.current = null
                  if (!isAdmin || !onUpsertSharedEnv) return
                  const nextVal = e.target.value
                  setSharedDrafts((prev) => {
                    if (!(item.envKey in prev)) return prev
                    const next = { ...prev }
                    delete next[item.envKey]
                    return next
                  })
                  if (item.hasDecryptError && !nextVal.trim()) return
                  if (nextVal !== item.envValue) {
                    void onUpsertSharedEnv(item.envKey, {
                      value: nextVal,
                      isSecret: item.isSecret,
                      description: item.description,
                    })
                  }
                }}
                className="min-w-[160px] flex-1 rounded-lg border border-line bg-rail px-2.5 py-1 font-mono text-xs text-ink outline-none focus:border-accent read-only:opacity-80"
              />
            )}
            {item.description && (
              <span className="hidden max-w-[160px] truncate text-[11px] text-ink-muted xl:inline" title={item.description}>
                {item.description}
              </span>
            )}
            <div className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                onClick={() => handleCopyPlaceholder(item.envKey)}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-ink-muted transition hover:bg-panel hover:text-accent-text"
                title={`Copy {{${item.envKey}}}`}
                aria-label={`Copy {{${item.envKey}}}`}
              >
                <Copy size={12} />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect()
                  setCtxMenu({
                    section: 'shared',
                    x: rect.right,
                    y: rect.bottom + 4,
                    align: 'end',
                    item,
                    currentVal,
                  })
                }}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-ink-muted transition hover:bg-panel hover:text-ink sm:opacity-0 sm:focus-visible:opacity-100 sm:group-hover:opacity-100"
                title="Thêm tác vụ"
                aria-label={`Tác vụ cho ${item.envKey}`}
              >
                <MoreHorizontal size={13} />
              </button>
            </div>
          </div>
        )
      })}
    </div>
  )
}
