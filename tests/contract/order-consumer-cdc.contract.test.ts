import { describe, expect, it } from 'bun:test'
import type { ChannelModel, ConsumeMessage } from 'amqplib'

import type { OrderProjection } from '../../src/domains/feedback/order-projection'
import { startOrderProjectionConsumer } from '../../src/events/consume-order-events'

type StoredOrderProjection = {
  orderId: string | undefined
  restaurantId: string | undefined
  customerId: string | undefined
  participantUserIds: string[] | null | undefined
  status: string | undefined
  tableNumber: string | null | undefined
  totalPrice: number | null | undefined
  itemCount: number | null | undefined
  acceptedById: string | null | undefined
  servedAt: Date | null | undefined
  createdAt: Date | undefined
  updatedAt: Date | undefined
}

class FakeOrderProjectionRepository {
  private readonly projections = new Map<
    string | undefined,
    StoredOrderProjection
  >()

  async upsert(projection: OrderProjection): Promise<void> {
    const existing = this.projections.get(projection.orderId)

    this.projections.set(projection.orderId, {
      orderId: projection.orderId,
      restaurantId: projection.restaurantId ?? existing?.restaurantId,
      customerId: existing?.customerId ?? projection.customerId,
      participantUserIds:
        projection.participantUserIds ?? existing?.participantUserIds,
      status: projection.status,
      tableNumber: projection.tableNumber ?? existing?.tableNumber,
      totalPrice: projection.totalPrice ?? existing?.totalPrice,
      itemCount: projection.itemCount ?? existing?.itemCount,
      acceptedById: projection.acceptedById ?? existing?.acceptedById,
      servedAt: projection.servedAt ?? existing?.servedAt,
      createdAt: existing?.createdAt ?? projection.createdAt,
      updatedAt: projection.updatedAt ?? existing?.updatedAt,
    })
  }

  async findByOrderId(orderId: string): Promise<OrderProjection | null> {
    const projection = this.projections.get(orderId)

    return projection ? (projection as OrderProjection) : null
  }

  read(orderId: string): StoredOrderProjection | null {
    return this.projections.get(orderId) ?? null
  }
}

class FakeChannel {
  private consumer:
    | ((message: ConsumeMessage | null) => Promise<void> | void)
    | null = null

  ackedMessages: ConsumeMessage[] = []
  nackedMessages: ConsumeMessage[] = []

  async assertExchange(): Promise<{ exchange: string }> {
    return { exchange: 'cauppo.orders' }
  }

  async assertQueue(queue: string): Promise<{
    queue: string
    messageCount: number
    consumerCount: number
  }> {
    return {
      queue,
      messageCount: 0,
      consumerCount: 0,
    }
  }

  async bindQueue(): Promise<Record<string, never>> {
    return {}
  }

  async consume(
    _queue: string,
    onMessage: (message: ConsumeMessage | null) => Promise<void> | void,
  ): Promise<{ consumerTag: string }> {
    this.consumer = onMessage

    return { consumerTag: 'feedback-order-projection-test-consumer' }
  }

  ack(message: ConsumeMessage): void {
    this.ackedMessages.push(message)
  }

  nack(message: ConsumeMessage): void {
    this.nackedMessages.push(message)
  }

  async dispatch(message: ConsumeMessage): Promise<void> {
    if (!this.consumer) {
      throw new Error('Order projection consumer was not registered')
    }

    await this.consumer(message)
  }
}

function createConsumeMessage(
  routingKey: 'order.created' | 'order.status_changed',
  envelope: Record<string, unknown>,
): ConsumeMessage {
  return {
    content: Buffer.from(JSON.stringify(envelope)),
    fields: {
      consumerTag: 'feedback.orders',
      deliveryTag: 1,
      redelivered: false,
      exchange: 'cauppo.orders',
      routingKey,
    },
    properties: {
      contentType: 'application/json',
      contentEncoding: undefined,
      headers: undefined,
      deliveryMode: undefined,
      priority: undefined,
      correlationId: undefined,
      replyTo: undefined,
      expiration: undefined,
      messageId: undefined,
      timestamp: undefined,
      type: undefined,
      userId: undefined,
      appId: undefined,
      clusterId: undefined,
    },
  }
}

async function buildConsumerHarness() {
  const repo = new FakeOrderProjectionRepository()
  const channel = new FakeChannel()
  const connection = {
    createChannel: async () => channel,
  } as unknown as ChannelModel

  await startOrderProjectionConsumer(connection, repo)

  return { channel, repo }
}

