---
name: graphify
profile: stack-specific
stack: architecture
description: Build and query local deterministic AST codebase knowledge graphs (graphify-out/) to trace architecture, god nodes, communities, and call paths before grepping.
references:
  - references/upstream-full.md
---

# Graphify — Codebase Knowledge Graph (Core Checklist)

## Core Rule
- If `graphify-out/` already exists in the workspace, **query the graph first** (`query`, `path`, `explain`) to answer architecture, dependency, and blast-radius questions before falling back to raw `grep`/file scans.

## Safe Execution Workflow
1. **Detect Interpreter Safely:** Resolve `graphify` via `uv tool`, `pipx`, active venv, or `python3`; never interpolate untrusted paths into unquoted shell strings or heredocs.
2. **Build / Incremental Update:** Scan code, SQL schemas, configs, and docs into `graphify-out/`; run incremental `graphify update` after structural edits.
3. **Synthesize Grounded Answers:** Use community clusters, god-node centrality, and shortest dependency paths to explain module boundaries with exact file citations.

> **Deep Reference:** Full Python sidecar snippets, multi-repo merge commands, and graph query flags are in [references/upstream-full.md](references/upstream-full.md).
