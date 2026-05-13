import type { FeedbackPublisher } from '../../events/publish-feedback-submitted'
import type {
  FeedbackRepository,
  SavedFeedbackInput,
} from '../../persistence/feedback-repository'
import type {
  OrderProjection,
  OrderProjectionRepository,
} from './order-projection'
import { orderProjectionCustomerCanSubmitFeedback } from './order-projection'

export type SubmitFeedbackInput = {
  orderId: string
  comment: string | null
  rating: number
  customerId: string
  restaurantId: string
}

export type SubmitFeedbackResult =
  | {
      success: true
      feedbackId: string
      orderId: string
      restaurantId: string
      rating: number
      comment: string | null
      status: 'SUBMITTED'
      createdAt: Date
    }
  | {
      success: false
      error:
        | 'ORDER_NOT_FOUND'
        | 'ORDER_NOT_FULFILLED'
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

  if (!orderProjectionCustomerCanSubmitFeedback(projection, input.customerId)) {
    return { success: false, error: 'ORDER_NOT_OWNED' }
  }

  const eligibleStatus =
    projection.serviceMode === 'SELF_SERVICE' ? 'PAID' : 'SERVED'

  if (projection.status !== eligibleStatus) {
    return { success: false, error: 'ORDER_NOT_FULFILLED' }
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
    content: input.comment,
    rating: input.rating,
    status: 'SUBMITTED',
  }

  const savedFeedback = await deps.feedbackRepository.save(feedbackToSave)
  await deps.feedbackPublisher.publishSubmitted({
    feedbackId,
    orderId: input.orderId,
    restaurantId,
    customerId: input.customerId,
    rating: input.rating,
    hasComment: input.comment != null,
  })

  return {
    success: true,
    feedbackId,
    orderId: input.orderId,
    restaurantId,
    rating: input.rating,
    comment: input.comment,
    status: 'SUBMITTED',
    createdAt: savedFeedback.createdAt ?? new Date(),
  }
}
