---
name: rust-review
profile: stack-specific
stack: rust
description: Rust security audit for unsafe boundaries, memory safety, concurrency hazards, FFI ABI, panic-DoS, and async runtime bugs.
references:
  - references/upstream-full.md
---

# Rust Security Review (Core Checklist)

## When to Use / NOT to Use
- **Use:** Rust crates, services, or WASM/FFI codebases (with `Cargo.toml` / `*.rs`).
- **Do NOT use:** Pure C/C++ (`c-review`), smart contracts (Solana/NEAR/Ink!), kernel drivers without userspace allocator, or key zeroization audits (`zeroize-audit`).

## Core Security Focus
1. **`unsafe` & Memory Safety:** Verify every `unsafe` block/fn/impl/trait has documented invariants, sound lifetimes, no UAF/double-free/uninit reads, and safe `Vec::set_len` / union / slice indexing.
2. **FFI & ABI:** Check `extern "C"`, `#[repr(C|transparent|packed)]`, `CString`/`CStr`, null/alignment/length checks, and panic-across-FFI UB.
3. **Concurrency & Atomics:** Audit `Send`/`Sync` impls, lock ordering (ABBA deadlocks), `Ordering` on `Atomic*`, `UnsafeCell`, and `mmap`/shared memory.
4. **Panic-DoS & Async:** Flag reachable `unwrap()`/`expect()`/slicing on untrusted input, drop-panics, blocking calls on async executors, and lock guards held across `.await`.

## Execution Checklist & Guardrails
- Never skip clusters just because `unsafe` looks rare or the borrow checker passed; pure safe Rust still has panic-DoS and logic/concurrency bugs.
- Probe capabilities cleanly (`rg` or `grep -E`), keep `finding_scope_root` separate from read-only `context_roots`, and never drop partial/failed findings silently.
- Output structured findings (severity, exact file:line, root cause, minimal patch).

> **Deep Reference:** For full multi-subagent orchestration scripts, Phase 0–8 flags, regex probes, and SARIF reporting, read [references/upstream-full.md](references/upstream-full.md).
