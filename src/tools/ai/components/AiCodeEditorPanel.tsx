import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import toast from 'react-hot-toast'
import {
  Check,
  Code2,
  FileCode2,
  FolderOpen,
  Loader2,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Wand2,
} from 'lucide-react'
import { useAuth } from '@/shared/hooks/useAuth'
import { callGemini, type AiProvider } from '@/shared/utils/ai'
import { cn } from '@/shared/utils/cn'
import { hasFeaturePermission } from '@/shared/utils/permissions'
import {
  getSavedWindowsSyncFolder,
  listLocalCodeFiles,
  writeLocalTextFile,
  type LocalTextFileEntry,
  type WinDirectoryHandle,
} from '@/tools/storage/windowsSyncService'

interface AiCodeEditorPanelProps {
  provider: AiProvider
  model: string
}

export default function AiCodeEditorPanel({ provider, model }: AiCodeEditorPanelProps) {
  const { user } = useAuth()
  const canCodeEdit = hasFeaturePermission(user, 'aiCodeEditor')
  const canWinSync = hasFeaturePermission(user, 'windowsSync')

  const [dirHandle, setDirHandle] = useState<WinDirectoryHandle | null>(null)
  const [dirName, setDirName] = useState('')
  const [files, setFiles] = useState<LocalTextFileEntry[]>([])
  const [filterQ, setFilterQ] = useState('')
  const [loadingDir, setLoadingDir] = useState(true)

  const [selectedFile, setSelectedFile] = useState<LocalTextFileEntry | null>(null)
  const [originalContent, setOriginalContent] = useState('')
  const [proposedContent, setProposedContent] = useState('')
  const [previousBackup, setPreviousBackup] = useState<{ relPath: string; content: string } | null>(null)
  const [instruction, setInstruction] = useState('')
  const [generating, setGenerating] = useState(false)
  const [saving, setSaving] = useState(false)

  async function refreshDirectory() {
    if (!user?.uid) {
      setLoadingDir(false)
      return
    }
    setLoadingDir(true)
    try {
      const saved = await getSavedWindowsSyncFolder(user.uid)
      if (!saved) {
        setDirHandle(null)
        setDirName('')
        setFiles([])
        return
      }
      setDirHandle(saved.handle)
      setDirName(saved.name)
      const list = await listLocalCodeFiles(saved.handle)
      setFiles(list)
    } catch (err) {
      toast.error((err as Error).message || 'Không thể đọc thư mục đang đồng bộ.')
    } finally {
      setLoadingDir(false)
    }
  }

  useEffect(() => {
    void refreshDirectory()
  }, [user?.uid])

  async function handleSelectFile(entry: LocalTextFileEntry) {
    setSelectedFile(entry)
    setProposedContent('')
    try {
      const file = await entry.handle.getFile()
      if (file.size > 512 * 1024) {
        toast.error('Tệp vượt quá 512 KB, vui lòng chọn tệp code nhỏ hơn.')
        setOriginalContent('')
        return
      }
      const text = await file.text()
      setOriginalContent(text)
    } catch (err) {
      toast.error((err as Error).message || 'Không đọc được nội dung tệp.')
    }
  }

  async function handleGenerateCode() {
    if (!selectedFile || !instruction.trim() || generating) return
    setGenerating(true)
    try {
      const sys = `You are a senior software engineer editing a local file cleanly.
Return ONLY the complete updated file content with NO markdown code fences (\`\`\`) and NO extra commentary before or after.`
      const userPrompt = `Target file: ${selectedFile.relPath}
Instruction: ${instruction.trim()}

Current file content:
${originalContent}`
      const raw = await callGemini(sys, userPrompt, {
        provider,
        model,
        maxTokens: 3200,
      })
      const cleaned = raw
        .replace(/^```[a-zA-Z0-9_-]*\s*\r?\n/, '')
        .replace(/\r?\n```\s*$/, '')
      setProposedContent(cleaned)
      toast.success('AI đã tạo bản chỉnh sửa — kiểm tra lại trước khi lưu xuống ổ đĩa!')
    } catch (err) {
      toast.error((err as Error).message || 'Không thể sinh code từ AI.')
    } finally {
      setGenerating(false)
    }
  }

  async function handleApplyToDisk() {
    if (!selectedFile || !dirHandle || !proposedContent) return
    setSaving(true)
    try {
      setPreviousBackup({ relPath: selectedFile.relPath, content: originalContent })
      await writeLocalTextFile(selectedFile.handle, dirHandle, proposedContent)
      setOriginalContent(proposedContent)
      setProposedContent('')
      toast.success(`Đã ghi trực tiếp vào "${selectedFile.relPath}" trong thư mục ${dirName}!`)
    } catch (err) {
      toast.error((err as Error).message || 'Không thể ghi xuống thư mục Windows.')
    } finally {
      setSaving(false)
    }
  }

  async function handleUndoLastWrite() {
    if (!previousBackup || !selectedFile || !dirHandle || selectedFile.relPath !== previousBackup.relPath) return
    setSaving(true)
    try {
      await writeLocalTextFile(selectedFile.handle, dirHandle, previousBackup.content)
      setOriginalContent(previousBackup.content)
      setPreviousBackup(null)
      toast.success(`Đã hoàn tác tệp "${selectedFile.relPath}".`)
    } catch (err) {
      toast.error((err as Error).message || 'Không thể hoàn tác.')
    } finally {
      setSaving(false)
    }
  }

  if (!canCodeEdit || !canWinSync) {
    return (
      <div className="flex flex-1 items-center justify-center p-6 text-center">
        <div className="max-w-md rounded-2xl border border-hairline bg-canvas-card p-6 dark:border-gray-800 dark:bg-dark-elevated">
          <Code2 size={32} className="mx-auto mb-2 text-ink-muted" />
          <h3 className="text-base font-semibold text-ink dark:text-gray-100">
            Chưa có quyền AI Code Editor hoặc Đồng bộ Windows
          </h3>
          <p className="mt-1 text-xs text-ink-muted">
            Liên hệ Admin để bật cả 2 quyền <strong>AI Code Editor</strong> và <strong>Đồng bộ Windows</strong> trong Settings → Phân quyền.
          </p>
        </div>
      </div>
    )
  }

  if (loadingDir) {
    return (
      <div className="flex flex-1 items-center justify-center p-6 text-xs text-ink-muted">
        <Loader2 size={18} className="mr-2 animate-spin text-primary" /> Đang kết nối thư mục đồng bộ...
      </div>
    )
  }

  if (!dirHandle) {
    return (
      <div className="flex flex-1 items-center justify-center p-6 text-center">
        <div className="max-w-lg rounded-2xl border border-hairline bg-canvas-card p-6 dark:border-gray-800 dark:bg-dark-elevated">
          <FolderOpen size={34} className="mx-auto mb-2 text-primary" />
          <h3 className="text-base font-semibold text-ink dark:text-gray-100">
            Chưa liên kết thư mục Windows để AI chỉnh sửa code
          </h3>
          <p className="mt-1.5 text-xs text-ink-muted">
            Hãy vào <strong>Kho lưu trữ → Cấu hình &amp; Đồng bộ</strong> để chọn thư mục dự án trên máy Windows trước, sau đó quay lại đây cho AI đọc &amp; ghi code trực tiếp.
          </p>
          <Link
            to="/tools/storage?tab=settings"
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-white hover:bg-primary-hover"
          >
            <FolderOpen size={14} /> Liên kết thư mục Windows ngay
          </Link>
        </div>
      </div>
    )
  }

  const filteredFiles = files.filter((f) =>
    !filterQ.trim() ? true : f.relPath.toLowerCase().includes(filterQ.trim().toLowerCase()),
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3 pb-20 sm:p-4 lg:flex-row lg:overflow-hidden lg:pb-4">
      {/* File Tree */}
      <aside className="flex max-h-64 w-full shrink-0 flex-col rounded-xl border border-hairline bg-canvas/70 lg:max-h-none lg:w-72 dark:border-gray-800 dark:bg-dark/60">
        <div className="flex items-center justify-between gap-2 border-b border-hairline px-3 py-2.5 dark:border-gray-800">
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-ink dark:text-gray-100">{dirName}</div>
            <div className="text-[10px] text-ink-muted">{files.length} tệp mã nguồn</div>
          </div>
          <button
            type="button"
            onClick={() => void refreshDirectory()}
            className="rounded-lg p-1.5 text-ink-muted hover:bg-canvas-card hover:text-primary dark:hover:bg-dark-elevated"
            title="Quét lại thư mục"
          >
            <RefreshCw size={14} />
          </button>
        </div>
        <div className="p-2">
          <input
            value={filterQ}
            onChange={(e) => setFilterQ(e.target.value)}
            placeholder="Lọc đường dẫn..."
            className="w-full rounded-lg border border-hairline bg-canvas px-2.5 py-1.5 text-xs outline-none focus:border-primary dark:border-gray-800 dark:bg-dark-elevated dark:text-gray-200"
          />
        </div>
        <div className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-2">
          {filteredFiles.map((f) => (
            <button
              key={f.relPath}
              type="button"
              onClick={() => void handleSelectFile(f)}
              className={cn(
                'flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition',
                selectedFile?.relPath === f.relPath
                  ? 'bg-primary text-white font-medium'
                  : 'text-ink-body hover:bg-canvas-card dark:text-gray-300 dark:hover:bg-dark-elevated',
              )}
            >
              <FileCode2 size={13} className="shrink-0" />
              <span className="truncate font-mono text-[11px]">{f.relPath}</span>
            </button>
          ))}
        </div>
      </aside>

      {/* Editor & AI Diff Preview */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
        {!selectedFile ? (
          <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-hairline p-6 text-center text-xs text-ink-muted dark:border-gray-800">
            Chọn một tệp code ở cột bên trái để xem nội dung và yêu cầu AI chỉnh sửa trực tiếp.
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-hairline bg-canvas/70 px-3.5 py-2.5 dark:border-gray-800 dark:bg-dark/60">
              <div className="min-w-0">
                <div className="truncate font-mono text-xs font-semibold text-ink dark:text-gray-100">
                  {selectedFile.relPath}
                </div>
                <div className="text-[11px] text-ink-muted">
                  Model đang dùng: <span className="font-mono">{model}</span> ({provider})
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {previousBackup?.relPath === selectedFile.relPath && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleUndoLastWrite()}
                    className="inline-flex items-center gap-1 rounded-lg border border-hairline px-2.5 py-1.5 text-xs font-medium text-ink-body hover:border-warning hover:text-warning dark:border-gray-700 dark:text-gray-300"
                  >
                    <RotateCcw size={13} /> Hoàn tác bản vừa ghi
                  </button>
                )}
                {proposedContent && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleApplyToDisk()}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    {saving ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                    Áp dụng xuống thư mục
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    void handleGenerateCode()
                  }
                }}
                placeholder="Mô tả chỉnh sửa bạn muốn AI thực hiện trên tệp này..."
                className="flex-1 rounded-xl border border-hairline bg-canvas px-3 py-2 text-xs sm:text-sm outline-none focus:border-primary dark:border-gray-800 dark:bg-dark dark:text-gray-100"
              />
              <button
                type="button"
                disabled={generating || !instruction.trim()}
                onClick={() => void handleGenerateCode()}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-primary-hover disabled:opacity-50"
              >
                {generating ? <Loader2 size={14} className="animate-spin" /> : <Wand2 size={14} />}
                <span>AI Sửa Code</span>
              </button>
            </div>

            <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-2">
              <div className="flex min-h-[240px] flex-col overflow-hidden rounded-xl border border-hairline bg-canvas dark:border-gray-800 dark:bg-dark">
                <div className="border-b border-hairline bg-canvas-soft/60 px-3 py-1.5 text-[11px] font-semibold text-ink-muted dark:border-gray-800 dark:bg-dark-elevated">
                  Nội dung hiện tại trên ổ đĩa ({originalContent.split(/\r?\n/).length} dòng)
                </div>
                <pre className="flex-1 overflow-auto p-3 font-mono text-[11px] leading-relaxed text-ink dark:text-gray-200">
                  {originalContent}
                </pre>
              </div>

              <div className="flex min-h-[240px] flex-col overflow-hidden rounded-xl border border-hairline bg-canvas dark:border-gray-800 dark:bg-dark">
                <div className="flex items-center justify-between border-b border-hairline bg-canvas-soft/60 px-3 py-1.5 text-[11px] font-semibold dark:border-gray-800 dark:bg-dark-elevated">
                  <span className={proposedContent ? 'text-emerald-500' : 'text-ink-muted'}>
                    {proposedContent ? 'Bản đề xuất từ AI (sẵn sàng ghi)' : 'Xem trước thay đổi từ AI'}
                  </span>
                  {proposedContent && <Sparkles size={12} className="text-emerald-500" />}
                </div>
                <pre className="flex-1 overflow-auto p-3 font-mono text-[11px] leading-relaxed text-ink dark:text-gray-200">
                  {proposedContent || '// Nhập yêu cầu ở trên rồi nhấn "AI Sửa Code" để xem trước trước khi ghi file.'}
                </pre>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
