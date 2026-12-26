---
status: done
module: logs
tags: [plan, epic, logs, k8s, ai]
updated: 2026-12-26
---

# K8s Pod Log & Stack Trace Analyzer AI — Master Plan

**Goal:** Add `/tools/logs` — a standalone K8s Pod Log & Stack Trace Analyzer AI tool reusing Build Tool v2's encrypted `build_k8s_configs`, `ChatRoomDO` (`build-hub:{uid}`) relay, zero-dep `public/tool-build-agent.mjs` (`v2.1.0`), `/api/ai/generate`, Notes (`createNote`), and Realtime Chat (`listRooms` / `sendMessage`).

> [!IMPORTANT] Resume Here
> - **Current phase:** Completed & verified locally (not deployed yet).
> - **Decision Gates (Confirmed):**
>   - **RBAC:** Reuse existing permissions (`ai || buildTool` for route access; `ai` for AI diagnosis; `buildTool` for Live K8s Pod Explorer & Stream). Zero D1 migration.
>   - **Persistence:** Up to 15 recent *redacted* analyses in `localStorage` (`<= 200 KB`, key `tool_logs_recent_analyses_v1:<uid>`). Permanent reports save to Notes; alerts post to Chat; Jira exports as Markdown.
>   - **Scope:** Local implementation + full tests + build + Obsidian docs/changelog sync (no automatic deploy).

## Slices
- [x] **Slice 1:** `cloudflare/src/chat_room_do.rs` (`k8s_list_pods`, `k8s_pod_events`, `k8s_logs_start`, `k8s_logs_stop`, `k8s_log_event`, `web_clients_empty`), `public/tool-build-agent.mjs` (`v2.1.0`, dedicated `k8sLogStreamHttpsAgent`, DNS-1123 validator, Pod/Event/Log stream handlers), `src/tools/build/buildHubSocket.ts`.
- [x] **Slice 2:** Pure TS modules in `src/tools/logs/` (`types.ts`, `logParser.ts`, `logRedactor.ts`, `logPromptBuilder.ts`) + `logAiService.ts` + `scripts/log-analyzer.test.mjs`.
- [x] **Slice 3:** `src/tools/logs/k8sLogClient.ts`, `K8sPodPickerBar.tsx`, `LogViewerPanel.tsx`, `AiDiagnosisDrawer.tsx`, `LogAnalyzerPage.tsx`, plus integrations in `App.tsx`, `ToolsDashboardPage.tsx`, `Navbar.tsx`, `BuildTargetCard.tsx`, `K8sCheckPanel.tsx`, `BuildToolPage.tsx`.
- [x] **Slice 4:** Verified (`cargo test --lib` 69/69, `cargo check --target wasm32-unknown-unknown` ok, `node --test` 44/44, `npm.cmd run build` ok in 4.32s) and synced `docs/changes/2026-12-26-logs-k8s-log-analyzer-ai.md`, `docs/wiki/architecture.md`, `docs/wiki/runbook.md`.
