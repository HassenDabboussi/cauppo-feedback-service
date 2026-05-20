import { sql } from 'drizzle-orm'

import type { DrizzleDb } from '../db'
import { orderFeedbackProjection } from '../db/schema/feedback'
import type {
  OrderProjection,
  OrderProjectionRepository,
} from '../domains/feedback/order-projection'

export function makeOrderProjectionRepository(
  db: DrizzleDb,
): OrderProjectionRepository {
  return {
    async upsert(projection: OrderProjection): Promise<void> {
      const createdAt = projection.createdAt ?? new Date()
      const updatedAt = projection.updatedAt ?? createdAt

      await db
        .insert(orderFeedbackProjection)
        .values({
          orderId: projection.orderId,
          organizationId: projection.organizationId ?? null,
          restaurantId: projection.restaurantId,
          restaurantName: projection.restaurantName ?? null,
          restaurantLogoUrl: projection.restaurantLogoUrl ?? null,
          customerId: projection.customerId,
          participantUserIds: projection.participantUserIds ?? null,
          status:
            projection.status as (typeof orderFeedbackProjection.$inferInsert)['status'],
          serviceMode: projection.serviceMode ?? null,
          tableNumber: projection.tableNumber ?? null,
          totalPrice: projection.totalPrice ?? null,
          itemCount: projection.itemCount ?? null,
          acceptedById: projection.acceptedById ?? null,
          servedAt: projection.servedAt ?? null,
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: orderFeedbackProjection.orderId,
          set: {
            status:
              projection.status as (typeof orderFeedbackProjection.$inferInsert)['status'],
            updatedAt,
            organizationId: projection.organizationId ?? null,
            restaurantName: projection.restaurantName ?? null,
            restaurantLogoUrl: projection.restaurantLogoUrl ?? null,
            customerId: projection.customerId,
            participantUserIds: projection.participantUserIds ?? null,
            serviceMode: projection.serviceMode ?? null,
            tableNumber: projection.tableNumber ?? null,
            totalPrice: projection.totalPrice ?? null,
            itemCount: projection.itemCount ?? null,
            acceptedById: projection.acceptedById ?? null,
            servedAt: projection.servedAt ?? null,
          },
        })
    },

    async findByOrderId(orderId: string): Promise<OrderProjection | null> {
      const [projection] = await db
        .select()
        .from(orderFeedbackProjection)
        .where(sql`${orderFeedbackProjection.orderId} = ${orderId}`)
        .limit(1)

      if (!projection) {
        return null
      }

      return {
        orderId: projection.orderId,
        organizationId: projection.organizationId,
        restaurantId: projection.restaurantId,
        restaurantName: projection.restaurantName,
        restaurantLogoUrl: projection.restaurantLogoUrl,
        customerId: projection.customerId,
        participantUserIds: projection.participantUserIds ?? null,
        status: projection.status,
        serviceMode:
          projection.serviceMode === 'WAITER' ||
          projection.serviceMode === 'SELF_SERVICE'
            ? projection.serviceMode
            : null,
        tableNumber: projection.tableNumber,
        totalPrice: projection.totalPrice,
        itemCount: projection.itemCount,
        acceptedById: projection.acceptedById,
        servedAt: projection.servedAt,
        createdAt: projection.createdAt,
        updatedAt: projection.updatedAt,
      }
    },
  }
}
