---
status: done
module: skills
tags: [skills, static-vault, wiki-router, progressive-disclosure]
updated: 2026-12-12
---

# Static Coding Skills Vault & Wiki Router

## References
- [[00-Index]]
- [[runbook]]

## Scope
1. Hide all skill-selection UI on `/tools/skills` (no checkboxes, no `Select All`/`Clear All`, no catalog picker).
2. Store 33 curated top coding skills as static files under `public/skills/<slug>/SKILL.md` plus `public/skills/INDEX.md` and `public/skills/manifest.json` via `scripts/sync-static-skills.mjs`.
3. Provide a progressive-disclosure Wiki Router (`INDEX.md`, `docs/wiki/skills-index.md`, `SYSTEM_PROMPT.md`, `AGENTS.md`) with short trigger descriptions ("khớp trigger -> gọi skill").
4. Redesign `SkillsToolPage.tsx` as a 2-column Static Coding Skills Vault & Wiki with Wiki Router tables, virtual static file preview, and full `.zip` / folder export.
5. Verify via `scripts/skills-vault.test.mjs` and `npm.cmd run build`.
