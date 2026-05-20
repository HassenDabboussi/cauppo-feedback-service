import type { OrderProjectionEvent } from '../../contracts/events/order-projection'

export type OrderProjection = {
  orderId: string
  organizationId?: string | null
  restaurantId: string
  restaurantName?: string | null
  restaurantLogoUrl?: string | null
  customerId: string
  organizerUserId?: string | null
  participantUserIds?: string[] | null
  status: string
  serviceMode?: 'WAITER' | 'SELF_SERVICE' | null
  tableNumber?: string | null
  totalPrice?: number | null
  itemCount?: number | null
  acceptedById?: string | null
  servedAt?: Date | null
  createdAt?: Date
  updatedAt?: Date
}

export function orderProjectionCustomerCanSubmitFeedback(
  projection: Pick<OrderProjection, 'customerId' | 'participantUserIds'>,
  customerId: string,
) {
  return (
    projection.customerId === customerId ||
    Boolean(projection.participantUserIds?.includes(customerId))
  )
}

export type OrderProjectionRepository = {
  upsert(projection: OrderProjection): Promise<void>
  findByOrderId(orderId: string): Promise<OrderProjection | null>
}

const UNKNOWN_CUSTOMER_ID = '00000000-0000-0000-0000-000000000000'

const normalizeParticipantUserIds = (
  participantUserIds: string[] | null | undefined,
  customerId: string | null | undefined,
) => {
  const seen = new Set<string>()
  const normalized: string[] = []

  const addUserId = (userId: string | null | undefined) => {
    const trimmed = userId?.trim()
    if (!trimmed || seen.has(trimmed)) {
      return
    }

    seen.add(trimmed)
    normalized.push(trimmed)
  }

  addUserId(customerId)
  for (const userId of participantUserIds ?? []) {
    addUserId(userId)
  }

  return normalized
}

const withExistingOrderContext = (
  projection: OrderProjection,
  existing: OrderProjection | null,
): OrderProjection => ({
  ...projection,
  organizationId: projection.organizationId ?? existing?.organizationId ?? null,
  restaurantName: projection.restaurantName ?? existing?.restaurantName ?? null,
  restaurantLogoUrl:
    projection.restaurantLogoUrl ?? existing?.restaurantLogoUrl ?? null,
  serviceMode: projection.serviceMode ?? existing?.serviceMode ?? null,
  tableNumber: projection.tableNumber ?? existing?.tableNumber ?? null,
  totalPrice: projection.totalPrice ?? existing?.totalPrice ?? null,
  itemCount: projection.itemCount ?? existing?.itemCount ?? null,
  acceptedById: projection.acceptedById ?? existing?.acceptedById ?? null,
  servedAt: projection.servedAt ?? existing?.servedAt ?? null,
  organizerUserId:
    projection.organizerUserId ?? existing?.organizerUserId ?? null,
  participantUserIds:
    projection.participantUserIds ?? existing?.participantUserIds ?? null,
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
      const customerId = event.payload.customerId
      const participantUserIds = event.payload.tableSessionId
        ? normalizeParticipantUserIds(
            event.payload.participantUserIds,
            customerId,
          )
        : null

      await repo.upsert(
        withExistingOrderContext(
          {
            orderId: event.payload.orderId,
            organizationId: event.payload.organizationId ?? null,
            restaurantId: event.payload.restaurantId,
            restaurantName: event.payload.restaurantName ?? null,
            restaurantLogoUrl: event.payload.restaurantLogoUrl ?? null,
            customerId,
            organizerUserId: event.payload.organizerUserId ?? null,
            participantUserIds,
            status: existing?.status ?? 'PENDING',
            serviceMode: event.payload.serviceMode,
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
            organizationId: event.payload.organizationId ?? null,
            restaurantId: event.payload.restaurantId,
            restaurantName: event.payload.restaurantName ?? null,
            restaurantLogoUrl: event.payload.restaurantLogoUrl ?? null,
            customerId:
              event.payload.customerId ??
              existing?.customerId ??
              UNKNOWN_CUSTOMER_ID,
            organizerUserId: event.payload.organizerUserId ?? null,
            participantUserIds: event.payload.tableSessionId
              ? normalizeParticipantUserIds(
                  event.payload.participantUserIds,
                  event.payload.customerId ?? existing?.customerId,
                )
              : null,
            status: event.payload.newStatus,
            serviceMode: event.payload.serviceMode ?? null,
            tableNumber: event.payload.tableNumber ?? null,
            totalPrice: event.payload.totalPrice ?? null,
            itemCount: event.payload.itemCount ?? null,
            acceptedById:
              event.payload.newStatus === 'ACCEPTED'
                ? (event.payload.actorId ?? null)
                : null,
            servedAt: event.payload.newStatus === 'SERVED' ? occurredAt : null,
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
