import { describe, expect, it } from 'bun:test'
import { Hono } from 'hono'

import type { OrderProjection } from '../../src/domains/feedback/order-projection'
import type { SavedFeedback } from '../../src/persistence/feedback-repository'
import { makeFeedbackReviewRoutes } from '../../src/routes/feedback-review'

type AuthClaims = {
  sub: string
  role: string
  restaurantId: string | null
}

type AppEnv = {
  Variables: {
    auth: AuthClaims
    traceId: string
  }
}

class FakeFeedbackRepository {
  private readonly savedFeedback: SavedFeedback[]

  constructor(seed: SavedFeedback[] = []) {
    this.savedFeedback = [...seed]
  }

  async findById(feedbackId: string): Promise<SavedFeedback | null> {
    return (
      this.savedFeedback.find(
        (feedback) => feedback.feedbackId === feedbackId,
      ) ?? null
    )
  }

  async listByRestaurant(): Promise<SavedFeedback[]> {
    return []
  }

  async listAll(): Promise<SavedFeedback[]> {
    return []
  }
}

class FakeOrderProjectionRepository {
  private readonly projections = new Map<string, OrderProjection>()

  constructor(seed: OrderProjection[] = []) {
    for (const projection of seed) {
      this.projections.set(projection.orderId, projection)
    }
  }

  async findByOrderId(orderId: string): Promise<OrderProjection | null> {
    return this.projections.get(orderId) ?? null
  }
}

function buildApp(options: {
  claims?: AuthClaims
  feedbackRepository: FakeFeedbackRepository
  orderProjectionRepository?: FakeOrderProjectionRepository
}) {
  const app = new Hono<AppEnv>()

  app.use('*', async (c, next) => {
    const requestTraceId = c.req.header('X-Trace-ID') ?? crypto.randomUUID()

    c.set('traceId', requestTraceId)
    await next()
    c.header('X-Trace-ID', requestTraceId)
  })

  if (options.claims) {
    app.use('*', async (c, next) => {
      c.set('auth', options.claims as never)
      await next()
    })
  }

  const routeDeps = options.orderProjectionRepository
    ? {
        feedbackRepository: options.feedbackRepository,
        orderProjectionRepository: options.orderProjectionRepository,
      }
    : {
        feedbackRepository: options.feedbackRepository,
      }

  app.route(
    '/v1',
    makeFeedbackReviewRoutes(routeDeps),
  )

  return app
}

function makeSavedFeedback(
  overrides: Partial<SavedFeedback> & {
    feedbackId: string
    orderId: string
    restaurantId: string
    rating: number
    status: string
    createdAt: Date
  },
): SavedFeedback {
  return {
    feedbackId: overrides.feedbackId,
    orderId: overrides.orderId,
    customerId: overrides.customerId ?? 'cust-1',
    restaurantId: overrides.restaurantId,
    content: overrides.content ?? 'Helpful feedback',
    rating: overrides.rating,
    status: overrides.status,
    createdAt: overrides.createdAt,
  }
}

async function expectErrorResponse(
  response: Response,
  status: number,
  code: string,
  traceId?: string,
) {
  expect(response.status).toBe(status)

  const body = (await response.json()) as {
    error: {
      code: string
      message: string
    }
    traceId: string
  }

  expect(body.error.code).toBe(code)
  expect(typeof body.error.message).toBe('string')

  if (traceId) {
    expect(body.traceId).toBe(traceId)
    expect(response.headers.get('X-Trace-ID')).toBe(traceId)
  } else {
    expect(typeof body.traceId).toBe('string')
    expect(body.traceId.length).toBeGreaterThan(0)
  }
}

