import type { FeedbackPublisher } from '../../events/publish-feedback-submitted'
import type {
  FeedbackRepository,
  SavedFeedbackInput,
} from '../../persistence/feedback-repository'
import type {
  OrderProjection,
  OrderProjectionRepository,
} from './order-projection'

export type SubmitFeedbackInput = {
  orderId: string
  content: string | null
  rating: number
  customerId: string
  restaurantId: string
}

export type SubmitFeedbackResult =
  | { success: true; feedbackId: string; orderId: string; status: 'SUBMITTED' }
  | {
      success: false
      error:
        | 'ORDER_NOT_FOUND'
        | 'ORDER_NOT_ELIGIBLE'
        | 'ORDER_NOT_OWNED'
        | 'DUPLICATE_FEEDBACK'
        | 'PROJECTION_UNAVAILABLE'
    }

export async function submitFeedback(
  input: SubmitFeedbackInput,
  deps: {
    orderProjectionRepository: Pick<OrderProjectionRepository, 'findByOrderId'>
    feedbackRepository: Pick<FeedbackRepository, 'findByOrderId' | 'save'>
    feedbackPublisher: FeedbackPublisher
  },
): Promise<SubmitFeedbackResult> {
  let projection: OrderProjection | null

  try {
    projection = await deps.orderProjectionRepository.findByOrderId(
      input.orderId,
    )
  } catch {
    return { success: false, error: 'PROJECTION_UNAVAILABLE' }
  }

  if (!projection) {
    return { success: false, error: 'ORDER_NOT_FOUND' }
  }

  if (projection.customerId !== input.customerId) {
    return { success: false, error: 'ORDER_NOT_OWNED' }
  }

  if (projection.status !== 'SERVED') {
    return { success: false, error: 'ORDER_NOT_ELIGIBLE' }
  }

  const existingFeedback = await deps.feedbackRepository.findByOrderId(
    input.orderId,
  )

  if (existingFeedback) {
    return { success: false, error: 'DUPLICATE_FEEDBACK' }
  }

  const feedbackId = crypto.randomUUID()
  const restaurantId = projection.restaurantId || input.restaurantId

  const feedbackToSave: SavedFeedbackInput = {
    feedbackId,
    orderId: input.orderId,
    customerId: input.customerId,
    restaurantId,
    content: input.content,
    rating: input.rating,
    status: 'SUBMITTED',
  }

  await deps.feedbackRepository.save(feedbackToSave)
  await deps.feedbackPublisher.publishSubmitted({
    feedbackId,
    orderId: input.orderId,
    restaurantId,
    customerId: input.customerId,
    rating: input.rating,
    hasComment: input.content != null,
  })

  return {
    success: true,
    feedbackId,
    orderId: input.orderId,
    status: 'SUBMITTED',
  }
}
