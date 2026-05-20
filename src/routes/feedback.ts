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
import type { AuthClaims } from '../middleware/auth'
import type { FeedbackRepository } from '../persistence/feedback-repository'

type FeedbackRouteEnv = {
  Variables: {
    auth: AuthClaims
    traceId: string
  }
}

const feedbackSubmissionSchema = z.object({
  orderId: z.string().min(1),
  comment: z.string().max(1000).nullable().optional(),
  rating: z.number().int().min(1).max(5),
})

const feedbackHistoryQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
  rating: z.coerce.number().int().min(1).max(5).optional(),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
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
      return jsonError(context, 'ORDER_NOT_FOUND', 'Order not found', 404)

    case 'ORDER_NOT_OWNED':
      return jsonError(
        context,
        'ORDER_NOT_OWNED',
        'Order belongs to another customer',
        403,
      )

    case 'ORDER_NOT_FULFILLED':
      return jsonError(
        context,
        'ORDER_NOT_FULFILLED',
        'Order is not yet feedback-eligible',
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
  feedbackRepository: Pick<
    FeedbackRepository,
    'findByOrderId' | 'save' | 'listByCustomer'
  > &
    Partial<Pick<FeedbackRepository, 'findById'>>
  feedbackPublisher: FeedbackPublisher
}) {
  const feedbackRoutes = new Hono<FeedbackRouteEnv>()

  feedbackRoutes.get('/customer/feedback', async (c) => {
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
      const errorResponse = jsonError(c, 'FORBIDDEN', 'Forbidden', 403)

      return c.json(errorResponse.body, errorResponse.status)
    }

    const query = feedbackHistoryQuerySchema.safeParse({
      page: c.req.query('page'),
      limit: c.req.query('limit'),
      rating: c.req.query('rating'),
      sortOrder: c.req.query('sortOrder'),
    })

    if (!query.success) {
      const errorResponse = jsonError(
        c,
        'VALIDATION_ERROR',
        'Validation failed',
        422,
        query.error.issues.map((issue) => ({
          field: issue.path.join('.') || 'query',
          message: issue.message,
        })),
      )

      return c.json(errorResponse.body, errorResponse.status)
    }

    const feedback = await deps.feedbackRepository.listByCustomer(claims.sub, {
      ...(query.data.rating !== undefined ? { rating: query.data.rating } : {}),
      sortOrder: query.data.sortOrder,
    })
    const startIndex = (query.data.page - 1) * query.data.limit
    const pageItems = feedback.slice(startIndex, startIndex + query.data.limit)

    const projectedFeedback = await Promise.all(
      pageItems.map(async (item) => {
        const projection = await deps.orderProjectionRepository.findByOrderId(
          item.orderId,
        )

        return {
          id: item.feedbackId,
          orderId: item.orderId,
          restaurantName: projection?.restaurantName ?? 'Unknown restaurant',
          restaurantLogoUrl: projection?.restaurantLogoUrl ?? null,
          rating: item.rating,
          comment: item.content,
          orderTotal: projection?.totalPrice ?? null,
          tableNumber: projection?.tableNumber ?? null,
          createdAt: item.createdAt?.toISOString() ?? null,
        }
      }),
    )

    const total = feedback.length
    const totalPages = total === 0 ? 0 : Math.ceil(total / query.data.limit)

    return c.json(
      {
        feedback: projectedFeedback,
        pagination: {
          total,
          page: query.data.page,
          limit: query.data.limit,
          totalPages,
          hasNext: query.data.page < totalPages,
          hasPrevious: query.data.page > 1 && total > 0,
        },
      },
      200,
    )
  })

  feedbackRoutes.post('/feedback', async (c) => {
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
        comment: parsedBody.data.comment ?? null,
        rating: parsedBody.data.rating,
        customerId: claims.sub,
        restaurantId: claims.restaurantId ?? '',
        traceId: c.get('traceId'),
      },
      deps,
    )

    if (!result.success) {
      const errorResponse = toDomainErrorResponse(result, c)

      return c.json(errorResponse.body, errorResponse.status)
    }

    return c.json(
      {
        id: result.feedbackId,
        orderId: result.orderId,
        restaurantId: result.restaurantId,
        rating: result.rating,
        comment: result.comment,
        status: result.status,
        createdAt: result.createdAt.toISOString(),
      },
      201,
    )
  })

  feedbackRoutes.get('/feedback/:id', async (c) => {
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
        id: result.feedback.feedbackId,
        orderId: result.feedback.orderId,
        restaurantName: result.order.restaurantName,
        rating: result.feedback.rating,
        comment: result.feedback.content,
        createdAt: result.feedback.createdAt?.toISOString() ?? null,
        order: {
          tableNumber: result.order.tableNumber,
          totalPrice: result.order.totalPrice,
          itemCount: result.order.itemCount,
          createdAt: result.order.createdAt?.toISOString() ?? null,
        },
      },
      200,
    )
  })

  return feedbackRoutes
}
