---
status: done
module: build
tags: [build-agent, proxy, network, tls]
updated: 2026-12-29
---

# Local Build Agent v2.5.1 → v2.5.2 — Auto Proxy Detection, HTTP CONNECT Fix & Windows Root CA (`2026-12-29`)

## v2.5.2 — Critical HTTPS Tunnel Fix & Corporate Windows Hardening
- **Fixed `cloudHttpRequest` HTTPS proxy-bypass bug:** In Node.js, passing `{ agent: false, createConnection: () => tunneledTlsSocket }` to `https.request(...)` causes Node to allocate a fresh Agent that ignores `reqOpts.createConnection` and connects directly to port `443`, bypassing the `CONNECT` tunnel completely. Replaced with a dedicated one-shot `new https.Agent({ keepAlive: false })` whose `createConnection` wraps `rawTunnel` with `tls.connect({ socket: rawTunnel, servername, rejectUnauthorized: true, ca })`. Added an `unref()`'d overall deadline timer covering TLS + response so stalled proxies never hang past `timeoutMs`.
- **Expanded Windows System Proxy auto-detection** (`WINDOWS_PROXY_HIT_TTL_MS = 5m`, `WINDOWS_PROXY_MISS_TTL_MS = 30s`):
  1. `HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings` (`windows-hkcu`)
  2. `HKLM\Software\Microsoft\Windows\CurrentVersion\Internet Settings` (`windows-hklm`)
  3. Unconditional `.NET System.Net.WebRequest.GetSystemWebProxy().GetProxy(...)` probe covering WPAD/PAC/GPO (`windows-system`)
  4. `netsh winhttp show proxy` (`windows-winhttp`, via exported `parseNetshWinhttpProxy`)
- **Windows Trusted Root CA lazy fallback:** Added `isTlsCertError`, `derBase64LinesToPemList`, and cached `loadWindowsCombinedRootCAs()` (reading `Cert:\LocalMachine\Root` + `Cert:\CurrentUser\Root`, merged with `tls.rootCertificates`, always keeping `rejectUnauthorized: true`). Retries once in `cloudHttpRequest` and caches for subsequent `createNodeWsClient` reconnects.
- **Headers & Diagnostics:**
  - Added `User-Agent: ToolNoteBuildAgent/2.5.2` to `CONNECT` requests and default `cloudHttpRequest` headers.
  - Increased `verifyPairCloudIdentity` timeout to `12s` (and frontend `autoPairAgent` timeout in `src/tools/build/localBuildAgentClient.ts` to `15s`); surfaced HTTP status/body snippet and proxy source tag (`via <url> (<source>)` / `direct`) instead of masking non-401 failures as JWT errors.
  - Fixed `POST /api/pair` fallback to check `cloudCfg?.apiBaseUrl || cloudCfg?.apiBase`.
  - Added `Proxy:` and a non-fatal live `Cloud:` health probe line to `runAgentInstall` banner.
- **Tests:** Updated version assertions (`2.5.2`) in `scripts/build-tool-v2-agent.test.mjs` and `scripts/log-analyzer.test.mjs`, asserted `User-Agent` on `CONNECT` in `TC-PROXY-02`, and added `TC-PROXY-04` (HTTPS anti-bypass regression test, `parseNetshWinhttpProxy`, `isTlsCertError`, `derBase64LinesToPemList`, and `verifyPairCloudIdentity` 403 surface check).

## v2.5.1 — Initial Auto Proxy Detection & HTTP CONNECT Support
- Added `--proxy <url>` CLI flag (`--proxy=direct`/`--proxy=none`), `resolveOutboundProxy()` (CLI → env `HTTPS_PROXY`/`HTTP_PROXY`/`ALL_PROXY` with `NO_PROXY` → Windows System Proxy; loopback always bypassed), `openHttpProxyTunnel()`, `cloudHttpRequest()`, `/api/health` fields `cloudProxy` / `cloudProxySource`, and installer `HTTP_PROXY` → `HTTPS_PROXY` fallback in `public/install.ps1`, `public/install.sh`, and `src/tools/build/agentInstallerScripts.ts`.
