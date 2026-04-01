import type {
  FeedbackRepository,
  SavedFeedback,
} from '../../persistence/feedback-repository'

export type ListFeedbackItem = {
  feedbackId: string
  orderId: string
  restaurantId: string
  rating: number
  status: string
  createdAt: Date
}

const toListFeedbackItem = (feedback: SavedFeedback): ListFeedbackItem => {
  if (!feedback.createdAt) {
    throw new Error(`Feedback ${feedback.feedbackId} is missing createdAt`)
  }

  return {
    feedbackId: feedback.feedbackId,
    orderId: feedback.orderId,
    restaurantId: feedback.restaurantId,
    rating: feedback.rating,
    status: feedback.status,
    createdAt: feedback.createdAt,
  }
}

export async function listFeedbackForManager(
  restaurantId: string,
  filters: { status?: string },
  repo: Pick<FeedbackRepository, 'listByRestaurant'>,
): Promise<ListFeedbackItem[]> {
  const feedback = await repo.listByRestaurant(restaurantId, filters)

  return feedback.map(toListFeedbackItem)
}

export async function listFeedbackForOwner(
  filters: { restaurantId?: string },
  repo: Pick<FeedbackRepository, 'listAll'>,
): Promise<ListFeedbackItem[]> {
  const feedback = await repo.listAll(filters)

  return feedback.map(toListFeedbackItem)
}
