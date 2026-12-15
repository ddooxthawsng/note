---
name: angular-developer
profile: stack-specific
stack: angular
description: Official Google Angular guidelines covering Standalone Components, OnPush, Signals (signal/computed/linkedSignal/resource/httpResource), inject(), @if/@for/@defer control flow, typed forms, routing, and ng build verification.
references:
  - references/upstream-full.md
---

# Angular Modern Development (Core Checklist)

## 1. Standalone, Change Detection & Modern DI
- **Check `package.json` Angular Version First:** Match syntax to the repo's exact Angular major (v17–v21+).
- **Standalone & `OnPush` by Default:** Use standalone components, directives, and pipes (`ChangeDetectionStrategy.OnPush`); do not introduce new `NgModule`s unless required by legacy host code.
- **Function-Based APIs:** Inject dependencies via `inject(MyService)` instead of constructor parameter injection. Use signal inputs/outputs/queries: `input()`, `input.required()`, `output()`, `model()`, `viewChild()`, `contentChild()`.

## 2. Signals, RxJS Interop & Template Hygiene
- **Signals for State:** Use `signal()` for mutable state, `computed()` for pure derivations, `linkedSignal()` for resettable derived state, and `resource()` / `httpResource()` for reactive async data. Reserve `effect()` strictly for imperative DOM/storage sync (never mutate unrelated state cascades inside `effect`).
- **RxJS Cleanup:** Use RxJS for event streams/complex concurrency, bridging with `toSignal()` / `toObservable()` and cleaning manual subscriptions via `takeUntilDestroyed()`.
- **Built-In Control Flow & Fast Templates:** Use `@if`, `@for (item of items(); track item.id)`, `@switch`, and `@defer` (never legacy `*ngIf`/`*ngFor`). Never run expensive array filtering/sorting/object literals directly in template expressions — move to `computed()` or pure pipes.

## 3. Forms, Routing, Styling & Verification
- **Forms & HTTP:** Use strictly typed Reactive Forms (or Signal Forms on v22+); wire functional `HttpInterceptorFn`, `CanActivateFn`, and lazy `loadComponent` / `loadChildren` routes.
- **Styling & Layout:** Prefer CSS custom properties / design tokens over `::ng-deep` and `!important`; keep table headers and modal footers sticky with scrollable bodies on dense enterprise views.
- **Mandatory Build Gate:** Always run `ng build` (plus repo lint/tests) and fix compiler/template type errors before reporting completion.

## Selective Deep Reference (`references/upstream-full.md` — ~12 KB, DO NOT bulk-read)
Open only the section you need (grep `^## ` or read a narrow line range):
- **Angular CLI / Signals / SSR / Aria headless patterns & reference map:** [references/upstream-full.md](references/upstream-full.md)
