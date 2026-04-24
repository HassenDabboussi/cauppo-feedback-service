import type { Context } from 'hono'
import { Hono } from 'hono'
import { z } from 'zod'

import { getReviewFeedbackDetail } from '../domains/feedback/get-review-feedback-detail'
import {
  type ListFeedbackItem,
  listFeedbackForManager,
  listFeedbackForOwner,
} from '../domains/feedback/list-feedback'
import {
  type ModerationAction,
  getModerationTargetStatus,
  moderateFeedback,
} from '../domains/feedback/moderate-feedback'
import { jsonError } from '../http/errors'
import type { AuthClaims } from '../middleware/auth'
import type { FeedbackRepository } from '../persistence/feedback-repository'

type FeedbackReviewRouteEnv = {
  Variables: {
    auth: AuthClaims
    traceId: string
  }
}

const feedbackBatchSchema = z.object({
  feedbackIds: z.array(z.string().min(1)),
})

const toJsonErrorResponse = (
  errorResponse: ReturnType<typeof jsonError>,
): Response =>
  new Response(JSON.stringify(errorResponse.body), {
    status: errorResponse.status,
    headers: {
      'content-type': 'application/json',
    },
  })

const getAuthClaims = (context: Pick<Context, 'get'>): AuthClaims | undefined =>
  context.get('auth') as AuthClaims | undefined

const requireAuthorizedRole = (
  context: Pick<Context, 'get' | 'req'>,
  role: 'MANAGER' | 'OWNER',
): { ok: true; claims: AuthClaims } | { ok: false; response: Response } => {
  const authResult = requireAuth(context, getAuthClaims(context))

  if (!authResult.ok) {
    return authResult
  }

  return requireRole(context, authResult.claims, role)
}

const requireAuth = (
  context: Pick<Context, 'get' | 'req'>,
  claims: AuthClaims | undefined,
): { ok: true; claims: AuthClaims } | { ok: false; response: Response } => {
  if (!claims) {
    return {
      ok: false,
      response: toJsonErrorResponse(
        jsonError(context, 'UNAUTHORIZED', 'Authentication required', 401),
      ),
    }
  }

  return { ok: true, claims }
}

const requireRole = (
  context: Pick<Context, 'get' | 'req'>,
  claims: AuthClaims,
  role: 'MANAGER' | 'OWNER',
): { ok: true; claims: AuthClaims } | { ok: false; response: Response } => {
  if (claims.role !== role) {
    return {
      ok: false,
      response: toJsonErrorResponse(
        jsonError(context, 'FORBIDDEN', 'Forbidden', 403),
      ),
    }
  }

  return { ok: true, claims }
}

const toResponseItem = (item: {
  feedbackId: string
  orderId: string
  rating: number
  status: string
  createdAt: Date
}) => ({
  feedbackId: item.feedbackId,
  orderId: item.orderId,
  rating: item.rating,
  status: item.status,
  createdAt: item.createdAt.toISOString(),
})

const calculateAverageRating = (items: Array<{ rating: number }>) =>
  items.length > 0
    ? items.reduce((sum, item) => sum + item.rating, 0) / items.length
    : null

const toByRestaurantSummary = (items: ListFeedbackItem[]) =>
  Array.from(
    items.reduce((grouped, item) => {
      const restaurantItems = grouped.get(item.restaurantId)

      if (restaurantItems) {
        restaurantItems.push(item)
      } else {
        grouped.set(item.restaurantId, [item])
      }

      return grouped
    }, new Map<string, ListFeedbackItem[]>()),
  ).map(([restaurantId, restaurantItems]) => ({
    restaurantId,
    total: restaurantItems.length,
    averageRating: calculateAverageRating(restaurantItems),
    items: restaurantItems.map(toResponseItem),
  }))

const toModerationErrorResponse = (
  context: Pick<Context, 'get' | 'req'>,
  error: 'FEEDBACK_NOT_FOUND' | 'INVALID_TRANSITION' | 'FORBIDDEN',
) => {
  switch (error) {
    case 'FEEDBACK_NOT_FOUND':
      return jsonError(context, 'FEEDBACK_NOT_FOUND', 'Feedback not found', 404)

    case 'INVALID_TRANSITION':
      return jsonError(
        context,
        'INVALID_TRANSITION',
        'Invalid feedback status transition',
        422,
      )

    case 'FORBIDDEN':
      return jsonError(context, 'FORBIDDEN', 'Forbidden', 403)
  }
}

