---
status: done
module: system
tags: [cleanup, ponytail, refactor]
updated: 2026-12-26
---

# Wave 1 — Repo Hygiene & Dead Code

Back to [[00-master]].

## Checklist

- [x] Delete legacy `rust/` directory (13 obsolete `rust-anything` Firebase/Flask files, 3,405 lines)
- [x] Delete unimported `src/` files:
  - [x] `src/tools/build/components/BuildTemplateEditor.tsx`
  - [x] `src/tools/build/buildTemplatePresets.ts`
  - [x] `src/tools/notes/tasks/components/TasksWidget.tsx`
  - [x] `src/shared/hooks/useSpeechToText.ts`
- [x] Delete obsolete seed script `scripts/fetch-famous-skills.mjs`
- [x] Delete root scratch dumps, compiled config artifacts, and obsolete APK:
  - [x] `tool_prompt.md`
  - [x] `DESIGN-claude.md`
  - [x] `vite.config.js`
  - [x] `vite.config.d.ts`
  - [x] `Tool-telegram-debug.apk` (kept `Tool-debug.apk`)
- [x] Untrack `tsconfig.tsbuildinfo` and `tsconfig.node.tsbuildinfo` via `git rm --cached`
- [x] Add `vite.config.js` and `vite.config.d.ts` to `.gitignore`
- [x] Clean `package.json`: remove unused `@vitejs/plugin-react`, move `@vitejs/plugin-react-swc` and `@types/three` to `devDependencies`
- [x] Clean `cloudflare/package.json`: remove dead `typecheck` script, `@cloudflare/workers-types`, `typescript`; fix `test` to `cargo test --lib`
- [x] Merge `LogToolGuard` into `FeatureGuard` in `src/app/App.tsx`
- [x] Verify `npm.cmd run build` and Node test suites

## Verification Evidence

- `npm.cmd run build` — exit 0 (`tsc -b && vite build`, 2138 modules transformed)
- `node --test` (14 test suites: skills-vault, build-tool-v2-agent/sync, build-profiles, build-template-schema, build-tool-parser, k8s-version-check, note-core-fast, note-history, note-save-coordinator, note-block-merge, realtime-events, zip-archive, log-analyzer) — **107/107 pass, 0 fail** (2.1s)