describe('startOrderProjectionConsumer CDC contract', () => {
  it('stores order.created envelope payload fields and derives createdAt from envelope.occurredAt', async () => {
    const { channel, repo } = await buildConsumerHarness()

    const envelope = {
      eventType: 'order.created',
      eventId: 'some-uuid',
      eventVersion: '1.0.0',
      source: 'order-service',
      occurredAt: '2025-01-15T10:00:00Z',
      traceId: 'trace-001',
      tenant: {
        organizationId: 'org-1',
        restaurantId: 'rest-1',
      },
      actor: {
        userId: 'user-1',
        role: 'CUSTOMER',
      },
      payload: {
        orderId: 'order-1',
        restaurantId: 'rest-1',
        tableId: 'table-1',
        tableNumber: 'T1',
        customerId: 'cust-1',
        totalPrice: 25.5,
        discountAmount: 0,
        promotionId: null,
        itemCount: 2,
        serviceMode: 'WAITER',
      },
    } as const

    await channel.dispatch(createConsumeMessage('order.created', envelope))

    expect(channel.ackedMessages).toHaveLength(1)
    expect(channel.nackedMessages).toHaveLength(0)

    const storedProjection = repo.read('order-1')

    expect(storedProjection).not.toBeNull()
    expect(storedProjection?.orderId).toBe('order-1')
    expect(storedProjection?.customerId).toBe('cust-1')
    expect(storedProjection?.restaurantId).toBe('rest-1')
    expect(storedProjection?.tableNumber).toBe('T1')
    expect(storedProjection?.totalPrice).toBe(25.5)
    expect(storedProjection?.itemCount).toBe(2)
    expect(storedProjection?.createdAt?.toISOString()).toBe(
      '2025-01-15T10:00:00.000Z',
    )
  })

  it('records acceptedBy and servedAt from order.status_changed envelope payload fields', async () => {
    const { channel, repo } = await buildConsumerHarness()

    const createdEnvelope = {
      eventType: 'order.created',
      eventId: 'some-uuid',
      eventVersion: '1.0.0',
      source: 'order-service',
      occurredAt: '2025-01-15T10:00:00Z',
      traceId: 'trace-001',
      tenant: {
        organizationId: 'org-1',
        restaurantId: 'rest-1',
      },
      actor: {
        userId: 'user-1',
        role: 'CUSTOMER',
      },
      payload: {
        orderId: 'order-1',
        restaurantId: 'rest-1',
        tableId: 'table-1',
        tableNumber: 'T1',
        customerId: 'cust-1',
        totalPrice: 25.5,
        discountAmount: 0,
        promotionId: null,
        itemCount: 2,
        serviceMode: 'WAITER',
      },
    } as const

    const acceptedEnvelope = {
      eventType: 'order.status_changed',
      eventId: 'some-uuid-2',
      eventVersion: '1.0.0',
      source: 'order-service',
      occurredAt: '2025-01-15T10:10:00Z',
      traceId: 'trace-002',
      tenant: {
        organizationId: 'org-1',
        restaurantId: 'rest-1',
      },
      actor: {
        userId: 'staff-1',
        role: 'WAITER',
      },
      payload: {
        orderId: 'order-1',
        restaurantId: 'rest-1',
        tableNumber: 'T1',
        previousStatus: 'PENDING',
        newStatus: 'ACCEPTED',
        actorId: 'staff-1',
        serviceMode: 'WAITER',
      },
    } as const

    const servedEnvelope = {
      eventType: 'order.status_changed',
      eventId: 'some-uuid-3',
      eventVersion: '1.0.0',
      source: 'order-service',
      occurredAt: '2025-01-15T10:30:00Z',
      traceId: 'trace-003',
      tenant: {
        organizationId: 'org-1',
        restaurantId: 'rest-1',
      },
      actor: {
        userId: 'staff-1',
        role: 'WAITER',
      },
      payload: {
        orderId: 'order-1',
        restaurantId: 'rest-1',
        tableNumber: 'T1',
        previousStatus: 'PENDING',
        newStatus: 'SERVED',
        actorId: 'staff-1',
        serviceMode: 'WAITER',
      },
    } as const

    await channel.dispatch(
      createConsumeMessage('order.created', createdEnvelope),
    )
    await channel.dispatch(
      createConsumeMessage('order.status_changed', acceptedEnvelope),
    )
    await channel.dispatch(
      createConsumeMessage('order.status_changed', servedEnvelope),
    )

    expect(channel.ackedMessages).toHaveLength(3)
    expect(channel.nackedMessages).toHaveLength(0)

    const storedProjection = repo.read('order-1')

    expect(storedProjection).not.toBeNull()
    expect(storedProjection?.status).toBe('SERVED')
    expect(storedProjection?.acceptedById).toBe('staff-1')
    expect(storedProjection?.servedAt?.toISOString()).toBe(
      '2025-01-15T10:30:00.000Z',
    )
  })

  it('stores one table-order projection with attached participant visibility metadata', async () => {
    const { channel, repo } = await buildConsumerHarness()

    const envelope = {
      eventType: 'order.created',
      eventId: 'table-order-uuid',
      eventVersion: '1.0.0',
      source: 'order-service',
      occurredAt: '2026-05-11T12:00:00Z',
      traceId: 'trace-table-order-001',
      tenant: {
        organizationId: 'org-1',
        restaurantId: 'rest-1',
      },
      actor: {
        userId: 'organizer-1',
        role: 'CUSTOMER',
      },
      payload: {
        orderId: 'order-table-1',
        restaurantId: 'rest-1',
        tableId: 'table-1',
        tableSessionId: 'session-1',
        participationMode: 'SHARED_ORDER',
        tableNumber: 'T1',
        customerId: 'organizer-1',
        organizerUserId: 'organizer-1',
        participantUserIds: ['organizer-1', 'participant-2'],
        totalPrice: 42,
        itemCount: 2,
        serviceMode: 'WAITER',
      },
    } as const

    await channel.dispatch(createConsumeMessage('order.created', envelope))

    expect(channel.ackedMessages).toHaveLength(1)
    expect(channel.nackedMessages).toHaveLength(0)

    const storedProjection = repo.read('order-table-1')

    expect(storedProjection).not.toBeNull()
    expect(storedProjection?.orderId).toBe('order-table-1')
    expect(storedProjection?.participantUserIds).toEqual([
      'organizer-1',
      'participant-2',
    ])
    expect(repo.read('participant-2')).toBeNull()
  })
})
