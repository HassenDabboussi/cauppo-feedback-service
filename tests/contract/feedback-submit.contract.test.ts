import { beforeEach, describe, expect, it } from 'bun:test'
import { Hono } from 'hono'

import type { FeedbackSubmittedEvent } from '../../src/events/publish-feedback-submitted'
import { makeFeedbackRoutes } from '../../src/routes/feedback'

type AuthClaims = {
  sub: string
  role: string
  restaurantId: string | null
}

type OrderProjection = {
  orderId: string
  organizationId?: string | null
  customerId: string
  participantUserIds?: string[] | null
  restaurantId: string
  restaurantName?: string | null
  restaurantLogoUrl?: string | null
  status: string
  serviceMode?: 'WAITER' | 'SELF_SERVICE' | null
}

type SavedFeedback = {
  feedbackId: string
  orderId: string
  customerId: string
  restaurantId: string
  content: string | null
  rating: number
  status: string
}

type PublishedEvent = {
  routingKey: string
  payload: FeedbackSubmittedEvent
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
  savedFeedback: SavedFeedback[] = []

  async findByOrderId(orderId: string): Promise<SavedFeedback | null> {
    return (
      this.savedFeedback.find((feedback) => feedback.orderId === orderId) ??
      null
    )
  }

  async save(feedback: SavedFeedback): Promise<SavedFeedback> {
    const savedFeedback = {
      ...feedback,
      createdAt: new Date('2026-05-07T12:00:00.000Z'),
    }

    this.savedFeedback.push(savedFeedback)

    return savedFeedback
  }

  async listByCustomer(): Promise<SavedFeedback[]> {
    return []
  }
}

class FakeFeedbackPublisher {
  publishedEvents: PublishedEvent[] = []

  async publishSubmitted(payload: FeedbackSubmittedEvent): Promise<void> {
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
  feedbackPublisher: FakeFeedbackPublisher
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
      feedbackPublisher: options.feedbackPublisher,
    }),
  )

  return app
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

