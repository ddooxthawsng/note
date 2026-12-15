---
name: java-springboot
profile: stack-specific
stack: java
description: Spring Boot 3/4 application patterns: constructor DI, record DTOs, @Valid & ProblemDetail, RestClient, Boot 3 vs 4 Jackson, Virtual Threads, Outbox, proxies, and slice-test isolation.
references:
  - references/upstream-full.md
---

# Spring Boot 3/4 Application Development (Core Checklist)

## 1. Structure, Validation & REST Boundaries
- **Package by feature & Constructor DI:** Controllers return `record` DTOs/responses, never JPA entities; services own `@Transactional` boundaries.
- **Validation & RFC 7807 Errors:** Apply Jakarta Bean Validation (`@Valid`, `@NotBlank`, `@Size`) on request records and centralize error mapping in one `@RestControllerAdvice` returning `ProblemDetail`. JSpecify annotations document nullability only and do not validate.
- **Spring Boot 3 vs 4 / HTTP Clients:** Use `RestClient` or declarative `@HttpExchange` HTTP interfaces; note Boot 4 uses Jackson 3 (`tools.jackson.databind.*`, `JsonMapper`) while Boot 3 uses Jackson 2 (`com.fasterxml.jackson.databind.*`, `ObjectMapper`). Keep secrets externalized via `@ConfigurationProperties` and environment placeholders.

## 2. Virtual Threads, Messaging, Outbox & Proxies
- **Java 21–23 Virtual Threads:** With `spring.threads.virtual.enabled=true`, avoid blocking I/O inside `synchronized` (pins carrier threads; prefer `ReentrantLock` per JEP 491).
- **Messaging & Transactional Outbox:** Persist outbox events in the same database transaction as domain changes and relay asynchronously to Kafka/AMQP; pair `@Cacheable`, `@Scheduled`, and `@Async` with idempotent handlers.
- **Spring AOP Proxy Traps:** `@Transactional`, `@Cacheable`, and `@Async` work via proxies — they do nothing on self-invocation or `private`/`final` methods; always call through an injected bean.
- **Slice-Test Gotcha:** Place `@EnableJpaAuditing`, `@EnableCaching`, `@EnableAsync`, and `@EnableScheduling` on dedicated `@Configuration` classes rather than `@SpringBootApplication`, or slices like `@DataJpaTest` fail; `@Import` them explicitly when needed.

## Selective Deep Reference (`references/upstream-full.md` — DO NOT bulk-read)
Open only the topic section you need (grep `^# ` or `^## `):
- **Data access, JPA/JDBC, Flyway/Liquibase & N+1:** `data` section
- **Controllers, `ProblemDetail`, `RestClient` & OpenAPI:** `rest-api` section
- **Kafka/AMQP, Caffeine cache, Virtual Threads & Outbox:** `messaging-caching` section
- **`@ConfigurationProperties`, profiles, secrets & Testcontainers:** `configuration` section
- **AOT, AppCDS & GraalVM startup tuning:** `aot-and-startup` section
> Reference file: [references/upstream-full.md](references/upstream-full.md)
