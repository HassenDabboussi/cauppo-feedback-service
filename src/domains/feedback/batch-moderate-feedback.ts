import type { FeedbackRepository } from '../../persistence/feedback-repository'

import {
  type ModerationAction,
  canApplyModerationAction,
  getModerationTargetStatus,
} from './moderate-feedback'

export type BatchModerationAction = Extract<
  ModerationAction,
  'read' | 'archive'
>

export type BatchModerationResult = {
  updatedCount: number
  feedbackIds: string[]
  skippedCount: number
  skippedReason: string | null
}

const describeSkippedReason = (counts: {
  forbidden: number
  invalidTransition: number
  missing: number
}): string | null => {
  const reasons: string[] = []

  if (counts.forbidden > 0) {
    reasons.push('outside your restaurant scope')
  }

  if (counts.invalidTransition > 0) {
    reasons.push('did not match the required lifecycle transition')
  }

  if (counts.missing > 0) {
    reasons.push('no longer exist')
  }

  if (reasons.length === 0) {
    return null
  }

  if (reasons.length === 1) {
    return `Some selected feedback ${reasons[0]} and remained unchanged.`
  }

  if (reasons.length === 2) {
    return `Some selected feedback ${reasons[0]} or ${reasons[1]} and remained unchanged.`
  }

  return `Some selected feedback ${reasons[0]}, ${reasons[1]}, or ${reasons[2]} and remained unchanged.`
}

export async function batchModerateFeedback(
  feedbackIds: string[],
  action: BatchModerationAction,
  managerRestaurantId: string,
  repo: Pick<FeedbackRepository, 'findById' | 'updateStatus'>,
): Promise<BatchModerationResult> {
  const uniqueFeedbackIds = [...new Set(feedbackIds)]
  const updatedFeedbackIds: string[] = []
  const skippedCounts = {
    forbidden: 0,
    invalidTransition: 0,
    missing: 0,
  }

  for (const feedbackId of uniqueFeedbackIds) {
    const feedback = await repo.findById(feedbackId)

    if (!feedback) {
      skippedCounts.missing += 1
      continue
    }

    if (feedback.restaurantId !== managerRestaurantId) {
      skippedCounts.forbidden += 1
      continue
    }

    if (!canApplyModerationAction(feedback.status, action)) {
      skippedCounts.invalidTransition += 1
      continue
    }

    const updatedFeedback = await repo.updateStatus(
      feedbackId,
      getModerationTargetStatus(action),
    )

    if (!updatedFeedback) {
      skippedCounts.missing += 1
      continue
    }

    updatedFeedbackIds.push(updatedFeedback.feedbackId)
  }

  return {
    updatedCount: updatedFeedbackIds.length,
    feedbackIds: updatedFeedbackIds,
    skippedCount:
      skippedCounts.forbidden +
      skippedCounts.invalidTransition +
      skippedCounts.missing,
    skippedReason: describeSkippedReason(skippedCounts),
  }
}
