import { describe, expect, it } from 'bun:test'
import { Hono } from 'hono'

import type { SavedFeedback } from '../../src/persistence/feedback-repository'
import { makeFeedbackReviewRoutes } from '../../src/routes/feedback-review'

type AuthClaims = {
  sub: string
  role: string
  restaurantId: string | null
}

type OrderProjection = {
  orderId: string
  customerId: string
  restaurantId: string
  status: string
}

type AppEnv = {
  Variables: {
    auth: AuthClaims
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

class FakeFeedbackRepository {
  private readonly savedFeedback: SavedFeedback[]

  constructor(seed: SavedFeedback[] = []) {
    this.savedFeedback = [...seed]
  }

  async listByRestaurant(
    restaurantId: string,
    filters?: { status?: string },
  ): Promise<SavedFeedback[]> {
    return this.savedFeedback.filter(
      (feedback) =>
        feedback.restaurantId === restaurantId &&
        (!filters?.status || feedback.status === filters.status),
    )
  }

  async listAll(filters?: { restaurantId?: string }): Promise<SavedFeedback[]> {
    return this.savedFeedback.filter(
      (feedback) =>
        !filters?.restaurantId ||
        feedback.restaurantId === filters.restaurantId,
    )
  }
}

function buildApp(options: {
  claims?: AuthClaims
  feedbackRepository: FakeFeedbackRepository
}) {
  const app = new Hono<AppEnv>()

  if (options.claims) {
    app.use('*', async (c, next) => {
      c.set('auth', options.claims as never)
      await next()
    })
  }

  app.route(
    '/v1',
    makeFeedbackReviewRoutes({
      feedbackRepository: options.feedbackRepository,
    }),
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
) {
  expect(response.status).toBe(status)

  const body = (await response.json()) as {
    error: {
      code: string
      message: string
    }
  }

  expect(body.error.code).toBe(code)
  expect(typeof body.error.message).toBe('string')
}

describe('feedback review list contracts', () => {
  it('GET /v1/manager/feedback returns a restaurant-scoped list for managers', async () => {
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
          restaurantId: 'rest-1',
          rating: 5,
          status: 'SUBMITTED',
          createdAt: new Date('2026-03-21T10:00:00.000Z'),
        }),
        makeSavedFeedback({
          feedbackId: 'fb-2',
          orderId: 'ord-2',
          restaurantId: 'rest-1',
          rating: 4,
          status: 'READ',
          createdAt: new Date('2026-03-22T10:00:00.000Z'),
        }),
        makeSavedFeedback({
          feedbackId: 'fb-3',
          orderId: 'ord-3',
          restaurantId: 'rest-2',
          rating: 2,
          status: 'READ',
          createdAt: new Date('2026-03-23T10:00:00.000Z'),
        }),
      ]),
    })

    const response = await app.request('/v1/manager/feedback')

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      items: [
        {
          feedbackId: 'fb-1',
          orderId: 'ord-1',
          rating: 5,
          status: 'SUBMITTED',
          createdAt: '2026-03-21T10:00:00.000Z',
        },
        {
          feedbackId: 'fb-2',
          orderId: 'ord-2',
          rating: 4,
          status: 'READ',
          createdAt: '2026-03-22T10:00:00.000Z',
        },
      ],
    })
  })

  it('GET /v1/manager/feedback?status=READ filters by feedback status', async () => {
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
          restaurantId: 'rest-1',
          rating: 5,
          status: 'SUBMITTED',
          createdAt: new Date('2026-03-21T10:00:00.000Z'),
        }),
        makeSavedFeedback({
          feedbackId: 'fb-2',
          orderId: 'ord-2',
          restaurantId: 'rest-1',
          rating: 4,
          status: 'READ',
          createdAt: new Date('2026-03-22T10:00:00.000Z'),
        }),
        makeSavedFeedback({
          feedbackId: 'fb-3',
          orderId: 'ord-3',
          restaurantId: 'rest-2',
          rating: 1,
          status: 'READ',
          createdAt: new Date('2026-03-23T10:00:00.000Z'),
        }),
      ]),
    })

    const response = await app.request('/v1/manager/feedback?status=READ')

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      items: [
        {
          feedbackId: 'fb-2',
          orderId: 'ord-2',
          rating: 4,
          status: 'READ',
          createdAt: '2026-03-22T10:00:00.000Z',
        },
      ],
    })
  })

  it('GET /v1/manager/feedback/summary returns restaurant-scoped counts and rating distribution for managers', async () => {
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
          restaurantId: 'rest-1',
          rating: 5,
          status: 'SUBMITTED',
          createdAt: new Date('2026-03-21T10:00:00.000Z'),
        }),
        makeSavedFeedback({
          feedbackId: 'fb-2',
          orderId: 'ord-2',
          restaurantId: 'rest-1',
          rating: 4,
          status: 'READ',
          createdAt: new Date('2026-03-22T10:00:00.000Z'),
        }),
        makeSavedFeedback({
          feedbackId: 'fb-3',
          orderId: 'ord-3',
          restaurantId: 'rest-1',
          rating: 2,
          status: 'ARCHIVED',
          createdAt: new Date('2026-03-23T10:00:00.000Z'),
        }),
        makeSavedFeedback({
          feedbackId: 'fb-4',
          orderId: 'ord-4',
          restaurantId: 'rest-2',
          rating: 1,
          status: 'SUBMITTED',
          createdAt: new Date('2026-03-24T10:00:00.000Z'),
        }),
      ]),
    })

    const response = await app.request('/v1/manager/feedback/summary')

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      period: 'all',
      startDate: null,
      endDate: null,
      summary: {
        averageRating: 11 / 3,
        totalCount: 3,
        newCount: 1,
        readCount: 1,
        archivedCount: 1,
      },
      distribution: {
        '1': 0,
        '2': 1,
        '3': 0,
        '4': 1,
        '5': 1,
      },
    })
  })

  it('GET /v1/manager/feedback returns 403 for non-manager roles', async () => {
    const app = buildApp({
      claims: {
        sub: 'cust-1',
        role: 'CUSTOMER',
        restaurantId: 'rest-1',
      },
      feedbackRepository: new FakeFeedbackRepository(),
    })

    const response = await app.request('/v1/manager/feedback')

    await expectErrorResponse(response, 403, 'FORBIDDEN')
  })

  it('GET /v1/owner/feedback returns an all-restaurants list for owners', async () => {
    const app = buildApp({
      claims: {
        sub: 'owner-1',
        role: 'OWNER',
        restaurantId: null,
      },
      feedbackRepository: new FakeFeedbackRepository([
        makeSavedFeedback({
          feedbackId: 'fb-1',
          orderId: 'ord-1',
          restaurantId: 'rest-1',
          rating: 5,
          status: 'SUBMITTED',
          createdAt: new Date('2026-03-21T10:00:00.000Z'),
        }),
        makeSavedFeedback({
          feedbackId: 'fb-2',
          orderId: 'ord-2',
          restaurantId: 'rest-2',
          rating: 4,
          status: 'READ',
          createdAt: new Date('2026-03-22T10:00:00.000Z'),
        }),
      ]),
    })

    const response = await app.request('/v1/owner/feedback')

    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      total?: number
      items: Array<{
        feedbackId: string
        orderId: string
        rating: number
        status: string
        createdAt: string
      }>
      byRestaurant?: Array<{
        restaurantId: string
        total: number
        averageRating: number | null
        items: Array<{
          feedbackId: string
          orderId: string
          rating: number
          status: string
          createdAt: string
        }>
      }>
    }

    expect(body.total).toBe(2)
    expect(body.items).toHaveLength(2)
    expect(body.items).toEqual([
      {
        feedbackId: 'fb-1',
        orderId: 'ord-1',
        rating: 5,
        status: 'SUBMITTED',
        createdAt: '2026-03-21T10:00:00.000Z',
      },
      {
        feedbackId: 'fb-2',
        orderId: 'ord-2',
        rating: 4,
        status: 'READ',
        createdAt: '2026-03-22T10:00:00.000Z',
      },
    ])
    expect(Array.isArray(body.byRestaurant)).toBe(true)
    expect(body.byRestaurant).toEqual([
      {
        restaurantId: 'rest-1',
        total: 1,
        averageRating: 5,
        items: [
          {
            feedbackId: 'fb-1',
            orderId: 'ord-1',
            rating: 5,
            status: 'SUBMITTED',
            createdAt: '2026-03-21T10:00:00.000Z',
          },
        ],
      },
      {
        restaurantId: 'rest-2',
        total: 1,
        averageRating: 4,
        items: [
          {
            feedbackId: 'fb-2',
            orderId: 'ord-2',
            rating: 4,
            status: 'READ',
            createdAt: '2026-03-22T10:00:00.000Z',
          },
        ],
      },
    ])
  })

  it('GET /v1/owner/restaurants/:restaurantId/feedback returns a single-restaurant list for owners', async () => {
    const app = buildApp({
      claims: {
        sub: 'owner-1',
        role: 'OWNER',
        restaurantId: null,
      },
      feedbackRepository: new FakeFeedbackRepository([
        makeSavedFeedback({
          feedbackId: 'fb-1',
          orderId: 'ord-1',
          restaurantId: 'rest-1',
          rating: 5,
          status: 'SUBMITTED',
          createdAt: new Date('2026-03-21T10:00:00.000Z'),
        }),
        makeSavedFeedback({
          feedbackId: 'fb-2',
          orderId: 'ord-2',
          restaurantId: 'rest-1',
          rating: 3,
          status: 'READ',
          createdAt: new Date('2026-03-22T10:00:00.000Z'),
        }),
        makeSavedFeedback({
          feedbackId: 'fb-3',
          orderId: 'ord-3',
          restaurantId: 'rest-2',
          rating: 1,
          status: 'ARCHIVED',
          createdAt: new Date('2026-03-23T10:00:00.000Z'),
        }),
      ]),
    })

    const response = await app.request('/v1/owner/restaurants/rest-1/feedback')

    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      restaurantId?: string
      total?: number
      averageRating?: number
      items: Array<{
        feedbackId: string
        orderId: string
        rating: number
        status: string
        createdAt: string
      }>
    }

    expect(body.restaurantId).toBe('rest-1')
    expect(body.total).toBe(2)
    expect(body.items).toHaveLength(2)
    expect(body.items).toEqual([
      {
        feedbackId: 'fb-1',
        orderId: 'ord-1',
        rating: 5,
        status: 'SUBMITTED',
        createdAt: '2026-03-21T10:00:00.000Z',
      },
      {
        feedbackId: 'fb-2',
        orderId: 'ord-2',
        rating: 3,
        status: 'READ',
        createdAt: '2026-03-22T10:00:00.000Z',
      },
    ])
    expect(typeof body.averageRating).toBe('number')
  })

  it('GET /v1/owner/feedback returns 403 for manager roles', async () => {
    const app = buildApp({
      claims: {
        sub: 'mgr-1',
        role: 'MANAGER',
        restaurantId: 'rest-1',
      },
      feedbackRepository: new FakeFeedbackRepository(),
    })

    const response = await app.request('/v1/owner/feedback')

    await expectErrorResponse(response, 403, 'FORBIDDEN')
  })
})
