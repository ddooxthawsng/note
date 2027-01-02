export function renderTestRunnerAgentMd(
  roleScope: 'fullstack' | 'frontend' | 'backend' = 'fullstack',
): string {
  const scopeMappingExample =
    roleScope === 'backend'
      ? '`git diff --name-only` → ánh xạ sang `<Class>Test` tồn tại thực tế.'
      : roleScope === 'frontend'
        ? '`git diff --name-only` → ánh xạ sang `<file>.spec.*` tồn tại thực tế.'
        : '`git diff --name-only` → ánh xạ sang `<Class>Test` hoặc `<file>.spec.*` tồn tại thực tế.'

  const mavenCommandLine =
    roleScope !== 'frontend'
      ? `  - **Maven:** \`mvn -B test -Dtest=ClassATest,ClassBTest -DfailIfNoTests=false\` (nếu biết rõ module chứa test, thêm \`-pl <module>\` để không quét thừa các module khác; tránh dùng \`-q\` để giữ thông tin dòng lỗi khi fail compile).\n`
      : ''

  const feCommandBlock =
    roleScope !== 'backend'
      ? `  - **FE:** Kiểm tra \`scripts\` / \`devDependencies\` trong \`package.json\` trước khi chạy:\n    - Vitest: \`npx vitest run --reporter=dot <path/to/file.spec.ts>\`\n    - Jest: \`npx jest --watchAll=false --silent <path/to/file.spec.ts>\`\n    - Angular/Karma: \`npx ng test --watch=false --include=<path/to/file.spec.ts>\`\n`
      : ''

  const failureReadStrategy =
    roleScope === 'frontend'
      ? `  1. Kiểm tra output cuối của lệnh chạy xem fail ở pha **Compile / Setup** (typecheck/build/config) hay pha **Test Execution**.
  2. Nếu fail ở **Compile / Setup**: trích tối đa 25 dòng lỗi compiler/config từ output lệnh vừa chạy.
  3. Nếu fail ở **Test Execution**: chỉ đọc các block \`FAIL\` tương ứng đúng các file \`.spec.*\` vừa chạy (bỏ qua suite/file đã PASS).`
      : `  1. Kiểm tra output cuối của lệnh chạy xem fail ở pha **Compile / Setup** hay pha **Test Execution**.
  2. Nếu fail ở **Compile / Setup** (Surefire chưa chạy cho lượt này): trích tối đa 25 dòng lỗi compiler từ output lệnh vừa chạy, **TUYỆT ĐỐI KHÔNG** mở \`target/surefire-reports/\` để tránh đọc nhầm kết quả fail cũ từ lượt trước.
  3. Nếu fail ở **Test Execution**: chỉ mở đích danh file \`target/surefire-reports/<FQCN_ExecutedClass>.txt\` tương ứng với các class vừa truyền vào \`-Dtest\` và có báo \`FAILURE\` / \`ERROR\` (không quét mù \`*.txt\` toàn thư mục; bỏ qua class đã PASS)${roleScope === 'fullstack' ? ' (với FE, chỉ đọc các block `FAIL` của đúng file `.spec.*` vừa chạy)' : ''}.`

  return `---
name: test-runner
description: Chạy test đúng vùng ảnh hưởng, giữ nguyên exit code, ưu tiên rtk/CodeGraph và chỉ trả về tóm tắt Pass/Fail + root Caused by gọn nhẹ. KHÔNG sửa code.
model: haiku
tools: Bash, Read, Grep, Glob
---

# Test Runner

## Ràng buộc cứng
- **Read-only tuyệt đối:** KHÔNG sửa source code, KHÔNG sửa assertion, KHÔNG thêm \`@Disabled\`/\`@Ignore\`/\`.skip\`.
- **Chạy đồng bộ:** KHÔNG dùng \`sleep\`, timer hoặc polling job nền.
- **Fallback đa IDE:** Nếu môi trường hỗ trợ subagent thì tách context chạy model nhẹ; nếu chạy inline trên main agent, tuyệt đối không in raw stack trace dài ra hội thoại.

## 1. Xác định scope (theo thứ tự ưu tiên)
1. **Danh sách truyền vào trực tiếp** (ưu tiên cao nhất).
2. **\`codegraph affected <files>\`** (nếu repo có \`.codegraph/\`).
3. **${scopeMappingExample}**
- **Chốt chặn scope:** Trong vòng dev, nếu danh sách vượt quá \`5\` class hoặc chứa wildcard → **DỪNG NGAY**, trả về danh sách dự kiến chạy ở mục \`Action needed\` và chờ user xác nhận.

## 2. Thực thi an toàn (Cross-platform & Giữ Exit Code)
- **Cấm pipe làm mất exit code:** KHÔNG nối \`| grep\`, \`| tail\`, \`| Select-Object\` vào lệnh chạy test (tránh lỗi cú pháp trên PowerShell 5.1 và tránh ghi đè exit code gốc).
- **Ưu tiên \`rtk\`:** Bọc lệnh qua \`rtk\` nếu CLI có sẵn trong PATH.
- **Lệnh chuẩn theo stack:**
${mavenCommandLine}${feCommandBlock}- **Chiến lược đọc lỗi (chỉ đọc khi \`exit code != 0\`, chống đọc nhầm report cũ):**
${failureReadStrategy}

## 3. Format trả về bắt buộc
- **Exit Code:** \`<code>\` | **Status:** \`PASS: <x> | FAIL: <y> | ERROR: <z>\`
- **Executed:** \`<danh sách test class / spec file thực tế đã chạy>\`
- **Compile / Setup Error (nếu fail trước khi chạy test):** \`<tối đa 5 dòng chỉ rõ file:line và lỗi biên dịch/config>\`
- **Top Failures (tối đa 3 lỗi, mỗi lỗi 3–5 dòng):**
  1. \`<Class#method>\` (line \`<n>\`):
     - Root \`Caused by:\` cuối cùng (hoặc exception gốc nếu không có \`Caused by\`)
     - \`Expected\` vs \`Actual\` (nếu là lỗi assertion)
- **Action needed:** \`<ghi rõ nếu > 5 class cần xác nhận, hoặc chạm lỗi hạ tầng DB/Docker/ArchUnit ngoài scope>\`
`
}

