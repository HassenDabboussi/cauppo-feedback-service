import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { logger } from 'hono/logger'

import type { OrderProjectionRepository } from '../domains/feedback/order-projection'
import type { FeedbackPublisher } from '../events/publish-feedback-submitted'
import { authMiddleware } from '../middleware/auth'
import type { FeedbackRepository } from '../persistence/feedback-repository'
import { makeFeedbackRoutes } from '../routes/feedback'
import { makeFeedbackReviewRoutes } from '../routes/feedback-review'
import { healthRoute } from '../routes/health'

type AppDeps = {
  feedbackRepository: FeedbackRepository
  orderProjectionRepository: OrderProjectionRepository
  publisher: FeedbackPublisher
}

export function createApp(deps: AppDeps): Hono {
  const app = new Hono()

  app.use('*', async (c, next) => {
    const requestTraceId = c.req.header('X-Trace-ID')?.trim()
    const traceId =
      requestTraceId && requestTraceId.length > 0
        ? requestTraceId
        : crypto.randomUUID()

    c.set('traceId', traceId)

    await next()

    c.header('X-Trace-ID', traceId)
  })
  app.use('*', logger())
  app.use('*', cors())
  app.use('/v1/*', authMiddleware)

  app.route('/health', healthRoute)
  app.route(
    '/v1/feedback',
    makeFeedbackRoutes({
      feedbackRepository: deps.feedbackRepository,
      orderProjectionRepository: deps.orderProjectionRepository,
      feedbackPublisher: deps.publisher,
    }),
  )
  app.route(
    '/v1',
    makeFeedbackReviewRoutes({
      feedbackRepository: deps.feedbackRepository,
      orderProjectionRepository: deps.orderProjectionRepository,
    }),
  )

  return app
}
