---
name: FARO
status: active
mode: operate
updated: 2026-12-29
---

# PRODUCT.md — FARO (`tool-note`)

## Mission
**FARO** is a unified, offline-capable personal engineering workbench running on Cloudflare Workers (Pure Rust), D1, R2, Durable Objects, and optional Local Build Agent / Tauri desktop & Android shells. It consolidates daily knowledge capture, realtime team file drop, AI assistance, Kubernetes build/deploy/log operations, Pod S2S API debugging, and static coding skill vault management inside one fast keyboard-first workspace.

## Target User & Physical Use Scene
- **Primary audience:** Full-stack / platform engineers working across SIT and UAT Kubernetes environments, desktop dual-monitors (6–10 hours/day), occasional mobile emergency checks (`360–390px`), and mixed ambient lighting (bright office daylight and dim evening debugging).
- **Task priority:** Immediate orientation, high scanability, zero wasted chrome, reliable state visibility (online/offline/syncing/running/error), fast keyboard flows (`Ctrl+K`, `[`, `Esc`, arrow navigation), and calm visual density that never fatigues over long sessions.

## Surface Modes
- **Operate (Primary — 90% of app):** Left Sidebar Rail, Top Command Bar, Command Palette, Dashboard, Build Tool v2, Pod API, K8s Log & Trace AI, Storage Drive, Skills Vault, GitHub Trending, Jira/Sonar Dev Toolkit, Realtime Chat, AI Chat, Settings, Admin.
- **Read (Secondary):** Notes Tiptap editor reading surface (`65–75ch` comfortable prose measure), Public Share Note page, Document to Markdown output.

## Product Modules (12 Tools)
1. **Notes** — Folders, tasks, favorites, sharing, 30-version history.
2. **Realtime Chat** — Quick Drop & group chat over Durable Object WebSockets.
3. **AI** — Multimodal chat, pasted-image analysis, workspace search.
4. **Document to Markdown** — PDF/DOCX/XLSX/HTML/ZIP conversion via Workers AI & Rust WASM.
5. **Static Coding Skills Vault** — 2-Tier Tree Menu skills browser & `.zip`/directory exporter.
6. **Kho lưu trữ (Storage)** — Cloudflare R2/D1 Drive, Squoosh image compression, Windows Folder Sync.
7. **GitHub Trending** — Language/timeframe repo radar with bookmarks and quick AI/note/skill actions.
8. **Dev Toolkit (Jira & Sonar)** — Browser extension downloads & Sonar CLI tooling.
9. **Build Tool v2** — Multi-machine docker build/push & K8s rollout relay.
10. **Pod API** — HTTP/cURL runner inside K8s pods with IAM S2S token presets & JSON tree viewer.
11. **K8s Log & Trace AI** — Live `kubectl logs` tail, secret redaction, error clustering, AI diagnosis.
12. **Android App** — Companion APK downloads.

## Core Invariants
- Preserve 100% of feature permissions (`hasFeaturePermission`), admin gates, and offline-first IDB caches.
- Sync account-portable UI preferences (`theme`, `sidebarCollapsed`, `workspaceNav`, tool prefs) strictly inside explicit user action handlers via `useUserPrefsStore`.
- Honor strict CSP (`script-src 'self' 'wasm-unsafe-eval'`), zero inline scripts, and `prefers-reduced-motion`.
