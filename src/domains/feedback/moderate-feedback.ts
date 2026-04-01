import type {
  FeedbackRepository,
  FeedbackStatus,
  SavedFeedback,
} from '../../persistence/feedback-repository'

export type ModerationAction = 'read' | 'archive' | 'unarchive'

export type ModerationResult =
  | { success: true; feedback: SavedFeedback }
  | {
      success: false
      error: 'FEEDBACK_NOT_FOUND' | 'INVALID_TRANSITION' | 'FORBIDDEN'
    }

type ModerationTransition = {
  from: FeedbackStatus
  to: FeedbackStatus
}

const MODERATION_TRANSITIONS = {
  read: {
    from: 'SUBMITTED',
    to: 'READ',
  },
  archive: {
    from: 'READ',
    to: 'ARCHIVED',
  },
  unarchive: {
    from: 'ARCHIVED',
    to: 'READ',
  },
} satisfies Record<ModerationAction, ModerationTransition>

export const getModerationTransition = (
  action: ModerationAction,
): ModerationTransition => MODERATION_TRANSITIONS[action]

export const getModerationTargetStatus = (
  action: ModerationAction,
): FeedbackStatus => getModerationTransition(action).to

export const canApplyModerationAction = (
  currentStatus: string,
  action: ModerationAction,
) => currentStatus === getModerationTransition(action).from

export async function moderateFeedback(
  feedbackId: string,
  action: ModerationAction,
  managerRestaurantId: string,
  repo: Pick<FeedbackRepository, 'findById' | 'updateStatus'>,
): Promise<ModerationResult> {
  const feedback = await repo.findById(feedbackId)

  if (!feedback) {
    return { success: false, error: 'FEEDBACK_NOT_FOUND' }
  }

  if (feedback.restaurantId !== managerRestaurantId) {
    return { success: false, error: 'FORBIDDEN' }
  }

  const transition = getModerationTransition(action)

  if (!canApplyModerationAction(feedback.status, action)) {
    return { success: false, error: 'INVALID_TRANSITION' }
  }

  const updatedFeedback = await repo.updateStatus(feedbackId, transition.to)

  if (!updatedFeedback) {
    return { success: false, error: 'FEEDBACK_NOT_FOUND' }
  }

  return {
    success: true,
    feedback: updatedFeedback,
  }
}