const requireManagerRestaurantId = (
  context: Pick<Context, 'get' | 'req'>,
  claims: AuthClaims,
): { ok: true; restaurantId: string } | { ok: false; response: Response } => {
  if (!claims.restaurantId) {
    return {
      ok: false,
      response: toJsonErrorResponse(
        jsonError(
          context,
          'FORBIDDEN',
          'Manager restaurant context is required',
          403,
        ),
      ),
    }
  }

  return {
    ok: true,
    restaurantId: claims.restaurantId,
  }
}

const parseBatchRequest = async (
  context: Pick<Context, 'get' | 'req'>,
  request: Request,
): Promise<
  { ok: true; feedbackIds: string[] } | { ok: false; response: Response }
> => {
  const requestJson = await request.json().catch(() => null)
  const parsedBody = feedbackBatchSchema.safeParse(requestJson)

  if (!parsedBody.success) {
    return {
      ok: false,
      response: toJsonErrorResponse(
        jsonError(
          context,
          'VALIDATION_ERROR',
          'Validation failed',
          422,
          parsedBody.error.issues.map((issue) => ({
            field: issue.path.join('.') || 'body',
            message: issue.message,
          })),
        ),
      ),
    }
  }

  return {
    ok: true,
    feedbackIds: parsedBody.data.feedbackIds,
  }
}

const requireManagerContext = (
  context: Pick<Context, 'get' | 'req'>,
):
  | { ok: true; claims: AuthClaims; restaurantId: string }
  | { ok: false; response: Response } => {
  const roleResult = requireAuthorizedRole(context, 'MANAGER')

  if (!roleResult.ok) {
    return roleResult
  }

  const restaurantResult = requireManagerRestaurantId(
    context,
    roleResult.claims,
  )

  if (!restaurantResult.ok) {
    return restaurantResult
  }

  return {
    ok: true,
    claims: roleResult.claims,
    restaurantId: restaurantResult.restaurantId,
  }
}

const requireFeedbackReviewMethod = <T>(
  context: Pick<Context, 'get' | 'req'>,
  method: T | undefined,
  capability: string,
): { ok: true; method: T } | { ok: false; response: Response } => {
  if (!method) {
    return {
      ok: false,
      response: toJsonErrorResponse(
        jsonError(
          context,
          'INTERNAL_ERROR',
          `${capability} is unavailable`,
          500,
        ),
      ),
    }
  }

  return {
    ok: true,
    method,
  }
}

