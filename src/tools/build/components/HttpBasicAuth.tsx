import {
  Eye,
  EyeOff,
  KeyRound
} from 'lucide-react'
import type { EditorSnapshot } from './httpEditorSnapshot'


interface Props {
  commit: (updater: (prev: EditorSnapshot) => EditorSnapshot) => void
  snap: EditorSnapshot
  trackFocus: (el: HTMLInputElement | HTMLTextAreaElement | null, setter: (nextVal: string) => void) => void
  showBasicSecret: boolean
  setShowBasicSecret: React.Dispatch<React.SetStateAction<boolean>>
}

export function HttpBasicAuth({
  commit,
  snap,
  trackFocus,
  showBasicSecret,
  setShowBasicSecret,
}: Props) {
  return (
    <div className="space-y-1.5 rounded-xl border border-amber-500/35 bg-amber-500/5 p-2.5 dark:border-amber-500/25 dark:bg-amber-950/15">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-amber-800 dark:text-amber-200">
          <KeyRound size={11} /> Basic Auth (<code className="font-mono">-u user:secret</code>)
        </span>
        <button
          type="button"
          onClick={() =>
            commit((prev) => ({
              ...prev,
              basicAuthEnabled: false,
              basicUsername: '',
              basicPassword: '',
            }))
          }
          className="text-[10.5px] font-semibold text-ink-muted hover:text-status-err"
        >
          Xoá -u
        </button>
      </div>
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-12">
        <input
          type="text"
          value={snap.basicUsername}
          onFocus={(e) =>
            trackFocus(e.currentTarget, (v) => commit((prev) => ({ ...prev, basicUsername: v })))
          }
          onChange={(e) => commit((prev) => ({ ...prev, basicUsername: e.target.value }))}
          placeholder="Username / App gửi (vd: APP_012)"
          className="rounded-lg border border-line bg-panel px-2.5 py-1.5 font-mono text-[11.5px] outline-none focus:border-amber-500 sm:col-span-5"
        />
        <div className="flex items-center gap-1 sm:col-span-7">
          <input
            type={showBasicSecret ? 'text' : 'password'}
            value={snap.basicPassword}
            onFocus={(e) =>
              trackFocus(e.currentTarget, (v) => commit((prev) => ({ ...prev, basicPassword: v })))
            }
            onChange={(e) => commit((prev) => ({ ...prev, basicPassword: e.target.value }))}
            placeholder="Password / Client Secret"
            className="min-w-0 flex-1 rounded-lg border border-line bg-panel px-2.5 py-1.5 font-mono text-[11.5px] outline-none focus:border-amber-500"
          />
          <button
            type="button"
            onClick={() => setShowBasicSecret((v) => !v)}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-panel text-ink-muted hover:text-ink"
            title={showBasicSecret ? 'Ẩn Secret' : 'Hiện Secret'}
          >
            {showBasicSecret ? <EyeOff size={13} /> : <Eye size={13} />}
          </button>
        </div>
      </div>
    </div>
  )
}
