import { describe, expect, it } from 'bun:test'

import type { OrderProjectionEvent } from '../../src/contracts/events/order-projection'
import {
  type OrderProjection,
  orderProjectionCustomerCanSubmitFeedback,
  processOrderEvent,
} from '../../src/domains/feedback/order-projection'

type OrderProjectionRepository = {
  upsert(projection: OrderProjection): Promise<void>
  findByOrderId(orderId: string): Promise<OrderProjection | null>
}

class FakeOrderProjectionRepository implements OrderProjectionRepository {
  private readonly projections = new Map<string, OrderProjection>()
  upsertCalls: OrderProjection[] = []

  async upsert(projection: OrderProjection): Promise<void> {
    this.upsertCalls.push(projection)
    this.projections.set(projection.orderId, projection)
  }

  async findByOrderId(orderId: string): Promise<OrderProjection | null> {
    return this.projections.get(orderId) ?? null
  }
}

describe('processOrderEvent contract', () => {
  it('upserts the order feedback projection for order.created and order.status_changed events', async () => {
    const createdRepo = new FakeOrderProjectionRepository()
    const createdEvent: OrderProjectionEvent = {
      routingKey: 'order.created',
      occurredAt: '2025-01-01T00:00:00Z',
      payload: {
        orderId: 'ord-1',
        organizationId: 'org-1',
        restaurantId: 'rest-1',
        customerId: 'cust-1',
        serviceMode: 'WAITER',
      },
    }

    await processOrderEvent(createdEvent, createdRepo)

    expect(createdRepo.upsertCalls).toHaveLength(1)
    expect(createdRepo.upsertCalls[0]?.orderId).toBe('ord-1')
    expect(createdRepo.upsertCalls[0]?.organizationId).toBe('org-1')
    expect(createdRepo.upsertCalls[0]?.restaurantId).toBe('rest-1')
    expect(createdRepo.upsertCalls[0]?.customerId).toBe('cust-1')
    expect(createdRepo.upsertCalls[0]?.status).toBe('PENDING')

    const statusChangedRepo = new FakeOrderProjectionRepository()
    const statusChangedEvent: OrderProjectionEvent = {
      routingKey: 'order.status_changed',
      occurredAt: '2025-01-01T01:00:00Z',
      payload: {
        orderId: 'ord-1',
        restaurantId: 'rest-1',
        newStatus: 'SERVED',
        previousStatus: 'PREPARING',
      },
    }

    await processOrderEvent(statusChangedEvent, statusChangedRepo)

    expect(statusChangedRepo.upsertCalls).toHaveLength(1)
    expect(statusChangedRepo.upsertCalls[0]?.status).toBe('SERVED')
  })

  it('accepts shared table-order metadata while preserving one feedback projection per order', async () => {
    const repo = new FakeOrderProjectionRepository()
    const event: OrderProjectionEvent = {
      routingKey: 'order.created',
      occurredAt: '2026-05-11T12:00:00Z',
      payload: {
        orderId: 'ord-table-1',
        restaurantId: 'rest-1',
        customerId: 'organizer-1',
        organizerUserId: 'organizer-1',
        participantUserIds: ['organizer-1', 'participant-2'],
        tableSessionId: 'session-1',
        participationMode: 'SHARED_ORDER',
        totalPrice: 42,
        itemCount: 2,
        serviceMode: 'WAITER',
      },
    }

    await processOrderEvent(event, repo)

    expect(repo.upsertCalls).toHaveLength(1)
    expect(repo.upsertCalls[0]?.orderId).toBe('ord-table-1')
    expect(repo.upsertCalls[0]?.customerId).toBe('organizer-1')
    expect(repo.upsertCalls[0]?.status).toBe('PENDING')
    expect(repo.upsertCalls[0]?.totalPrice).toBe(42)
    expect(repo.upsertCalls[0]?.itemCount).toBe(2)
    expect(repo.upsertCalls[0]?.participantUserIds).toEqual([
      'organizer-1',
      'participant-2',
    ])
    expect(
      orderProjectionCustomerCanSubmitFeedback(
        repo.upsertCalls[0] as OrderProjection,
        'participant-2',
      ),
    ).toBe(true)
    expect(
      orderProjectionCustomerCanSubmitFeedback(
        repo.upsertCalls[0] as OrderProjection,
        'browse-only-3',
      ),
    ).toBe(false)
  })

  it('does not grant participant visibility from non-table-order participant metadata', async () => {
    const repo = new FakeOrderProjectionRepository()
    const event: OrderProjectionEvent = {
      routingKey: 'order.created',
      occurredAt: '2026-05-11T12:00:00Z',
      payload: {
        orderId: 'ord-standalone-1',
        restaurantId: 'rest-1',
        customerId: 'cust-1',
        participantUserIds: ['unexpected-2'],
        totalPrice: 21,
        itemCount: 1,
        serviceMode: 'WAITER',
      },
    }

    await processOrderEvent(event, repo)

    expect(repo.upsertCalls).toHaveLength(1)
    expect(repo.upsertCalls[0]?.participantUserIds).toBeNull()
    expect(
      orderProjectionCustomerCanSubmitFeedback(
        repo.upsertCalls[0] as OrderProjection,
        'unexpected-2',
      ),
    ).toBe(false)
  })
})
