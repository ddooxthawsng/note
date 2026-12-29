const DEFAULT_ORIGIN = 'https://thangdo-note.pages.dev'
const SAFE_ORIGIN_RE = /^https?:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?$/i

export function resolveInstallerOrigin(origin?: string): string {
  const candidate = (
    origin ?? (typeof window !== 'undefined' ? window.location.origin : '')
  )
    .trim()
    .replace(/\/+$/, '')
  return SAFE_ORIGIN_RE.test(candidate) ? candidate : DEFAULT_ORIGIN
}

export function resolveAgentScriptUrl(origin?: string): string {
  return `${resolveInstallerOrigin(origin)}/tool-build-agent.mjs`
}

/**
 * Short one-line PowerShell installer hosted on the web app (/install.ps1).
 * Downloads tool-build-agent.mjs directly from the origin without saving a .bat/.vbs file.
 */
export function buildWindowsInstallCommand(origin?: string): string {
  const safeOrigin = resolveInstallerOrigin(origin)
  if (safeOrigin === DEFAULT_ORIGIN) {
    return `irm ${DEFAULT_ORIGIN}/install.ps1 | iex`
  }
  return `$env:TOOL_NOTE_BASE_URL='${safeOrigin}'; irm ${safeOrigin}/install.ps1 | iex`
}

/**
 * Short one-line macOS/Linux installer hosted on the web app (/install.sh).
 */
export function buildUnixInstallCommand(origin?: string): string {
  const safeOrigin = resolveInstallerOrigin(origin)
  if (safeOrigin === DEFAULT_ORIGIN) {
    return `curl -fsSL ${DEFAULT_ORIGIN}/install.sh | bash`
  }
  return `TOOL_NOTE_BASE_URL='${safeOrigin}' curl -fsSL ${safeOrigin}/install.sh | bash`
}

/**
 * Clean Windows .bat bootstrapper: downloads tool-build-agent.mjs via built-in curl.exe
 * and delegates installation, protocol/startup registration, and daemon launch to Node.js.
 */
export function buildWindowsInstallerBatContent(origin?: string): string {
  const scriptUrl = resolveAgentScriptUrl(origin)
  const batLines = [
    '@echo off',
    'setlocal EnableExtensions',
    'chcp 65001 >nul',
    'echo ======================================================',
    'echo   Cai dat Tool Note Local Build Agent',
    'echo ======================================================',
    'where node >nul 2>nul',
    'if errorlevel 1 (',
    '  echo [LOI] Khong tim thay Node.js! Hay cai Node.js 18+ truoc: https://nodejs.org',
    '  pause',
    '  exit /b 1',
    ')',
    'set "DIR=%USERPROFILE%\\.tool-note"',
    'if not exist "%DIR%" mkdir "%DIR%"',
    'echo [1/2] Tai file tool-build-agent.mjs...',
    'if not defined HTTPS_PROXY if defined HTTP_PROXY set "HTTPS_PROXY=%HTTP_PROXY%"',
    `curl.exe -fsSL "${scriptUrl}" -o "%DIR%\\tool-build-agent.mjs"`,
    'if errorlevel 1 (',
    '  echo [LOI] Khong tai duoc tool-build-agent.mjs. Kiem tra ket noi mang.',
    '  pause',
    '  exit /b 1',
    ')',
    'echo [2/2] Cai dat va khoi dong Local Build Agent...',
    'node "%DIR%\\tool-build-agent.mjs" --install',
    'if errorlevel 1 (',
    '  pause',
    '  exit /b 1',
    ')',
    'timeout /t 3 >nul',
    'exit /b 0',
    '',
  ]
  return batLines.join('\r\n')
}

export function buildUnixInstallerShContent(origin?: string): string {
  const scriptUrl = resolveAgentScriptUrl(origin)
  const shLines = [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    'if ! command -v node >/dev/null 2>&1; then',
    '  echo "[ERROR] Node.js not found. Please install Node.js 18+ first."',
    '  exit 1',
    'fi',
    'DIR="$HOME/.tool-note"',
    'mkdir -p "$DIR"',
    'if [ -z "${HTTPS_PROXY:-}" ] && [ -n "${HTTP_PROXY:-${http_proxy:-}}" ]; then export HTTPS_PROXY="${HTTP_PROXY:-${http_proxy:-}}"; fi',
    `curl -fsSL "${scriptUrl}" -o "$DIR/tool-build-agent.mjs"`,
    'node "$DIR/tool-build-agent.mjs" --install',
    '',
  ]
  return shLines.join('\n')
}
