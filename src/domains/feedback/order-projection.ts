import type { OrderProjectionEvent } from '../../contracts/events/order-projection'

export type OrderProjection = {
  orderId: string
  restaurantId: string
  customerId: string
  status: string
  tableNumber?: string | null
  totalPrice?: number | null
  itemCount?: number | null
  acceptedById?: string | null
  servedAt?: Date | null
  createdAt?: Date
  updatedAt?: Date
}

export type OrderProjectionRepository = {
  upsert(projection: OrderProjection): Promise<void>
  findByOrderId(orderId: string): Promise<OrderProjection | null>
}

const UNKNOWN_CUSTOMER_ID = '00000000-0000-0000-0000-000000000000'

const withExistingOrderContext = (
  projection: OrderProjection,
  existing: OrderProjection | null,
): OrderProjection => ({
  ...projection,
  tableNumber: projection.tableNumber ?? existing?.tableNumber ?? null,
  totalPrice: projection.totalPrice ?? existing?.totalPrice ?? null,
  itemCount: projection.itemCount ?? existing?.itemCount ?? null,
  acceptedById: projection.acceptedById ?? existing?.acceptedById ?? null,
  servedAt: projection.servedAt ?? existing?.servedAt ?? null,
})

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

      await repo.upsert(
        withExistingOrderContext(
          {
            orderId: event.payload.orderId,
            restaurantId: event.payload.restaurantId,
            customerId: event.payload.customerId,
            status: existing?.status ?? 'PENDING',
            tableNumber: event.payload.tableNumber ?? null,
            totalPrice: event.payload.totalPrice ?? null,
            itemCount: event.payload.itemCount ?? null,
            createdAt: existing?.createdAt ?? occurredAt,
            updatedAt: occurredAt,
          },
          existing,
        ),
      )

      return
    }

    case 'order.status_changed': {
      const occurredAt = new Date(event.occurredAt)
      const existing = await repo.findByOrderId(event.payload.orderId)

      if (existing?.updatedAt && existing.updatedAt >= occurredAt) {
        return
      }

      await repo.upsert(
        withExistingOrderContext(
          {
            orderId: event.payload.orderId,
            restaurantId: event.payload.restaurantId,
            customerId: existing?.customerId ?? UNKNOWN_CUSTOMER_ID,
            status: event.payload.newStatus,
            tableNumber: event.payload.tableNumber ?? null,
            totalPrice: event.payload.totalPrice ?? null,
            itemCount: event.payload.itemCount ?? null,
            acceptedById:
              event.payload.newStatus === 'ACCEPTED'
                ? event.payload.actorId ?? null
                : null,
            servedAt:
              event.payload.newStatus === 'SERVED' ? occurredAt : null,
            createdAt: existing?.createdAt ?? occurredAt,
            updatedAt: occurredAt,
          },
          existing,
        ),
      )

      return
    }
  }
}