describe('POST /v1/feedback contract', () => {
  let app: Hono<AppEnv>
  let feedbackRepository: FakeFeedbackRepository
  let feedbackPublisher: FakeFeedbackPublisher

  beforeEach(() => {
    feedbackRepository = new FakeFeedbackRepository()
    feedbackPublisher = new FakeFeedbackPublisher()

    app = buildApp({
      claims: {
        sub: 'cust-1',
        role: 'CUSTOMER',
        restaurantId: 'rest-1',
      },
      orderProjectionRepository: new FakeOrderProjectionRepository([
        {
          orderId: 'ord-1',
          organizationId: 'org-1',
          customerId: 'cust-1',
          restaurantId: 'rest-1',
          restaurantName: 'Spizzala',
          status: 'SERVED',
          serviceMode: 'WAITER',
        },
      ]),
      feedbackRepository,
      feedbackPublisher,
    })
  })

  it('returns the canonical submit receipt for a waiter-mode served order', async () => {
    const response = await app.request('/v1/feedback', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        orderId: 'ord-1',
        comment: 'Great food',
        rating: 5,
      }),
    })

    expect(response.status).toBe(201)

    const body = await response.json()

    expect(typeof body.id).toBe('string')
    expect(body.id.length).toBeGreaterThan(0)
    expect(body.orderId).toBe('ord-1')
    expect(body.restaurantId).toBe('rest-1')
    expect(body.rating).toBe(5)
    expect(body.comment).toBe('Great food')
    expect(body.status).toBe('SUBMITTED')
    expect(typeof body.createdAt).toBe('string')

    expect(feedbackRepository.savedFeedback).toHaveLength(1)
    expect(feedbackRepository.savedFeedback[0]?.orderId).toBe('ord-1')
    expect(feedbackRepository.savedFeedback[0]?.status).toBe('SUBMITTED')
    expect(feedbackRepository.savedFeedback[0]?.content).toBe('Great food')
    expect(feedbackRepository.savedFeedback[0]?.rating).toBe(5)

    expect(feedbackPublisher.publishedEvents).toHaveLength(1)
    expect(feedbackPublisher.publishedEvents[0]?.routingKey).toBe(
      'feedback.submitted',
    )
    expect(feedbackPublisher.publishedEvents[0]?.payload).toMatchObject({
      eventType: 'feedback.submitted',
      eventVersion: '2.0.0',
      source: 'feedback-service',
      traceId: expect.any(String),
      tenant: {
        organizationId: 'org-1',
        restaurantId: 'rest-1',
      },
      actor: {
        userId: 'cust-1',
        role: 'CUSTOMER',
      },
      payload: {
        feedbackId: body.id,
        organizationId: 'org-1',
        restaurantId: 'rest-1',
        customerId: 'cust-1',
        orderId: 'ord-1',
        rating: 5,
        commentPresent: true,
        submittedAt: body.createdAt,
      },
    })
  })

  it('allows an attached table-order participant to submit feedback against the one placed order', async () => {
    app = buildApp({
      claims: {
        sub: 'participant-2',
        role: 'CUSTOMER',
        restaurantId: 'rest-1',
      },
      orderProjectionRepository: new FakeOrderProjectionRepository([
        {
          orderId: 'ord-table-1',
          customerId: 'organizer-1',
          participantUserIds: ['organizer-1', 'participant-2'],
          restaurantId: 'rest-1',
          restaurantName: 'Spizzala',
          status: 'SERVED',
          serviceMode: 'WAITER',
        },
      ]),
      feedbackRepository,
      feedbackPublisher,
    })

    const response = await app.request('/v1/feedback', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        orderId: 'ord-table-1',
        comment: 'Shared dinner was great',
        rating: 5,
      }),
    })

    expect(response.status).toBe(201)

    const body = await response.json()

    expect(body.orderId).toBe('ord-table-1')
    expect(body.restaurantId).toBe('rest-1')
    expect(feedbackRepository.savedFeedback).toHaveLength(1)
    expect(feedbackRepository.savedFeedback[0]?.customerId).toBe(
      'participant-2',
    )
    expect(feedbackPublisher.publishedEvents).toHaveLength(1)
  })

  it('returns 401 when auth claims are missing', async () => {
    app = buildApp({
      orderProjectionRepository: new FakeOrderProjectionRepository([
        {
          orderId: 'ord-1',
          customerId: 'cust-1',
          restaurantId: 'rest-1',
          status: 'SERVED',
          serviceMode: 'WAITER',
        },
      ]),
      feedbackRepository,
      feedbackPublisher,
    })

    const response = await app.request('/v1/feedback', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Trace-ID': 'trace-submit-unauthorized',
      },
      body: JSON.stringify({
        orderId: 'ord-1',
        comment: 'Great food',
        rating: 5,
      }),
    })

    await expectErrorResponse(
      response,
      401,
      'UNAUTHORIZED',
      'trace-submit-unauthorized',
    )
  })

  it('returns 403 when the caller is not a customer', async () => {
    app = buildApp({
      claims: {
        sub: 'usr-1',
        role: 'WAITER',
        restaurantId: 'rest-1',
      },
      orderProjectionRepository: new FakeOrderProjectionRepository([
        {
          orderId: 'ord-1',
          customerId: 'cust-1',
          restaurantId: 'rest-1',
          status: 'SERVED',
        },
      ]),
      feedbackRepository,
      feedbackPublisher,
    })

    const response = await app.request('/v1/feedback', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        orderId: 'ord-1',
        comment: 'Great food',
        rating: 5,
      }),
    })

    await expectErrorResponse(response, 403, 'FORBIDDEN')
  })

  it('returns 404 when the order is not found in the local projection', async () => {
    app = buildApp({
      claims: {
        sub: 'cust-1',
        role: 'CUSTOMER',
        restaurantId: 'rest-1',
      },
      orderProjectionRepository: new FakeOrderProjectionRepository(),
      feedbackRepository,
      feedbackPublisher,
    })

    const response = await app.request('/v1/feedback', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        orderId: 'ord-unknown',
        comment: 'Great food',
        rating: 5,
      }),
    })

    await expectErrorResponse(response, 404, 'ORDER_NOT_FOUND')
  })

  it('returns 422 ORDER_NOT_FULFILLED when a waiter-mode order has not reached SERVED', async () => {
    app = buildApp({
      claims: {
        sub: 'cust-1',
        role: 'CUSTOMER',
        restaurantId: 'rest-1',
      },
      orderProjectionRepository: new FakeOrderProjectionRepository([
        {
          orderId: 'ord-2',
          customerId: 'cust-1',
          restaurantId: 'rest-1',
          status: 'PREPARING',
        },
      ]),
      feedbackRepository,
      feedbackPublisher,
    })

    const response = await app.request('/v1/feedback', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        orderId: 'ord-2',
        comment: 'Still waiting',
        rating: 3,
      }),
    })

    await expectErrorResponse(response, 422, 'ORDER_NOT_FULFILLED')
  })

  it('accepts a self-service order once it reaches PAID', async () => {
    app = buildApp({
      claims: {
        sub: 'cust-1',
        role: 'CUSTOMER',
        restaurantId: 'rest-1',
      },
      orderProjectionRepository: new FakeOrderProjectionRepository([
        {
          orderId: 'ord-self-1',
          customerId: 'cust-1',
          restaurantId: 'rest-1',
          restaurantName: 'Spizzala',
          status: 'PAID',
          serviceMode: 'SELF_SERVICE',
        },
      ]),
      feedbackRepository,
      feedbackPublisher,
    })

    const response = await app.request('/v1/feedback', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        orderId: 'ord-self-1',
        comment: 'Smooth pickup',
        rating: 4,
      }),
    })

    expect(response.status).toBe(201)
  })

  it('rejects a self-service order before PAID', async () => {
    app = buildApp({
      claims: {
        sub: 'cust-1',
        role: 'CUSTOMER',
        restaurantId: 'rest-1',
      },
      orderProjectionRepository: new FakeOrderProjectionRepository([
        {
          orderId: 'ord-self-2',
          customerId: 'cust-1',
          restaurantId: 'rest-1',
          status: 'READY',
          serviceMode: 'SELF_SERVICE',
        },
      ]),
      feedbackRepository,
      feedbackPublisher,
    })

    const response = await app.request('/v1/feedback', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        orderId: 'ord-self-2',
        comment: 'Too early',
        rating: 2,
      }),
    })

    await expectErrorResponse(response, 422, 'ORDER_NOT_FULFILLED')
  })

  it('returns 403 when the order belongs to a different customer', async () => {
    app = buildApp({
      claims: {
        sub: 'cust-1',
        role: 'CUSTOMER',
        restaurantId: 'rest-1',
      },
      orderProjectionRepository: new FakeOrderProjectionRepository([
        {
          orderId: 'ord-99',
          customerId: 'cust-2',
          restaurantId: 'rest-1',
          status: 'SERVED',
        },
      ]),
      feedbackRepository,
      feedbackPublisher,
    })

    const response = await app.request('/v1/feedback', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        orderId: 'ord-99',
        comment: 'Great food',
        rating: 5,
      }),
    })

    await expectErrorResponse(response, 403, 'ORDER_NOT_OWNED')
  })

  it('returns 409 when feedback already exists for the order', async () => {
    feedbackRepository.savedFeedback = [
      {
        feedbackId: 'fb-1',
        orderId: 'ord-1',
        customerId: 'cust-1',
        restaurantId: 'rest-1',
        content: 'Already submitted',
        rating: 5,
        status: 'SUBMITTED',
      },
    ]

    const response = await app.request('/v1/feedback', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        orderId: 'ord-1',
        comment: 'Great food',
        rating: 5,
      }),
    })

    await expectErrorResponse(response, 409, 'DUPLICATE_FEEDBACK')
  })

  it('returns 422 when the request body is missing required fields', async () => {
    const response = await app.request('/v1/feedback', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    })

    await expectErrorResponse(response, 422, 'VALIDATION_ERROR')
  })
})
