import type {
  FeedbackRepository,
  SavedFeedback,
} from '../../persistence/feedback-repository'

export type GetReviewFeedbackDetailResult =
  | { found: true; feedback: SavedFeedback }
  | { found: false; error: 'FEEDBACK_NOT_FOUND' | 'FORBIDDEN' }

export async function getReviewFeedbackDetail(
  feedbackId: string,
  managerRestaurantId: string,
  repo: Pick<FeedbackRepository, 'findById'>,
): Promise<GetReviewFeedbackDetailResult> {
  const feedback = await repo.findById(feedbackId)

  if (!feedback) {
    return { found: false, error: 'FEEDBACK_NOT_FOUND' }
  }

  if (feedback.restaurantId !== managerRestaurantId) {
    return { found: false, error: 'FORBIDDEN' }
  }

  return { found: true, feedback }
}