describe('feedback review detail contracts', () => {
  it('GET /v1/manager/feedback/:feedbackId returns 200 with feedback and order context for managers', async () => {
    const app = buildApp({
      claims: {
        sub: 'mgr-1',
        role: 'MANAGER',
        restaurantId: 'rest-1',
      },
      feedbackRepository: new FakeFeedbackRepository([
        makeSavedFeedback({
          feedbackId: 'fb-1',
          orderId: 'ord-1',
          customerId: 'cust-1',
          restaurantId: 'rest-1',
          content: 'Great food',
          rating: 5,
          status: 'SUBMITTED',
          createdAt: new Date('2025-01-01T00:00:00.000Z'),
        }),
      ]),
      orderProjectionRepository: new FakeOrderProjectionRepository([
        {
          orderId: 'ord-1',
          restaurantId: 'rest-1',
          customerId: 'cust-1',
          status: 'SERVED',
          tableNumber: 'Table 5',
          totalPrice: 45.5,
          itemCount: 4,
          acceptedById: 'staff-001',
          createdAt: new Date('2024-12-31T23:30:00.000Z'),
          servedAt: new Date('2025-01-01T00:45:00.000Z'),
          updatedAt: new Date('2025-01-01T00:45:00.000Z'),
        },
      ]),
    })

    const response = await app.request('/v1/manager/feedback/fb-1')

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      feedbackId: 'fb-1',
      orderId: 'ord-1',
      customerId: 'cust-1',
      content: 'Great food',
      rating: 5,
      status: 'SUBMITTED',
      createdAt: '2025-01-01T00:00:00.000Z',
      order: {
        id: 'ord-1',
        status: 'SERVED',
        tableNumber: 'Table 5',
        totalPrice: 45.5,
        createdAt: '2024-12-31T23:30:00.000Z',
        servedAt: '2025-01-01T00:45:00.000Z',
        acceptedBy: {
          id: 'staff-001',
          name: null,
        },
        items: [],
        itemCount: 4,
      },
    })
  })

  it('GET /v1/manager/feedback/:feedbackId returns 404 when feedback does not exist', async () => {
    const app = buildApp({
      claims: {
        sub: 'mgr-1',
        role: 'MANAGER',
        restaurantId: 'rest-1',
      },
      feedbackRepository: new FakeFeedbackRepository(),
    })

    const response = await app.request('/v1/manager/feedback/fb-unknown', {
      headers: {
        'X-Trace-ID': 'trace-review-missing',
      },
    })

    await expectErrorResponse(
      response,
      404,
      'FEEDBACK_NOT_FOUND',
      'trace-review-missing',
    )
  })

  it('GET /v1/manager/feedback/:feedbackId returns 403 when feedback belongs to another restaurant', async () => {
    const app = buildApp({
      claims: {
        sub: 'mgr-1',
        role: 'MANAGER',
        restaurantId: 'rest-1',
      },
      feedbackRepository: new FakeFeedbackRepository([
        makeSavedFeedback({
          feedbackId: 'fb-2',
          orderId: 'ord-2',
          customerId: 'cust-2',
          restaurantId: 'rest-2',
          content: 'Needs improvement',
          rating: 2,
          status: 'SUBMITTED',
          createdAt: new Date('2025-01-01T00:00:00.000Z'),
        }),
      ]),
    })

    const response = await app.request('/v1/manager/feedback/fb-2')

    await expectErrorResponse(response, 403, 'FORBIDDEN')
  })

  it('GET /v1/manager/feedback/:feedbackId returns 403 when role is not MANAGER', async () => {
    const app = buildApp({
      claims: {
        sub: 'cust-1',
        role: 'CUSTOMER',
        restaurantId: 'rest-1',
      },
      feedbackRepository: new FakeFeedbackRepository([
        makeSavedFeedback({
          feedbackId: 'fb-1',
          orderId: 'ord-1',
          customerId: 'cust-1',
          restaurantId: 'rest-1',
          content: 'Great food',
          rating: 5,
          status: 'SUBMITTED',
          createdAt: new Date('2025-01-01T00:00:00.000Z'),
        }),
      ]),
    })

    const response = await app.request('/v1/manager/feedback/fb-1')

    await expectErrorResponse(response, 403, 'FORBIDDEN')
  })
})
