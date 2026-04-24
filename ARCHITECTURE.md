# Feedback Service ARCHITECTURE.md
Version: 0.1.2
Date: 2026-04-03
Language: TypeScript
Framework: Hono 4.12.8 + Bun 1.3.11

## 1. Service Responsibility
feedback-service owns customer feedback submission, feedback lifecycle state, manager moderation workflows, and owner read-only oversight surfaces built from that data. It does not own orders, customers, or restaurants, and it never reaches across service databases directly. Realtime delivery is delegated to notification-service and analytical projection is delegated to analytics-service.

### Runtime Status (2026-03-31)
- Customer submission and manager review routes are live.
- The order-projection consumer is started at boot (`src/index.ts` calls `startOrderProjectionConsumer` before `serve()`). Startup is fail-closed — failure exits the process. Eligibility reads wrap the projection in a try/catch that returns 503 `PROJECTION_UNAVAILABLE` if the projection store is unreachable.
- `ARCHIVED` is not terminal. Canonical moderation allows `ARCHIVED -> READ` via explicit unarchive, and batch moderation must follow the same lifecycle rule.
- Current auth middleware mounted on `/v1/*` is still a pass-through stub in `src/http/middleware/auth.ts`. That is implementation drift from the canonical Zitadel/JWKS boundary and must be corrected before owner or manager feedback surfaces are considered production-safe.
- When feedback-service hardens auth, it must validate the same configured shared API project audience value used by analytics-service, requested via `urn:zitadel:iam:org:project:id:{projectId}:aud`, not a feedback-service-local audience or a hard-coded `cauppo-api` alias, or owner and manager single-bearer flows will break in the same way.
- Until that middleware drift is fixed, feedback-service remains a separate follow-up blocker for full owner E2E even after the auth hotfix unblocks analytics-backed owner routes.
- Sprint 18 active-role ingress remains proof-only in feedback-service. Protected routes stay `legacy-only` by default, and browser-supplied `X-Cauppo-Active-Role` must fail closed unless an explicit proof-only runtime gate is enabled for the approved lane.

## 2. Technology Stack
| Component | Library/Version | Purpose |
|---|---|---|
| Runtime | Bun 1.3.11 | TypeScript runtime and test execution baseline |
| Language | TypeScript | Service implementation language |
| Framework | Hono 4.12.8 | HTTP routing and middleware composition |
| Validation | Zod 3.23.0 + @hono/zod-validator 0.7.0 | Request and env validation |
| Database Access | drizzle-orm 0.44.0 + postgres 3.4.0 | Type-safe PostgreSQL access |
| Messaging | amqplib 0.10.9 | RabbitMQ event publishing |
| Auth/JWKS | jose 5.9.0 | Zitadel JWT verification |
| Testing | bun test | Unit and integration test runner |
| Lint / Format | @biomejs/biome 1.9.0 | Formatting and static analysis |
| Migrations | drizzle-kit 0.30.0 | Migration generation and application |
| Containerization | Docker | Multi-stage container build and runtime packaging |

## 3. Directory Structure
```text
feedback-service/
├── src/
│   ├── app/
│   ├── config/
│   ├── contracts/
│   ├── db/
│   ├── domains/
│   ├── events/
│   ├── http/
│   ├── lib/
│   ├── middleware/
│   ├── persistence/
│   ├── routes/
│   ├── types/
│   ├── app.ts
│   └── index.ts
├── drizzle/
│   └── migrations/
├── migrations/
├── tests/
│   ├── contract/
│   ├── fixtures/
│   ├── integration/
│   └── smoke.test.ts
├── ARCHITECTURE.md
├── Dockerfile
├── drizzle.config.ts
├── package.json
└── tsconfig.json
```

## 4. API Catalog
| Method | Path | Auth | Role(s) | Summary |
|---|---|---|---|---|
| GET | /health | No | — | Liveness and dependency health check |
| POST | /v1/feedback | Yes | CUSTOMER | Submit feedback for an order in SERVED status |
| GET | /v1/feedback/{feedbackId} | Yes | CUSTOMER | Read customer-owned feedback detail |
| GET | /v1/manager/feedback | Yes | MANAGER | List feedback for the selected restaurant |
| GET | /v1/manager/feedback/{feedbackId} | Yes | MANAGER | Read one feedback item |
| PATCH | /v1/manager/feedback/{feedbackId}/read | Yes | MANAGER | Transition feedback from SUBMITTED to READ |
| PATCH | /v1/manager/feedback/{feedbackId}/archive | Yes | MANAGER | Transition feedback from READ to ARCHIVED |
| PATCH | /v1/manager/feedback/{feedbackId}/unarchive | Yes | MANAGER | Restore archived feedback to READ |
| GET | /v1/manager/feedback/summary | Yes | MANAGER | Read restaurant feedback KPIs and aggregates |
| GET | /v1/owner/feedback | Yes | OWNER | Read organization-level aggregates, trends, and restaurant rankings for feedback |
| GET | /v1/owner/restaurants/{restaurantId}/feedback | Yes | OWNER | Read a restaurant-level summary view with read-only aggregate feedback data |
| POST | /v1/manager/feedback/batch/read | Yes | MANAGER | Bulk-mark feedback items as READ |
| POST | /v1/manager/feedback/batch/archive | Yes | MANAGER | Bulk-archive feedback items |

