---
status: done
module: build
tags: [build-agent, k8s, proxy, network]
updated: 2026-12-30
---

# Local Build Agent v2.5.4 — K8s Proxy (`proxy-url` & System Proxy), `tls-server-name` & `gzip` (`2026-12-30`)

## Root Cause
- Corporate kubeconfig targeting `https://117.5.149.133:6443` with `proxy-url: http://10.10.101.99:3128` worked in Lens (`kubectl`/Go `client-go`) but timed out in the Local Build Agent because `parseKubeconfigYaml` ignored `cluster.proxy-url` / `cluster.tls-server-name`, and all Direct K8s API / Exec WS helpers connected straight via Node `https.request` / `tls.connect` with no proxy tunneling or `gzip` decoding.

## Changes
- **`public/tool-build-agent.mjs` (`AGENT_VERSION = '2.5.4'`):**
  - Added `node:zlib` import.
  - Exported `parseKubeconfigYaml` and extracted `cluster.proxyUrl` (`proxy-url`) and `cluster.tlsServerName` (`tls-server-name`).
  - Exported `resolveK8sProxy(targetUrl, kubeProxyUrl, options)`:
    - Priority 1: explicit kubeconfig `proxy-url` (`direct`/`none` disables proxy; loopback always bypassed; unsupported scheme like `socks5://` throws clear error; `source: 'kubeconfig:proxy-url'`).
    - Priority 2: fallback to `resolveOutboundProxy(targetUrl, options)` (`--proxy`, `NO_PROXY`, `HTTPS_PROXY`/`HTTP_PROXY`/`ALL_PROXY`, Windows System Proxy/PAC).
  - Added `buildK8sTlsOpts`, `resolveK8sTlsServername` (never passes IP literals as TLS `servername` unless overridden by `tls-server-name`), `decodeCompressedBody` (`gzip`/`x-gzip`/`deflate`), and `openK8sHttpRequest` (uses dedicated one-shot `new https.Agent({ keepAlive: false })` with custom `createConnection` for HTTPS `CONNECT` tunnels to avoid Node.js `agent: false` bypass).
  - Wired proxy + `tls-server-name` + overall deadline timer into `fetchK8sResourceJson` (exported, with `Accept-Encoding: gzip`), `patchK8sResourceJson` (with `Accept-Encoding: gzip`), `collectFromKubeconfigDirectApi`, `updateWorkloadImageDirectApi`, `resolveK8sConnection`, `handleK8sListPodsPayload`, `handleK8sPodEventsPayload`, `startK8sPodLogStream` (no `gzip` and no 15s overall timeout on live streams; tunnel cleaned up in `stopK8sLogStream`), and `execK8sPodDirectWs` (supports `CONNECT` tunnel + `proxySocket` cleanup).
  - Hardened inline cloud kubeconfig `baseDir` to `''` in `collectFromKubeconfigDirectApi` and `updateWorkloadImageDirectApi` (preventing fallback to `'.'` / `process.cwd()`).
- **UI & Tests:**
  - Updated agent version strings to `v2.5.4` in `src/tools/build/components/K8sCheckPanel.tsx` and `src/tools/build/components/LocalAgentTab.tsx`.
  - Updated version assertions in `scripts/build-tool-v2-agent.test.mjs` and `scripts/log-analyzer.test.mjs`.
  - Added `TC-K8S-PROXY-01` verifying YAML parsing, proxy precedence/guards, forward-proxy `gzip` JSON decoding, and IP-literal HTTPS `CONNECT` tunnel with TLS ClientHello (`0x16`).
