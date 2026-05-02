import { describe, expect, it } from 'bun:test'
import { Hono } from 'hono'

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
  }
}

class FakeFeedbackRepository {
  private readonly savedFeedback = new Map<string, SavedFeedback>()

  readonly updateStatusCalls: Array<{ feedbackId: string; newStatus: string }> =
    []

  readonly bulkUpdateStatusCalls: Array<{
    feedbackIds: string[]
    newStatus: string
  }> = []

  constructor(seed: SavedFeedback[] = []) {
    for (const feedback of seed) {
      this.savedFeedback.set(feedback.feedbackId, feedback)
    }
  }

  async findById(feedbackId: string): Promise<SavedFeedback | null> {
    return this.savedFeedback.get(feedbackId) ?? null
  }

  async listByRestaurant(): Promise<SavedFeedback[]> {
    return []
  }

  async listAll(): Promise<SavedFeedback[]> {
    return []
  }

  async updateStatus(
    feedbackId: string,
    newStatus: string,
  ): Promise<SavedFeedback | null> {
    this.updateStatusCalls.push({ feedbackId, newStatus })

    const feedback = this.savedFeedback.get(feedbackId)

    if (!feedback) {
      return null
    }

    const updatedFeedback = {
      ...feedback,
      status: newStatus,
    }

    this.savedFeedback.set(feedbackId, updatedFeedback)

    return updatedFeedback
  }

