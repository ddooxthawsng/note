import type { SkillItem } from './types.ts'

export const SEEDED_CUSTOM_SKILLS: SkillItem[] = [
  {
    id: 'custom-java-spring-boot',
    slug: 'java-spring-boot',
    scope: 'custom',
    name: 'Java 21 & Spring Boot 3',
    repoUrl: '',
    skillMdUrl: '',
    source: 'custom',
    category: 'Custom',
    profile: 'stack-specific',
    stack: 'java',
    triggers: ['spring-boot', 'java21', 'archunit', 'outbox'],
    conflictsWith: [],
    summary: 'Spring Boot 3 + Java 21 DI, Virtual Threads, @Valid, ArchUnit & Outbox',
    trigger:
      'Viết/review Java 21 + Spring Boot 3: Constructor DI, Virtual Threads, Jakarta @Valid, ArchUnit Port/Adapter & Outbox.',
    description:
      'Pure Java 21 and Spring Boot 3 rules: constructor DI, Virtual Threads safety, Jakarta boundary validation, ArchUnit ports, and Transactional Outbox.',
    tags: ['custom', 'java', 'spring-boot', 'archunit', 'outbox'],
    defaultSelected: true,
    cachedSkillMd: `---
name: java-spring-boot
profile: stack-specific
stack: java
description: Spring Boot 3 + Java 21 specifics: @RequiredArgsConstructor DI, Virtual Threads locking rules, Jakarta @Valid boundary constraints, ArchUnit Port/Adapter isolation, Transactional Outbox, and JDK 21 Javadoc.
---

# Java 21 & Spring Boot 3 Rules (Delta Only)

## 1. DI, Port/Adapter (\`ArchUnit\`) & Local Bootability
- **Constructor DI:** \`@RequiredArgsConstructor\` + \`private final\` fields (no field/setter \`@Autowired\`). Explicit constructor only when reading \`@Value\` or validating args.
- **Port/Adapter Isolation:** \`controller/\`, \`service/\`, \`model/\` never import Kafka/Redis/S3/HTTP SDKs directly; declare domain \`*Port\` in \`service/\` and \`*Adapter\` in \`integration/\`.
- **Java \`record\` DTOs:** Use \`*Request\` / \`*Response\` records at HTTP boundaries (no \`*DTO\` suffix, no leaked JPA entities); map via stateless \`@Component\` \`*Mapper\` without DB queries inside mappers.
- **Infra Flags:** Split \`application-<infra>.yml\` with \`\${ENV_VAR:local_default}\`. Gate external brokers/workers (\`Redis\`, \`Kafka\`, \`S3\`, \`@Scheduled\`) via \`@ConditionalOnProperty\` or \`enabled\` flags so local dev/tests boot standalone.

## 2. Java 21 Virtual Threads & Concurrency
- With \`spring.threads.virtual.enabled=true\`, **never wrap blocking I/O inside \`synchronized\`** (pins carrier threads) — use \`ReentrantLock\` if locking is needed.
- MDC (\`correlationId\`) does not cross threads automatically; propagate explicitly with \`MDC.putCloseable\` in async/scheduled workers.

## 3. Jakarta \`@Valid\` Boundary Rules ("Block, Never Guess")
- Pair \`@NotBlank\`/\`@NotNull\` **with** \`@Size\`/\`@Pattern\` on required fields (\`@Pattern\` ignores \`null\`; never end required regex with \`?\`).
- **No Silent Service Defaulting:** Never mask missing required HTTP fields with \`x != null ? x : DEFAULT\` in services. Bind IDs directly as \`UUID\`; validate dynamic \`JsonNode\` shape via \`@AssertTrue\`; set \`@JsonIgnoreProperties\` explicitly.
- Pair \`trim()\` uniqueness checks with a DB \`UNIQUE\` constraint mapping \`DataIntegrityViolationException -> 409\`.

## 4. Transactional Outbox & Atomic \`AuditPort\`
- **Never call Kafka/HTTP inside \`@Transactional\`:** Write \`<feature>_outbox\` in the **same DB transaction**; poll bounded batches (\`limit 50\`) in a worker with exponential backoff -> \`dead_lettered_at\` after \`MAX_RETRIES\`; use manual Kafka ack (\`enable-auto-commit=false\`) after idempotent state checks.
- **Atomic Audit:** Record privileged **writes** (never routine \`GET\`s) via \`AuditPort\` in the **same business transaction** (no \`@Async\`/\`AFTER_COMMIT\`); store only changed \`old\`/\`new\` diffs (normalize \`"" -> null\`) and enforce parent resource ACL on audit history reads.

## 5. Java Hygiene & JDK 21 Javadoc
- Mandatory \`{}\` braces on all \`if/else/for/while\`; \`<= 4\` params (group clumps into \`record\`); \`Set.copyOf\` over \`List.contains\` in loops; \`LinkedHashMap\` when order matters (\`Map.of\` randomizes order).
- **JDK 21 Javadoc:** Use \`/** ... */\` + \`{@code}\` (**never \`///\`** — JEP 467 requires JDK 23, silently dropped on JDK 21). Write self-contained *why* explanations; never put internal doc IDs (\`SRS L###\`) in code or public \`@Schema/@Operation\`.
`,
  },
  {
    id: 'custom-oracle-jpa-liquibase',
    slug: 'oracle-jpa-liquibase',
    scope: 'custom',
    name: 'Oracle 19c, JPA & Liquibase',
    repoUrl: '',
    skillMdUrl: '',
    source: 'custom',
    category: 'Custom',
    profile: 'stack-specific',
    stack: 'oracle',
    triggers: ['oracle', 'liquibase', 'jpa', 'hibernate'],
    conflictsWith: [],
    summary: 'Hibernate 6, Liquibase validate, Oracle 19c traps & safe .sql binding',
    trigger:
      'Làm việc với Oracle 19c, JPA/Hibernate 6, Liquibase (ddl-auto=validate) hoặc custom JDBC/SQL resource.',
    description:
      'Oracle 19c, Hibernate 6, Liquibase schema validation, and dual-boundary classpath SQL execution rules.',
    tags: ['custom', 'oracle', 'jpa', 'hibernate', 'liquibase', 'sql'],
    defaultSelected: true,
    cachedSkillMd: `---
name: oracle-jpa-liquibase
profile: stack-specific
stack: oracle
description: Hibernate 6 + Liquibase (ddl-auto=validate) + Oracle 19c traps + classpath .sql value-vs-structure dual-boundary rules.
---

# Oracle 19c, Hibernate 6 & Liquibase Rules (Delta Only)

## 1. Hibernate 6 Entities, Locking & Transactions
- **Aggregate-Only JPA Relations:** \`@Getter\` + \`protected\` ctor + static factory/domain methods (no public \`@Setter\` on invariants). Use \`@ManyToOne\`/\`@OneToMany\` **only** inside the same lifecycle aggregate; keep cross-module & IAM user IDs as bare \`UUID\`/\`String\` (no user FK); store files in object storage via \`file_id\`, never DB \`BLOB\`/\`CLOB\`.
- **Optimistic Lock & UUID Batching:** Compare versions with \`expectedVersion.equals(entity.getVersion())\` (**never \`!=\` on boxed \`Long\` > 127**) -> \`409\`. Use Java-generated UUIDs (UUID v7) to preserve JDBC batching (**never \`IDENTITY\`**); \`flush()/clear()\` every ~500 rows.
- **\`open-in-view: false\`:** Map entities to \`record\` DTOs inside \`@Transactional\` (\`readOnly = true\` for reads); keep HTTP/CPU work outside \`@Transactional\`; fetch graphs via \`@EntityGraph\`/\`JOIN FETCH\`; always add unique \`id\` tie-breaker on \`0-based\` \`Page<T>\` sorts.

## 2. Liquibase (\`ddl-auto=validate\`) & Oracle 19c Traps
- Every schema change requires a new immutable Liquibase changeset (no hardcoded schema names).
- **Oracle 19c Specifics:**
  1. **\`''\` is \`NULL\`:** Never use \`DEFAULT ''\` on \`NOT NULL\` or \`= ''\`; check blank strings with \`coalesce(length(trim(col)), 0) = 0\`.
  2. **19c Syntax Only:** \`VARCHAR2(n CHAR)\`, \`NUMBER(1) + CHECK\` for boolean, \`SYSTIMESTAMP\`, \`OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY\` (no 21c \`JSON\`/\`BOOLEAN\` types, no \`LIMIT\`).
  3. **UUID & JSON:** Set \`hibernate.type.preferred_uuid_jdbc_type: NVARCHAR\` (\`NVARCHAR2(64)\`; bind \`uuid.toString()\` in JDBC). Map JSON as \`@JdbcTypeCode(SqlTypes.JSON) JsonNode\` without \`columnDefinition\` (\`BLOB\` + \`CHECK (col IS JSON)\`; read UTF-8 \`byte[]\` in JDBC; index via \`JSON_VALUE\`).
  4. **PL/SQL Seed Blocks:** Split \`/*\`, \`--\`, \`\${\` and escape \`\\'\` via \`CHR(92)\` so Liquibase's splitter does not truncate blocks.

## 3. Classpath \`.sql\` Value vs Structure Dual-Boundary
- Load immutable \`src/main/resources/sql/<module>/<query>.sql\` templates once at repository startup (fail fast if missing or unreplaced placeholders remain).
- **Values:** Bind exclusively via named parameters \`:param\`; escape \`LIKE\` wildcards (\`%\`, \`_\`) and the escape char itself matching \`ESCAPE\`.
- **Structure:** Resolve sort columns, directions, and dynamic filter columns strictly via **hardcoded Java allowlist maps** (never concatenate client strings or DB/JSON config keys; share identical visibility predicates across \`SELECT\` and \`COUNT\`).
`,
  },
  {
    id: 'custom-docx-template-tagging',
    slug: 'docx-template-tagging',
    scope: 'custom',
    name: 'DOCX Template Tagging',
    repoUrl: '',
    skillMdUrl: '',
    source: 'custom',
    category: 'Custom',
    profile: 'stack-specific',
    stack: 'docx',
    triggers: ['docx', 'word-template', 'bieu-mau', 'doc-tags'],
    conflictsWith: [],
    summary: 'Parse Word XML runs/merged tables & inject {{tag}} placeholders safely',
    trigger:
      'Đọc biểu mẫu Word (.docx), gom XML run, xử lý bảng gộp và gắn tag {{tag}} / {{rowTag}} để xuất văn bản/báo cáo.',
    description:
      'Inspects DOCX OpenXML structure (split runs, merged cells, checkboxes) and injects scalar/table template tags safely.',
    tags: ['custom', 'docx', 'word', 'template', 'reporting'],
    defaultSelected: true,
    cachedSkillMd: `---
name: docx-template-tagging
profile: stack-specific
stack: docx
description: Inspect Word (.docx) OpenXML structure, coalesce fragmented <w:r> runs, handle merged cells and checkboxes, inject {{tag}} / {{rowTag}} placeholders safely, and output a Tag-to-Data mapping table.
---

# DOCX OpenXML Inspection & Placeholder Tagging

## 1. Safe Reading & XML Run Coalescing
- Convert legacy binary \`.doc\` to a separate \`.docx\` copy first (never rename extensions or overwrite the original file).
- Traverse \`word/document.xml\` (and business headers/footers) in document order via a DOCX tool or Python \`zipfile\` + \`xml.etree.ElementTree\`:
  1. **Coalesce \`<w:r>\` Runs First:** Word splits phrases and dotted blanks (\`..........\`) across multiple \`<w:r>\` runs; merge paragraph runs before matching fill-in regions, and edit only target spans (never regex-replace raw XML globally).
  2. **Controls & Merged Tables:** Handle \`<w:sdt>\`, \`<w14:checkbox>\`, \`☐/☑\`, \`<w:gridSpan>\`, and \`<w:vMerge>\` — **never duplicate tags in continuation cells of merged spans**.

## 2. Tagging Rules
- **Scalar Fields:** Replace label blanks (\`Tên dự án: ..........\`) with \`{{camelCaseTag}}\` matching DTO fields; preserve static letterhead/motto, TOC dot leaders, and wet-signature blocks.
- **Tables:** Use 1 template row with \`{{<tableName>Row}}\` + per-cell \`{{colTag}}\` for dynamic rows; keep summary/total formulas in backend code. Use \`{{...}}\` consistently (never mix \`\${...}\`; pass \`[]\` instead of \`null\` for empty tables).

## 3. Verification & Handoff
- Re-parse output \`.docx\` ZIP + XML + relationships; verify zero leftover dots in tagged fields and zero unmapped tags.
- Deliver a \`Tag | Kind (Scalar/Row) | DTO Source / Format | Notes\` table plus skipped static regions and merged-cell caveats.
`,
  },
]