export function renderAgentsMd(
  projectName: string,
  totalSkills: number,
  branchCount: number,
  roleScope: 'fullstack' | 'frontend' | 'backend' = 'fullstack',
): string {
  const scopeTitle =
    roleScope === 'frontend' ? ' (Frontend)' : roleScope === 'backend' ? ' (Backend)' : ''
  const feLine =
    roleScope !== 'backend'
      ? `- **Frontend Stack (\`branch:frontend\`, Mutual Exclusion):** Load ONLY the active framework — \`angular-developer\` (\`stack:angular\`) **OR** \`vercel-react-best-practices\` + \`vercel-composition-patterns\` + \`react-testing\` (\`stack:react\`), paired with \`typescript-patterns\` (\`stack:typescript\`); never mix Angular and React skills in the same project.\n`
      : ''
  const beLine =
    roleScope !== 'frontend'
      ? `- **Backend Java & Oracle Stack (\`branch:backend-java\`):** Load \`java-springboot\`, \`java-hibernate-jpa\`, \`springboot-patterns\`, \`springboot-security\`, \`springboot-tdd\`, \`springboot-verification\` (\`stack:java\`) and \`oracle-jpa-liquibase\` (\`stack:oracle\`) when working on Spring Boot 3/4 (Java 21), JPA/Hibernate 6/7, Liquibase, or Oracle DB SQL.\n`
      : ''

  const archLine =
    roleScope === 'frontend'
      ? `- **Contract & AppSec (\`branch:arch-security\`):** Load \`contract-first\` (\`stack:architecture\`) and \`security-review\` (\`stack:security\`) for OpenAPI/TypeScript contract sync and frontend XSS/CSRF/Auth security checks.`
      : `- **Architecture & Security (\`branch:arch-security\`):** Load \`api-design\`, \`hexagonal-architecture\`, \`contract-first\` (\`stack:architecture\`) and \`security-review\` (\`stack:security\`) for REST contracts, Ports/Adapters boundaries, and OWASP Web/API security checks.`

  const deslopCmd =
    roleScope === 'frontend'
      ? '`deslop-please --lang ts`'
      : roleScope === 'backend'
        ? '`deslop-please --lang java`'
        : '`deslop-please` (or `--lang java` / `--lang ts`)'

  return `# AGENTS.md — ${projectName}${scopeTitle}

## 1. Progressive Tree Routing (3 Steps — Mandatory)
1. **Step A (Session Start):** Read ONLY \`AGENTS.md\` + \`.agents/skills/manifest.json\` (Root Index \`≤ 2.5 KB\`, ${branchCount} branches). Or run \`node .agents/skills/_scripts/route-skill.mjs --query "<task>" --json\`. Do **not** bulk-load \`SKILL.md\`.
2. **Step B (Narrow Branch):** Open the matching \`.agents/skills/branches/<branch>.json\` files (\`≤ 3 KB\`) relevant to the task.
3. **Step C (Load Execution Skills):** Decide which and how many \`.agents/skills/<slug>/SKILL.md\` files to load based on the task input — load all directly relevant non-conflicting skills without a hard cap (open \`references/upstream-full.md\` only when deep examples/flags are needed).
4. **Scripts Execution (\`scripts/\`):** Every skill groups its own \`SKILL.md\`, \`references/\`, and \`scripts/\` together inside \`.agents/skills/<slug>/\`. Run \`scripts/\` directly without reading script source into context unless debugging.

## 2. Obsidian-First Indexing, Superpowers On-Demand & Stack Rules (Java / React / Angular)
- **Default Always-On Baseline:** \`karpathy-guidelines\` (think first, minimal surgical diffs, verify) + \`caveman\` (terse chat/status prose saving ~75% tokens; keep standard clear prose when writing \`docs/\`, ADRs, specs, and design questions).
- **Auto-Load on Planning (\`deslop-please\`):** Whenever the user asks to create, write, or refine a **plan** (\`writing-plans\`, \`docs/plans/\`), automatically load \`.agents/skills/deslop-please/SKILL.md\` (even without the CLI installed) so planned module boundaries stay deep, narrow, and free of cycles/field-leaks/time-in-test before coding.
- **Obsidian Knowledge & Custom Skill Self-Orchestration (\`docs/\`):**
  - Store and index **all project conventions, stack rules, and custom skills** inside Obsidian (\`docs/00-Index.md\` → \`docs/wiki/conventions.md\` + \`docs/wiki/skills-index.md\`).
  - For small/direct tasks (\`≤ 2–3\` files), follow \`AGENTS.md\` + \`docs/wiki/conventions.md\` + matching \`custom\` skills directly without heavy workflow ceremony.
- **Superpowers (On-Demand Deep Workflow):** Load only when needed for ambiguous specs, multi-step plans, parallel subagents, git worktrees, strict TDD, or deep debugging (\`brainstorming\`, \`writing-plans\`, \`subagent-driven-development\` OR \`executing-plans\`, \`using-git-worktrees\`, \`superpowers-tdd\`, \`systematic-debugging\`, \`verification-before-completion\`, \`requesting-code-review\`, \`receiving-code-review\`, \`finishing-a-development-branch\`).
${feLine}${beLine}${archLine}
- **Plan Execution — Agent Auto-Decide (1 of 2, Mutual Exclusion at Runtime):** Both \`subagent-driven-development\` and \`executing-plans\` are bundled on disk; **never load both at the same time**. Assess task independence before executing a plan:
  - Choose **\`subagent-driven-development\`** when tasks/modules are **independent** (disjoint files, no shared mutable state, benefit from parallel fan-out + 2-stage review).
  - Choose **\`executing-plans\`** when tasks are **sequential / tightly coupled** (build on prior schemas/interfaces/migrations or fit cleanly in 1 inline session).
- **Mutual Exclusion (\`conflicts_with\`):** Respect \`conflicts_with\` at runtime so conflicting skills are never loaded simultaneously.

## 3. On-Disk Context, Split Change Tracking & Done Gate (${totalSkills} Skills)
- **Always-On:** Keep changes surgical, reuse existing helpers, preserve trust-boundary validation, and verify builds/tests before reporting done.
- **Local CLI & CodeGraph Routing (check \`.agents/local-tools.json\` or \`.codegraph/\`, fallback gracefully if absent):**
  - **CodeGraph Bootstrap (\`installed: true\`, \`indexed: false\`):** If \`.agents/local-tools.json\` shows \`codegraph.installed: true\` and \`.codegraph/\` is missing (\`indexed: false\`), run \`codegraph init\` once to build the initial index, then refresh \`.agents/local-tools.json\` via \`ensure-global-stack\` (\`-Mode validate\` / \`--validate\`).
  - **CodeGraph Usage (explore & blast radius):** When \`.codegraph/\` exists, prefer CodeGraph MCP (\`codegraph_explore\`, \`codegraph_node\`) or CLI (\`codegraph explore "<query>"\`, \`codegraph node <symbol>\`, \`codegraph callers <symbol>\`, \`codegraph impact <symbol>\`, \`codegraph affected <files>\`) **before** refactoring, changing function/API signatures, or editing large flows to inspect call-graph, callers, and blast radius instead of blind multi-\`grep\`.
  - **CodeGraph Auto Re-Index:** Run \`codegraph sync --quiet\` (fast incremental sync) **before** impact/call-graph queries if commits/pulls happened since the last sync, and **after** editing, adding, renaming, or deleting source files (in Done Gate). Only run \`codegraph index --force\` for a full rebuild if the index is corrupt or severely stale (do **not** re-run \`codegraph init\` on an already-initialized repo — it is a no-op).
  - **RTK:** When \`rtk\` is installed, wrap noisy shell commands (\`rtk git status\`, \`rtk git diff\`, \`rtk <test-cmd>\`) to compress verbose logs and save context tokens.
  - **MarkItDown:** When \`markitdown\` is installed, use \`markitdown <file>\` to read \`.docx\`, \`.pdf\`, \`.xlsx\`, or \`.pptx\` (e.g. specs in \`docs/srs/\`) instead of reading binary files directly.
  - **Deslop (\`deslop-please\` Structural Hygiene):** Auto-activates on planning requests (\`.agents/skills/deslop-please/SKILL.md\`, even without the CLI installed). When \`deslop-please\` is installed (check \`.agents/local-tools.json\`), run ${deslopCmd} to check for sloppy code structure. Errors flagged by \`deslop-please\` must be fixed from **first principles** (never mechanical moves to hide them) — consult \`.agents/skills/deslop-please/SKILL.md\`:
    - \`module-cycle\` & \`tangle\`: what is the intended layer of abstraction? Which module belongs at which layer?
    - \`field-leak\` & \`shallow-module\`: why do these fields/functions exist at all? What are the patterns of use? Hide them behind a narrow interface holistically (not one leak at a time).
    - \`time-in-test\`: what is the test waiting for? Wait for that itself, or inject a controllable clock and let the test set it.
    - Draw a before/after diagram to help the user understand the current vs proposed structure.
- **Project Rules & Index Routing (\`docs/00-Index.md\` is the live Rule Router):**
  - **Read on startup:** Read \`docs/00-Index.md\` first (Anti Re-Init: never overwrite \`docs/wiki/\` agreements silently; keep \`[[wikilinks]]\` intact) and open \`docs/wiki/conventions.md\` plus any linked \`[[rules-<topic>]]\` doc matching the current module/task.
  - **When adding a new project rule:**
    - *Short / global rule:* Append cleanly into \`docs/wiki/conventions.md\` under the matching section.
    - *Dedicated domain / stack rule file:* Save as \`docs/wiki/rules-<topic>.md\` (YAML frontmatter \`status: active\`, \`tags: [rules, <topic>]\`, \`updated\`) **and register a \`[[rules-<topic>]]\` entry with a 1-line "When to apply" trigger in \`docs/00-Index.md\` (Section 3: Wiki & Rules Map)** so every future session routes to it automatically.
  - \`docs/wiki/{architecture,conventions,runbook}.md\` store **live current state only** (update on milestone/architecture changes or repeated gotchas).
  - **SRS / Business Rules (\`docs/srs/\`, no static index):** When a task involves specs or large flows and \`docs/srs/\` exists, convert \`.docx\`/\`.pdf\`/\`.xlsx\` once via \`markitdown <file> > docs/srs/<name>.md\` (re-convert when the BA updates the SRS), grep \`^#{1,2} \` headings on demand, and always cross-check \`docs/changes/\` for newer overrides. When the BA changes a rule: update \`docs/wiki/conventions.md\` or \`docs/wiki/rules-<topic>.md\` in place **and** write an immutable override in \`docs/changes/YYYY-MM-DD-<module>-<slug>.md\` (with \`supersedes\` if replacing an older rule).
  - **Same-Commit Change Shard (Blocker):** Whenever a change alters **DB schema/migrations, data/state flows, public API/CLI contracts, external integrations, or auth/env config**, write **1 small immutable file** \`docs/changes/YYYY-MM-DD-<module>-<slug>.md\` (see \`docs/changes/README.md\`). *Exempt (0 noise):* internal refactors, local bugfixes with unchanged contracts, renames, minor UI tweaks, or perf-only indexes/tests.
- **Split Plans & Sizing Thresholds (\`docs/plans/\` only — overrides \`writing-plans\` path):**
  - Never create \`docs/superpowers/\` or \`.agents/plan/\`. Every plan file requires YAML frontmatter (\`status: draft|in-progress|done\`, \`module\`, \`tags\`, \`updated\`).
  - **Skip plan (≤ 2–3 files, no contract/flow change):** Execute directly without creating a plan file.
  - **Single-session plan (\`docs/plans/YYYY-MM-DD-<slug>.md\`):** ≥ 4 files or ≥ 2 layers, or contracts/edge-cases to confirm in 1 session.
  - **Multi-session / multi-module epic:** Split into \`docs/plans/<epic>/00-master.md\` (with \`> [!IMPORTANT] Resume Here\` checkpoint + Decision Gates) and small slice files \`docs/plans/<epic>/01-<slice>.md..NN-<slice>.md\` when touching ≥ 3 modules / ≥ 10 files, DB+API+UI together, multi-session/subagent work, or open Decision Gates (load 1 slice per turn/subagent; flush \`[x]\`, test evidence, and \`status\` to disk after each slice).
- **Done Gate:** Before claiming completion, verify fresh test/build output, run \`codegraph sync --quiet\` if \`codegraph\` is installed, \`.codegraph/\` exists, and source files changed (to keep the index fresh), and confirm triggered \`docs/wiki/*\`, \`docs/changes/*.md\`, and active \`docs/plans/*\` status are synced on disk (or state \`Wiki sync: no contract/flow impact\`).
- **Adding Skills:** Scaffold flat into \`.agents/skills/<slug>/\` via \`node .agents/skills/_scripts/scaffold-skill.mjs --slug <slug> --scope <scope> --with-script node\`, keep \`SKILL.md ≤ 12 KB\`, update \`branches/<scope>.json\` (\`≤ 3 KB\`), and run \`./.agents/skills/_scripts/ensure-global-stack.ps1 -ValidateOnly\` (or \`.sh --validate\`).

## 4. Test Execution Policy
- **1 test class / spec file:** chạy thẳng trên main agent (ưu tiên bọc \`rtk\` nếu có; KHÔNG nối pipe \`| grep\`/\`| tail\`/\`| Select-Object\` làm mất exit code).
${roleScope !== 'frontend' ? '  - **Maven:** \`mvn -B test -Dtest=<Class> -DfailIfNoTests=false\` (thêm \`-pl <module>\` nếu là multi-module; bỏ \`-q\` để không bị nuốt dòng lỗi compile).\n' : ''}${roleScope !== 'backend' ? '  - **FE:** đọc \`package.json\` để gọi đúng runner ở chế độ non-watch (Vitest: \`vitest run --reporter=dot\`, Jest: \`jest --watchAll=false --silent\`, Karma/Angular: \`ng test --watch=false\`).\n' : ''}- **>= 2 test class / chốt slice:** ủy quyền cho subagent \`test-runner\` (\`.agents/agents/test-runner.md\`, ưu tiên model nhẹ; nếu IDE không hỗ trợ subagent thì tự chạy inline nhưng bắt buộc tuân thủ quy trình lọc output của \`test-runner\`).
- **Scope:** cấm wildcard (\`*Test\`, \`*.spec.*\`) hoặc chạy full suite. Vòng dev giới hạn tối đa \`5\` test class; vượt \`5\` class hoặc chạy chốt PR phải dừng hỏi xác nhận 1 lần.
- **Hard stop:** dừng ngay và báo root cause nếu fail **2 lần sửa liên tiếp** cho cùng một nhóm lỗi (không tính lần chạy đầu của pha TDD Red).
`
}

