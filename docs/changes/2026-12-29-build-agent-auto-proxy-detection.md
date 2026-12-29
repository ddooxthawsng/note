---
status: done
module: build
tags: [build-agent, proxy, network]
updated: 2026-12-29
---

# Local Build Agent v2.5.1 — Auto Proxy Detection & HTTP CONNECT Support (`2026-12-29`)

## Summary of Changes
- **Bumped `AGENT_VERSION` to `2.5.1`** (`public/tool-build-agent.mjs`, UI hints in `K8sCheckPanel.tsx` and `LocalAgentTab.tsx`, tests in `scripts/build-tool-v2-agent.test.mjs` and `scripts/log-analyzer.test.mjs`).
- **Added `--proxy <url>` CLI flag** (propagated automatically to daemon mode via `buildForwardAgentArgs`). Supports `--proxy=direct` / `--proxy=none` to bypass proxies explicitly.
- **Added automatic outbound proxy detection** (`resolveOutboundProxy` + pure helpers `isLoopbackHost`, `normalizeProxyUrl`, `parseWindowsProxyServerString`, `parseWindowsRegInternetSettings`, `isNoProxyMatch`, `clearWindowsProxyCache`):
  1. Explicit CLI `--proxy`
  2. Environment variables (`NO_PROXY`/`no_proxy` checked first; for `https:`/`wss:` checks `HTTPS_PROXY`, `https_proxy`, `HTTP_PROXY`, `http_proxy`, `ALL_PROXY`, `all_proxy` — covering corporate machines that only export `HTTP_PROXY=http://10.10.101.99:3128`)
  3. Windows System Proxy auto-detection (`HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings` via `reg query`, plus PAC fallback via `System.Net.WebRequest.GetSystemWebProxy()`), cached for 60s per origin.
  - Loopback hosts (`localhost`, `127.*`, `::1`, `*.localhost`) always bypass proxy.
- **Added HTTP `CONNECT` tunneling & proxy-aware HTTP client** (`openHttpProxyTunnel`, `cloudHttpRequest`):
  - `createNodeWsClient` tunnels `wss://`/`ws://` through HTTP proxies with optional `Proxy-Authorization: Basic` and keeps proxy errors tagged (`err.isProxyError = true`) so proxy `403`/`407` failures never trigger WS close code `4001` or misleading token-revoked errors.
  - Wired `cloudHttpRequest` into `verifyPairCloudIdentity` (default `fetchImpl`) and `fetchCloudK8sMaterial`.
  - Added `cloudProxy` and `cloudProxySource` fields to `/api/health` and printed `Proxy:` in the startup console banner (credentials redacted via `displayUrl`).
  - Kept `DANGEROUS_ENV_KEYS` untouched so remote build jobs cannot inject proxy env vars into spawned commands.
- **Installer proxy forwarding:** `public/install.ps1`, `public/install.sh`, and `src/tools/build/agentInstallerScripts.ts` (`buildWindowsInstallerBatContent` / `buildUnixInstallerShContent`) now fall back to `HTTP_PROXY` when `HTTPS_PROXY` is unset while preserving AV-cleanliness guarantees.
