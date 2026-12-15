---
name: java-hibernate-jpa
profile: stack-specific
stack: java
description: Hibernate 6/7 & Jakarta Persistence rules: N+1 prevention, explicit LAZY, SEQUENCE/UUID batching, safe equals/hashCode, cascades, stable pagination, locking, and schema validation.
references:
  - references/upstream-full.md
---

# Hibernate ORM & Jakarta Persistence (Core Checklist)

## 1. Stack Detection & Fetching Discipline
- **Detect Version First:** Inspect `pom.xml`/`build.gradle` for `hibernate-core` (Hibernate 6/7 uses `jakarta.persistence`) and enable SQL logging/statistics in tests to measure statement counts before optimizing.
- **Explicit `LAZY` & N+1 Prevention:** `@ManyToOne` and `@OneToOne` default to `EAGER` — explicitly declare `fetch = FetchType.LAZY`. Choose fetching per query (`JOIN FETCH` or `@EntityGraph`), never global `EAGER`.
- **Disable OSIV & Never Leak Entities:** Set `spring.jpa.open-in-view=false`; return DTOs/records or projections from read endpoints rather than detached entities or lazy proxies.

## 2. Identifiers, Batching & Entity Safety
- **IDs & JDBC Batching:** Use `SEQUENCE` (pooled optimizer with `allocationSize` matching DB increment) or time-ordered UUIDs; avoid `IDENTITY` when insert batching matters. Flush and clear persistence context periodically in bulk loops.
- **Entity Design & Equality:** Avoid Lombok `@Data`, `@EqualsAndHashCode`, and `@ToString` over associations; implement `equals`/`hashCode` consistently across transient and persistent states.
- **Cascades & Collections:** Never put `CascadeType.REMOVE`/`ALL` on `@ManyToOne` or `@ManyToMany`; reserve `orphanRemoval` for true parent-owned children; use `Set` for `@ManyToMany`.

## 3. Pagination, Transactions & Schema Validation
- **Safe Pagination:** Always specify a deterministic `ORDER BY` with a unique ID tiebreaker; never combine `setMaxResults`/pagination with collection `JOIN FETCH` (triggers `HHH90003004` in-memory paging).
- **Transactions & Schema Validation:** Keep transactions short at the service boundary (no remote HTTP/RPC inside); enforce `hibernate.hbm2ddl.auto=validate` (or `none`) alongside Flyway/Liquibase migrations in production.

## Selective Deep Reference (`references/upstream-full.md` — DO NOT bulk-read)
Open only the section matching your symptom (grep `^# ` or `^## `):
- **N+1 fixes, OSIV & DTO projections:** `fetching-and-n-plus-one` section
- **ID strategies, `equals`/`hashCode`, Lombok & converters:** `identifiers-and-entity-design` section
- **Bidirectional helpers, cascades & collections:** `associations-and-cascade` section
- **Offset/keyset pagination, JDBC batching & `StatelessSession`:** `queries-pagination-batching` section
- **Optimistic/pessimistic locking & L2 cache:** `locking-transactions-caching` section
- **Hibernate 5/6/7 differences & SQL statistics:** `tooling-and-versions` section
> Reference file: [references/upstream-full.md](references/upstream-full.md)
