import type {
  FeedbackRepository,
  SavedFeedback,
} from '../../persistence/feedback-repository'
import type { OrderProjectionRepository } from './order-projection'

export type GetFeedbackDetailResult =
  | {
      found: true
      feedback: SavedFeedback
      order: {
        restaurantName: string | null
        tableNumber: string | null
        totalPrice: number | null
        itemCount: number | null
        createdAt: Date | null
      }
    }
  | { found: false; error: 'FEEDBACK_NOT_FOUND' | 'FORBIDDEN' }

export async function getFeedbackDetail(
  feedbackId: string,
  requestingCustomerId: string,
  repos: {
    feedback: Pick<FeedbackRepository, 'findById'>
    orderProjection: Pick<OrderProjectionRepository, 'findByOrderId'>
  },
): Promise<GetFeedbackDetailResult> {
  const feedback = await repos.feedback.findById(feedbackId)

  if (!feedback) {
    return { found: false, error: 'FEEDBACK_NOT_FOUND' }
  }

  if (feedback.customerId !== requestingCustomerId) {
    return { found: false, error: 'FORBIDDEN' }
  }

  const projection = await repos.orderProjection.findByOrderId(feedback.orderId)

  return {
    found: true,
    feedback,
    order: {
      restaurantName: projection?.restaurantName ?? null,
      tableNumber: projection?.tableNumber ?? null,
      totalPrice: projection?.totalPrice ?? null,
      itemCount: projection?.itemCount ?? null,
      createdAt: projection?.createdAt ?? null,
    },
  }
}
