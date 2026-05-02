import { describe, expect, it } from 'bun:test'

import type { OrderProjectionEvent } from '../../src/contracts/events/order-projection'
import {
  type OrderProjection,
  type OrderProjectionRepository,
  processOrderEvent,
} from '../../src/domains/feedback/order-projection'

class FakeOrderProjectionRepository implements OrderProjectionRepository {
  private readonly projections = new Map<string, OrderProjection>()

  async upsert(projection: OrderProjection): Promise<void> {
    const existing = this.projections.get(projection.orderId)

    // Mirror the current repository conflict semantics so the test reflects
    // the production projection behavior rather than a naive map replacement.
    const nextProjection: OrderProjection = {
      orderId: projection.orderId,
      restaurantId: existing?.restaurantId ?? projection.restaurantId,
      customerId: projection.customerId,
      status: projection.status,
    }

    const tableNumber = projection.tableNumber ?? existing?.tableNumber
    const totalPrice = projection.totalPrice ?? existing?.totalPrice
    const itemCount = projection.itemCount ?? existing?.itemCount
    const acceptedById = projection.acceptedById ?? existing?.acceptedById
    const servedAt = projection.servedAt ?? existing?.servedAt

    if (tableNumber !== undefined) {
      nextProjection.tableNumber = tableNumber
    }

    if (totalPrice !== undefined) {
      nextProjection.totalPrice = totalPrice
    }

    if (itemCount !== undefined) {
      nextProjection.itemCount = itemCount
    }

    if (acceptedById !== undefined) {
      nextProjection.acceptedById = acceptedById
    }

    if (servedAt !== undefined) {
      nextProjection.servedAt = servedAt
    }

    const createdAt = existing?.createdAt ?? projection.createdAt

    if (createdAt) {
      nextProjection.createdAt = createdAt
    }

    const updatedAt = projection.updatedAt ?? existing?.updatedAt

    if (updatedAt) {
      nextProjection.updatedAt = updatedAt
    }

    this.projections.set(projection.orderId, nextProjection)
  }

  async findByOrderId(orderId: string): Promise<OrderProjection | null> {
    return this.projections.get(orderId) ?? null
  }
}

function createOrderCreatedEvent(
  overrides: Partial<
    Extract<OrderProjectionEvent, { routingKey: 'order.created' }>
  > = {},
): Extract<OrderProjectionEvent, { routingKey: 'order.created' }> {
  return {
    routingKey: 'order.created',
    occurredAt: '2025-01-15T10:00:00Z',
    payload: {
      orderId: 'order-1',
      restaurantId: 'rest-1',
      customerId: 'cust-1',
      tableNumber: 'T1',
      totalPrice: 25.5,
      itemCount: 2,
      serviceMode: 'WAITER',
      ...overrides.payload,
    },
    ...overrides,
  }
}

function createOrderStatusChangedEvent(
  overrides: Partial<
    Extract<OrderProjectionEvent, { routingKey: 'order.status_changed' }>
  > = {},
): Extract<OrderProjectionEvent, { routingKey: 'order.status_changed' }> {
  return {
    routingKey: 'order.status_changed',
    occurredAt: '2025-01-15T10:30:00Z',
    payload: {
      orderId: 'order-1',
      restaurantId: 'rest-1',
      newStatus: 'SERVED',
      previousStatus: 'PREPARING',
      actorId: 'staff-1',
      ...overrides.payload,
    },
    ...overrides,
  }
}

