---
name: react-testing
profile: stack-specific
stack: react
description: React component and hook testing with React Testing Library, Vitest/Jest, MSW network mocking, and axe accessibility assertions.
references:
  - references/upstream-full.md
---

# React Testing (Core Checklist)

## 1. Query Priority & User-Centric Tests
- Test behavior from the user's perspective, not component internals or implementation state.
- Follow RTL query priority strictly: **`getByRole`** (with `name`) → `getByLabelText` → `getByPlaceholderText` → `getByText` → `getByTestId` (last resort only).
- Simulate real interactions via `@testing-library/user-event` (`const user = userEvent.setup(); await user.click(...)`), not `fireEvent`.

## 2. Async, MSW Mocking & Hooks
- Use `findBy*` or `waitFor` for async UI updates; never use arbitrary timeouts/sleeps.
- Mock HTTP boundaries cleanly with **MSW** handlers + per-test `server.use(...)` overrides for error/edge states instead of mocking `fetch`/`axios` internals.
- Wrap components under test with a shared `renderWithProviders` helper (Router, QueryClient with `retry: false`, Theme/Store); test custom hooks via `renderHook`.

## 3. Accessibility & Test Boundaries
- Add `jest-axe` / `vitest-axe` checks on interactive forms, dialogs, and navigation.
- Avoid brittle large snapshot tests; keep unit/RTL for component logic and delegate multi-page flows/auth/routing to Playwright E2E.

## Selective Deep Reference (`references/upstream-full.md` — ~13 KB, DO NOT bulk-read)
Open only the section you need (grep `^## ` or read a narrow line range):
- **MSW setup, Suspense & ErrorBoundary examples:** `## Network Mocking with MSW` / `## Examples`
- **Anti-patterns & coverage targets:** `## Anti-Patterns` / `## Coverage Targets`
> Reference file: [references/upstream-full.md](references/upstream-full.md)
