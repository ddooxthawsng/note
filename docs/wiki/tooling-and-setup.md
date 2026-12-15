---
status: active
tags: [tooling, rtk, markitdown, caveman, ponytail, codegraph, obsidian, wrangler]
updated: 2026-12-16
---

# Tooling & Auto-Setup Guide

Adapted from `agent-global-stack-and-wiki-v2` with Cloudflare Wrangler added for `tool-note`.

## Upstream Repositories
- **RTK (Rust Token Killer):** https://github.com/rtk-ai/rtk
- **MarkItDown (Microsoft):** https://github.com/microsoft/markitdown
- **Caveman:** https://github.com/JuliusBrussee/caveman
- **Ponytail:** https://github.com/DietrichGebert/ponytail
- **CodeGraph:** https://github.com/colbymchenry/codegraph
- **Obsidian Skills:** https://github.com/obsidianmd/obsidian-skills
- **Cloudflare Wrangler:** https://github.com/cloudflare/workers-sdk

## Local Checks
- **RTK:** `where rtk || cargo install --git https://github.com/rtk-ai/rtk`
- **CodeGraph:** `where codegraph || npm install -g @colbymchenry/codegraph` (index: `codegraph init`, incremental re-index: `codegraph sync --quiet`, full rebuild: `codegraph index --force`)
- **MarkItDown (agent doc reading only; removed from app backend):** `where markitdown || pip install "markitdown[all]"`
- **Obsidian Skills:** `npx skills add https://github.com/obsidianmd/obsidian-skills --yes`
- **Wrangler CLI:** `npx wrangler --version || npm i -g wrangler`
