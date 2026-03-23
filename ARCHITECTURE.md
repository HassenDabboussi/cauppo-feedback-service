# Feedback Service Architecture
Version: 0.1.0
Language: TypeScript
Framework: Hono 4.12.8 + Bun 1.3.10

## 1. Service Overview

- Responsibility in the system:
  - Owns private customer feedback capture and manager/owner feedback review surfaces.
  - Enforces one-feedback-per-order and feedback lifecycle rules.
- What it owns:
  - Database `cauppo_feedback`
  - Feedback moderation/read/archive lifecycle
  - Feedback events for notifications and analytics
- What it does NOT own:
  - Orders, customers, restaurants, or public reviews
  - Any response/reply workflow; feedback is internal-only
  - Real-time notification delivery itself; `notification-service` owns that channel

## 2. Tech Stack

- Language/runtime:
  - TypeScript 5.x on Bun 1.3.10
- Framework:
  - Hono 4.12.8
- Key dependencies:
  - PostgreSQL 18.3
  - RabbitMQ 4.2.5 for published feedback lifecycle events
  - `zod` for request validation
  - Typed SQL layer for repository access and lifecycle transitions
  - `jose` or equivalent for Zitadel JWT validation
- Test runner and libraries:
  - `bun test`
  - Hono request-level integration tests
  - JSON Schema validation for emitted events

## 3. Directory Structure

```text
.
├── src/
│   ├── app/                    # Hono bootstrap and middleware
│   ├── config/                 # Env parsing and runtime config
│   ├── contracts/              # HTTP DTOs and event schemas
│   ├── domains/
│   │   ├── submission/         # Feedback submission and eligibility logic
│   │   ├── moderation/         # Read/archive flows and summaries
│   │   └── reporting/          # Owner aggregation read models
│   ├── http/
│   │   ├── handlers/           # Route handlers
│   │   ├── middleware/         # Auth, trace, error, rate-limit
│   │   └── presenters/         # Response normalization
│   ├── persistence/            # Repositories and query files
│   ├── events/                 # RabbitMQ publisher layer
│   └── lib/                    # Shared validation/error helpers
├── migrations/
├── tests/
│   ├── integration/
│   ├── contract/
│   └── fixtures/
├── Dockerfile
├── package.json
├── bun.lock
└── ARCHITECTURE.md
```

## 4. API Catalog

| Method | Path | Auth Required | Description | Request summary | Success summary |
|---|---|---|---|---|---|
| POST | `/v1/feedback` | CUSTOMER | Submit feedback for completed order | `{ orderId, rating, comment? }` | Created feedback record |
| GET | `/v1/feedback/{feedbackId}` | CUSTOMER | Read customer-owned feedback | Feedback ID | Feedback detail + order summary |
| GET | `/v1/manager/feedback` | MANAGER | List feedback for assigned restaurant | Rating/status/date/search filters | `feedback[]`, `pagination` |
| GET | `/v1/manager/feedback/{feedbackId}` | MANAGER | Read one feedback item with order detail | Feedback ID | Feedback + masked customer/order context |
| PATCH | `/v1/manager/feedback/{feedbackId}/read` | MANAGER | Mark feedback as read | No body | Status transitioned to `READ` |
| PATCH | `/v1/manager/feedback/{feedbackId}/archive` | MANAGER | Archive feedback | No body | Status transitioned to `ARCHIVED` |
| PATCH | `/v1/manager/feedback/{feedbackId}/unarchive` | MANAGER | Restore archived feedback | No body | Status transitioned back to `READ` |
| GET | `/v1/manager/feedback/summary` | MANAGER | Aggregate restaurant feedback KPIs | `period` filter | Averages, distribution, issue/praise keywords |
| POST | `/v1/manager/feedback/batch/read` | MANAGER | Bulk-mark feedback as read | `{ feedbackIds[] }` | Bulk update result |
| POST | `/v1/manager/feedback/batch/archive` | MANAGER | Bulk-archive feedback | `{ feedbackIds[] }` | Bulk archive result |
| GET | `/v1/owner/feedback` | OWNER | Cross-restaurant feedback listing | Restaurant/rating/date filters | `feedback[]`, org-level summary |
| GET | `/v1/owner/restaurants/{restaurantId}/feedback` | OWNER | Feedback drill-down for one restaurant | Restaurant ID + filters | Restaurant feedback + summary |

Canonical notes:
- The seed doc duplicates `GET /v1/manager/feedback`; this architecture keeps a single canonical listing endpoint.
- Errors must use the shared system error contract, not the seed doc's `error`/`errors` shape.

## 5. Data Models

Database: `cauppo_feedback`

### Physical table owned by this service

#### `customer_feedback`

| Column | Type | Constraints |
|---|---|---|
| `id` | UUID | PK |
| `customer_id` | UUID | logical ref to user projection, not null |
| `restaurant_id` | UUID | logical ref to restaurant authority, not null |
| `order_id` | UUID | logical ref to order-service, unique, nullable |
| `content` | text | not null |
| `rating` | integer | check 1-5 |
| `status` | `feedback_status` | default `SUBMITTED` |
| `created_at` | timestamptz | default now() |

Enum fields:
- `feedback_status`: `SUBMITTED`, `READ`, `ARCHIVED`

