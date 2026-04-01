import { describe, expect, it } from 'bun:test'

import type { OrderProjectionEvent } from '../../src/contracts/events/order-projection'
import {
  type OrderProjection,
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
        restaurantId: 'rest-1',
        customerId: 'cust-1',
        serviceMode: 'WAITER',
      },
    }

    await processOrderEvent(createdEvent, createdRepo)

    expect(createdRepo.upsertCalls).toHaveLength(1)
    expect(createdRepo.upsertCalls[0]?.orderId).toBe('ord-1')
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
})
