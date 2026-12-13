---
name: addy-observability
profile: stack-specific
stack: observability
description: Production observability workflow covering structured JSON logging, RED/USE metrics, OpenTelemetry trace propagation, actionable alerts, and telemetry verification.
references:
  - references/upstream-full.md
---

# Observability & Instrumentation (Core Checklist)

## Core Instrumentation Workflow
1. **Define ”Working” First:** Specify SLIs/questions production telemetry must answer (throughput, error rate, p95/p99 latency, saturation) before adding logs.
2. **Structured Context Logs:** Emit JSON logs with correlation IDs (`trace_id`, `request_id`), actor/tenant IDs, operation name, duration, and error code — **never** log tokens, passwords, or raw PII.
3. **Metrics & Tracing:** Track rate/errors/duration at service and dependency boundaries; propagate trace context across HTTP/queue/DB calls without unbounded high-cardinality metric labels.
4. **Verify Telemetry:** Trigger both success and failure paths locally/staging to confirm logs, metrics, and spans actually emit as expected.

> **Deep Reference:** OpenTelemetry patterns, alert runbook templates, and red flags are in [references/upstream-full.md](references/upstream-full.md).
