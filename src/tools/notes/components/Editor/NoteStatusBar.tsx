import { cn } from '@/shared/utils/cn'


interface Props {
  attachmentProgress: string
  wordCount: number
  canEditNow: boolean
  metaRef: React.MutableRefObject<{ title: string; folderId: string | null; color: string | null; isShared: boolean; canEdit: boolean; isOwner: boolean; isCollaborative: boolean; editorSignature: string | null; }>
  setColor: React.Dispatch<React.SetStateAction<string | null>>
  markDirty: (field?: "title" | "content") => void
  color: string | null
}

export function NoteStatusBar({
  attachmentProgress,
  wordCount,
  canEditNow,
  metaRef,
  setColor,
  markDirty,
  color,
}: Props) {
  return (
    <div className="mb-4 flex items-center justify-between border-b border-line pb-2">
      <div className="text-xs text-ink-muted font-medium">
        {attachmentProgress || `${wordCount} words`}
      </div>

      {/* Color Selector circles */}
      {canEditNow && (
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] text-ink-muted font-medium">Màu:</span>
          <button
            onClick={() => {
              metaRef.current.color = null
              setColor(null)
              markDirty()
            }}
            className={cn(
              "h-4 w-4 rounded-full border border-line transition hover:scale-110",
              color === null ? "ring-2 ring-accent ring-offset-2 dark:ring-offset-dark" : ""
            )}
            style={{ backgroundColor: '#efe9de' }}
            title="Mặc định"
          />
          {(['red', 'amber', 'teal', 'blue', 'purple'] as const).map((colorKey) => {
            const bgColors = {
              red: '#fad2cf',
              amber: '#feebb7',
              teal: '#ceead6',
              blue: '#d2e3fc',
              purple: '#ebd4fc',
            }
            return (
              <button
                key={colorKey}
                onClick={() => {
                  metaRef.current.color = colorKey
                  setColor(colorKey)
                  markDirty()
                }}
                className={cn(
                  "h-4 w-4 rounded-full border border-line transition hover:scale-110",
                  color === colorKey ? "ring-2 ring-accent ring-offset-2 dark:ring-offset-dark" : ""
                )}
                style={{ backgroundColor: bgColors[colorKey] }}
                title={colorKey}
              />
            )
          })}
        </div>
      )}
    </div>
  )
}