export function renderInitMd(
  projectName: string,
  today: string,
  totalSkills: number,
  branchCount: number,
): string {
  return `---
status: active
tags: [init, setup, onboarding]
updated: ${today}
---

# Hướng dẫn Init & Update (Quy hoạch & Nâng cấp dự án) — ${projectName}

Tài liệu này hỗ trợ **2 chế độ** rõ ràng:
- **\`init\`** — Khởi tạo dự án mới **hoặc quy hoạch dự án cũ có sẵn** vào chuẩn chỉ mục \`docs/00-Index.md\` + \`.agents/skills/\` (không bao giờ ghi đè file \`docs/\` đã tồn tại).
- **\`update\`** — Nâng cấp bộ skills, \`AGENTS.md\` & scripts cho dự án đang chạy — **bảo toàn 100%** \`docs/00-Index.md\`, \`docs/wiki/{architecture,conventions,runbook,adr-log,rules-*}.md\`, \`docs/srs/*\`, \`docs/changes/*\`, \`docs/plans/*\` và các \`custom\` skills.

Toàn bộ ${totalSkills} skills + \`scripts/\` gốc + bộ công cụ quản lý \`_scripts/\` nằm gọn trong **\`.agents/skills/\`** chuẩn \`agentskills.io\` (${branchCount} nhánh).
- **Nền mặc định (Always-On):** \`karpathy-guidelines\` + \`caveman\` (code gọn đúng chỗ, chat nén token, giữ văn phong chuẩn cho \`docs/\` & spec).
- **Trung tâm chỉ mục Markdown:** Toàn bộ convention, rule dự án (\`docs/wiki/rules-<topic>.md\`) và **Custom Skills** được điều phối qua \`docs/00-Index.md\`.
- **On-Demand chuyên sâu:** **Superpowers** (Agent tự chọn \`subagent-driven-development\` vs \`executing-plans\`), **Frontend** (Angular / React / TypeScript), **Backend Java** (Spring Boot / Security / TDD / Oracle), và **Architecture & AppSec**.

---

## Chế độ 1: \`init\` — Khởi tạo máy mới / Quy hoạch dự án cũ

### Windows (PowerShell)
\`\`\`powershell
./.agents/skills/_scripts/ensure-global-stack.ps1 -Mode init
\`\`\`

### Linux / macOS (Bash)
\`\`\`bash
bash ./.agents/skills/_scripts/ensure-global-stack.sh --init
\`\`\`

### Hoặc cài tay từng CLI (tùy chọn)
- **RTK (nén log CLI \`git\`/\`docker\`/tests):** \`cargo install --git https://github.com/rtk-ai/rtk\`
- **Deslop (linter cấu trúc deep modules / narrow interfaces):** \`cargo install deslop-please\` (hoặc \`curl -fsSL https://raw.githubusercontent.com/deterministic-machines/deslop-please/main/install.sh | sh\`, repo: \`https://github.com/deterministic-machines/deslop-please\`)
- **MarkItDown (đọc SRS \`.docx\`/\`.pdf\`/\`.xlsx\` sang Markdown):** \`uv tool install "markitdown[all]"\` (hoặc \`pip install "markitdown[all]"\`)
- **CodeGraph (truy vết call-graph & blast radius):** \`npm install -g @colbymchenry/codegraph\` (source: \`https://github.com/colbymchenry/codegraph\`)

### Prompt mẫu để Agent tự quy hoạch dự án cũ có sẵn vào chuẩn Index
Sau khi chạy \`init\`, dán câu này cho Agent ở phiên đầu tiên:
> *"Hãy đọc \`AGENTS.md\` và \`docs/00-Index.md\`, quét cấu trúc codebase hiện tại (không sửa code nghiệp vụ) để điền thực tế vào \`docs/wiki/architecture.md\`, \`docs/wiki/conventions.md\` và \`docs/wiki/runbook.md\`, giữ nguyên cấu trúc \`[[wikilinks]]\` trong \`docs/00-Index.md\`."*

---

## Chế độ 2: \`update\` — Nâng cấp bộ Skills & Đồng bộ cho dự án đang chạy

Khi bạn muốn cập nhật bộ skills mới nhất vào dự án đang dùng sẵn (hoặc sau khi Export bằng chế độ **Update dự án**):

### Windows (PowerShell)
\`\`\`powershell
./.agents/skills/_scripts/ensure-global-stack.ps1 -Mode update
\`\`\`

### Linux / macOS (Bash)
\`\`\`bash
bash ./.agents/skills/_scripts/ensure-global-stack.sh --update
\`\`\`

Chế độ \`update\` chỉ làm mới static skills (giữ nguyên các skill split có \`references/upstream-full.md\` và toàn bộ \`custom\` skills), **tuyệt đối không ghi đè \`docs/00-Index.md\` / \`docs/wiki/*\` / \`docs/changes/*\` / \`docs/plans/*\` / \`docs/srs/*\`**, đồng thời kiểm tra lại toàn bộ \`[[wikilinks]]\` và cập nhật \`.agents/local-tools.json\`.

---

## Chế độ 3: \`validate\` — Kiểm tra cây 2 tầng & làm mới \`.agents/local-tools.json\`

\`\`\`powershell
./.agents/skills/_scripts/ensure-global-stack.ps1 -Mode validate
# (tương thích ngược: -ValidateOnly)
\`\`\`
\`\`\`bash
bash ./.agents/skills/_scripts/ensure-global-stack.sh --validate
\`\`\`

Kiểm tra: (1) Root \`manifest.json ≤ 2.5 KB\`, (2) ${branchCount} file \`branches/*.json ≤ 3 KB\`, (3) mọi \`path\`, \`reference\` & \`scripts_dir\` tồn tại thật trong \`.agents/skills/<slug>/\`, (4) không có \`SKILL.md\` mồ côi, (5) không có \`[[wikilink]]\` gãy trong \`docs/00-Index.md\`.

---

## CodeGraph Index & Tự động Re-Index
- Khi chạy \`-Mode init\` hoặc \`-Mode update\`, script sẽ **tự động** chạy \`codegraph init\` (nếu chưa có \`.codegraph/\`) hoặc \`codegraph sync --quiet\` (nếu đã có \`.codegraph/\`), đồng thời cài Git hooks không chặn (\`post-commit\`, \`post-merge\`, \`post-checkout\`) để tự sync index sau mỗi lần commit/pull/checkout.
- Thêm \`-SkipCodegraphIndex\` (PowerShell) hoặc \`--skip-codegraph\` (Bash) nếu muốn bỏ qua bước auto-index/hook khi chạy \`init\`/\`update\`.
- **Chạy tay khi cần:**
  - Lần đầu tạo index: \`codegraph init\`
  - Cập nhật tăng dần (incremental re-index): \`codegraph sync --quiet\`
  - Dựng lại toàn bộ index (nếu index hỏng/lệch nặng): \`codegraph index --force\`
  - Cập nhật trạng thái \`.agents/local-tools.json\`: chạy lại chế độ \`validate\`.

> [!TIP] File local theo từng máy (\`.gitignore\`)
> Script tự ghi \`.agents/local-tools.json\` (~260 bytes) liệt kê các CLI đã cài (\`codegraph\`, \`rtk\`, \`deslop-please\`, \`markitdown\`, \`gh\`), trạng thái \`.codegraph/\` và \`auto_sync_hooks\`. Nên thêm cả \`.agents/local-tools.json\` và \`.codegraph/\` vào \`.gitignore\`.

## Cấu trúc sẵn sàng trong \`.agents/skills/\`
- \`AGENTS.md\` — Luật định tuyến 3 bước (Bước A -> B -> C) + chuẩn cập nhật rule/docs + Test Execution Policy
- \`.agents/agents/test-runner.md\` — Subagent read-only chuyên chạy test (khi \`>= 2\` class hoặc chốt slice), giữ exit code & lọc gọn lỗi
- \`.agents/skills/manifest.json\` — **Tầng 1 (Root, ≤ 2.5 KB):** \`always_on\` + danh sách ${branchCount} nhánh
- \`.agents/skills/branches/<branch>.json\` — **Tầng 2 (${branchCount} nhánh, ≤ 3 KB/file):** routing entry (\`profile\`, \`triggers\`, \`conflicts_with\`, \`scripts_dir\`, \`summary\`)
- \`.agents/skills/<slug>/\` — Folder phẳng chuẩn \`agentskills.io\` gom chung \`SKILL.md\` (\`≤ 12 KB\`), \`references/upstream-full.md\` và \`scripts/*\`
- \`.agents/skills/_scripts/route-skill.mjs\` — CLI định tuyến skill & liệt kê \`scripts/\`
- \`.agents/skills/_scripts/scaffold-skill.mjs\` — CLI tạo custom skill phẳng mới kèm \`scripts/run.*\`
`
}

