import { describe, expect, it } from 'bun:test'
import { Hono } from 'hono'

import { makeFeedbackRoutes } from '../../src/routes/feedback'

type AuthClaims = {
  sub: string
  role: string
  restaurantId: string | null
}

type SavedFeedback = {
  feedbackId: string
  orderId: string
  customerId: string
  restaurantId: string
  content: string | null
  rating: number
  status: string
  createdAt?: Date
}

type AppEnv = {
  Variables: {
    auth: AuthClaims
    traceId: string
  }
}

class ThrowingOrderProjectionRepository {
  async findByOrderId(_orderId: string): Promise<never> {
    throw new Error('Connection to order projection store failed')
  }
}

class FakeFeedbackRepository {
  async findByOrderId(_orderId: string): Promise<SavedFeedback | null> {
    return null
  }

  async findById(_feedbackId: string): Promise<SavedFeedback | null> {
    return null
  }

  async save(feedback: SavedFeedback): Promise<SavedFeedback> {
    return feedback
  }

  async listByCustomer(): Promise<SavedFeedback[]> {
    return []
  }
}

class FakeFeedbackPublisher {
  async publishSubmitted(_payload: Record<string, unknown>): Promise<void> {}
}

function buildApp() {
  const app = new Hono<AppEnv>()

  app.use('*', async (c, next) => {
    const requestTraceId = c.req.header('X-Trace-ID') ?? crypto.randomUUID()

    c.set('traceId', requestTraceId)
    await next()
    c.header('X-Trace-ID', requestTraceId)
  })

  app.use('*', async (c, next) => {
    c.set('auth', {
      sub: crypto.randomUUID(),
      role: 'CUSTOMER',
      restaurantId: null,
    } as never)

    await next()
  })

  app.route(
    '/v1',
    makeFeedbackRoutes({
      orderProjectionRepository: new ThrowingOrderProjectionRepository(),
      feedbackRepository: new FakeFeedbackRepository(),
      feedbackPublisher: new FakeFeedbackPublisher(),
    }),
  )

  return app
}

describe('Sprint 7 Task 7.3 projection unavailability contract', () => {
  it('returns 503 with the shared error envelope when POST /v1/feedback cannot read the order projection', async () => {
    const app = buildApp()

    const response = await app.request('/v1/feedback', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Trace-ID': 'trace-projection-unavailable',
      },
      body: JSON.stringify({
        orderId: crypto.randomUUID(),
        rating: 4,
      }),
    })

    expect(response.status).toBe(503)

    const body = (await response.json()) as {
      error: {
        code: string
        message: string
      }
      traceId: string
      timestamp: string
      path: string
    }

    expect(body).toMatchObject({
      error: {
        code: 'PROJECTION_UNAVAILABLE',
      },
      traceId: 'trace-projection-unavailable',
      path: '/v1/feedback',
    })
    expect(typeof body.error.message).toBe('string')
    expect(body.error.message.length).toBeGreaterThan(0)
    expect(typeof body.timestamp).toBe('string')
    expect(Number.isNaN(Date.parse(body.timestamp))).toBe(false)
  })

  it('keeps GET /v1/feedback/:id available when the order projection repository throws', async () => {
    const app = buildApp()
    const feedbackId = crypto.randomUUID()

    const response = await app.request(`/v1/feedback/${feedbackId}`, {
      headers: {
        'X-Trace-ID': 'trace-feedback-detail-unaffected',
      },
    })

    expect(response.status).toBe(404)

    const body = (await response.json()) as {
      error: {
        code: string
        message: string
      }
      traceId: string
      path: string
    }

    expect(body).toMatchObject({
      error: {
        code: 'FEEDBACK_NOT_FOUND',
      },
      traceId: 'trace-feedback-detail-unaffected',
      path: `/v1/feedback/${feedbackId}`,
    })
  })
})
