---
status: done
module: storage-skills-trending
tags: [storage, skills, trending, ui, cloudflare]
updated: 2026-12-07
---

# Storage Scroll + Compact View & GitHub Skills Hub

## References
- [[00-Index]]
- [[runbook]]

## Scope
1. Fix desktop scroll lock in `StorageToolPage` (`AppLayout` uses `lg:overflow-hidden`) and add sticky sidebar + `compact` file view mode (`grid | compact | list`).
2. Add canonical 8 skill categories (`Superpowers`, `Engineering`, `Design`, `AI & Agents`, `Cloud & Framework`, `Global Stack`, `Marketing`, `Custom`) across Rust Worker (`cloudflare/src/skills.rs`) and React (`src/tools/skills/`).
3. Fetch & seed 10 famous GitHub skill repositories via `scripts/fetch-famous-skills.mjs` into `cloudflare/migrations/0006_seed_famous_skills.sql` and `src/tools/skills/famousSkillsData.ts`.
4. Upgrade `SkillsToolPage` (full-width layout, full filtering by category/tag/status/sort, import from GitHub Trending modal) and `TrendingToolPage` ("Thêm vào Skills" button).
