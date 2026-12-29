---
status: done
module: build
tags: [build-agent, docker, setup]
updated: 2026-12-29
---

# Build Tool Setup & Local Agent v2.5.3 — Docker Config Isolation & Repo Selector (`2026-12-29`)

## Summary of Changes
- **Automatic Docker `--config` credential isolation in Local Build Agent (`v2.5.3`, `public/tool-build-agent.mjs`):**
  - Bumped `AGENT_VERSION` from `2.5.2` to `2.5.3` (synced UI hints in `src/tools/build/components/K8sCheckPanel.tsx` and `src/tools/build/components/LocalAgentTab.tsx`).
  - Added exported helpers `normalizeDockerRegistryHost`, `extractDockerConfigLoginTargets`, `resolveDockerConfigDir`, and `ensureIsolatedDockerConfigsForCommand`, hooked cleanly (non-fatal) into `spawnShellCommand` before spawning `git-bash`, `powershell`, `pwsh`, `bash`, and `zsh` commands.
  - Automatically ensures `<configDir>/config.json` contains `credHelpers[registry]: ""` (plus plain-object `auths`), preserving existing keys, never overwriting invalid JSON, never touching default `~/.docker`, rejecting unexpanded shell variables/substitutions, and skipping `wsl` where `$HOME` is Linux-side.
- **Starter template update (`src/tools/build/buildTemplateSchema.ts`):**
  - `createStarterSchema('dual-docker', ...)` now explicitly emits `mkdir -p "$HOME/.docker-sit" "$HOME/.docker-uat"` and `printf '{"auths":{},"credHelpers":{"{{REGISTRY}}":""}}\n' > ...` before the `docker login` lines.
- **Legacy HTML note setup detection (`src/tools/build/buildNoteParser.ts`):**
  - Broadened setup block detection to match standalone `credHelpers` and `.docker-<env>/config.json` blocks while preserving `isSecretLogin` solely for login/password blocks.
- **Restored repo selector in Setup Drawer (`src/tools/build/components/BuildSetupDrawer.tsx`, `src/tools/build/BuildToolPage.tsx`):**
  - Restored the `CustomSelect` project picker inside `BuildSetupDrawer` for setup items where `cwdMode !== 'root'` (such as `Init submodule`), wired to `setSelectedSetupProjectId`.
- **Tests:**
  - Updated `AGENT_VERSION` assertions in `scripts/build-tool-v2-agent.test.mjs` and `scripts/log-analyzer.test.mjs` to `2.5.3`.
  - Added `TC-DOCKER-ISO` in `scripts/build-tool-v2-agent.test.mjs`, starter interpolation test in `scripts/build-template-schema.test.mjs`, and legacy setup block detection test in `scripts/build-tool-parser.test.mjs`.
