import { and, desc, eq, inArray } from 'drizzle-orm'

import type { DrizzleDb } from '../db'
import { customerFeedback } from '../db/schema/feedback'

export type SavedFeedbackInput = {
  feedbackId: string
  orderId: string
  customerId: string
  restaurantId: string
  content: string | null
  rating: number
  status: string
}

export type SavedFeedback = SavedFeedbackInput & {
  createdAt?: Date
}

export type FeedbackStatus = (typeof customerFeedback.$inferSelect)['status']

export type FeedbackRepository = {
  findByOrderId(orderId: string): Promise<SavedFeedback | null>
  save(feedback: SavedFeedbackInput): Promise<SavedFeedback>
  findById(feedbackId: string): Promise<SavedFeedback | null>
  listByCustomer(
    customerId: string,
    options?: { rating?: number; sortOrder?: 'asc' | 'desc' },
  ): Promise<SavedFeedback[]>
  updateStatus(
    feedbackId: string,
    newStatus: string,
  ): Promise<SavedFeedback | null>
  bulkUpdateStatus(
    feedbackIds: string[],
    newStatus: string,
  ): Promise<{ updated: number }>
  listByRestaurant(
    restaurantId: string,
    filters?: { status?: string },
  ): Promise<SavedFeedback[]>
  listAll(filters?: { restaurantId?: string }): Promise<SavedFeedback[]>
}

const mapSavedFeedback = (
  row: typeof customerFeedback.$inferSelect,
): SavedFeedback => ({
  feedbackId: row.id,
  orderId: row.orderId as string,
  customerId: row.customerId,
  restaurantId: row.restaurantId,
  content: row.content,
  rating: row.rating,
  status: row.status,
  createdAt: row.createdAt,
})

const toFeedbackStatus = (status: string): FeedbackStatus =>
  status as FeedbackStatus

const mapSavedFeedbackRows = (
  rows: (typeof customerFeedback.$inferSelect)[],
): SavedFeedback[] => rows.map(mapSavedFeedback)

export function makeFeedbackRepository(db: DrizzleDb): FeedbackRepository {
  return {
    async findByOrderId(orderId: string): Promise<SavedFeedback | null> {
      const [feedback] = await db
        .select()
        .from(customerFeedback)
        .where(eq(customerFeedback.orderId, orderId))
        .limit(1)

      return feedback ? mapSavedFeedback(feedback) : null
    },

    async save(feedback: SavedFeedbackInput): Promise<SavedFeedback> {
      const [savedFeedback] = await db
        .insert(customerFeedback)
        .values({
          id: feedback.feedbackId,
          orderId: feedback.orderId,
          customerId: feedback.customerId,
          restaurantId: feedback.restaurantId,
          content: feedback.content,
          rating: feedback.rating,
          status: toFeedbackStatus(feedback.status),
        })
        .returning()

      if (!savedFeedback) {
        throw new Error('Failed to persist feedback record')
      }

      return mapSavedFeedback(savedFeedback)
    },

    async findById(feedbackId: string): Promise<SavedFeedback | null> {
      const [feedback] = await db
        .select()
        .from(customerFeedback)
        .where(eq(customerFeedback.id, feedbackId))
        .limit(1)

      return feedback ? mapSavedFeedback(feedback) : null
    },

    async listByCustomer(
      customerId: string,
      options?: { rating?: number; sortOrder?: 'asc' | 'desc' },
    ): Promise<SavedFeedback[]> {
      const orderByClause =
        options?.sortOrder === 'asc'
          ? customerFeedback.createdAt
          : desc(customerFeedback.createdAt)

      const feedback = options?.rating
        ? await db
            .select()
            .from(customerFeedback)
            .where(
              and(
                eq(customerFeedback.customerId, customerId),
                eq(customerFeedback.rating, options.rating),
              ),
            )
            .orderBy(orderByClause)
        : await db
            .select()
            .from(customerFeedback)
            .where(eq(customerFeedback.customerId, customerId))
            .orderBy(orderByClause)

      return mapSavedFeedbackRows(feedback)
    },

    async updateStatus(
      feedbackId: string,
      newStatus: string,
    ): Promise<SavedFeedback | null> {
      const [feedback] = await db
        .update(customerFeedback)
        .set({
          status: toFeedbackStatus(newStatus),
        })
        .where(eq(customerFeedback.id, feedbackId))
        .returning()

      return feedback ? mapSavedFeedback(feedback) : null
    },

    async bulkUpdateStatus(
      feedbackIds: string[],
      newStatus: string,
    ): Promise<{ updated: number }> {
      if (feedbackIds.length === 0) {
        return { updated: 0 }
      }

      const updatedFeedback = await db
        .update(customerFeedback)
        .set({
          status: toFeedbackStatus(newStatus),
        })
        .where(inArray(customerFeedback.id, feedbackIds))
        .returning({ feedbackId: customerFeedback.id })

      return { updated: updatedFeedback.length }
    },

    async listByRestaurant(
      restaurantId: string,
      filters?: { status?: string },
    ): Promise<SavedFeedback[]> {
      const feedback = filters?.status
        ? await db
            .select()
            .from(customerFeedback)
            .where(
              and(
                eq(customerFeedback.restaurantId, restaurantId),
                eq(customerFeedback.status, filters.status as FeedbackStatus),
              ),
            )
            .orderBy(desc(customerFeedback.createdAt))
        : await db
            .select()
            .from(customerFeedback)
            .where(eq(customerFeedback.restaurantId, restaurantId))
            .orderBy(desc(customerFeedback.createdAt))

      return mapSavedFeedbackRows(feedback)
    },

    async listAll(filters?: { restaurantId?: string }): Promise<
      SavedFeedback[]
    > {
      const feedback = filters?.restaurantId
        ? await db
            .select()
            .from(customerFeedback)
            .where(eq(customerFeedback.restaurantId, filters.restaurantId))
            .orderBy(desc(customerFeedback.createdAt))
        : await db
            .select()
            .from(customerFeedback)
            .orderBy(desc(customerFeedback.createdAt))

      return mapSavedFeedbackRows(feedback)
    },
  }
}
