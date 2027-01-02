import toast from 'react-hot-toast'
import { ensureSafePdfBlob, ensureSafeRasterImageBlob } from '@/shared/utils/download'
import { parseZipArchiveEntries } from '@/shared/utils/zipArchive'
import { rustPreviewOffice } from '@/shared/wasm/rustCore'
import { type QuickLookState } from './components/DriveQuickLookModal'
import {
  fetchStorageBlob,isPreviewableStorageFile
} from './storageService'
import type {
StorageFile
} from './types'
import { parseCsvRows } from './parseCsvRows'

interface Dependencies {
  previewReqIdRef: React.MutableRefObject<number>
  setPreviewState: React.Dispatch<React.SetStateAction<QuickLookState>>
  closePreviewModal: () => void
}

export function useStoragePreview({
  previewReqIdRef,
  setPreviewState,
  closePreviewModal,
}: Dependencies) {
  async function handlePreviewFile(file: StorageFile) {
    const kind = isPreviewableStorageFile(file)
    if (!kind) return

    const reqId = previewReqIdRef.current + 1
    previewReqIdRef.current = reqId

    setPreviewState((prev) => {
      if (prev.url) URL.revokeObjectURL(prev.url)
      return { file, url: null, kind, loading: true, activeSheetIdx: 0 }
    })

    try {
      const blob = await fetchStorageBlob(file)
      if (previewReqIdRef.current !== reqId) return
      if (kind === 'image' || kind === 'pdf' || kind === 'video' || kind === 'audio') {
        const safeBlob =
          kind === 'pdf'
            ? await ensureSafePdfBlob(blob)
            : kind === 'image'
              ? await ensureSafeRasterImageBlob(blob, file.mimeType)
              : blob
        if (previewReqIdRef.current !== reqId) return
        const objectUrl = URL.createObjectURL(safeBlob)
        if (previewReqIdRef.current !== reqId) {
          URL.revokeObjectURL(objectUrl)
          return
        }
        setPreviewState({ file, url: objectUrl, kind, loading: false })
        return
      }
      if (kind === 'text') {
        const maxBytes = 256 * 1024
        const truncated = blob.size > maxBytes
        const textContent = await (truncated ? blob.slice(0, maxBytes) : blob).text()
        if (previewReqIdRef.current !== reqId) return
        setPreviewState({ file, url: null, kind, loading: false, textContent, truncated })
        return
      }
      if (kind === 'csv') {
        const maxBytes = 512 * 1024
        const text = await (blob.size > maxBytes ? blob.slice(0, maxBytes) : blob).text()
        if (previewReqIdRef.current !== reqId) return
        const delimiter = file.fileName.toLowerCase().endsWith('.tsv') ? '\t' : ','
        const csvRows = parseCsvRows(text, delimiter)
        setPreviewState({
          file,
          url: null,
          kind,
          loading: false,
          csvRows,
          truncated: blob.size > maxBytes || csvRows.length >= 200,
        })
        return
      }
      if (kind === 'zip') {
        const bytes = new Uint8Array(await blob.arrayBuffer())
        if (previewReqIdRef.current !== reqId) return
        const zipEntries = parseZipArchiveEntries(bytes)
        setPreviewState({
          file,
          url: null,
          kind,
          loading: false,
          zipBytes: bytes,
          zipEntries,
        })
        return
      }
      const bytes = new Uint8Array(await blob.arrayBuffer())
      if (previewReqIdRef.current !== reqId) return
      const officeData = await rustPreviewOffice(bytes, kind)
      if (previewReqIdRef.current !== reqId) return
      setPreviewState({
        file,
        url: null,
        kind,
        loading: false,
        officeData,
        activeSheetIdx: 0,
        truncated: officeData.truncated,
      })
    } catch (err) {
      if (previewReqIdRef.current !== reqId) return
      toast.error((err as Error).message || 'Không thể xem trước tệp.')
      closePreviewModal()
    }
  }

  return handlePreviewFile
}
