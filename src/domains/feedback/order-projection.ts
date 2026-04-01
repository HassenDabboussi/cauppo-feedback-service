import type { OrderProjectionEvent } from '../../contracts/events/order-projection'

export type OrderProjection = {
  orderId: string
  restaurantId: string
  customerId: string
  status: string
  createdAt?: Date
  updatedAt?: Date
}

export type OrderProjectionRepository = {
  upsert(projection: OrderProjection): Promise<void>
  findByOrderId(orderId: string): Promise<OrderProjection | null>
}

const UNKNOWN_CUSTOMER_ID = '00000000-0000-0000-0000-000000000000'

// Feedback eligibility is projection-driven in Sprint 6; do not add a synchronous
// order-service lookup here.
export async function processOrderEvent(
  event: OrderProjectionEvent,
  repo: Pick<OrderProjectionRepository, 'upsert' | 'findByOrderId'>,
): Promise<void> {
  switch (event.routingKey) {
    case 'order.created': {
      const occurredAt = new Date(event.occurredAt)
      const existing = await repo.findByOrderId(event.payload.orderId)

      await repo.upsert({
        orderId: event.payload.orderId,
        restaurantId: event.payload.restaurantId,
        customerId: event.payload.customerId,
        status: existing?.status ?? 'PENDING',
        createdAt: existing?.createdAt ?? occurredAt,
        updatedAt: occurredAt,
      })

      return
    }

    case 'order.status_changed': {
      const occurredAt = new Date(event.occurredAt)
      const existing = await repo.findByOrderId(event.payload.orderId)

      if (existing?.updatedAt && existing.updatedAt >= occurredAt) {
        return
      }

      await repo.upsert({
        orderId: event.payload.orderId,
        restaurantId: event.payload.restaurantId,
        customerId: existing?.customerId ?? UNKNOWN_CUSTOMER_ID,
        status: event.payload.newStatus,
        createdAt: existing?.createdAt ?? occurredAt,
        updatedAt: occurredAt,
      })

      return
    }
  }
}
