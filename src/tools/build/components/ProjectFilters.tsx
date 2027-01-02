import {
  Search
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import { resolveProjectTabId, type BuildTemplateSchema, type TemplateTabConfig } from '../buildTemplateSchema'
import {
  ENV_COLOR_STYLES
} from '../buildEnvColors'


interface Props {
  setEditorTabFilter: React.Dispatch<React.SetStateAction<string>>
  editorTabFilter: string
  draft: BuildTemplateSchema
  schemaTabs: TemplateTabConfig[]
  projectGroups: string[]
  setEditorGroupFilter: React.Dispatch<React.SetStateAction<string>>
  editorGroupFilter: string
  editorSearch: string
  setEditorSearch: React.Dispatch<React.SetStateAction<string>>
}

export function ProjectFilters({
  setEditorTabFilter, editorTabFilter, draft, schemaTabs, projectGroups,
  setEditorGroupFilter, editorGroupFilter, editorSearch, setEditorSearch,
}: Props) {

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-rail px-2.5 py-1.5">
      <div className="flex flex-wrap items-center gap-1">
        <button
          type="button"
          onClick={() => setEditorTabFilter('all')}
          className={cn(
            'rounded-md px-2 py-0.5 text-[10px] font-semibold transition',
            editorTabFilter === 'all'
              ? 'bg-accent text-white'
              : 'bg-ground text-ink-muted hover:text-ink',
          )}
        >
          Tất cả ({draft.projects.length})
        </button>
        {schemaTabs.map((tab) => {
          const count = draft.projects.filter((p) => resolveProjectTabId(p, schemaTabs) === tab.id).length
          const active = editorTabFilter === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setEditorTabFilter(tab.id)}
              className={cn(
                'inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-semibold transition',
                active
                  ? 'bg-accent text-white'
                  : 'bg-ground text-ink-muted hover:text-ink',
              )}
            >
              <span className={cn('h-1.5 w-1.5 rounded-full', active ? 'bg-white' : ENV_COLOR_STYLES[tab.color].dot)} />
              <span>{tab.label}</span>
              <span className="opacity-75">{count}</span>
            </button>
          )
        })}
        {projectGroups.length > 1 && (
          <>
            <span className="mx-0.5 h-3 w-px bg-line dark:bg-gray-700" />
            {['ALL', ...projectGroups].map((grp) => (
              <button
                key={grp}
                type="button"
                onClick={() => setEditorGroupFilter(grp)}
                className={cn(
                  'rounded-full px-2 py-0.5 text-[10px] font-semibold transition',
                  editorGroupFilter === grp
                    ? 'bg-accent/15 text-accent-text'
                    : 'text-ink-muted hover:text-ink',
                )}
              >
                {grp === 'ALL' ? 'Mọi nhóm' : grp}
              </button>
            ))}
          </>
        )}
      </div>
      <div className="relative flex min-w-[150px] items-center">
        <Search size={11} className="pointer-events-none absolute left-2 text-ink-muted" />
        <input
          type="text"
          value={editorSearch}
          onChange={(e) => setEditorSearch(e.target.value)}
          placeholder="Tìm service..."
          className="w-full rounded-md border border-line bg-ground py-0.5 pl-6 pr-2 text-[11px] text-ink outline-none focus:border-accent"
        />
      </div>
    </div>
  )
}
