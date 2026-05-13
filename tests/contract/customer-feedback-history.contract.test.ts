import { describe, expect, it } from 'bun:test'
import { Hono } from 'hono'

import { makeFeedbackRoutes } from '../../src/routes/feedback'

type AuthClaims = {
  sub: string
  role: string
  restaurantId: string | null
}

type OrderProjection = {
  orderId: string
  customerId: string
  restaurantId: string
  restaurantName?: string | null
  restaurantLogoUrl?: string | null
  status: string
  serviceMode?: 'WAITER' | 'SELF_SERVICE' | null
  tableNumber?: string | null
  totalPrice?: number | null
  itemCount?: number | null
  createdAt?: Date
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
  constructor(private readonly savedFeedback: SavedFeedback[] = []) {}

  async findByOrderId(orderId: string): Promise<SavedFeedback | null> {
    return (
      this.savedFeedback.find((feedback) => feedback.orderId === orderId) ??
      null
    )
  }

  async save(feedback: SavedFeedback): Promise<SavedFeedback> {
    return feedback
  }

  async listByCustomer(
    customerId: string,
    options?: { rating?: number; sortOrder?: 'asc' | 'desc' },
  ): Promise<SavedFeedback[]> {
    const filtered = this.savedFeedback.filter(
      (feedback) =>
        feedback.customerId === customerId &&
        (options?.rating === undefined || feedback.rating === options.rating),
    )

    const sorted = [...filtered].sort((left, right) => {
      const leftValue = left.createdAt?.getTime() ?? 0
      const rightValue = right.createdAt?.getTime() ?? 0

      return options?.sortOrder === 'asc'
        ? leftValue - rightValue
        : rightValue - leftValue
    })

    return sorted
  }
}

class FakeFeedbackPublisher {
  async publishSubmitted(_payload: Record<string, unknown>): Promise<void> {}
}

function buildApp(options: {
  claims?: AuthClaims
  orderProjectionRepository: FakeOrderProjectionRepository
  feedbackRepository: FakeFeedbackRepository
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

  app.route(
    '/v1',
    makeFeedbackRoutes({
      orderProjectionRepository: options.orderProjectionRepository,
      feedbackRepository: options.feedbackRepository,
      feedbackPublisher: new FakeFeedbackPublisher(),
    }),
  )

  return app
}

describe('GET /v1/customer/feedback contract', () => {
  it('returns self-scoped feedback history with restaurant and order context', async () => {
    const app = buildApp({
      claims: {
        sub: 'cust-1',
        role: 'CUSTOMER',
        restaurantId: null,
      },
      orderProjectionRepository: new FakeOrderProjectionRepository([
        {
          orderId: 'ord-1',
          customerId: 'cust-1',
          restaurantId: 'rest-1',
          restaurantName: 'Spizzala',
          restaurantLogoUrl: 'https://cdn.cauppo.app/logos/spizzala.png',
          status: 'SERVED',
          serviceMode: 'WAITER',
          tableNumber: 'Table 5',
          totalPrice: 45.5,
        },
        {
          orderId: 'ord-2',
          customerId: 'cust-2',
          restaurantId: 'rest-2',
          restaurantName: 'Other Restaurant',
          status: 'SERVED',
          serviceMode: 'WAITER',
          tableNumber: 'Table 9',
          totalPrice: 12,
        },
      ]),
      feedbackRepository: new FakeFeedbackRepository([
        {
          feedbackId: 'fb-1',
          orderId: 'ord-1',
          customerId: 'cust-1',
          restaurantId: 'rest-1',
          content: 'Excellent service',
          rating: 5,
          status: 'SUBMITTED',
          createdAt: new Date('2025-11-25T15:30:00.000Z'),
        },
        {
          feedbackId: 'fb-2',
          orderId: 'ord-2',
          customerId: 'cust-2',
          restaurantId: 'rest-2',
          content: 'Not mine',
          rating: 1,
          status: 'SUBMITTED',
          createdAt: new Date('2025-11-26T15:30:00.000Z'),
        },
      ]),
    })

    const response = await app.request('/v1/customer/feedback')

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      feedback: [
        {
          id: 'fb-1',
          orderId: 'ord-1',
          restaurantName: 'Spizzala',
          restaurantLogoUrl: 'https://cdn.cauppo.app/logos/spizzala.png',
          rating: 5,
          comment: 'Excellent service',
          orderTotal: 45.5,
          tableNumber: 'Table 5',
          createdAt: '2025-11-25T15:30:00.000Z',
        },
      ],
      pagination: {
        total: 1,
        page: 1,
        limit: 10,
        totalPages: 1,
        hasNext: false,
        hasPrevious: false,
      },
    })
  })

  it('supports rating and sortOrder filtering', async () => {
    const app = buildApp({
      claims: {
        sub: 'cust-1',
        role: 'CUSTOMER',
        restaurantId: null,
      },
      orderProjectionRepository: new FakeOrderProjectionRepository([
        {
          orderId: 'ord-1',
          customerId: 'cust-1',
          restaurantId: 'rest-1',
          restaurantName: 'Spizzala',
          status: 'SERVED',
        },
        {
          orderId: 'ord-2',
          customerId: 'cust-1',
          restaurantId: 'rest-1',
          restaurantName: 'Spizzala',
          status: 'SERVED',
        },
      ]),
      feedbackRepository: new FakeFeedbackRepository([
        {
          feedbackId: 'fb-1',
          orderId: 'ord-1',
          customerId: 'cust-1',
          restaurantId: 'rest-1',
          content: 'Newest five-star',
          rating: 5,
          status: 'SUBMITTED',
          createdAt: new Date('2025-11-26T15:30:00.000Z'),
        },
        {
          feedbackId: 'fb-2',
          orderId: 'ord-2',
          customerId: 'cust-1',
          restaurantId: 'rest-1',
          content: 'Older four-star',
          rating: 4,
          status: 'SUBMITTED',
          createdAt: new Date('2025-11-25T15:30:00.000Z'),
        },
      ]),
    })

    const response = await app.request(
      '/v1/customer/feedback?rating=5&sortOrder=asc',
    )

    expect(response.status).toBe(200)

    const body = (await response.json()) as {
      feedback: Array<{ id: string }>
      pagination: { total: number }
    }

    expect(body.pagination.total).toBe(1)
    expect(body.feedback.map((item) => item.id)).toEqual(['fb-1'])
  })
})
