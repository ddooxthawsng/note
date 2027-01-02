import { saveBlob } from '@/shared/utils/download'
import { formatBytes } from '@/shared/utils/format'
import {
  Download, Image as ImageIcon,
  Loader2, Play, Save, Sparkles, UploadCloud
} from 'lucide-react'
import CustomSelect from '@/shared/components/CustomSelect'
import { Switch } from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import type {
  ImageCompressApiResult,
  StorageCompressionConfig
} from '../types'


interface Props {
  sessionAutoCompress: boolean
  onSessionAutoCompressChange: (val: boolean) => void
  isAdmin: boolean
  draftConfig: StorageCompressionConfig
  setDraftConfig: React.Dispatch<React.SetStateAction<StorageCompressionConfig>>
  savingConfig: boolean
  handleSaveGlobalConfig: () => Promise<void>
  testFileInputRef: React.MutableRefObject<HTMLInputElement | null>
  setTestSourceFile: React.Dispatch<React.SetStateAction<File | null>>
  setTestResult: React.Dispatch<React.SetStateAction<{ engine: "Rust WASM (Client)" | "Rust API (/api/images/compress)"; outputFile: File; result: ImageCompressApiResult; } | null>>
  testSourceFile: File | null
  testingMode: "wasm" | "api" | null
  handleRunCompressionTest: (mode: "wasm" | "api") => Promise<void>
  canUpload: boolean
  testResult: { engine: "Rust WASM (Client)" | "Rust API (/api/images/compress)"; outputFile: File; result: ImageCompressApiResult; } | null
  savingToDrive: boolean
  handleSaveCompressedToDrive: () => Promise<void>
}

