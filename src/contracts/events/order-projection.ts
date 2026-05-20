export type OrderProjectionExtraSnapshot = {
  extraId: string
  name: string
  price: number
  quantity: number
  lineTotal: number
}

export type OrderProjectionItemSnapshot = {
  menuItemId: string
  name: string
  categoryId: string
  categoryName: string
  quantity: number
  unitPrice: number
  extrasPrice: number
  discountAmount: number
  lineTotal: number
  extras?: OrderProjectionExtraSnapshot[] | null
}

export type OrderCreatedPayload = {
  orderId: string
  organizationId?: string | null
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
  subtotal?: number | null
  totalPrice?: number | null
  discountAmount?: number | null
  promotionId?: string | null
  promoCode?: string | null
  itemCount?: number | null
  guestCount?: number | null
  serviceMode: 'WAITER' | 'SELF_SERVICE'
  items?: OrderProjectionItemSnapshot[] | null
  // No status - initial status is PENDING when order.created fires.
  // No createdAt - use envelope occurredAt.
}

export type OrderStatusChangedPayload = {
  orderId: string
  organizationId?: string | null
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
  actorRole?: string | null
  tableNumber?: string | null
  totalPrice?: number | null
  itemCount?: number | null
  serviceMode?: 'WAITER' | 'SELF_SERVICE'
  servedAt?: string | null
  paidAt?: string | null
  cancelledAt?: string | null
  // No updatedAt - use envelope occurredAt.
}

export type OrderPaidPayload = {
  orderId: string
  organizationId?: string | null
  restaurantId: string
  restaurantName?: string | null
  paidBy: string
  tableNumber: string
  totalAmount: number
  subtotal?: number | null
  discountAmount?: number | null
  promotionId?: string | null
  promoCode?: string | null
  cashierId: string
  serviceMode: 'WAITER' | 'SELF_SERVICE'
  itemCount?: number | null
  paidAt?: string | null
  items?: OrderProjectionItemSnapshot[] | null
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
  | {
      routingKey: 'order.paid'
      occurredAt: string
      payload: OrderPaidPayload
    }
