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

type PublishedEvent = {
  routingKey: string
  payload: Record<string, unknown>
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
  savedFeedback: SavedFeedback[]

  constructor(seed: SavedFeedback[] = []) {
    this.savedFeedback = [...seed]
  }

  async findByOrderId(orderId: string): Promise<SavedFeedback | null> {
    return (
      this.savedFeedback.find((feedback) => feedback.orderId === orderId) ??
      null
    )
  }

  async findById(feedbackId: string): Promise<SavedFeedback | null> {
    return (
      this.savedFeedback.find(
        (feedback) => feedback.feedbackId === feedbackId,
      ) ?? null
    )
  }

  async save(feedback: SavedFeedback): Promise<SavedFeedback> {
    this.savedFeedback.push(feedback)

    return feedback
  }

  async listByCustomer(): Promise<SavedFeedback[]> {
    return []
  }
}

class FakeFeedbackPublisher {
  publishedEvents: PublishedEvent[] = []

  async publishSubmitted(payload: Record<string, unknown>): Promise<void> {
    this.publishedEvents.push({
      routingKey: 'feedback.submitted',
      payload,
    })
  }
}

function buildApp(options: {
  claims?: AuthClaims
  orderProjectionRepository: FakeOrderProjectionRepository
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
    makeFeedbackRoutes({
      orderProjectionRepository: options.orderProjectionRepository,
      feedbackRepository: options.feedbackRepository,
      feedbackPublisher: new FakeFeedbackPublisher(),
    }),
  )

  return app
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

describe('GET /v1/feedback/:id contract', () => {
  it('returns 200 when a customer retrieves their own feedback', async () => {
    const app = buildApp({
      claims: {
        sub: 'cust-1',
        role: 'CUSTOMER',
        restaurantId: 'rest-1',
      },
      orderProjectionRepository: new FakeOrderProjectionRepository([
        {
          orderId: 'ord-1',
          customerId: 'cust-1',
          restaurantId: 'rest-1',
          restaurantName: 'Spizzala',
          status: 'SERVED',
          tableNumber: 'Table 5',
          totalPrice: 45.5,
          itemCount: 3,
          createdAt: new Date('2025-11-26T14:30:00.000Z'),
        },
      ]),
      feedbackRepository: new FakeFeedbackRepository([
        {
          feedbackId: 'fb-1',
          orderId: 'ord-1',
          customerId: 'cust-1',
          restaurantId: 'rest-1',
          content: 'Great food',
          rating: 5,
          status: 'SUBMITTED',
          createdAt: new Date('2025-11-26T15:30:00.000Z'),
        },
      ]),
    })

    const response = await app.request('/v1/feedback/fb-1')

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      id: 'fb-1',
      orderId: 'ord-1',
      restaurantName: 'Spizzala',
      rating: 5,
      comment: 'Great food',
      createdAt: '2025-11-26T15:30:00.000Z',
      order: {
        tableNumber: 'Table 5',
        totalPrice: 45.5,
        itemCount: 3,
        createdAt: '2025-11-26T14:30:00.000Z',
      },
    })
  })

  it('returns 404 when the feedback does not exist', async () => {
    const app = buildApp({
      claims: {
        sub: 'cust-1',
        role: 'CUSTOMER',
        restaurantId: 'rest-1',
      },
      orderProjectionRepository: new FakeOrderProjectionRepository(),
      feedbackRepository: new FakeFeedbackRepository(),
    })

    const response = await app.request('/v1/feedback/fb-unknown')

    await expectErrorResponse(response, 404, 'FEEDBACK_NOT_FOUND')
  })

  it("returns 403 when a customer requests another customer's feedback", async () => {
    const app = buildApp({
      claims: {
        sub: 'cust-1',
        role: 'CUSTOMER',
        restaurantId: 'rest-1',
      },
      orderProjectionRepository: new FakeOrderProjectionRepository(),
      feedbackRepository: new FakeFeedbackRepository([
        {
          feedbackId: 'fb-1',
          orderId: 'ord-1',
          customerId: 'cust-2',
          restaurantId: 'rest-1',
          content: 'Great food',
          rating: 5,
          status: 'SUBMITTED',
        },
      ]),
    })

    const response = await app.request('/v1/feedback/fb-1')

    await expectErrorResponse(response, 403, 'FORBIDDEN')
  })
})