export function CompressionSettings({
  sessionAutoCompress,
  onSessionAutoCompressChange,
  isAdmin,
  draftConfig,
  setDraftConfig,
  savingConfig,
  handleSaveGlobalConfig,
  testFileInputRef,
  setTestSourceFile,
  setTestResult,
  testSourceFile,
  testingMode,
  handleRunCompressionTest,
  canUpload,
  testResult,
  savingToDrive,
  handleSaveCompressedToDrive,
}: Props) {
  return (
    <section className="rounded-xl border border-line bg-rail p-4 sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles size={20} className="text-status-ok" />
            <h2 className="text-xl text-ink">
              Nén ảnh Rust (Squoosh Pipeline)
            </h2>
          </div>
          <p className="mt-1 text-xs text-ink-muted">
            Tự động tối ưu ảnh bằng Rust WASM ngay trên trình duyệt trước khi upload, kèm fallback
            qua Rust Worker API.
          </p>
        </div>

        <label
          className={cn(
            'inline-flex min-h-[38px] cursor-pointer items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-medium transition',
            sessionAutoCompress
              ? 'border-status-ok/40 bg-status-ok/15 text-status-ok'
              : 'border-line bg-ground text-ink-muted',
          )}
        >
          <Switch
            checked={sessionAutoCompress}
            onCheckedChange={onSessionAutoCompressChange}
            aria-label="Tự động nén ảnh cho phiên tải lên"
          />
          <span>Phiên tải lên của tôi: {sessionAutoCompress ? 'Tự động nén' : 'Tắt nén'}</span>
        </label>
      </div>

      {/* Compression Config Grid */}
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="flex flex-col gap-1.5 rounded-xl border border-line bg-ground p-3 text-xs">
          <span className="font-medium text-ink-muted">Mặc định hệ thống</span>
          <CustomSelect
            ariaLabel="Mặc định hệ thống"
            size="sm"
            disabled={!isAdmin}
            value={draftConfig.autoCompress ? 'true' : 'false'}
            onChange={(val) =>
              setDraftConfig((c) => ({ ...c, autoCompress: val === 'true' }))
            }
            options={[
              { value: 'true', label: 'Bật tự động nén' },
              { value: 'false', label: 'Tắt tự động nén' },
            ]}
            className="w-full"
          />
        </label>

        <label className="flex flex-col gap-1.5 rounded-xl border border-line bg-ground p-3 text-xs">
          <span className="font-medium text-ink-muted">
            Chất lượng (Quality: {draftConfig.quality})
          </span>
          <input
            type="range"
            min={30}
            max={100}
            disabled={!isAdmin}
            value={draftConfig.quality}
            onChange={(e) =>
              setDraftConfig((c) => ({ ...c, quality: Number(e.target.value) }))
            }
            className="accent-accent"
          />
        </label>

        <label className="flex flex-col gap-1.5 rounded-xl border border-line bg-ground p-3 text-xs">
          <span className="font-medium text-ink-muted">Kích thước tối đa (px)</span>
          <input
            type="number"
            min={0}
            max={8192}
            step={120}
            disabled={!isAdmin}
            value={draftConfig.maxDimension}
            onChange={(e) =>
              setDraftConfig((c) => ({
                ...c,
                maxDimension: Math.max(0, Number(e.target.value) || 0),
              }))
            }
            className="rounded-lg border border-line bg-rail px-2.5 py-1.5 text-sm text-ink outline-none disabled:opacity-70"
          />
        </label>

        <label className="flex flex-col gap-1.5 rounded-xl border border-line bg-ground p-3 text-xs">
          <span className="font-medium text-ink-muted">Định dạng đầu ra</span>
          <CustomSelect
            ariaLabel="Định dạng đầu ra"
            size="sm"
            disabled={!isAdmin}
            value={draftConfig.format}
            onChange={(val) =>
              setDraftConfig((c) => ({
                ...c,
                format: val as StorageCompressionConfig['format'],
              }))
            }
            options={[
              { value: 'auto', label: 'Tự động (Auto)' },
              { value: 'jpeg', label: 'JPEG' },
              { value: 'webp', label: 'WebP' },
              { value: 'png', label: 'PNG' },
            ]}
            className="w-full"
          />
        </label>
      </div>

      {isAdmin ? (
        <div className="mt-3 flex justify-end">
          <button
            type="button"
            disabled={savingConfig}
            onClick={() => void handleSaveGlobalConfig()}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
          >
            {savingConfig ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
            <span>Lưu cấu hình toàn hệ thống</span>
          </button>
        </div>
      ) : (
        <p className="mt-2 text-[11px] text-ink-muted">
          Cấu hình mặc định toàn hệ thống do Admin quản lý. Bạn có thể bật/tắt tự động nén cho
          phiên tải lên của riêng mình bằng nút gạt phía trên.
        </p>
      )}

      {/* Interactive Squoosh Mini-Tester */}
      <div className="mt-5 rounded-xl border border-line bg-ground p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-ink">
            <ImageIcon size={16} className="text-status-ok" />
            <span>Thử nén ảnh ngay (Rust WASM &amp; Server API)</span>
          </div>

          <input
            ref={testFileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={(e) => {
              const picked = e.target.files?.[0] ?? null
              setTestSourceFile(picked)
              setTestResult(null)
              e.target.value = ''
            }}
          />

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => testFileInputRef.current?.click()}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-line bg-rail px-3 py-1.5 text-xs font-medium text-ink-body hover:bg-panel"
            >
              <UploadCloud size={14} />
              <span>{testSourceFile ? 'Đổi ảnh thử' : 'Chọn ảnh (.jpg, .png, .webp)'}</span>
            </button>

            <button
              type="button"
              disabled={!testSourceFile || testingMode !== null}
              onClick={() => void handleRunCompressionTest('wasm')}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-status-ok px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
            >
              {testingMode === 'wasm' ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Play size={14} />
              )}
              <span>Nén bằng Rust WASM</span>
            </button>

            <button
              type="button"
              disabled={!testSourceFile || !canUpload || testingMode !== null}
              title={!canUpload ? 'API /api/images/compress yêu cầu quyền Upload' : ''}
              onClick={() => void handleRunCompressionTest('api')}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-accent px-3 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
            >
              {testingMode === 'api' ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Play size={14} />
              )}
              <span>Nén qua Rust API (/api/images/compress)</span>
            </button>
          </div>
        </div>

        {testSourceFile && (
          <div className="mt-3 text-xs text-ink-muted">
            Ảnh gốc: <strong className="text-ink">{testSourceFile.name}</strong>{' '}
            ({formatBytes(testSourceFile.size)})
          </div>
        )}

        {testResult && (
          <div className="mt-3 flex flex-col gap-3 rounded-xl border border-status-ok/30 bg-status-ok/10 p-3.5 text-xs sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <div className="font-semibold text-status-ok">
                {testResult.engine} ·{' '}
                {testResult.result.compressed
                  ? `Tiết kiệm ${testResult.result.savedPercent}% (${formatBytes(testResult.result.savedBytes)})`
                  : 'Giữ nguyên bản gốc (đã tối ưu)'}
              </div>
              <div className="text-ink-body">
                Trước: <strong>{formatBytes(testResult.result.originalBytes)}</strong> → Sau:{' '}
                <strong>{formatBytes(testResult.result.compressedBytes)}</strong> ·{' '}
                Kích thước: {testResult.result.width || '—'}×{testResult.result.height || '—'} ·{' '}
                {testResult.result.mimeType}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  saveBlob(testResult.outputFile, testResult.outputFile.name)
                }
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-line bg-ground px-3 py-1.5 font-medium text-ink hover:bg-panel"
              >
                <Download size={13} />
                <span>Tải về</span>
              </button>
              {canUpload && (
                <button
                  type="button"
                  disabled={savingToDrive}
                  onClick={() => void handleSaveCompressedToDrive()}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-accent px-3 py-1.5 font-medium text-white hover:bg-accent-hover disabled:opacity-50"
                >
                  {savingToDrive ? (
                    <Loader2 size={13} className="animate-spin" />
                  ) : (
                    <UploadCloud size={13} />
                  )}
                  <span>Lưu vào Drive</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
