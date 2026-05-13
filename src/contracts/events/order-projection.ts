export type OrderCreatedPayload = {
  orderId: string
  restaurantId: string
  restaurantName?: string | null
  restaurantLogoUrl?: string | null
  customerId: string
  organizerUserId?: string | null
  participantUserIds?: string[] | null
  tableId?: string
  tableSessionId?: string | null
  participationMode?: string | null
  tableNumber?: string | null
  totalPrice?: number | null
  discountAmount?: number | null
  promotionId?: string | null
  itemCount?: number | null
  serviceMode: 'WAITER' | 'SELF_SERVICE'
  // No status — initial status is PENDING when order.created fires
  // No createdAt — use envelope occurredAt
}

export type OrderStatusChangedPayload = {
  orderId: string
  restaurantId: string
  restaurantName?: string | null
  restaurantLogoUrl?: string | null
  customerId?: string | null
  organizerUserId?: string | null
  participantUserIds?: string[] | null
  tableId?: string
  tableSessionId?: string | null
  participationMode?: string | null
  newStatus: string
  previousStatus: string
  actorId?: string | null
  tableNumber?: string | null
  totalPrice?: number | null
  itemCount?: number | null
  serviceMode?: 'WAITER' | 'SELF_SERVICE'
  // No updatedAt — use envelope occurredAt
}

export type OrderProjectionEvent =
  | {
      routingKey: 'order.created'
      occurredAt: string
      payload: OrderCreatedPayload
    }
  | {
      routingKey: 'order.status_changed'
      occurredAt: string
      payload: OrderStatusChangedPayload
    }
