import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test'

process.env.ZITADEL_ISSUER = 'http://feedback-service.local'
process.env.ZITADEL_ISSUER_URL = 'http://feedback-service.local'
process.env.ZITADEL_AUDIENCE = 'feedback-service'
process.env.JWT_AUDIENCE = 'feedback-service'
process.env.USER_SERVICE_ZITADEL_ISSUER = 'https://auth.example.com'
process.env.USER_SERVICE_ZITADEL_ISSUER_URL = 'https://auth.example.com'
process.env.USER_SERVICE_ZITADEL_JWKS_URL =
  'https://auth.example.com/oauth/v2/keys'
process.env.USER_SERVICE_ZITADEL_AUDIENCE = 'user-service-audience'
process.env.USER_SERVICE_JWT_AUDIENCE = 'user-service-audience'
process.env.ZITADEL_SHARED_PROJECT_AUDIENCE = 'shared-owner-audience'

const jwtVerifyCalls: Array<{
  token: string
  options: {
    issuer?: string
    audience?: string | string[]
  }
}> = []

let nextPayload: Record<string, unknown> | null = null
let shouldRejectToken = false
const originalFetch = globalThis.fetch
const introspectionRequests: Array<{
  headers: Record<string, string>
  body: Record<string, unknown>
}> = []
let nextIntrospectionPayload: Record<string, unknown> | null = null

mock.module('jose', () => ({
  createRemoteJWKSet: (url: URL) => ({ url: url.toString() }),
  jwtVerify: async (
    token: string,
    _jwks: unknown,
    options: {
      issuer?: string
      audience?: string | string[]
    },
  ) => {
    jwtVerifyCalls.push({ token, options })

    if (shouldRejectToken) {
      throw new Error('invalid token')
    }

    return {
      payload: nextPayload ?? {},
    }
  },
}))

const { createApp } = await import('../../src/app')

const buildApp = () =>
  createApp({
    feedbackRepository: {
      async findByOrderId() {
        return null
      },
      async save(feedback) {
        return feedback
      },
      async findById() {
        return null
      },
      async listByCustomer() {
        return []
      },
      async updateStatus() {
        return null
      },
      async bulkUpdateStatus() {
        return { updated: 0 }
      },
      async listByRestaurant() {
        return []
      },
      async listAll() {
        return []
      },
    },
    orderProjectionRepository: {
      async upsert() {},
      async findByOrderId() {
        return null
      },
    },
    publisher: {
      async publishSubmitted(_event: unknown) {},
    },
  })

describe('owner feedback auth middleware', () => {
  beforeEach(() => {
    jwtVerifyCalls.length = 0
    introspectionRequests.length = 0
    shouldRejectToken = false
    nextPayload = {
      sub: 'owner-1',
      client_id: 'frontend-client',
    }
    nextIntrospectionPayload = {
      activeRoleSessionRef: 'ars-owner-1',
      roleId: 'role-owner-1',
      role: 'OWNER',
      contextId: 'org-1',
      contextType: 'ORGANIZATION',
      contextName: 'Owner Org',
      sessionVersion: 1,
      idleExpiresAt: '2026-04-26T18:00:00.000Z',
      absoluteExpiresAt: '2026-05-03T10:00:00.000Z',
    }
    globalThis.fetch = (async (_input, init) => {
      introspectionRequests.push({
        headers: Object.fromEntries(new Headers(init?.headers).entries()),
        body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
      })

      return new Response(JSON.stringify(nextIntrospectionPayload), {
        status: nextIntrospectionPayload ? 200 : 403,
        headers: { 'content-type': 'application/json' },
      })
    }) as typeof fetch
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it('accepts an identity-only owner bearer plus active-role carrier for GET /v1/owner/feedback', async () => {
    const response = await buildApp().request('/v1/owner/feedback', {
      headers: {
        Authorization: 'Bearer owner-token',
        'X-Cauppo-Active-Role': 'ars-owner-1',
      },
    })

    expect(jwtVerifyCalls).toEqual([
      {
        token: 'owner-token',
        options: {
          issuer: 'https://auth.example.com',
          audience: 'shared-owner-audience',
        },
      },
    ])
    expect(response.status).toBe(200)
    expect(introspectionRequests).toEqual([
      {
        headers: expect.objectContaining({
          'x-cauppo-active-role': 'ars-owner-1',
          'x-cauppo-internal-service': 'feedback-service',
        }),
        body: {
          issuer: 'https://auth.example.com',
          subject: 'owner-1',
        },
      },
    ])
    expect(await response.json()).toEqual({
      total: 0,
      items: [],
      byRestaurant: [],
    })
  })

  it('keeps owner authorization strict for valid non-owner bearers', async () => {
    nextPayload = {
      sub: 'manager-1',
      client_id: 'frontend-client',
    }
    nextIntrospectionPayload = {
      activeRoleSessionRef: 'ars-manager-1',
      roleId: 'role-manager-1',
      role: 'MANAGER',
      contextId: 'rest-1',
      contextType: 'RESTAURANT',
      contextName: 'Manager Restaurant',
      sessionVersion: 1,
      idleExpiresAt: '2026-04-26T18:00:00.000Z',
      absoluteExpiresAt: '2026-05-03T10:00:00.000Z',
    }

    const response = await buildApp().request('/v1/owner/feedback', {
      headers: {
        Authorization: 'Bearer manager-token',
        'X-Cauppo-Active-Role': 'ars-manager-1',
      },
    })

    expect(response.status).toBe(403)

    const body = (await response.json()) as {
      error: {
        code: string
      }
    }

    expect(body.error.code).toBe('FORBIDDEN')
  })

  it('returns 401 when bearer verification fails', async () => {
    shouldRejectToken = true

    const response = await buildApp().request('/v1/owner/feedback', {
      headers: {
        Authorization: 'Bearer invalid-owner-token',
        'X-Cauppo-Active-Role': 'ars-owner-1',
      },
    })

    expect(response.status).toBe(401)

    const body = (await response.json()) as {
      error: {
        code: string
      }
    }

    expect(body.error.code).toBe('UNAUTHORIZED')
  })
})