export function makeFeedbackReviewRoutes(deps: {
  feedbackRepository: Pick<FeedbackRepository, 'listByRestaurant' | 'listAll'> &
    Partial<
      Pick<FeedbackRepository, 'findById' | 'updateStatus' | 'bulkUpdateStatus'>
    >
}): Hono<FeedbackReviewRouteEnv> {
  const feedbackReviewRoutes = new Hono<FeedbackReviewRouteEnv>()

  const handleSingleModerationAction =
    (action: ModerationAction) => async (c: Context) => {
      const managerResult = requireManagerContext(c)

      if (!managerResult.ok) {
        return managerResult.response
      }

      const findByIdResult = requireFeedbackReviewMethod(
        c,
        deps.feedbackRepository.findById,
        'Feedback moderation lookup',
      )

      if (!findByIdResult.ok) {
        return findByIdResult.response
      }

      const updateStatusResult = requireFeedbackReviewMethod(
        c,
        deps.feedbackRepository.updateStatus,
        'Feedback moderation updates',
      )

      if (!updateStatusResult.ok) {
        return updateStatusResult.response
      }

      const feedbackId = c.req.param('feedbackId') ?? ''

      const result = await moderateFeedback(
        feedbackId,
        action,
        managerResult.restaurantId,
        {
          findById: findByIdResult.method.bind(deps.feedbackRepository),
          updateStatus: updateStatusResult.method.bind(deps.feedbackRepository),
        },
      )

      if (!result.success) {
        const errorResponse = toModerationErrorResponse(c, result.error)

        return c.json(errorResponse.body, errorResponse.status)
      }

      return c.json(
        {
          feedbackId: result.feedback.feedbackId,
          status: result.feedback.status,
        },
        200,
      )
    }

  const handleBatchModerationAction =
    (action: Extract<ModerationAction, 'read' | 'archive'>) =>
    async (c: Context) => {
      const managerResult = requireManagerContext(c)

      if (!managerResult.ok) {
        return managerResult.response
      }

      const batchResult = await parseBatchRequest(c, c.req.raw)

      if (!batchResult.ok) {
        return batchResult.response
      }

      const bulkUpdateStatusResult = requireFeedbackReviewMethod(
        c,
        deps.feedbackRepository.bulkUpdateStatus,
        'Feedback batch moderation',
      )

      if (!bulkUpdateStatusResult.ok) {
        return bulkUpdateStatusResult.response
      }

      const result = await bulkUpdateStatusResult.method(
        batchResult.feedbackIds,
        getModerationTargetStatus(action),
      )

      return c.json(result, 200)
    }

  feedbackReviewRoutes.get('/manager/feedback', async (c) => {
    const managerResult = requireManagerContext(c)

    if (!managerResult.ok) {
      return managerResult.response
    }

    const status = c.req.query('status')
    const items = await listFeedbackForManager(
      managerResult.restaurantId,
      typeof status === 'string' ? { status } : {},
      deps.feedbackRepository,
    )

    return c.json({ items: items.map(toResponseItem) }, 200)
  })

  feedbackReviewRoutes.get('/manager/feedback/:feedbackId', async (c) => {
    const managerResult = requireManagerContext(c)

    if (!managerResult.ok) {
      return managerResult.response
    }

    const findByIdResult = requireFeedbackReviewMethod(
      c,
      deps.feedbackRepository.findById,
      'Feedback detail lookup',
    )

    if (!findByIdResult.ok) {
      return findByIdResult.response
    }

    const result = await getReviewFeedbackDetail(
      c.req.param('feedbackId'),
      managerResult.restaurantId,
      {
        findById: findByIdResult.method.bind(deps.feedbackRepository),
      },
    )

    if (!result.found) {
      const errorResponse =
        result.error === 'FEEDBACK_NOT_FOUND'
          ? jsonError(c, 'FEEDBACK_NOT_FOUND', 'Feedback not found', 404)
          : jsonError(c, 'FORBIDDEN', 'Forbidden', 403)

      return c.json(errorResponse.body, errorResponse.status)
    }

    return c.json(
      {
        feedbackId: result.feedback.feedbackId,
        orderId: result.feedback.orderId,
        customerId: result.feedback.customerId,
        content: result.feedback.content,
        rating: result.feedback.rating,
        status: result.feedback.status,
      },
      200,
    )
  })

  feedbackReviewRoutes.patch(
    '/manager/feedback/:feedbackId/read',
    handleSingleModerationAction('read'),
  )

  feedbackReviewRoutes.patch(
    '/manager/feedback/:feedbackId/archive',
    handleSingleModerationAction('archive'),
  )

  feedbackReviewRoutes.patch(
    '/manager/feedback/:feedbackId/unarchive',
    handleSingleModerationAction('unarchive'),
  )

  feedbackReviewRoutes.post(
    '/manager/feedback/batch/read',
    handleBatchModerationAction('read'),
  )

  feedbackReviewRoutes.post(
    '/manager/feedback/batch/archive',
    handleBatchModerationAction('archive'),
  )

  feedbackReviewRoutes.get('/owner/feedback', async (c) => {
    const ownerResult = requireAuthorizedRole(c, 'OWNER')

    if (!ownerResult.ok) {
      return ownerResult.response
    }

    const items = await listFeedbackForOwner({}, deps.feedbackRepository)

    return c.json(
      {
        total: items.length,
        items: items.map(toResponseItem),
        byRestaurant: toByRestaurantSummary(items),
      },
      200,
    )
  })

  feedbackReviewRoutes.get(
    '/owner/restaurants/:restaurantId/feedback',
    async (c) => {
      const ownerResult = requireAuthorizedRole(c, 'OWNER')

      if (!ownerResult.ok) {
        return ownerResult.response
      }

      const restaurantId = c.req.param('restaurantId')

      const items = await listFeedbackForOwner(
        { restaurantId },
        deps.feedbackRepository,
      )

      return c.json(
        {
          restaurantId,
          total: items.length,
          averageRating: calculateAverageRating(items),
          items: items.map(toResponseItem),
        },
        200,
      )
    },
  )

  return feedbackReviewRoutes
}
