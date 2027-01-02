import type { StorageFile } from '../types';

export function getSquooshBadge(file: StorageFile): { savedPercent: number; savedBytes: number } | null {
  if (!file.compressedFromBytes || file.compressedFromBytes <= file.sizeBytes) return null
  const savedBytes = file.compressedFromBytes - file.sizeBytes
  const savedPercent = Math.max(1, Math.round((savedBytes / file.compressedFromBytes) * 100))
  return { savedPercent, savedBytes }
}
