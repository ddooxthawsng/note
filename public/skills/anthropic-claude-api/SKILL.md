---
name: anthropic-claude-api
profile: stack-specific
stack: anthropic
description: Build LLM apps with official Anthropic/Claude SDKs: check provider markers first, never guess API shapes, use streaming and adaptive thinking.
references:
  - references/upstream-full.md
---

# Claude API & Anthropic SDK (Core Checklist)

## Pre-Flight Provider Check (Mandatory)
- **Skip immediately** if the prompt names OpenAI/GPT/Gemini/Llama/Mistral/Cohere/Ollama OR the target file/repo imports non-Anthropic SDKs (`import openai`, `langchain_openai`, `@google/genai`, etc.), unless the user explicitly asks to migrate to Claude.
- Never silently rewrite a non-Anthropic integration into Anthropic SDK code.

## Core Rules
1. **Official SDK First:** Use official `anthropic` / `@anthropic-ai/sdk` / language SDK; use raw HTTP only when user asks for cURL/REST or no SDK exists.
2. **Never Guess SDK Signatures:** Trainings priors may be stale; always verify exact model IDs, parameters, and response types from [references/upstream-full.md](references/upstream-full.md) or official SDK docs before editing.
3. **Streaming & Thinking Defaults:** Stream long inputs/outputs (`.finalMessage()` / `.get_final_message()`); use adaptive thinking for complex reasoning; validate client tool JSON inputs before execution.

> **Deep Reference:** Complete Claude model specs, tool-use, caching, MCP, and migration rules are in [references/upstream-full.md](references/upstream-full.md).