⚠️ DOC DISCREPANCY: docs/api-contracts.md defines GET /v1/manager/feedback twice. This file keeps one canonical listing row and preserves the distinct batch endpoints separately.

Batch read and batch archive apply the same lifecycle rule as single-item moderation: neither endpoint implicitly restores archived feedback, and `PATCH /v1/manager/feedback/{feedbackId}/unarchive` is the only canonical `ARCHIVED -> READ` path.

### Internal Endpoints (if any)
No canonical internal REST endpoints are defined for feedback-service in project_management/SYSTEM_ARCHITECTURE.md.

Feedback submission eligibility is projection-based in v0.1: feedback-service consumes `cauppo.orders` `order.created` and `order.status_changed`, maintains a local order snapshot keyed by `order_id`, and validates `POST /v1/feedback` against that projection.

⚠️ DOC DISCREPANCY: docs/api-contracts.md does not yet describe the projection-based order eligibility seam. The canonical implementation contract is the local projection defined by SYSTEM_ARCHITECTURE.md §3.2-§3.3, not a synchronous order-service REST lookup.

### Ownership and Access Boundary
- MANAGER is the sole operator for raw feedback queues and lifecycle transitions such as READ and ARCHIVED.
- OWNER access is read-only and aggregate-first: organization rollups, restaurant rankings, trend summaries, and bounded restaurant-level drill-downs.
- Owner-facing responses must not become a second moderation surface or expose mutation actions that duplicate manager responsibility.
- `PATCH /v1/manager/feedback/{feedbackId}/unarchive` is the sole canonical way to restore `ARCHIVED -> READ`; archived feedback remains readable while archived and does not bypass manager-only moderation ownership.
- Protected feedback routes are required to validate Zitadel issuer, JWKS, and the configured real project audience value for the shared frontend bearer before any ownership checks. user-service-local scoped bearer tokens, service-local frontend audiences such as `feedback-service`, or a hard-coded alias that does not match the emitted Zitadel project audience are non-canonical and must not be adopted as accepted formats.
- While the live runtime remains `legacy-only`, protected feedback routes must reject browser-supplied `X-Cauppo-Active-Role` unless `ACTIVE_ROLE_PROOF_ONLY_ENABLED=true` or `CAUPPO_ACTIVE_ROLE_PROOF_ONLY_ENABLED=true` is explicitly set for an approved proof lane. When that proof-only gate is enabled, active-role resolution keeps the existing fail-closed introspection and mismatch checks.

## 5. Data Models
### Table: customer_feedback
| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | UUID | PK | Feedback ID |
| customer_id | UUID | FK -> users, NOT NULL | Customer UUID from user-service projection |
| restaurant_id | UUID | FK -> restaurants, NOT NULL | Restaurant UUID |
| order_id | UUID | FK -> orders, UNIQUE, Nullable | Enforces one feedback record per order |
| content | TEXT | NOT NULL | Feedback body text |
| rating | INTEGER | CHECK 1-5 | Star rating |
| status | feedback_status | DEFAULT 'SUBMITTED' | SUBMITTED, READ, or ARCHIVED; `ARCHIVED` may transition back to `READ` only through explicit unarchive |
| created_at | TIMESTAMPTZ | DEFAULT NOW() | Submission timestamp |

### Table: order_feedback_projection
| Column | Type | Constraints | Notes |
|---|---|---|---|
| order_id | UUID | PK | Order UUID sourced from order-service events |
| restaurant_id | UUID | NOT NULL | Restaurant UUID used for tenant-safe filtering |
| customer_id | UUID | NOT NULL | Customer UUID used for ownership checks |
| status | order_status | NOT NULL | Latest projected canonical order status |
| created_at | TIMESTAMPTZ | DEFAULT NOW() | Projection row creation time |
| updated_at | TIMESTAMPTZ | DEFAULT NOW() | Last applied event time |

