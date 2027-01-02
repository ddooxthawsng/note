import {
  buildCloudFolderSegmentsMap,
  getOrCreateMachineIdentity, ensureDirPermission, ensureLocalDirPath,
  walkLocalDirectory,
  normalizeRelKey, type WinDirectoryHandle
} from './windowsDirectory.ts'
import { saveBlob } from '@/shared/utils/download'
import { escapePsSingleQuoted } from '@/shared/utils/format'
import {
  createStorageFolder,
  fetchStorageBlob,
  uploadStorageFile,
} from './storageService'
import {
  compileSyncIgnoreMatcher,
  DEFAULT_WIN_SYNC_IGNORE_PATTERNS,
  formatIgnorePatterns,
  parseIgnorePatterns,
} from './syncIgnore'
import type {
  StorageFile,
  StorageFolder,
  WinSyncDirection, WinSyncScopeMode,
  WinSyncSummary,
  WinSyncTargetConfig
} from './types'
import { normalizeSyncProfileId, buildProfileFolderSlug, safeSegmentOrFallback } from './windowsSyncPreferences.ts'
export {
  type MachineIdentity,
  getOrCreateMachineIdentity,
  setMachineName,
  type LocalTextFileEntry,
  listLocalCodeFiles,
  writeLocalTextFile,
  type WinWritableFileStream,
  type WinFileHandle,
  type WinDirectoryHandle,
  isWindowsSyncSupported,
  ensureDirPermission,
  pickOrCreateWindowsSyncFolder,
  getSavedWindowsSyncFolder,
  clearSavedWindowsSyncFolder,
} from './windowsDirectory.ts'

export { normalizeSyncProfileId, getWindowsSyncTargetConfig, saveWindowsSyncTargetConfig, getWindowsSyncIgnorePatterns, saveWindowsSyncIgnorePatterns, resetWindowsSyncIgnorePatterns, buildProfileFolderSlug, getWindowsSyncHistory, appendWindowsSyncHistory, clearWindowsSyncHistory, sanitizeWindowsSegment } from './windowsSyncPreferences.ts'


export {
  compileSyncIgnoreMatcher,
  DEFAULT_WIN_SYNC_IGNORE_PATTERNS,
  formatIgnorePatterns,
  parseIgnorePatterns,
}

const DEFAULT_MAX_FILE_BYTES = 26_214_400 // 25 MB
export interface WinSyncProgress {
  phase: 'pull' | 'push' | 'scan'
  current: number
  total: number
  itemName: string
}

export interface SyncWithWindowsOptions {
  handle: WinDirectoryHandle
  direction: WinSyncDirection
  folders: StorageFolder[]
  files: StorageFile[]
  canWindowsSync: boolean
  canUpload: boolean
  syncMode?: WinSyncScopeMode
  cloudFolderId?: string | null
  machineId?: string
  machineName?: string
  telegramThresholdBytes?: number
  maxFileBytes?: number
  ignorePatterns?: string[]
  onProgress?: (progress: WinSyncProgress) => void
}