  async bulkUpdateStatus(
    feedbackIds: string[],
    newStatus: string,
  ): Promise<{ updated: number }> {
    this.bulkUpdateStatusCalls.push({
      feedbackIds: [...feedbackIds],
      newStatus,
    })

    let updated = 0

    for (const feedbackId of feedbackIds) {
      const feedback = this.savedFeedback.get(feedbackId)

      if (!feedback) {
        continue
      }

      this.savedFeedback.set(feedbackId, {
        ...feedback,
        status: newStatus,
      })

      updated += 1
    }

    return { updated }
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

describe('feedback moderation contracts', () => {
  it('PATCH /v1/manager/feedback/:id/read returns 200 and transitions SUBMITTED to READ', async () => {
    const feedbackRepository = new FakeFeedbackRepository([
      makeSavedFeedback({
        feedbackId: 'fb-1',
        orderId: 'ord-1',
        restaurantId: 'rest-1',
        rating: 5,
        status: 'SUBMITTED',
        createdAt: new Date('2026-03-29T10:00:00.000Z'),
      }),
    ])

    const app = buildApp({
      claims: {
        sub: 'mgr-1',
        role: 'MANAGER',
        restaurantId: 'rest-1',
      },
      feedbackRepository,
    })

    const response = await app.request('/v1/manager/feedback/fb-1/read', {
      method: 'PATCH',
    })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      feedbackId: 'fb-1',
      status: 'READ',
    })
    expect(feedbackRepository.updateStatusCalls).toEqual([
      { feedbackId: 'fb-1', newStatus: 'READ' },
    ])
  })

  it('PATCH /v1/manager/feedback/:id/read returns 422 when feedback is already READ', async () => {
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
          status: 'READ',
          createdAt: new Date('2026-03-29T10:00:00.000Z'),
        }),
      ]),
    })

    const response = await app.request('/v1/manager/feedback/fb-1/read', {
      method: 'PATCH',
    })

    await expectErrorResponse(response, 422, 'INVALID_TRANSITION')
  })

  it('PATCH /v1/manager/feedback/:id/archive returns 200 and transitions READ to ARCHIVED', async () => {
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
          status: 'READ',
          createdAt: new Date('2026-03-29T10:00:00.000Z'),
        }),
      ]),
    })

    const response = await app.request('/v1/manager/feedback/fb-1/archive', {
      method: 'PATCH',
    })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      feedbackId: 'fb-1',
      status: 'ARCHIVED',
    })
  })

  it('PATCH /v1/manager/feedback/:id/unarchive returns 200 and transitions ARCHIVED to READ', async () => {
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
          status: 'ARCHIVED',
          createdAt: new Date('2026-03-29T10:00:00.000Z'),
        }),
      ]),
    })

    const response = await app.request('/v1/manager/feedback/fb-1/unarchive', {
      method: 'PATCH',
    })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      feedbackId: 'fb-1',
      status: 'READ',
    })
  })

  it('POST /v1/manager/feedback/batch/read returns 200 and bulk marks items as READ', async () => {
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
          createdAt: new Date('2026-03-29T10:00:00.000Z'),
        }),
        makeSavedFeedback({
          feedbackId: 'fb-2',
          orderId: 'ord-2',
          restaurantId: 'rest-1',
          rating: 4,
          status: 'SUBMITTED',
          createdAt: new Date('2026-03-29T11:00:00.000Z'),
        }),
      ]),
    })

    const response = await app.request('/v1/manager/feedback/batch/read', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        feedbackIds: ['fb-1', 'fb-2'],
      }),
    })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      updated: 2,
      updatedCount: 2,
      feedbackIds: ['fb-1', 'fb-2'],
      updatedAt: expect.any(String),
      skippedCount: 0,
      skippedReason: null,
    })
  })

  it('POST /v1/manager/feedback/batch/archive returns 200 and bulk archives items', async () => {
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
          status: 'READ',
          createdAt: new Date('2026-03-29T10:00:00.000Z'),
        }),
        makeSavedFeedback({
          feedbackId: 'fb-2',
          orderId: 'ord-2',
          restaurantId: 'rest-1',
          rating: 4,
          status: 'READ',
          createdAt: new Date('2026-03-29T11:00:00.000Z'),
        }),
      ]),
    })

    const response = await app.request('/v1/manager/feedback/batch/archive', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        feedbackIds: ['fb-1', 'fb-2'],
      }),
    })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      archived: 2,
      updatedCount: 2,
      feedbackIds: ['fb-1', 'fb-2'],
      archivedAt: expect.any(String),
      skippedCount: 0,
      skippedReason: null,
    })
  })

  it('POST /v1/manager/feedback/batch/read returns partial results when rows are inaccessible or cannot transition', async () => {
    const feedbackRepository = new FakeFeedbackRepository([
      makeSavedFeedback({
        feedbackId: 'fb-1',
        orderId: 'ord-1',
        restaurantId: 'rest-1',
        rating: 5,
        status: 'SUBMITTED',
        createdAt: new Date('2026-03-29T10:00:00.000Z'),
      }),
      makeSavedFeedback({
        feedbackId: 'fb-2',
        orderId: 'ord-2',
        restaurantId: 'rest-2',
        rating: 4,
        status: 'SUBMITTED',
        createdAt: new Date('2026-03-29T11:00:00.000Z'),
      }),
      makeSavedFeedback({
        feedbackId: 'fb-3',
        orderId: 'ord-3',
        restaurantId: 'rest-1',
        rating: 2,
        status: 'ARCHIVED',
        createdAt: new Date('2026-03-29T12:00:00.000Z'),
      }),
    ])

    const app = buildApp({
      claims: {
        sub: 'mgr-1',
        role: 'MANAGER',
        restaurantId: 'rest-1',
      },
      feedbackRepository,
    })

    const response = await app.request('/v1/manager/feedback/batch/read', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        feedbackIds: ['fb-1', 'fb-2', 'fb-3'],
      }),
    })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      updated: 1,
      updatedCount: 1,
      feedbackIds: ['fb-1'],
      updatedAt: expect.any(String),
      skippedCount: 2,
      skippedReason:
        'Some selected feedback outside your restaurant scope or did not match the required lifecycle transition and remained unchanged.',
    })

    expect(feedbackRepository.updateStatusCalls).toEqual([
      { feedbackId: 'fb-1', newStatus: 'READ' },
    ])
  })

  it('PATCH /v1/manager/feedback/:id/read returns 403 when OWNER attempts moderation', async () => {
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
          createdAt: new Date('2026-03-29T10:00:00.000Z'),
        }),
      ]),
    })

    const response = await app.request('/v1/manager/feedback/fb-1/read', {
      method: 'PATCH',
    })

    await expectErrorResponse(response, 403, 'FORBIDDEN')
  })

  it('PATCH /v1/manager/feedback/:id/read returns 404 when feedback is not found', async () => {
    const app = buildApp({
      claims: {
        sub: 'mgr-1',
        role: 'MANAGER',
        restaurantId: 'rest-1',
      },
      feedbackRepository: new FakeFeedbackRepository(),
    })

    const response = await app.request('/v1/manager/feedback/fb-missing/read', {
      method: 'PATCH',
    })

    await expectErrorResponse(response, 404, 'FEEDBACK_NOT_FOUND')
  })
})
