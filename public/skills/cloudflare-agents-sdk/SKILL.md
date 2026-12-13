---
name: cloudflare-agents-sdk
profile: stack-specific
stack: cloudflare
description: Build stateful AI agents on Cloudflare Workers using the agents SDK, Durable Object SQLite state, WebSockets, scheduling, and MCP.
references:
  - references/upstream-full.md
---

# Cloudflare Agents SDK (Core Checklist)

## Core Setup & Bindings
1. **Verify Package & Wrangler Config:** Use `agents` (`Agent` base class, `routeAgentRequest`) backed by Durable Objects with `new_sqlite_classes` migrations in `wrangler.jsonc` / `wrangler.toml`.
2. **Durable State & SQLite:** Persist state via `this.setState(...)` and embedded SQLite (`this.sql\`...\``); never rely on ephemeral in-memory globals across hibernation wakeups.
3. **Realtime, Scheduling & Workflows:** Route WebSocket/HTTP traffic via `routeAgentRequest(request, env)`, schedule delayed/cron jobs with `this.schedule(...)`, and delegate multi-step durable retries to Cloudflare Workflows.
4. **MCP & Tool Safety:** Validate tool input schemas before execution, keep LLM/API keys in Worker secrets (`env.*`), and verify exact SDK signatures in [references/upstream-full.md](references/upstream-full.md) before editing.

> **Deep Reference:** Complete `Agent` class APIs, React `useAgent` client hooks, MCP integration, and Wrangler config templates are in [references/upstream-full.md](references/upstream-full.md).