export async function syncWithWindowsDirectory(
  options: SyncWithWindowsOptions,
): Promise<WinSyncSummary> {
  const {
    handle,
    direction,
    folders,
    files,
    canWindowsSync,
    canUpload,
    syncMode = 'machine',
    cloudFolderId = null,
    machineId: rawMachineId,
    machineName: rawMachineName,
    telegramThresholdBytes,
    maxFileBytes = DEFAULT_MAX_FILE_BYTES,
    ignorePatterns,
    onProgress,
  } = options
  const isIgnored = compileSyncIgnoreMatcher(
    ignorePatterns ?? DEFAULT_WIN_SYNC_IGNORE_PATTERNS,
  )
  const machineIdentity = getOrCreateMachineIdentity()
  const isUnified = syncMode === 'unified'
  const machineId = isUnified ? undefined : (rawMachineId || machineIdentity.machineId)
  const machineName = isUnified ? undefined : (rawMachineName || machineIdentity.machineName)
  const effectiveCloudFolderId =
    cloudFolderId && folders.some((f) => f.id === cloudFolderId) ? cloudFolderId : null

  if (!canWindowsSync) {
    throw new Error(
      'Tài khoản chưa được cấp quyền Đồng bộ Windows. Vui lòng liên hệ Admin để bật quyền trong Cài đặt -> Phân quyền.',
    )
  }

  if (direction === 'push' && !canUpload) {
    throw new Error(
      'Tài khoản chưa được cấp quyền Upload lên Cloud — không thể đẩy tệp từ Windows.',
    )
  }

  const requiredMode: 'read' | 'readwrite' = direction === 'push' ? 'read' : 'readwrite'
  const permitted = await ensureDirPermission(handle, requiredMode)
  if (!permitted) {
    throw new Error('Không có quyền truy cập thư mục Windows. Vui lòng cấp quyền lại.')
  }

  const {
    segmentsMap: folderSegmentsMap,
    scopedFolders,
    scopedFolderIds,
  } = buildCloudFolderSegmentsMap(folders, effectiveCloudFolderId)

  const activeFiles = files.filter((f) => {
    if (f.isDeleted) return false
    if (!effectiveCloudFolderId) return true
    return f.folderId === effectiveCloudFolderId || Boolean(f.folderId && scopedFolderIds.has(f.folderId))
  })

  const summary: WinSyncSummary = {
    direction,
    downloaded: 0,
    uploaded: 0,
    foldersCreated: 0,
    skipped: 0,
    errors: [],
    syncedAt: Date.now(),
  }

  const localDirCache = new Map<string, WinDirectoryHandle>()
  localDirCache.set('', handle)

  // Map normalized lowercase path -> cloud folder id
  const cloudFolderByRelKey = new Map<string, StorageFolder>()
  const cloudFolderByParentAndName = new Map<string, StorageFolder>()
  for (const folder of scopedFolders) {
    const segs = folderSegmentsMap.get(folder.id) ?? [folder.name]
    cloudFolderByRelKey.set(normalizeRelKey(segs), folder)
    cloudFolderByParentAndName.set(
      `${folder.parentId ?? 'root'}::${folder.name.trim().toLowerCase()}`,
      folder,
    )
  }

  // Track known cloud files by normalized relative path
  const cloudFileByRelKey = new Map<string, StorageFile>()
  for (const file of activeFiles) {
    const dirSegs =
      file.folderId && file.folderId !== effectiveCloudFolderId
        ? (folderSegmentsMap.get(file.folderId) ?? [])
        : []
    const safeName = safeSegmentOrFallback(file.fileName, file.id)
    cloudFileByRelKey.set(normalizeRelKey(dirSegs, safeName), file)
  }

  const shouldPull = direction === 'pull' || direction === 'two-way'
  const shouldPush = direction === 'push' || direction === 'two-way'

  if (shouldPull) {
    // 1. Create missing local folders mirroring cloud folder tree
    const sortedFolders = [...scopedFolders].sort((a, b) => {
      const lenA = folderSegmentsMap.get(a.id)?.length ?? 0
      const lenB = folderSegmentsMap.get(b.id)?.length ?? 0
      return lenA - lenB
    })

    for (const folder of sortedFolders) {
      const segs = folderSegmentsMap.get(folder.id)
      if (!segs || segs.length === 0) continue
      if (isIgnored(segs.join('/'), true)) continue
      try {
        const res = await ensureLocalDirPath(handle, segs, localDirCache)
        summary.foldersCreated += res.createdCount
      } catch (err) {
        summary.errors.push(
          `Không thể tạo thư mục "${segs.join('/')}": ${(err as Error).message}`,
        )
      }
    }

    // 2. Pull missing or size-mismatched files from cloud to local directory
    const totalPull = activeFiles.length
    for (let i = 0; i < totalPull; i += 1) {
      const file = activeFiles[i]
      const dirSegs =
        file.folderId && file.folderId !== effectiveCloudFolderId
          ? (folderSegmentsMap.get(file.folderId) ?? [])
          : []
      const safeName = safeSegmentOrFallback(file.fileName, `${file.id}.bin`)
      const fileRelPath = [...dirSegs, safeName].join('/')
      onProgress?.({
        phase: 'pull',
        current: i + 1,
        total: totalPull,
        itemName: file.fileName,
      })

      if (isIgnored(fileRelPath, false)) {
        summary.skipped += 1
        continue
      }

      try {
        const dirResult = await ensureLocalDirPath(handle, dirSegs, localDirCache)
        summary.foldersCreated += dirResult.createdCount

        let needsWrite = true
        try {
          const existingHandle = await dirResult.handle.getFileHandle(safeName, {
            create: false,
          })
          const existingFile = await existingHandle.getFile()
          if (existingFile.size === file.sizeBytes) {
            needsWrite = false
          } else if (
            direction === 'two-way' &&
            canUpload &&
            existingFile.lastModified > (file.updatedAt || 0) + 2000
          ) {
            // Local file is newer than cloud: skip pull so push updates cloud
            needsWrite = false
          }
        } catch {
          needsWrite = true
        }

        if (!needsWrite) {
          summary.skipped += 1
          continue
        }

        const blob = await fetchStorageBlob(file)
        const targetFileHandle = await dirResult.handle.getFileHandle(safeName, {
          create: true,
        })
        const writable = await targetFileHandle.createWritable()
        try {
          await writable.write(blob)
        } finally {
          await writable.close()
        }
        summary.downloaded += 1
      } catch (err) {
        summary.errors.push(`Lỗi kéo "${file.fileName}": ${(err as Error).message}`)
      }
    }
  }

  if (shouldPush) {
    onProgress?.({
      phase: 'scan',
      current: 0,
      total: 1,
      itemName: handle.name,
    })

    const localWalk = await walkLocalDirectory(handle, [], { dirs: [], files: [] }, isIgnored)

    if (!canUpload) {
      let localOnlyCount = 0
      for (const localFile of localWalk.files) {
        const relKey = normalizeRelKey(localFile.dirSegments, localFile.fileName)
        if (!cloudFileByRelKey.has(relKey)) {
          localOnlyCount += 1
        }
      }
      if (
        localOnlyCount > 0 ||
        localWalk.dirs.some((d) => !cloudFolderByRelKey.has(normalizeRelKey(d)))
      ) {
        summary.errors.push(
          'Tài khoản chưa được cấp quyền Upload lên Cloud — đã bỏ qua bước đẩy dữ liệu mới.',
        )
      }
      summary.skipped += localOnlyCount
      summary.syncedAt = Date.now()
      return summary
    }

    // 1. Create missing cloud folders (parents before children)
    const sortedLocalDirs = [...localWalk.dirs].sort((a, b) => a.length - b.length)
    for (const dirSegs of sortedLocalDirs) {
      let parentId: string | null = effectiveCloudFolderId
      const walkedSegs: string[] = []

      for (const seg of dirSegs) {
        walkedSegs.push(seg)
        const relKey = normalizeRelKey(walkedSegs)
        const existingByRel = cloudFolderByRelKey.get(relKey)
        if (existingByRel) {
          parentId = existingByRel.id
          continue
        }
        const existingByParent = cloudFolderByParentAndName.get(
          `${parentId ?? 'root'}::${seg.trim().toLowerCase()}`,
        )
        if (existingByParent) {
          parentId = existingByParent.id
          cloudFolderByRelKey.set(relKey, existingByParent)
          continue
        }

        try {
          const created = await createStorageFolder(
            seg,
            parentId,
            isUnified
              ? { scope: 'manual' }
              : {
                  scope: 'sync',
                  machineId,
                  machineName,
                },
          )
          cloudFolderByRelKey.set(relKey, created)
          cloudFolderByParentAndName.set(
            `${parentId ?? 'root'}::${created.name.trim().toLowerCase()}`,
            created,
          )
          parentId = created.id
          summary.foldersCreated += 1
        } catch (err) {
          summary.errors.push(
            `Không thể tạo thư mục Cloud "${walkedSegs.join('/')}": ${(err as Error).message}`,
          )
          break
        }
      }
    }

    // 2. Upload local files missing or modified on cloud
    const totalPush = localWalk.files.length
    for (let i = 0; i < totalPush; i += 1) {
      const localEntry = localWalk.files[i]
      const relKey = normalizeRelKey(localEntry.dirSegments, localEntry.fileName)

      onProgress?.({
        phase: 'push',
        current: i + 1,
        total: totalPush,
        itemName: localEntry.fileName,
      })

      try {
        const localFile = await localEntry.handle.getFile()
        const existingCloud = cloudFileByRelKey.get(relKey)
        if (existingCloud) {
          const sameSize = localFile.size === existingCloud.sizeBytes
          const cloudIsNewerOrSame =
            direction === 'two-way' &&
            localFile.lastModified <= (existingCloud.updatedAt || 0) + 2000
          if (sameSize || cloudIsNewerOrSame) {
            summary.skipped += 1
            continue
          }
        }

        if (localFile.size <= 0) {
          summary.skipped += 1
          summary.errors.push(`Bỏ qua "${localEntry.fileName}" vì tệp rỗng (0 bytes).`)
          continue
        }
        const maxAllowedSize =
          telegramThresholdBytes && telegramThresholdBytes > 0 ? 150 * 1024 * 1024 : maxFileBytes
        if (localFile.size > maxAllowedSize) {
          summary.skipped += 1
          summary.errors.push(
            `Bỏ qua "${localEntry.fileName}" vì vượt giới hạn ${Math.round(maxAllowedSize / (1024 * 1024))} MB.`,
          )
          continue
        }

        const dirKey = normalizeRelKey(localEntry.dirSegments)
        const targetFolderId =
          localEntry.dirSegments.length > 0
            ? (cloudFolderByRelKey.get(dirKey)?.id ?? effectiveCloudFolderId)
            : effectiveCloudFolderId

        const uploaded = await uploadStorageFile(localFile, targetFolderId, undefined, {
          compression: { autoCompress: false },
          syncClient: 'windows',
          uploadScope: isUnified ? 'manual' : 'sync',
          machineId,
          machineName,
          telegramThresholdBytes,
          replaceFileId: existingCloud?.id,
        })
        cloudFileByRelKey.set(relKey, uploaded.file)
        summary.uploaded += 1
      } catch (err) {
        summary.errors.push(`Lỗi đẩy "${localEntry.fileName}": ${(err as Error).message}`)
      }
    }
  }

  summary.syncedAt = Date.now()
  return summary
}

