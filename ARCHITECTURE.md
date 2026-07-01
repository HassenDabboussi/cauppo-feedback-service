# feedback-service Architecture

Version: 1.1-hardened
Date: 2026-05-31
Language: TypeScript
Runtime: Bun
Framework: Hono

## 1. Responsibility

feedback-service owns:

- Customer feedback submission and customer feedback history.
- One-feedback-per-order enforcement.
- A local order-feedback projection built from order-service events.
- Manager feedback listing, summary, read/archive/unarchive moderation.
- Owner read-only aggregate feedback summaries.
- `feedback.submitted` and moderation lifecycle events.

It does not own orders, customers, restaurant metadata, analytics rollups, or realtime delivery.

## 2. Runtime Dependencies

| Dependency | Purpose |
|---|---|
| PostgreSQL `cauppo_feedback` | Feedback records and order eligibility projection |
| Redis | Health/degraded-state probe and future rate/cache support |
| RabbitMQ | Order projection consumption and feedback event publication |
| user-service | Active-role introspection for protected routes |
| order-service | Event producer for feedback eligibility projection |

Internal port: `3002`.

## 3. Public API

| Method | Path | Auth | Role | Purpose |
|---|---|---|---|---|
| GET | `/health` | No | - | Health check |
| GET | `/v1/customer/feedback` | Bearer + active-role ref | CUSTOMER | Customer feedback history |
| POST | `/v1/feedback` | Bearer + active-role ref | CUSTOMER | Submit feedback for an eligible order |
| GET | `/v1/feedback/:id` | Bearer + active-role ref | CUSTOMER | Customer-owned feedback detail |
| GET | `/v1/manager/feedback/summary` | Bearer + active-role ref | MANAGER | Restaurant feedback KPIs |
| GET | `/v1/manager/feedback` | Bearer + active-role ref | MANAGER | Feedback list |
| GET | `/v1/manager/feedback/:feedbackId` | Bearer + active-role ref | MANAGER | Feedback detail |
| PATCH | `/v1/manager/feedback/:feedbackId/read` | Bearer + active-role ref | MANAGER | Mark submitted feedback read |
| PATCH | `/v1/manager/feedback/:feedbackId/archive` | Bearer + active-role ref | MANAGER | Archive feedback |
| PATCH | `/v1/manager/feedback/:feedbackId/unarchive` | Bearer + active-role ref | MANAGER | Restore archived feedback to read |
| POST | `/v1/manager/feedback/batch/read` | Bearer + active-role ref | MANAGER | Bulk mark read |
| POST | `/v1/manager/feedback/batch/archive` | Bearer + active-role ref | MANAGER | Bulk archive |
| GET | `/v1/owner/feedback` | Bearer + active-role ref | OWNER | Organization feedback aggregate view |
| GET | `/v1/owner/restaurants/:restaurantId/feedback` | Bearer + active-role ref | OWNER | Restaurant feedback aggregate drill-down |

There are no canonical internal REST routes.

## 4. Database

Drizzle schemas live under `src/db/schema`.

| Table | Purpose |
|---|---|
| `customer_feedback` | Feedback content, rating, status, customer, restaurant, order, moderation timestamps |
| `order_feedback_projection` | Local order status/restaurant/customer snapshot from order events |

`customer_feedback.order_id` is non-null, unique, and references `order_feedback_projection.order_id`. The projection remains the local eligibility authority while the foreign key prevents feedback records from pointing at an order snapshot that the feedback service has not received.

Database ownership and invariants:

- The only cross-table physical FK is `customer_feedback.order_id -> order_feedback_projection.order_id`.
- `restaurant_id`, `organization_id`, and `customer_id` are service-boundary references captured from order and identity events. They are used for authorization scoping, filtering, and analytics publication, but are not foreign keys to another service database.
- `rating` is bounded to the 1..5 range, and status is limited to `SUBMITTED`, `READ`, and `ARCHIVED`.
- `read_at` and `archived_at` make moderation state auditable and support defensible lifecycle reporting.
- The unique `order_id` rule enforces exactly one feedback submission per eligible order.

The feedback status lifecycle is:

```text
SUBMITTED -> READ -> ARCHIVED
ARCHIVED -> READ
```

`ARCHIVED` is not terminal. Only explicit unarchive restores it to `READ`.

## 5. Events Consumed

| Exchange | Routing key | Purpose |
|---|---|---|
| `cauppo.orders` | `order.created` | Seed local order-feedback projection |
| `cauppo.orders` | `order.status_changed` | Update projected status and eligibility |

Feedback eligibility is projection-based. The service does not synchronously call order-service to validate feedback submission.

## 6. Events Published

| Exchange | Routing keys |
|---|---|
| `cauppo.feedback` | `feedback.submitted`, `feedback.read`, `feedback.archived`, `feedback.unarchived` |

`feedback.submitted` includes tenant, actor, rating, order, restaurant, organization, and comment-presence metadata for analytics and notification consumers.

## 7. Key Rules

- Feedback submission is customer-owned.
- Feedback can be submitted only when the projected order is eligible: completed waiter-mode orders and paid self-service orders.
- A single order can receive at most one feedback record.
- Managers operate the raw queue and lifecycle transitions.
- Owners receive read-only aggregate/summary views, not moderation authority.
- Protected routes require Zitadel bearer verification plus user-service active-role introspection.

## 8. Verification

Run from `feedback-service/`:

```bash
bun run type-check
bun test
```
