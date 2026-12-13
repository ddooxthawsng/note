---
name: addy-deprecation-migration
profile: core
description: Zero-downtime deprecation and migration playbook using Strangler Fig and Expand-Contract database/API phases with rollback safety.
references:
  - references/upstream-full.md
---

# Deprecation & Zero-Downtime Migration (Core Checklist)

## 4-Step Expand-Contract Migration
1. **Expand (Additive Only):** Introduce the new schema column, endpoint, or module alongside the old one without breaking existing callers (dual-write / backwards-compatible reads).
2. **Instrument & Announce:** Track remaining callers of the deprecated path via telemetry/headers; document clear migration steps and sunset criteria.
3. **Migrate Incrementally (Strangler Fig):** Shift callers/traffic in small verifiable slices behind feature flags or routing rules; verify parity and rollback path at each slice.
4. **Contract (Clean Removal):** Only after telemetry proves zero active callers, remove legacy code, shims, dead flags, and old schema columns completely.

> **Deep Reference:** DB column rename/drop recipes, Hyrum's Law checks, and notice templates are in [references/upstream-full.md](references/upstream-full.md).
