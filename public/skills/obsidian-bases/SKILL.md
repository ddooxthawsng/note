---
name: obsidian-bases
profile: stack-specific
stack: obsidian
description: Create and validate Obsidian Bases (.base YAML) with global/view filters, formulas, properties, and table/cards/list/map/kanban views.
references:
  - references/upstream-full.md
---

# Obsidian Bases (Core Checklist)

## 6-Step Workflow
1. Create `.base` file with valid YAML.
2. Define global `filters` (`and`, `or`, `not`, or single expression) to select notes.
3. Add optional computed `formulas` and `summaries`.
4. Configure `properties` display names (note frontmatter properties **must** use `note.<prop>` prefix).
5. Add `views` (`table | cards | list | map | kanban`) with `order`, optional `groupBy`, `sort`, and `limit`.
6. Validate YAML syntax, quote strings properly, and verify all `formula.X` references exist in `formulas`.

## Minimal Schema Skeleton
```yaml
filters:
  and:
    - 'file.inFolder("docs/plans")'
    - 'file.ext == "md"'
properties:
  note.status:
    displayName: "Status"
views:
  - type: kanban
    name: "Board"
    groupBy:
      property: note.status
      direction: ASC
    order: [file.name, note.status, note.updated]
```

> **Deep Reference:** For full filter operators, `file.*`/`date()` functions, formula syntax, and view examples, read [references/upstream-full.md](references/upstream-full.md).
