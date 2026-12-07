import { FAMOUS_SKILLS } from './famousSkillsData'
import type { SkillItem } from './types'

export const DEFAULT_SKILLS: SkillItem[] = [
  {
    id: 'seed-using-superpowers',
    slug: 'using-superpowers',
    name: 'Using Superpowers',
    repoUrl: 'https://github.com/obra/superpowers/tree/main/skills/using-superpowers',
    skillMdUrl: 'https://raw.githubusercontent.com/obra/superpowers/main/skills/using-superpowers/SKILL.md',
    description: 'Mandatory skill discovery and invocation discipline before starting any coding or planning task.',
    category: 'Superpowers',
    tags: ['superpowers', 'workflow', 'discipline'],
    defaultSelected: true,
    cachedSkillMd: `---
name: using-superpowers
description: Use when starting any conversation or task to establish how skills are discovered and applied.
---

# Using Superpowers

If there is even a 1% chance a skill applies to your task, read its \`SKILL.md\` before writing code or replying.

- Check available skills before acting.
- Follow process skills (brainstorming, debugging, planning) before implementation skills.
- Never skip verification before claiming work is complete.
`,
  },
  {
    id: 'seed-brainstorming',
    slug: 'brainstorming',
    name: 'Brainstorming',
    repoUrl: 'https://github.com/obra/superpowers/tree/main/skills/brainstorming',
    skillMdUrl: 'https://raw.githubusercontent.com/obra/superpowers/main/skills/brainstorming/SKILL.md',
    description: 'Turns rough ideas into clear designs and specs through structured questions and trade-off exploration.',
    category: 'Superpowers',
    tags: ['superpowers', 'design', 'architecture'],
    defaultSelected: true,
    cachedSkillMd: `---
name: brainstorming
description: Explore user intent, requirements, and design alternatives before implementation.
---

# Brainstorming

1. Inspect current project context first.
2. Ask clarifying questions one at a time when requirements are ambiguous.
3. Propose 2-3 approaches with trade-offs and a clear recommendation.
4. Confirm design before writing plans or code.
`,
  },
  {
    id: 'seed-writing-plans',
    slug: 'writing-plans',
    name: 'Writing Plans',
    repoUrl: 'https://github.com/obra/superpowers/tree/main/skills/writing-plans',
    skillMdUrl: 'https://raw.githubusercontent.com/obra/superpowers/main/skills/writing-plans/SKILL.md',
    description: 'Breaks approved designs into bite-sized, verifiable implementation tasks with exact file paths and checks.',
    category: 'Superpowers',
    tags: ['superpowers', 'planning', 'tasks'],
    defaultSelected: true,
    cachedSkillMd: `---
name: writing-plans
description: Write detailed, verifiable implementation plans from an approved design spec.
---

# Writing Plans

- Break work into small, independent tasks (2-5 minutes each).
- Specify exact file paths, contracts, and verification commands for every task.
- Save plans to \`docs/plans/YYYY-MM-DD-<slug>.md\`.
`,
  },
  {
    id: 'seed-test-driven-development',
    slug: 'test-driven-development',
    name: 'Test-Driven Development',
    repoUrl: 'https://github.com/obra/superpowers/tree/main/skills/test-driven-development',
    skillMdUrl: 'https://raw.githubusercontent.com/obra/superpowers/main/skills/test-driven-development/SKILL.md',
    description: 'Enforces Red-Green-Refactor: write a failing test first, watch it fail, then write minimal passing code.',
    category: 'Superpowers',
    tags: ['superpowers', 'testing', 'tdd'],
    defaultSelected: true,
    cachedSkillMd: `---
name: test-driven-development
description: Write failing tests before production code and verify every behavior change.
---

# Test-Driven Development

**Iron Law:** No production code without a failing test first.

1. **Red:** Write a minimal test for the next behavior and run it to confirm failure.
2. **Green:** Write the simplest code that makes the test pass.
3. **Refactor:** Clean up duplication while keeping all tests green.
`,
  },
  {
    id: 'seed-systematic-debugging',
    slug: 'systematic-debugging',
    name: 'Systematic Debugging',
    repoUrl: 'https://github.com/obra/superpowers/tree/main/skills/systematic-debugging',
    skillMdUrl: 'https://raw.githubusercontent.com/obra/superpowers/main/skills/systematic-debugging/SKILL.md',
    description: 'Root-cause investigation workflow: reproduce reliably, isolate variables, form hypotheses, verify fixes.',
    category: 'Superpowers',
    tags: ['superpowers', 'debugging', 'root-cause'],
    defaultSelected: true,
    cachedSkillMd: `---
name: systematic-debugging
description: Investigate bugs methodically and find root causes before applying fixes.
---

# Systematic Debugging

**Iron Law:** No fixes without root cause investigation first.

1. Reproduce consistently and read full error logs/stack traces.
2. Trace data flow backward to the failing boundary.
3. Test one hypothesis at a time with minimal changes.
4. Add a regression test before closing.
`,
  },
  {
    id: 'seed-requesting-code-review',
    slug: 'requesting-code-review',
    name: 'Requesting Code Review',
    repoUrl: 'https://github.com/obra/superpowers/tree/main/skills/requesting-code-review',
    skillMdUrl: 'https://raw.githubusercontent.com/obra/superpowers/main/skills/requesting-code-review/SKILL.md',
    description: 'Reviews diffs against requirements, security boundaries, and maintainability before merging.',
    category: 'Superpowers',
    tags: ['superpowers', 'review', 'quality'],
    defaultSelected: true,
    cachedSkillMd: `---
name: requesting-code-review
description: Verify implementation completeness, edge cases, and code quality before finishing.
---

# Requesting Code Review

- Review full diff against requirements and edge cases.
- Check input validation, auth boundaries, and error paths.
- Run build, typecheck, and targeted tests after final edits.
`,
  },
  {
    id: 'seed-caveman',
    slug: 'caveman',
    name: 'Caveman',
    repoUrl: 'https://github.com/JuliusBrussee/caveman',
    skillMdUrl: 'https://raw.githubusercontent.com/JuliusBrussee/caveman/main/skills/caveman/SKILL.md',
    description: 'Ultra-terse communication mode cutting filler tokens while keeping code, paths, and commands 100% verbatim.',
    category: 'Global Stack',
    tags: ['global-stack', 'concise', 'tokens'],
    defaultSelected: false,
    cachedSkillMd: `---
name: caveman
description: Ultra-compressed, high-signal communication while keeping technical details verbatim.
---

# Caveman Mode

- Drop filler, greetings, and obvious narration.
- Keep file paths, symbols, commands, and errors exact.
- Switch to full clarity for destructive actions or security warnings.
`,
  },
  {
    id: 'seed-ponytail',
    slug: 'ponytail',
    name: 'Ponytail',
    repoUrl: 'https://github.com/JuliusBrussee/ponytail',
    skillMdUrl: 'https://raw.githubusercontent.com/JuliusBrussee/ponytail/main/skills/ponytail/SKILL.md',
    description: 'Minimalist senior-engineer discipline: YAGNI, reuse existing utilities, avoid speculative abstractions.',
    category: 'Global Stack',
    tags: ['global-stack', 'yagni', 'minimal'],
    defaultSelected: false,
    cachedSkillMd: `---
name: ponytail
description: Deliver the simplest, shortest solution that works without sacrificing security or correctness.
---

# Ponytail Mode

- Trace call paths before editing.
- Reuse existing helpers and standard library APIs.
- Avoid speculative abstractions, unused interfaces, and extra dependencies.
- Never cut trust-boundary validation, error handling, or focused tests.
`,
  },
  {
    id: 'seed-obsidian-skills',
    slug: 'obsidian-skills',
    name: 'Obsidian Skills',
    repoUrl: 'https://github.com/kepano/obsidian-skills',
    skillMdUrl: 'https://raw.githubusercontent.com/kepano/obsidian-skills/main/skills/obsidian-markdown/SKILL.md',
    description: 'Obsidian Flavored Markdown, wikilinks, callouts, Bases (.base), and JSON Canvas (.canvas) authoring.',
    category: 'Global Stack',
    tags: ['global-stack', 'obsidian', 'docs', 'markdown'],
    defaultSelected: false,
    cachedSkillMd: `---
name: obsidian-skills
description: Author Obsidian Flavored Markdown notes, wikilinks, frontmatter properties, Bases, and Canvas diagrams.
---

# Obsidian Skills

- Maintain \`docs/00-Index.md\` as the knowledge base entrypoint with \`[[wikilinks]]\`.
- Use YAML frontmatter (\`status\`, \`tags\`, \`updated\`) and GitHub/Obsidian callouts.
- Keep architecture diagrams in \`docs/architecture/*.canvas\` and plan boards in \`docs/Task-Board.base\`.
`,
  },
  {
    id: 'skill-ui-ux-pro-max',
    slug: 'ui-ux-pro-max',
    name: 'UI/UX Pro Max',
    repoUrl: 'https://github.com/nextlevelbuilder/ui-ux-pro-max-skill',
    skillMdUrl: 'https://raw.githubusercontent.com/nextlevelbuilder/ui-ux-pro-max-skill/main/.claude/skills/ui-ux-pro-max/SKILL.md',
    description: 'Comprehensive UI/UX design intelligence covering accessibility, touch targets, GPU performance, typography, color, layout, and 3D motion.',
    category: 'Design',
    tags: ['ui', 'ux', 'design-system', 'animation', 'threejs'],
    defaultSelected: true,
    cachedSkillMd: `---
name: ui-ux-pro-max
description: Actionable UI/UX design system and review checklist across 10 priority categories for modern web and 3D workspaces.
---

# UI/UX Pro Max

Follow these 10 priority design & engineering rules in order:

1. **Accessibility (P0):** Maintain WCAG AA contrast (>= 4.5:1 text, >= 3:1 UI), semantic landmarks, keyboard navigation, visible \`focus-visible\` rings, and \`prefers-reduced-motion: reduce\` fallbacks.
2. **Touch & Interaction (P0):** Keep interactive targets >= 44x44px, avoid hover-only critical actions, provide clear active/disabled/loading states, and prevent accidental layout shift.
3. **Performance (P0):** Animate only GPU-composited properties (\`transform\`, \`opacity\`), cap 3D particles/lines for 60fps, pause off-screen/hidden WebGL loops, and dispose Three.js geometries/materials on unmount.
4. **Style Selection (P1):** Match visual language (glassmorphism, soft surfaces, crisp hairlines, warm primary accents) consistently across light and dark themes.
5. **Layout & Responsive (P1):** Design mobile-first fluid grids, avoid horizontal overflow, preserve safe-area padding, and balance whitespace density.
6. **Typography & Color (P1):** Pair expressive display/serif headings with legible sans body and monospace code; keep semantic status colors consistent.
7. **Animation (P2):** Use spring-like easing (\`cubic-bezier(0.22, 1, 0.36, 1)\`), staggered card reveals, and subtle pointer-tracked spotlights/tilts without motion sickness.
8. **Forms & Feedback (P2):** Provide immediate inline validation, clear error recovery, optimistic progress bars, and concise toast notifications.
9. **Navigation (P2):** Keep active route indicators unambiguous, responsive desktop/mobile nav parity, and predictable breadcrumbs.
10. **Charts & Data Viz (P3):** Use legible axes, tabular numerals, concise tooltips, and accessible color palettes for metrics and dashboards.
`,
  },
  ...FAMOUS_SKILLS,
]
