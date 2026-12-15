---
name: oracle-jpa-liquibase
profile: stack-specific
stack: oracle
description: Official Oracle Database rules for Spring Data JPA + ojdbc11, HikariCP, Hibernate OracleDialect, Liquibase schema migrations, and Oracle SQL injection avoidance.
references:
  - references/upstream-full.md
---

# Oracle Database: Spring Data JPA, Liquibase & SQL Security (Core Checklist)

## 1. Spring Data JPA & Hibernate on Oracle
- **Driver & Dialect:** Use `com.oracle.database.jdbc:ojdbc11` (`oracle.jdbc.OracleDriver`) and `org.hibernate.dialect.OracleDialect`. Size HikariCP pool bounds and timeouts explicitly for Oracle sessions.
- **Hibernate Oracle Settings:** Set `spring.jpa.open-in-view=false` and `spring.jpa.hibernate.ddl-auto=validate` when Liquibase manages DDL. Prefer Oracle `SEQUENCE` generators (with matching `allocationSize`) and enable `hibernate.jdbc.batch_size`, `order_inserts=true`, and `order_updates=true` for bulk writes.
- **Oracle Data Types & Calls:** Handle Oracle `VARCHAR2`, `NUMBER`, `CLOB`/`BLOB`, JSON, and stored procedures using dialect-aware mappings cleanly within transactional boundaries.

## 2. Liquibase Schema Migrations for Oracle
- **Versioned Changesets Only:** Manage all DDL via immutable Liquibase changesets tracked in `DATABASECHANGELOG` and locked with `DATABASECHANGELOGLOCK` — never run ad-hoc DDL against production.
- **Oracle DDL & PL/SQL Packaging:** Explicitly manage Oracle sequences, triggers, constraints, character semantics, and PL/SQL blocks with clean changeset preconditions and rollback paths in CI/CD pipelines.

## 3. Oracle SQL Injection Avoidance
- **Bind Variables Everywhere:** Always bind values with named parameters (`:param`) or JDBC `?` placeholders in JPQL, native SQL, and PL/SQL `EXECUTE IMMEDIATE ... USING`; never concatenate untrusted input.
- **Dynamic Structure Allowlists:** Whenever table names, column names, or `ORDER BY` directions are dynamic, enforce strict Java allowlist maps or `DBMS_ASSERT` validation in PL/SQL.

## Selective Deep Reference (`references/upstream-full.md` — DO NOT bulk-read)
Open only the Oracle guide you need (grep `^# ` or `^## `):
- **`Spring Data JPA + Oracle Database`:** `ojdbc11`, HikariCP, sequences, LOBs, JSON & stored procedures
- **`Schema Migrations for Oracle DB`:** Liquibase changelog structure, Oracle DDL, sequences, triggers & CI/CD
- **`SQL Injection Avoidance`:** Bind parameters, PL/SQL `USING`, and `DBMS_ASSERT` allowlists
> Reference file: [references/upstream-full.md](references/upstream-full.md)