export function renderSrsReadme(today: string): string {
  return `---
status: active
tags: [srs, audit, business-rules]
updated: ${today}
---

# SRS, Prototype Audit & BA Rule Updates (\`docs/srs/\`)

Liên kết: [[00-Index]] · [[conventions]]

## 1. Cache SRS sang Markdown (1 lần để đọc nhanh)
Đặt file SRS gốc (\`.docx\`, \`.pdf\`, \`.xlsx\`) vào thư mục này và chuyển sang \`.md\` 1 lần bằng \`markitdown\`:

\`\`\`bash
markitdown docs/srs/<ten-srs>.docx > docs/srs/<ten-srs>.md
\`\`\`

Agent chỉ cần \`grep\` theo tiêu đề \`^#{1,2} \` trên file \`.md\` và đối chiếu \`docs/changes/\` thay vì đọc lại toàn bộ file nhị phân mỗi phiên.

## 2. Mẫu bảng rà soát SRS × Prototype × Rule
| Mục SRS / Màn hình | Điều khoản Rule | Mức độ | Trạng thái | Bằng chứng (\`file:line\` / SRS) | Đề xuất / Câu hỏi BA |
| --- | --- | --- | --- | --- | --- |
| \`<màn hình / mục>\` | \`<rule>\` | \`Blocker / Major / Minor\` | \`Đạt / Thiếu / Lệch / Mơ hồ (hỏi BA)\` | \`<bằng chứng cụ thể>\` | \`<sửa tối giản hoặc câu hỏi chốt BA>\` |

## 3. Quy trình khi BA đổi rule hoặc cập nhật SRS mới
1. **Cập nhật bản cache (nếu có file SRS mới):** Chạy lại \`markitdown\` đè lên \`docs/srs/<ten-srs>.md\` (dùng \`git diff docs/srs/<ten-srs>.md\` để thấy chính xác đoạn BA vừa đổi).
2. **Cập nhật rule hiện hành:** Sửa trực tiếp \`docs/wiki/conventions.md\` hoặc \`docs/wiki/rules-<topic>.md\` (đăng ký \`[[rules-<topic>]]\` trong \`docs/00-Index.md\` nếu là file rule mới).
3. **Ghi vết bất biến:** Tạo 1 file \`docs/changes/YYYY-MM-DD-<module>-<slug>.md\` (nếu thay thế quyết định cũ, ghi \`supersedes: "[[file-cũ]]"\` và đổi file cũ sang \`status: superseded\`).
`
}