export function sanitizePsComment(value: string): string {
  return value
    .replace(/<#/g, '< #')
    .replace(/#>/g, '# >')
    .replace(/[\r\n]+/g, ' ')
    .trim()
}

export function downloadWindowsSyncScript(
  apiBaseUrl: string,
  token: string | null,
  profile: { uid: string; email?: string | null; displayName?: string | null },
  ignorePatterns: readonly string[] = DEFAULT_WIN_SYNC_IGNORE_PATTERNS,
  syncTarget?: WinSyncTargetConfig,
): void {
  normalizeSyncProfileId(profile.uid)
  const slug = buildProfileFolderSlug(profile.email, profile.uid)
  const normalizedIgnore = parseIgnorePatterns(ignorePatterns.join('\n'))
  const psIgnoreLiteral =
    normalizedIgnore.length > 0
      ? `@(${normalizedIgnore.map((p) => `'${escapePsSingleQuoted(p)}'`).join(', ')})`
      : '@()'

  const resolvedBase = (
    apiBaseUrl || (typeof window !== 'undefined' ? window.location.origin : '')
  ).replace(/\/+$/, '')

  const safeBase = escapePsSingleQuoted(resolvedBase)
  const safeToken = escapePsSingleQuoted(token ?? '')
  const safeEmail = escapePsSingleQuoted(profile.email ?? profile.uid)
  const safeEmailComment = sanitizePsComment(profile.email ?? profile.uid)
  const safeNameComment = sanitizePsComment(profile.displayName ?? profile.email ?? profile.uid)
  const safeSyncMode = syncTarget?.mode === 'unified' ? 'unified' : 'machine'
  const safeCloudFolderId = escapePsSingleQuoted(syncTarget?.cloudFolderId ?? '')

  const script = `#Requires -Version 5.1
<#
.SYNOPSIS
  Dong bo Kho luu tru Cloudflare voi thu muc Windows cho tai khoan ${safeNameComment} (${safeEmailComment}).
.DESCRIPTION
  Thu muc co lap theo tung profile dang nhap:
  C:\\Users\\$env:USERNAME\\Documents\\KhoLuuTru\\${slug}
  CANH BAO: Khong chia se file .ps1 nay vi co the chua token xac thuc ca nhan.
#>
param(
  [string]$SyncDir = "C:\\Users\\$env:USERNAME\\Documents\\KhoLuuTru\\${slug}",
  [string]$ApiBase = '${safeBase}',
  [string]$Token = $(if ($env:TOOL_NOTE_TOKEN) { $env:TOOL_NOTE_TOKEN } else { '${safeToken}' }),
  [string]$SyncMode = '${safeSyncMode}',
  [string]$CloudFolderId = '${safeCloudFolderId}',
  [string]$MachineId = "ps_$($env:COMPUTERNAME.ToLowerInvariant() -replace '[^a-z0-9_-]','_')",
  [string]$MachineName = $env:COMPUTERNAME
)

$ErrorActionPreference = 'Stop'

if (-not $ApiBase) {
  Write-Error "Thieu ApiBase URL. Truyen -ApiBase https://your-domain.workers.dev"
  exit 1
}
if (-not $Token) {
  Write-Error "Thieu Token xac thuc. Dang nhap tren web va tai lai script hoac truyen -Token."
  exit 1
}

function Sanitize-Segment([string]$Name) {
  if ([string]::IsNullOrWhiteSpace($Name) -or $Name -eq '.' -or $Name -eq '..') { return '_' }
  $clean = ($Name.Trim() -replace '[\\\\/:*?"<>|]', '_') -replace '[. ]+$', ''
  if ([string]::IsNullOrWhiteSpace($clean) -or $clean -eq '.' -or $clean -eq '..') { return '_' }
  return $clean
}

$IgnorePatterns = ${psIgnoreLiteral}

function Convert-GlobToRegex([string]$Glob) {
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.Append('^')
  for ($i = 0; $i -lt $Glob.Length; $i++) {
    $ch = $Glob[$i]
    if ($ch -eq '*') {
      if ($i + 1 -lt $Glob.Length -and $Glob[$i + 1] -eq '*') {
        [void]$sb.Append('.*')
        $i++
      } else {
        [void]$sb.Append('[^/]*')
      }
    } elseif ($ch -eq '?') {
      [void]$sb.Append('[^/]')
    } else {
      [void]$sb.Append([regex]::Escape([string]$ch))
    }
  }
  [void]$sb.Append('$')
  return $sb.ToString()
}

$CompiledIgnoreRules = @()
foreach ($rawPat in $IgnorePatterns) {
  $trimmed = ([string]$rawPat).Trim()
  if ([string]::IsNullOrWhiteSpace($trimmed) -or $trimmed.StartsWith('#')) { continue }
  $norm = ((($trimmed -replace '\\\\', '/') -replace '^(\\./)+', '') -replace '^/+', '') -replace '/{2,}', '/'
  if ([string]::IsNullOrWhiteSpace($norm) -or $norm -eq '/') { continue }
  $dirOnly = $norm.EndsWith('/')
  $body = $norm.TrimEnd('/').ToLowerInvariant()
  if (-not $body) { continue }
  $CompiledIgnoreRules += [pscustomobject]@{
    DirOnly  = $dirOnly
    HasSlash = $body.Contains('/')
    Regex    = [regex]::new((Convert-GlobToRegex $body))
  }
}

function Test-SyncIgnored([string]$RelPath, [bool]$IsDir) {
  if ($CompiledIgnoreRules.Count -eq 0 -or [string]::IsNullOrWhiteSpace($RelPath)) { return $false }
  $norm = (($RelPath -replace '\\\\', '/').Trim('/') -replace '/{2,}', '/').ToLowerInvariant()
  if (-not $norm) { return $false }
  $segments = $norm.Split('/')
  $lastIdx = $segments.Length - 1
  $ancestorNames = if ($lastIdx -gt 0) { $segments[0..($lastIdx - 1)] } else { @() }
  $ancestorPrefixes = @()
  for ($i = 1; $i -le $lastIdx; $i++) {
    $ancestorPrefixes += ($segments[0..($i - 1)] -join '/')
  }
  foreach ($rule in $CompiledIgnoreRules) {
    if ($rule.HasSlash) {
      if ($rule.DirOnly) {
        if (($IsDir -and $rule.Regex.IsMatch($norm)) -or ($ancestorPrefixes | Where-Object { $rule.Regex.IsMatch($_) })) { return $true }
      } else {
        if ($rule.Regex.IsMatch($norm) -or ($ancestorPrefixes | Where-Object { $rule.Regex.IsMatch($_) })) { return $true }
      }
    } elseif ($rule.DirOnly) {
      if (($IsDir -and $rule.Regex.IsMatch($segments[$lastIdx])) -or ($ancestorNames | Where-Object { $rule.Regex.IsMatch($_) })) { return $true }
    } else {
      if ($segments | Where-Object { $rule.Regex.IsMatch($_) }) { return $true }
    }
  }
  return $false
}

if (-not (Test-Path -LiteralPath $SyncDir)) {
  New-Item -ItemType Directory -Force -Path $SyncDir | Out-Null
}
Write-Host ('Profile: ' + '${safeEmail}' + " | May: $MachineName ($MachineId)") -ForegroundColor Cyan
Write-Host "Thu muc dong bo Windows: $SyncDir" -ForegroundColor Cyan

$Headers = @{
  Authorization   = "Bearer $Token"
  'X-Sync-Client' = 'windows'
}

$quotaRes = Invoke-RestMethod -Method GET -Uri "$ApiBase/api/storage/quota" -Headers $Headers
$quota = if ($quotaRes.quota) { $quotaRes.quota } else { $quotaRes }

if ($quota.canWindowsSync -eq $false) {
  Write-Error "Tai khoan chua duoc cap quyen Dong bo Windows (canWindowsSync = false)."
  exit 1
}

$encodedMid = [uri]::EscapeDataString($MachineId)
$isUnified = ($SyncMode -eq 'unified')
$foldersUri = if ($isUnified) { "$ApiBase/api/storage/folders" } else { "$ApiBase/api/storage/folders?scope=sync&machineId=$encodedMid" }
$filesUri = if ($isUnified) { "$ApiBase/api/storage/files?view=all" } else { "$ApiBase/api/storage/files?view=all&scope=sync&machineId=$encodedMid" }
$foldersRes = Invoke-RestMethod -Method GET -Uri $foldersUri -Headers $Headers
$filesRes = Invoke-RestMethod -Method GET -Uri $filesUri -Headers $Headers

$allFolders = if ($foldersRes -is [System.Array]) { $foldersRes } elseif ($foldersRes.folders) { $foldersRes.folders } else { @() }
$allFiles = if ($filesRes.files) { $filesRes.files } else { @() }

$folderById = @{}
foreach ($f in $allFolders) { $folderById[$f.id] = $f }

$effectiveRootId = if (-not [string]::IsNullOrWhiteSpace($CloudFolderId) -and $folderById.ContainsKey($CloudFolderId)) { $CloudFolderId } else { $null }
$folderRelPathById = @{}
function Resolve-FolderRelPath([string]$Id, [System.Collections.Generic.HashSet[string]]$Visited) {
  if ($effectiveRootId -and $Id -eq $effectiveRootId) { return "" }
  if ($folderRelPathById.ContainsKey($Id)) { return $folderRelPathById[$Id] }
  if (-not $folderById.ContainsKey($Id) -or $Visited.Contains($Id)) { return $null }
  [void]$Visited.Add($Id)
  $f = $folderById[$Id]
  $parentRel = ""
  if ($f.parentId) {
    if ($effectiveRootId -and $f.parentId -eq $effectiveRootId) {
      $parentRel = ""
    } else {
      $parentRel = Resolve-FolderRelPath $f.parentId $Visited
      if ($null -eq $parentRel) { return $null }
    }
  } elseif ($effectiveRootId) {
    return $null
  }
  $seg = Sanitize-Segment $f.name
  $rel = if ($parentRel) { Join-Path $parentRel $seg } else { $seg }
  $folderRelPathById[$Id] = $rel
  return $rel
}

$folders = @()
foreach ($f in $allFolders) {
  if ($effectiveRootId -and $f.id -eq $effectiveRootId) { continue }
  $visited = New-Object 'System.Collections.Generic.HashSet[string]'
  $rel = Resolve-FolderRelPath $f.id $visited
  if ($null -ne $rel) {
    $folders += $f
    if ($rel -and -not (Test-SyncIgnored $rel $true)) {
      $fullDir = Join-Path $SyncDir $rel
      if (-not (Test-Path -LiteralPath $fullDir)) {
        New-Item -ItemType Directory -Force -Path $fullDir | Out-Null
      }
    }
  }
}

$files = @()
foreach ($file in $allFiles) {
  if ($file.isDeleted -eq $true) { continue }
  if ($effectiveRootId) {
    if ($file.folderId -ne $effectiveRootId -and (-not $file.folderId -or -not $folderRelPathById.ContainsKey($file.folderId))) { continue }
  }
  $files += $file
}

$downloaded = 0
$skipped = 0
$uploaded = 0
$cloudRelSet = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)

foreach ($file in $files) {
  if ($file.isDeleted -eq $true) { continue }
  $relDir = if ($file.folderId -and $folderRelPathById.ContainsKey($file.folderId)) { $folderRelPathById[$file.folderId] } else { "" }
  $safeName = Sanitize-Segment $file.fileName
  $relPath = if ($relDir) { Join-Path $relDir $safeName } else { $safeName }
  [void]$cloudRelSet.Add($relPath)
  if (Test-SyncIgnored $relPath $false) {
    $skipped++
    continue
  }

  $localDir = if ($relDir) { Join-Path $SyncDir $relDir } else { $SyncDir }
  if (-not (Test-Path -LiteralPath $localDir)) {
    New-Item -ItemType Directory -Force -Path $localDir | Out-Null
  }
  $localPath = Join-Path $localDir $safeName

  $needDownload = $true
  if (Test-Path -LiteralPath $localPath) {
    $item = Get-Item -LiteralPath $localPath
    if ($item.Length -eq [long]$file.sizeBytes) {
      $needDownload = $false
    }
  }

  if (-not $needDownload) {
    $skipped++
    continue
  }

  $downloadUrl = if ($file.url -and $file.url.StartsWith('http')) {
    $file.url
  } elseif ($file.url -and $file.url.StartsWith('/')) {
    "$ApiBase$($file.url)"
  } else {
    $encodedKey = (($file.fileKey -split '/') | ForEach-Object { [uri]::EscapeDataString($_) }) -join '/'
    "$ApiBase/api/files/$encodedKey"
  }

  Write-Host "Dang tai: $relPath" -ForegroundColor Gray
  Invoke-WebRequest -Method GET -Uri $downloadUrl -Headers $Headers -OutFile $localPath | Out-Null
  $downloaded++
}

if ($quota.canWindowsSync -ne $false -and $quota.canUpload -eq $true) {
  Add-Type -AssemblyName System.Net.Http
  $httpClient = New-Object System.Net.Http.HttpClient
  $httpClient.DefaultRequestHeaders.Authorization = New-Object System.Net.Http.Headers.AuthenticationHeaderValue('Bearer', $Token)
  $httpClient.DefaultRequestHeaders.Add('X-Sync-Client', 'windows')

  $cloudFolderByRel = @{}
  foreach ($kv in $folderRelPathById.GetEnumerator()) {
    $cloudFolderByRel[$kv.Value.ToLowerInvariant()] = $kv.Key
  }

  $localDirs = Get-ChildItem -LiteralPath $SyncDir -Directory -Recurse | Sort-Object { $_.FullName.Length }
  foreach ($d in $localDirs) {
    $relDir = $d.FullName.Substring($SyncDir.Length).TrimStart('\\')
    if (-not $relDir) { continue }
    if (Test-SyncIgnored $relDir $true) { continue }
    $key = $relDir.ToLowerInvariant()
    if (-not $cloudFolderByRel.ContainsKey($key)) {
      $parentRel = Split-Path -Path $relDir -Parent
      $parentId = if ($parentRel -and $cloudFolderByRel.ContainsKey($parentRel.ToLowerInvariant())) { $cloudFolderByRel[$parentRel.ToLowerInvariant()] } else { $effectiveRootId }
      $bodyObj = if ($isUnified) { @{ name = $d.Name; parentId = $parentId; scope = 'manual' } } else { @{ name = $d.Name; parentId = $parentId; scope = 'sync'; machineId = $MachineId; machineName = $MachineName } }
      $body = $bodyObj | ConvertTo-Json -Compress
      $created = Invoke-RestMethod -Method POST -Uri "$ApiBase/api/storage/folders" -Headers $Headers -ContentType 'application/json; charset=utf-8' -Body ([System.Text.Encoding]::UTF8.GetBytes($body))
      $createdObj = if ($created.folder) { $created.folder } else { $created }
      $cloudFolderByRel[$key] = $createdObj.id
    }
  }

  $localFiles = Get-ChildItem -LiteralPath $SyncDir -File -Recurse
  foreach ($lf in $localFiles) {
    $relPath = $lf.FullName.Substring($SyncDir.Length).TrimStart('\\')
    if (Test-SyncIgnored $relPath $false) { continue }
    if ($cloudRelSet.Contains($relPath)) { continue }
    if ($lf.Length -le 0 -or $lf.Length -gt [long]$quota.maxFileBytes) {
      Write-Warning "Bo qua $relPath (kich thuoc khong hop le: $($lf.Length) bytes)"
      $skipped++
      continue
    }

    $relDir = Split-Path -Path $relPath -Parent
    $targetFolderId = if ($relDir -and $cloudFolderByRel.ContainsKey($relDir.ToLowerInvariant())) { $cloudFolderByRel[$relDir.ToLowerInvariant()] } else { $effectiveRootId }

    $multipart = New-Object System.Net.Http.MultipartFormDataContent
    $fs = [System.IO.File]::OpenRead($lf.FullName)
    try {
      $streamContent = New-Object System.Net.Http.StreamContent($fs)
      $multipart.Add($streamContent, 'file', $lf.Name)
      $multipart.Add((New-Object System.Net.Http.StringContent('windows-sync')), 'sourceType')
      if ($isUnified) {
        $multipart.Add((New-Object System.Net.Http.StringContent('manual')), 'uploadScope')
      } else {
        $multipart.Add((New-Object System.Net.Http.StringContent('sync')), 'uploadScope')
        $multipart.Add((New-Object System.Net.Http.StringContent($MachineId)), 'machineId')
        $multipart.Add((New-Object System.Net.Http.StringContent($MachineName)), 'machineName')
      }
      $multipart.Add((New-Object System.Net.Http.StringContent('false')), 'compress')
      if ($targetFolderId) {
        $multipart.Add((New-Object System.Net.Http.StringContent($targetFolderId)), 'folderId')
      }
      Write-Host "Dang day len Cloud: $relPath" -ForegroundColor Green
      $resp = $httpClient.PostAsync("$ApiBase/api/storage/upload", $multipart).GetAwaiter().GetResult()
      if (-not $resp.IsSuccessStatusCode) {
        $errBody = $resp.Content.ReadAsStringAsync().GetAwaiter().GetResult()
        Write-Warning "Loi upload $relPath ($($resp.StatusCode)): $errBody"
      } else {
        $uploaded++
      }
    } finally {
      $fs.Dispose()
      $multipart.Dispose()
    }
  }
  $httpClient.Dispose()
} else {
  Write-Host "Tai khoan chua co quyen day len Cloud (canUpload = false). Bo qua buoc day len Cloud." -ForegroundColor Yellow
}

Write-Host "Hoan tat! Da tai: $downloaded | Da day: $uploaded | Bo qua: $skipped" -ForegroundColor Cyan
`

  const bom = new Uint8Array([0xef, 0xbb, 0xbf])
  const encoded = new TextEncoder().encode(script)
  const blob = new Blob([bom, encoded], { type: 'text/plain;charset=utf-8' })
  saveBlob(blob, `sync-kho-luu-tru-${slug}.ps1`)
}
