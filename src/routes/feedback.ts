import type { Context } from 'hono'
import { Hono } from 'hono'
import { z } from 'zod'

import { getFeedbackDetail } from '../domains/feedback/get-feedback-detail'
import type { OrderProjectionRepository } from '../domains/feedback/order-projection'
import {
  type SubmitFeedbackResult,
  submitFeedback,
} from '../domains/feedback/submit-feedback'
import type { FeedbackPublisher } from '../events/publish-feedback-submitted'
import { jsonError } from '../http/errors'
import type { FeedbackRepository } from '../persistence/feedback-repository'

export type AuthClaims = {
  sub: string
  role: string
  restaurantId: string | null
}

declare module 'hono' {
  interface ContextVariableMap {
    auth: AuthClaims
  }
}

type FeedbackRouteEnv = {
  Variables: {
    auth: AuthClaims
    traceId: string
  }
}

const feedbackSubmissionSchema = z.object({
  orderId: z.string().min(1),
  content: z.string().max(1000).nullable().optional(),
  rating: z.number().int().min(1).max(5),
})

const toDomainErrorResponse = (
  result: Extract<SubmitFeedbackResult, { success: false }>,
  context: Pick<Context, 'get' | 'req'>,
) => {
  switch (result.error) {
    case 'PROJECTION_UNAVAILABLE':
      return jsonError(
        context,
        'PROJECTION_UNAVAILABLE',
        'Order eligibility service is temporarily unavailable',
        503,
      )

    case 'ORDER_NOT_FOUND':
      return jsonError(context, 'ORDER_NOT_FOUND', 'Order not found', 422)

    case 'ORDER_NOT_OWNED':
      return jsonError(
        context,
        'ORDER_NOT_OWNED',
        'Order belongs to another customer',
        403,
      )

    case 'ORDER_NOT_ELIGIBLE':
      return jsonError(
        context,
        'ORDER_NOT_ELIGIBLE',
        'Order is not eligible for feedback',
        422,
      )

    case 'DUPLICATE_FEEDBACK':
      return jsonError(
        context,
        'DUPLICATE_FEEDBACK',
        'Feedback already exists for this order',
        409,
      )
  }
}

export function makeFeedbackRoutes(deps: {
  orderProjectionRepository: Pick<OrderProjectionRepository, 'findByOrderId'>
  feedbackRepository: Pick<FeedbackRepository, 'findByOrderId' | 'save'> &
    Partial<Pick<FeedbackRepository, 'findById'>>
  feedbackPublisher: FeedbackPublisher
}) {
  const feedbackRoutes = new Hono<FeedbackRouteEnv>()

  feedbackRoutes.post('/', async (c) => {
    const claims = c.get('auth') as AuthClaims | undefined

    if (!claims) {
      const errorResponse = jsonError(
        c,
        'UNAUTHORIZED',
        'Authentication required',
        401,
      )

      return c.json(errorResponse.body, errorResponse.status)
    }

    if (claims.role !== 'CUSTOMER') {
      const errorResponse = jsonError(
        c,
        'FORBIDDEN',
        'Only customers can submit feedback',
        403,
      )

      return c.json(errorResponse.body, errorResponse.status)
    }

    const requestJson = await c.req.json().catch(() => null)
    const parsedBody = feedbackSubmissionSchema.safeParse(requestJson)

    if (!parsedBody.success) {
      const errorResponse = jsonError(
        c,
        'VALIDATION_ERROR',
        'Validation failed',
        422,
        parsedBody.error.issues.map((issue) => ({
          field: issue.path.join('.') || 'body',
          message: issue.message,
        })),
      )

      return c.json(errorResponse.body, errorResponse.status)
    }

    const result = await submitFeedback(
      {
        orderId: parsedBody.data.orderId,
        content: parsedBody.data.content ?? null,
        rating: parsedBody.data.rating,
        customerId: claims.sub,
        restaurantId: claims.restaurantId ?? '',
      },
      deps,
    )

    if (!result.success) {
      const errorResponse = toDomainErrorResponse(result, c)

      return c.json(errorResponse.body, errorResponse.status)
    }

    return c.json(
      {
        feedbackId: result.feedbackId,
        orderId: result.orderId,
        status: result.status,
      },
      201,
    )
  })

  feedbackRoutes.get('/:id', async (c) => {
    const claims = c.get('auth') as AuthClaims | undefined

    if (!claims) {
      const errorResponse = jsonError(
        c,
        'UNAUTHORIZED',
        'Authentication required',
        401,
      )

      return c.json(errorResponse.body, errorResponse.status)
    }

    if (claims.role !== 'CUSTOMER') {
      const errorResponse = jsonError(
        c,
        'FORBIDDEN',
        'Only customers can read feedback detail',
        403,
      )

      return c.json(errorResponse.body, errorResponse.status)
    }

    if (!deps.feedbackRepository.findById) {
      const errorResponse = jsonError(
        c,
        'NOT_IMPLEMENTED',
        'Feedback detail is not implemented yet',
        501,
      )

      return c.json(errorResponse.body, errorResponse.status)
    }

    const findById = deps.feedbackRepository.findById.bind(
      deps.feedbackRepository,
    )

    const feedbackRepository = {
      findById: (feedbackId: string) => findById(feedbackId),
    }

    const result = await getFeedbackDetail(c.req.param('id'), claims.sub, {
      feedback: feedbackRepository,
      orderProjection: deps.orderProjectionRepository,
    })

    if (!result.found) {
      const errorResponse =
        result.error === 'FEEDBACK_NOT_FOUND'
          ? jsonError(c, 'FEEDBACK_NOT_FOUND', 'Feedback not found', 404)
          : jsonError(
              c,
              'FORBIDDEN',
              'Feedback belongs to another customer',
              403,
            )

      return c.json(errorResponse.body, errorResponse.status)
    }

    return c.json(
      {
        feedbackId: result.feedback.feedbackId,
        orderId: result.feedback.orderId,
        content: result.feedback.content,
        rating: result.feedback.rating,
        status: result.feedback.status,
        order: {
          status: result.orderStatus,
        },
      },
      200,
    )
  })

  return feedbackRoutes
}
