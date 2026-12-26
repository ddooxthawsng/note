---
status: done
module: build
tags: [build, mobile, remote, apk, cloudflare]
updated: 2026-12-26
---

# Plan: `/tools/build` Mobile Remote Control, Auto PC Cloud-Pair & Android APK v2.3.0

## Goals
1. **2-Way Cloud Profile Sync (`build_profiles`):** Hydrate D1 profiles into the client store on bootstrap (preserving local-only `token`, `envVars`, and `k8sConfigs[].fileContent`/`token`), and debounce-sync profile mutations back to D1.
2. **Auto Cloud-Pair on PC:** Whenever Local Agent v2.0+ connects while logged in, automatically pair with Cloud Relay using unique per-PC profile IDs (`prof_*` / hostname+platform match) so turning on a PC makes it immediately visible and controllable from mobile.
3. **Run Discovery & Auto-Attach (`list_runs`):** Extend `tool-build-agent.mjs` to `v2.1.0` with `start()`/`list()` run buffer metadata and `list_runs` relay RPC so mobile automatically attaches to active/recent PC runs.
4. **Remote Control & Mobile-First UX:** Remote `handleRunQuickCommand`, mobile PC status pill, `OnlinePcPickerModal` showing Online + Offline PCs (`lastSeenAt`), floating live bar + bottom-sheet Terminal on `< lg`, PC switcher inside `BuildShellTab`, comfortable touch targets, and `cloudError`/version warnings in `LocalAgentTab`.
5. **Android APK `v2.3.0` & Full Delivery:** Bump `tauri.conf.json` + `DownloadAppPage.tsx` (with GitHub release update check), verify tests & builds, deploy Cloudflare Worker + Pages, build `Tool-debug.apk` (`aarch64`), and publish GitHub Release `v2.3.0`.

## Checklist
- [x] Backend (`chat_room_do.rs`) `list_runs` relay + tests
- [x] PC Agent (`tool-build-agent.mjs` v2.1.0) `runBuffers.start`/`list` + `list_runs` + enriched `run_attach`
- [x] `buildHubSocket.ts` `sendListRuns` + types
- [x] `buildSyncEngine.ts` cloud profile binding/payload/merge/auto-pair/semver helpers
- [x] `BuildToolPage.tsx` 2-way sync, auto cloud-pair, remote quick command, auto-attach, mobile floating bar & bottom-sheet terminal
- [x] `OnlinePcPickerModal.tsx`, `BuildTargetCard.tsx`, `LocalAgentTab.tsx`, `localBuildAgentClient.ts` (`BuildShellTab.tsx` already supported `isMobileMode`/`onOpenPcPicker`)
- [x] `src-tauri/tauri.conf.json` + `DownloadAppPage.tsx` v2.3.0 + GitHub release check
- [x] Unit tests (`60/60` JS/TS tests, `69/69` Rust Worker tests) + `npm.cmd run build`
- [x] Sync `docs/wiki/architecture.md` + `docs/changes/2026-12-26-build-mobile-remote-apk.md`
- [x] Deploy Cloudflare Worker (`00f12ae1-6c93-451a-b2bf-056c8dd6c88e`) + Pages (`eacbb203.thangdo-note.pages.dev`), build `Tool-debug.apk` (`137,562,172` bytes), publish GitHub Release `v2.3.0`
