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
          restaurantId: projection.restaurantId,
          customerId: projection.customerId,
          status:
            projection.status as (typeof orderFeedbackProjection.$inferInsert)['status'],
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: orderFeedbackProjection.orderId,
          set: {
            status:
              projection.status as (typeof orderFeedbackProjection.$inferInsert)['status'],
            updatedAt,
            customerId: projection.customerId,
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
        restaurantId: projection.restaurantId,
        customerId: projection.customerId,
        status: projection.status,
        createdAt: projection.createdAt,
        updatedAt: projection.updatedAt,
      }
    },
  }
}