## 6. Events Published
| Exchange | Routing Key | Trigger | Payload Fields |
|---|---|---|---|
| cauppo.feedback | feedback.submitted | Customer submits feedback | feedbackId, orderId, restaurantId, customerId, rating, hasComment |
| cauppo.feedback | feedback.read | Manager marks feedback as read | feedbackId, restaurantId, readBy |
| cauppo.feedback | feedback.archived | Manager archives feedback | feedbackId, restaurantId, archivedBy |
| cauppo.feedback | feedback.unarchived | Manager restores archived feedback to READ | feedbackId, restaurantId, restoredBy |

## 7. Events Consumed
| Exchange | Routing Key | Handler Action |
|---|---|---|
| cauppo.orders | order.created | Seed the local order-feedback projection with `order_id`, `restaurant_id`, `customer_id`, and the initial status baseline used by submission guards |
| cauppo.orders | order.status_changed | Update the projected order status; `SERVED` is the only eligible feedback-submission state |

## 8. Dependencies
### Upstream (services this service calls)
| Service | Purpose | Contract Location |
|---|---|---|
| order-service | Consume `order.created` and `order.status_changed` to maintain the local feedback-eligibility projection used by submission and owned-detail flows | project_management/SYSTEM_ARCHITECTURE.md §3.2-§3.3 |

### Downstream (services that call this service)
| Service | Via | Purpose |
|---|---|---|
| frontend | HTTPS REST | Customer submission flows and manager or owner review flows |
| notification-service | RabbitMQ | Manager realtime notifications for submitted feedback |
| analytics-service | RabbitMQ | Feedback metrics and owner feedback aggregates |

## 9. Coding Standards
- Files use kebab-case; exported types use PascalCase; functions and variables use camelCase.
- All validation must be schema-driven and all HTTP failures must use the shared error shape from SYSTEM_ARCHITECTURE.md §5.2.
- Logs must be structured JSON with timestamp, service, level, message, traceId, restaurantId, orderId, feedbackId, and path.
- Test files live under tests/ and cover feedback lifecycle behavior, aggregate queries, and published contract payloads rather than implementation-private repository details.

## 10. Testing Strategy
| Test Type | Tooling | Location | Notes |
|---|---|---|---|
| Integration | bun test | tests/integration | Submit, read, archive, restore, and listing flows |
| Contract | bun test | tests/contract | Published event schemas and API contract assertions |
| Smoke | bun test | tests/smoke.test.ts | Minimal boot and health-path coverage |

Feedback-service verification rule: service-owned host-run suites load `envs/.env.test` when they need repo-root isolated-test provenance, and `CAUPPO_ENV_PROVENANCE=isolated-test` is the only approved local test provenance marker. Host-run versus compose-backed is an execution-mode choice, not a second test environment name.

### Task Mode Classification Guide
| Scenario | Task Mode | Rationale |
|---|---|---|
| Config, scaffold, env setup | NO-TEST | Structural changes with no externally visible behavior |
| New HTTP endpoint | CONTRACT-TDD | API request and response behavior is the contract surface |
| Business rule (e.g., one-feedback-per-order, archive lifecycle) | BDD-TDD | Feedback state transitions have precise pass/fail rules |
| Cross-service API change | CONTRACT-CDC | Notification and analytics consumers depend on stable event contracts |
| UI page or component | IMPLEMENT-FIRST | Not applicable in this backend service |

## 11. Infrastructure
| Requirement | Value |
|---|---|
| Database | cauppo_feedback |
| Redis | Yes (health monitoring probe; rate-limiting and session caching reserved for future sprints) |
| RabbitMQ | Yes |
| MinIO/R2 | No |
| SMTP (Mailpit/Resend) | No |
| Internal port | 3002 |

## 12. Environment Variables
| Variable | Required | Description |
|---|---|---|
| CAUPPO_ENV | Yes | Runtime environment: development, test, staging, or production |
| PORT | Yes | HTTP bind port; default 3002 |
| DATABASE_URL | Yes | PostgreSQL connection string for cauppo_feedback |
| RABBITMQ_URL | Yes | RabbitMQ broker connection string |
| REDIS_URL | Yes | Redis connection URL for health monitoring probe |
| ZITADEL_ISSUER_URL | Yes | Zitadel OIDC issuer URL |
| ZITADEL_AUDIENCE | Yes | Expected real project audience value for the shared frontend bearer; configure the value Zitadel actually emits for the requested `urn:zitadel:iam:org:project:id:{projectId}:aud` scope rather than assuming the literal alias `cauppo-api` |
| ACTIVE_ROLE_PROOF_ONLY_ENABLED | No | Defaults to `false`. Must be enabled explicitly, or via `CAUPPO_ACTIVE_ROLE_PROOF_ONLY_ENABLED=true`, before feedback-service accepts browser-supplied `X-Cauppo-Active-Role` on protected routes for an approved proof-only lane |