Lifecycle constraints:
- Exactly one feedback record per order.
- Feedback may be submitted only for orders in `SERVED` or `PAID` terminal-eligible states.
- Managers may transition `SUBMITTED -> READ -> ARCHIVED`; unarchive returns `ARCHIVED -> READ`.

Cross-service reference rule:
- Because `orders`, `users`, and `restaurants` live in other service-owned databases, the references above are UUID-based logical relationships validated by API/event-level rules, not physical cross-database foreign keys.

## 6. Events

### Published

| Topic / Routing Key | Payload shape |
|---|---|
| `cauppo.feedback` / `feedback.submitted` | `{ feedbackId, orderId, restaurantId, customerId, rating, hasComment }` |
| `cauppo.feedback` / `feedback.read` | `{ feedbackId, restaurantId, readBy }` |
| `cauppo.feedback` / `feedback.archived` | `{ feedbackId, restaurantId, archivedBy }` |

### Subscribed

- No feedback-consumer event contract is yet canonical in `SYSTEM_ARCHITECTURE.md`.
- The service must never read `order-service` tables directly. Eligibility validation must be satisfied through an internal contract or an event-fed read model when that contract is formalized.

## 7. External Integrations

| Integration | Usage | Auth pattern |
|---|---|---|
| Zitadel | JWT validation for CUSTOMER, MANAGER, and OWNER calls | Cached JWKS validation |
| RabbitMQ | Publish feedback lifecycle events | Private broker credentials |
| order-service domain contract | Validate that the order belongs to the caller and is feedback-eligible | Internal service trust boundary only; no direct DB reads |

Zitadel integration details:
- Only access tokens are accepted.
- Claims must include the selected role and context used to authorize manager/owner reads.

## 8. Coding Standards

- Naming conventions:
  - Files: kebab-case
  - Functions/variables: camelCase
  - Types/interfaces: PascalCase
- Error handling:
  - Always emit the shared error shape from `SYSTEM_ARCHITECTURE.md` Section 5.2.
  - Map business failures to stable codes such as `FEEDBACK_EXISTS`, `ORDER_NOT_FOUND`, `ORDER_NOT_SERVED`, `NOT_ARCHIVED`.
- Logging:
  - Structured JSON with `traceId`, `restaurantId`, `orderId`, `feedbackId`, and caller role where available.
  - Do not log raw comment text at `INFO`; reserve full payload logging for redacted debug contexts.
- File organization rules:
  - Keep moderation/reporting queries separate from submission logic.
  - All event payload builders live in `src/events/` and are reused by contract tests.

## 9. Testing Strategy

- Runner/configuration:
  - `bun test` for domain and HTTP integration tests
  - API tests through Hono app requests with seeded Postgres fixtures
  - Event schema checks for every published feedback event
- Test locations:
  - `tests/integration/` for submit/read/archive flows
  - `tests/contract/` for event schemas and consumer-facing API contracts
  - `tests/fixtures/` for order eligibility samples and JWT claims
- Task Mode classification guide:
  - `NO-TEST`: Dockerfile edits, logger wiring, `.env.example`, migration stub creation
  - `IMPLEMENT-FIRST`: No backend equivalent
  - `BDD-TDD`: duplicate-prevention rules, lifecycle transitions, summary aggregation, permission checks
  - `CONTRACT-TDD`: submit endpoint, manager/owner listing endpoints, batch operations
  - `CONTRACT-CDC`: `feedback.submitted`, `feedback.read`, `feedback.archived` payload contracts
- Performance/load:
  - Load-test manager list/summary queries with realistic restaurant volumes
  - Validate dedupe and idempotency under repeated submission attempts for the same order

## 10. Infrastructure Requirements

- Database setup:
  - Postgres database: `cauppo_feedback`
  - SQL-first service-scoped migrations only
  - Index `order_id` unique and add common filter indexes for `restaurant_id`, `status`, `created_at`, and `rating`
- Environment variables:
  - `PORT=3002`
  - `CAUPPO_ENV`
  - `CAUPPO_TRACE_HEADER`
  - `DATABASE_URL`
  - `RABBITMQ_URL`
  - `ZITADEL_ISSUER_URL`
  - `ZITADEL_AUDIENCE`
  - `ORDER_SERVICE_INTERNAL_URL` or equivalent canonical eligibility contract URL once formalized
- Environment contract:
  - Supported runtime environments: `development`, `test`, `staging`, `production`.
  - `CAUPPO_ENV` must match one of those values and is validated at startup before the HTTP server boots.
  - The repository-local `.env.example` is the canonical onboarding contract for the unprefixed runtime variables above. No parent-workspace or sibling-repository env file is part of this service contract.
- Required Docker configuration:
  - Multi-stage Bun image pinned to `oven/bun:1.3.10-alpine`
  - Non-root runtime user
  - HTTP healthcheck on `/health`
  - Private network attachment only; public ingress through Traefik
- Health check endpoint specification:
  - `GET /health`
  - Checks Postgres and RabbitMQ
- Port assignment:
  - Internal bind port `3002`

## 11. Service-Specific Notes

- Feedback is private operational feedback, not a public review surface.
- `feedback.submitted` should notify managers in real time; owner WebSocket delivery in the seed docs is explicitly non-canonical per `SYSTEM_ARCHITECTURE.md`.
- The service cannot rely on physical FKs to `orders` because databases are service-scoped; implementers must use a contract-safe eligibility mechanism.