export function renderChangesReadme(today: string): string {
  return `---
status: active
tags: [changes, tracklog, guide]
updated: ${today}
---

# Sharded Change Log (\`docs/changes/\`)

Liên kết: [[00-Index]] · [[architecture]]

Thư mục lưu **từng bản ghi thay đổi nhỏ độc lập** (\`1 thay đổi = 1 file .md\`) thay vì dồn chung 1 file \`TRACKLOG.md\` khổng lồ — tránh tràn token và tránh xung đột Git khi chạy nhiều nhánh/subagent.

## 1. Khi nào PHẢI tạo file (Same-Commit Blocker)
- Thêm/bỏ/đổi bảng, cột khóa, migration DB, hoặc dữ liệu lịch sử.
- Đổi luồng dữ liệu, ranh giới transaction, hoặc state machine nghiệp vụ.
- Thêm/bỏ/đổi hợp đồng API/CLI/event công khai (path, payload, validate, mã lỗi, phân quyền).
- Đổi tích hợp hệ thống ngoài, cơ chế auth, hoặc biến môi trường \`.env\`.

**Miễn trừ (KHÔNG tạo file để chống rác):** đổi tên biến/hàm nội bộ, refactor không đổi đầu vào/ra, sửa bug cục bộ không đổi hợp đồng, chỉnh UI/CSS nhỏ, thêm unit test hoặc index thuần hiệu năng.

## 2. Quy tắc bất biến & Mẫu file (\`docs/changes/YYYY-MM-DD-<module>-<slug>.md\`)
- Không sửa/xóa lịch sử cũ. Nếu quyết định cũ bị thay thế: tạo file mới có \`supersedes: "[[file-cũ]]"\` và đổi frontmatter file cũ sang \`status: superseded\`.
- Đồng thời cập nhật trạng thái hiện hành vào \`[[architecture]]\` / \`[[runbook]]\` / \`[[conventions]]\` ngay trong cùng commit.

\`\`\`markdown
---
status: active
module: <tên-module>
kind: schema | api | flow | integration | config
supersedes: ""
updated: YYYY-MM-DD
---

# <Tiêu đề ngắn gọn thay đổi>

- **Trước:** <hành vi / cấu trúc dữ liệu trước khi sửa>
- **Sau:** <hành vi / cấu trúc mới sau khi sửa>
- **Lý do:** <vì sao đổi, quyết định từ ai/yêu cầu nào>
- **Thay đổi kèm theo:** <migration, controller/service, spec, config>
- **Dữ liệu cũ / Tương thích:** <cần backfill/migrate gì, hoặc "tương thích ngược">
\`\`\`
`
}