describe('Sprint 7 Task 7 order projection idempotency', () => {
  it('processing order.created twice produces the same projection as processing it once', async () => {
    const repo = new FakeOrderProjectionRepository()
    const event = createOrderCreatedEvent()

    await processOrderEvent(event, repo)

    const afterFirstDelivery = await repo.findByOrderId(event.payload.orderId)

    expect(afterFirstDelivery).not.toBeNull()
    expect(afterFirstDelivery?.orderId).toBe('order-1')
    expect(afterFirstDelivery?.customerId).toBe('cust-1')
    expect(afterFirstDelivery?.restaurantId).toBe('rest-1')
    expect(afterFirstDelivery?.status).toBe('PENDING')
    expect(afterFirstDelivery?.tableNumber).toBe('T1')
    expect(afterFirstDelivery?.totalPrice).toBe(25.5)
    expect(afterFirstDelivery?.itemCount).toBe(2)

    await processOrderEvent(event, repo)

    const afterSecondDelivery = await repo.findByOrderId(event.payload.orderId)

    expect(afterSecondDelivery).not.toBeNull()
    expect(afterSecondDelivery?.orderId).toBe('order-1')
    expect(afterSecondDelivery?.customerId).toBe('cust-1')
    expect(afterSecondDelivery?.restaurantId).toBe('rest-1')
    expect(afterSecondDelivery?.status).toBe('PENDING')
    expect(afterSecondDelivery?.tableNumber).toBe('T1')
    expect(afterSecondDelivery?.totalPrice).toBe(25.5)
    expect(afterSecondDelivery?.itemCount).toBe(2)
    expect(afterSecondDelivery).toEqual(afterFirstDelivery)
  })

  it('processing order.status_changed before order.created preserves customerId and does not regress status', async () => {
    const repo = new FakeOrderProjectionRepository()
    const statusChangedEvent = createOrderStatusChangedEvent({
      payload: {
        orderId: 'order-out-of-order',
        restaurantId: 'rest-2',
        newStatus: 'SERVED',
        previousStatus: 'READY',
      },
    })
    const createdEvent = createOrderCreatedEvent({
      occurredAt: '2025-01-15T10:00:00Z',
      payload: {
        orderId: 'order-out-of-order',
        restaurantId: 'rest-2',
        customerId: 'cust-real',
        serviceMode: 'WAITER',
      },
    })

    await processOrderEvent(statusChangedEvent, repo)
    await processOrderEvent(createdEvent, repo)

    const projection = await repo.findByOrderId('order-out-of-order')

    expect(projection).not.toBeNull()
    expect(projection?.status).toBe('SERVED')
    expect(projection?.customerId).toBe('cust-real')
  })

  it('a stale order.status_changed event does not overwrite a newer projected status', async () => {
    const repo = new FakeOrderProjectionRepository()
    const createdEvent = createOrderCreatedEvent({
      payload: {
        orderId: 'order-stale-status',
        restaurantId: 'rest-4',
        customerId: 'cust-1',
        serviceMode: 'WAITER',
      },
    })
    const newerStatusChangedEvent = createOrderStatusChangedEvent({
      occurredAt: '2025-01-15T11:00:00Z',
      payload: {
        orderId: 'order-stale-status',
        restaurantId: 'rest-4',
        newStatus: 'SERVED',
        previousStatus: 'READY',
      },
    })
    const staleStatusChangedEvent = createOrderStatusChangedEvent({
      occurredAt: '2025-01-15T10:30:00Z',
      payload: {
        orderId: 'order-stale-status',
        restaurantId: 'rest-4',
        newStatus: 'PREPARING',
        previousStatus: 'ACCEPTED',
      },
    })

    await processOrderEvent(createdEvent, repo)
    await processOrderEvent(newerStatusChangedEvent, repo)
    await processOrderEvent(staleStatusChangedEvent, repo)

    const projection = await repo.findByOrderId('order-stale-status')

    expect(projection).not.toBeNull()
    expect(projection?.status).toBe('SERVED')
    expect(projection?.customerId).toBe('cust-1')
  })

  it('after order.status_changed to SERVED, findByOrderId returns the projection with SERVED status', async () => {
    const repo = new FakeOrderProjectionRepository()
    const createdEvent = createOrderCreatedEvent({
      payload: {
        orderId: 'order-served',
        restaurantId: 'rest-3',
        customerId: 'cust-1',
        serviceMode: 'WAITER',
      },
    })
    const acceptedEvent = createOrderStatusChangedEvent({
      occurredAt: '2025-01-15T10:15:00Z',
      payload: {
        orderId: 'order-served',
        restaurantId: 'rest-3',
        newStatus: 'ACCEPTED',
        previousStatus: 'PENDING',
        actorId: 'staff-1',
      },
    })
    const statusChangedEvent = createOrderStatusChangedEvent({
      payload: {
        orderId: 'order-served',
        restaurantId: 'rest-3',
        newStatus: 'SERVED',
        previousStatus: 'ACCEPTED',
      },
    })

    await processOrderEvent(createdEvent, repo)
    await processOrderEvent(acceptedEvent, repo)
    await processOrderEvent(statusChangedEvent, repo)

    const projection = await repo.findByOrderId('order-served')

    expect(projection).not.toBeNull()
    expect(projection?.status).toBe('SERVED')
    expect(projection?.customerId).toBe('cust-1')
    expect(projection?.acceptedById).toBe('staff-1')
    expect(projection?.servedAt?.toISOString()).toBe(
      '2025-01-15T10:30:00.000Z',
    )
  })
})
