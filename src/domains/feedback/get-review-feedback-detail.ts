import type {
  FeedbackRepository,
  SavedFeedback,
} from '../../persistence/feedback-repository'
import type { OrderProjectionRepository } from './order-projection'

export type ReviewFeedbackOrderContext = {
  id: string
  status: string
  tableNumber: string | null
  totalPrice: number | null
  createdAt: Date | null
  servedAt: Date | null
  acceptedBy: {
    id: string
    name: string | null
  } | null
  items: string[]
  itemCount: number | null
}

export type GetReviewFeedbackDetailResult =
  | {
      found: true
      feedback: SavedFeedback
      order: ReviewFeedbackOrderContext
    }
  | { found: false; error: 'FEEDBACK_NOT_FOUND' | 'FORBIDDEN' }

export async function getReviewFeedbackDetail(
  feedbackId: string,
  managerRestaurantId: string,
  repos: {
    feedback: Pick<FeedbackRepository, 'findById'>
    orderProjection: Pick<OrderProjectionRepository, 'findByOrderId'>
  },
): Promise<GetReviewFeedbackDetailResult> {
  const feedback = await repos.feedback.findById(feedbackId)

  if (!feedback) {
    return { found: false, error: 'FEEDBACK_NOT_FOUND' }
  }

  if (feedback.restaurantId !== managerRestaurantId) {
    return { found: false, error: 'FORBIDDEN' }
  }

  const projection = await repos.orderProjection.findByOrderId(feedback.orderId)

  return {
    found: true,
    feedback,
    order: {
      id: feedback.orderId,
      status: projection?.status ?? 'UNKNOWN',
      tableNumber: projection?.tableNumber ?? null,
      totalPrice: projection?.totalPrice ?? null,
      createdAt: projection?.createdAt ?? null,
      servedAt: projection?.servedAt ?? null,
      acceptedBy: projection?.acceptedById
        ? {
            id: projection.acceptedById,
            name: null,
          }
        : null,
      items: [],
      itemCount: projection?.itemCount ?? null,
    },
  }
}
