import type { FeedbackPublisher } from '../../events/publish-feedback-submitted'
import { FEEDBACK_SUBMITTED_ROUTING_KEY } from '../../events/publish-feedback-submitted'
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
  traceId: string
}

export type SubmitFeedbackResult =
  | {
      success: true
      feedbackId: string
      orderId: string
      organizationId: string | null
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
  const submittedAt = (savedFeedback.createdAt ?? new Date()).toISOString()
  await deps.feedbackPublisher.publishSubmitted({
    eventId: crypto.randomUUID(),
    eventType: FEEDBACK_SUBMITTED_ROUTING_KEY,
    eventVersion: '2.0.0',
    source: 'feedback-service',
    occurredAt: submittedAt,
    traceId: input.traceId,
    tenant: {
      organizationId: projection.organizationId ?? null,
      restaurantId,
    },
    actor: {
      userId: input.customerId,
      role: 'CUSTOMER',
    },
    payload: {
      feedbackId,
      organizationId: projection.organizationId ?? null,
      restaurantId,
      customerId: input.customerId,
      orderId: input.orderId,
      rating: input.rating,
      commentPresent: input.comment != null,
      submittedAt,
    },
  })

  return {
    success: true,
    feedbackId,
    orderId: input.orderId,
    organizationId: projection.organizationId ?? null,
    restaurantId,
    rating: input.rating,
    comment: input.comment,
    status: 'SUBMITTED',
    createdAt: savedFeedback.createdAt ?? new Date(),
  }
}