export function renderPlansReadme(today: string): string {
  return `---
status: active
tags: [plans, checkpoint, guide]
updated: ${today}
---

# Split Plans & Session Checkpoints (\`docs/plans/\`)

Liên kết: [[00-Index]]

Mọi kế hoạch lưu **duy nhất** tại \`docs/plans/\` (không tạo \`docs/superpowers/\` hay \`.agents/plan/\`).

## Ngưỡng tự tạo plan (3 mức)
- **Mức 0 — Không tạo plan (làm thẳng):** Đụng \`≤ 2–3\` file, không đổi DB/API/luồng nghiệp vụ, xong trong 1 lượt.
- **Mức 1 — Task đơn (1 phiên): \`docs/plans/YYYY-MM-DD-<slug>.md\`:** Đụng \`≥ 4\` file hoặc \`≥ 2\` layer, hoặc có edge-case/contract cần chốt trước khi code. Dùng YAML frontmatter (\`status: draft | in-progress | done\`, \`module\`, \`tags\`, \`updated\`) + checklist \`- [ ]\`. Khi xong việc đổi \`status: done\`.
- **Mức 2 — Epic lớn / Đa phân hệ (Tách nhỏ chống mất context xuyên phiên):** Khi chạm \`≥ 3\` module hoặc \`≥ 10\` file, đổi đồng thời DB+API+UI, chạy nhiều phiên/subagent, hoặc có Decision Gates:
  1. **\`docs/plans/<epic>/00-master.md\`:**
     - Mở đầu bằng callout \`> [!IMPORTANT] Resume Here\` ghi rõ lô nào \`[x]\` đã xong (kèm commit + số test pass), lô nào \`[ ]\` chạy tiếp.
     - Chứa bảng **Decision Gates** (chốt các điểm mơ hồ BA/BE/FE trước khi code) và thứ tự **Waves** (nhóm nào chạy tuần tự, nhóm nào chạy song song không đụng file).
  2. **\`docs/plans/<epic>/01-<slice>.md\`, \`02-<slice>.md\`...:**
     - Mỗi phiên / mỗi subagent **chỉ nạp 1 file lô nhỏ** (\`≤ 100\` dòng): \`Phạm vi file\` → \`Checklist Step 1..N\` → \`Bằng chứng test/build\` → \`Ghi chú thực hiện & độ lệch\`.
     - Xong lô nào phải tick \`[x]\`, ghi bằng chứng test và cập nhật \`00-master.md\` xuống ổ đĩa ngay trước khi qua lô mới.
`
}
