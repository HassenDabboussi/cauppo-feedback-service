import { beforeEach, describe, expect, it, mock } from 'bun:test'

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
      async publishSubmitted() {},
    },
  })

describe('owner feedback auth middleware', () => {
  beforeEach(() => {
    jwtVerifyCalls.length = 0
    shouldRejectToken = false
    nextPayload = {
      sub: 'owner-1',
      role: 'OWNER',
      contextId: 'org-1',
      contextType: 'ORGANIZATION',
    }
  })

  it('accepts the canonical owner bearer for GET /v1/owner/feedback', async () => {
    const response = await buildApp().request('/v1/owner/feedback', {
      headers: {
        Authorization: 'Bearer owner-token',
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
    expect(await response.json()).toEqual({
      total: 0,
      items: [],
      byRestaurant: [],
    })
  })

  it('keeps owner authorization strict for valid non-owner bearers', async () => {
    nextPayload = {
      sub: 'manager-1',
      role: 'MANAGER',
      contextId: 'rest-1',
      contextType: 'RESTAURANT',
    }

    const response = await buildApp().request('/v1/owner/feedback', {
      headers: {
        Authorization: 'Bearer manager-token',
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
