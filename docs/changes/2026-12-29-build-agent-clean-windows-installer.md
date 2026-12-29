---
status: done
date: 2026-12-29
module: build
type: security-cli-installer
tags: [build-agent, windows-defender, cli, installer, security]
updated: 2026-12-29
---

# Clean Windows Installer for Local Build Agent (`2026-12-29`)

## Problem
Windows Defender ML (`Trojan:Script/Wacatac.H!ml`, ThreatID `2147814524`) flagged the generated `install-tool-build-agent.bat` downloaded from Build Tool because it combined Base64-embedded script extraction via `powershell -ExecutionPolicy Bypass`, hidden `.vbs` / `wscript.exe` generation, `HKCU\...\Run` persistence pointing at `wscript.exe`, and `Get-CimInstance` / `Stop-Process`.

## Summary of CLI, Endpoint & Installer Changes
- **`public/tool-build-agent.mjs` (kept at `AGENT_VERSION = '2.5.0'`):**
  - Exported `parseArgs`, `getDefaultInstallDir`, `buildWindowsRegistryCommands`, `parseNetstatListeningPid`, and `buildForwardAgentArgs`.
  - Added CLI flags `--install`, `--daemon`, and `--uninstall`:
    - `--install`: copies the script into `~/.tool-note/tool-build-agent.mjs`, removes legacy `start-agent-hidden.vbs`, writes `start-agent.cmd` / `start-agent.sh`, registers `toolnote-agent://` and `HKCU\Software\Microsoft\Windows\CurrentVersion\Run\ToolNoteBuildAgent` directly to `"<node>" "<script>" --daemon` via `reg.exe` argv arrays (no `.vbs`, no `wscript.exe`, no PowerShell), stops any existing instance cleanly, spawns detached with `windowsHide: true`, and polls `/api/health`.
    - `--daemon`: detaches and spawns the agent with `windowsHide: true` and exits `0`.
    - `--uninstall`: stops the running instance, removes the Windows Startup/protocol registry entries, and removes legacy `start-agent-hidden.vbs` + `agent.pid`.
  - Added `~/.tool-note/agent.pid` tracking (written on listen, unlinked only when PID matches `process.pid`).
  - Added authenticated `POST /api/shutdown` endpoint (behind loopback host check and `Bearer` token verification) for clean upgrades.
- **`src/tools/build/agentInstallerScripts.ts` & `src/tools/build/localBuildAgentClient.ts`:**
  - Removed Base64 embedding (`encodeUtf8Base64` / `wrapBase64Lines`), `powershell -ExecutionPolicy Bypass`, `.vbs`/`wscript.exe`, `reg add`, and WMI process-killing from the downloaded `.bat`.
  - Replaced with pure zero-alias helpers: `resolveAgentScriptUrl`, `buildWindowsInstallCommand` (single-line PowerShell/CMD-safe `node -e` installer), `buildWindowsInstallerBatContent` (`curl.exe -fsSL` + `node ... --install`), and `buildUnixInstallerShContent` (`curl -fsSL` + `node ... --install`).
  - Added origin regex validation falling back to `https://thangdo-note.pages.dev`.
  - Changed `.bat` download MIME type from `application/octet-stream` to `text/plain;charset=utf-8`.
- **UI (`LocalAgentTab.tsx`, `K8sCheckPanel.tsx`):**
  - Added **Copy lệnh cài nhanh** button and inline copyable PowerShell command bar (`irm https://thangdo-note.pages.dev/install.ps1 | iex`) in `LocalAgentTab` beside **Cài Windows (.bat)**, plus **Copy lệnh cài macOS / Linux** in the overflow menu, and updated hero/upgrade copy (`v2.3.0` / `v1.4.0` → `v2.5.0`).
- **Hosted Web Installers (`public/install.ps1`, `public/install.sh`, `_headers`, `sw.js`, `vite.config.ts`):**
  - Added short zero-download web installers at `/install.ps1` and `/install.sh` (both support `TOOL_NOTE_BASE_URL` override for local dev, fetch `/tool-build-agent.mjs`, and delegate directly to `node ... --install`).
  - Configured `Cache-Control: public, max-age=0, must-revalidate` and `Content-Type: text/plain; charset=utf-8` in `public/_headers` for `/install.ps1`, `/install.sh`, and `/tool-build-agent.mjs`.
  - Excluded `/install.ps1` and `/install.sh` from Service Worker cache (`public/sw.js`) and `offline-manifest.json` (`vite.config.ts`).
