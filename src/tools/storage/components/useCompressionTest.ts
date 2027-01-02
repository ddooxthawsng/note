import toast from 'react-hot-toast'
import { rustCompressImage } from '@/shared/wasm/rustCore'
import {
  compressImageViaApi
} from '../storageService'
import type {
ImageCompressApiResult,
StorageCompressionConfig
} from '../types'

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new Blob([bytes], { type: mimeType })
}

interface Options {
  testSourceFile: File | null
  setTestingMode: React.Dispatch<React.SetStateAction<"wasm" | "api" | null>>
  draftConfig: StorageCompressionConfig
  setTestResult: React.Dispatch<React.SetStateAction<{ engine: "Rust WASM (Client)" | "Rust API (/api/images/compress)"; outputFile: File; result: ImageCompressApiResult; } | null>>
}

export function useCompressionTest({
  testSourceFile,
  setTestingMode,
  draftConfig,
  setTestResult,
}: Options) {
  async function handleRunCompressionTest(mode: 'wasm' | 'api') {
    if (!testSourceFile) return
    setTestingMode(mode)
    try {
      if (mode === 'wasm') {
        const wasmRes = await rustCompressImage(testSourceFile, {
          quality: draftConfig.quality,
          maxDimension: draftConfig.maxDimension,
          format: draftConfig.format,
        })
        const savedBytes = Math.max(0, wasmRes.originalBytes - wasmRes.compressedBytes)
        setTestResult({
          engine: 'Rust WASM (Client)',
          outputFile: wasmRes.file,
          result: {
            mimeType: wasmRes.file.type || testSourceFile.type,
            originalBytes: wasmRes.originalBytes,
            compressedBytes: wasmRes.compressedBytes,
            savedBytes,
            savedPercent: wasmRes.savedPercent,
            width: wasmRes.width,
            height: wasmRes.height,
            compressed: wasmRes.compressed,
          },
        })
      } else {
        const apiRes = await compressImageViaApi(testSourceFile, draftConfig)
        const blob = apiRes.dataBase64
          ? base64ToBlob(apiRes.dataBase64, apiRes.mimeType)
          : testSourceFile
        const ext =
          apiRes.mimeType === 'image/jpeg'
            ? 'jpg'
            : apiRes.mimeType === 'image/webp'
              ? 'webp'
              : 'png'
        const stem = testSourceFile.name.replace(/\.[^.]+$/, '') || 'compressed'
        const outFile = new File([blob], `${stem}.${ext}`, { type: apiRes.mimeType })
        setTestResult({
          engine: 'Rust API (/api/images/compress)',
          outputFile: outFile,
          result: apiRes,
        })
      }
    } catch (err) {
      toast.error((err as Error).message || 'Không thể nén ảnh thử nghiệm.')
    } finally {
      setTestingMode(null)
    }
  }

  return {
    handleRunCompressionTest,
  }
}
