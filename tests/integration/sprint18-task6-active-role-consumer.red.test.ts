import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test'

process.env.ZITADEL_ISSUER = 'http://feedback-service.local'
process.env.ZITADEL_ISSUER_URL = 'http://feedback-service.local'
process.env.ZITADEL_AUDIENCE = 'feedback-service'
process.env.JWT_AUDIENCE = 'feedback-service'
process.env.USER_SERVICE_ZITADEL_ISSUER = 'https://auth.example.com'
process.env.USER_SERVICE_ZITADEL_ISSUER_URL = 'https://auth.example.com'
process.env.USER_SERVICE_ZITADEL_JWKS_URL =
  'https://auth.example.com/oauth/v2/keys'
process.env.USER_SERVICE_ZITADEL_AUDIENCE = 'feedback-shared-audience'
process.env.USER_SERVICE_JWT_AUDIENCE = 'feedback-shared-audience'
process.env.ZITADEL_SHARED_PROJECT_AUDIENCE = 'feedback-shared-audience'
process.env.USER_SERVICE_URL = 'http://user-service.local'
process.env.USER_SERVICE_BASE_URL = 'http://user-service.local'
process.env.USER_SERVICE_INTERNAL_URL = 'http://user-service.local'
process.env.CAUPPO_ACTIVE_ROLE_GATE_A_MODE = 'dual'
process.env.ACTIVE_ROLE_PROOF_ONLY_ENABLED = 'false'

type JoseVerifyOptions = {
  issuer?: string
  audience?: string | string[]
}

type FetchCall = {
  input: RequestInfo | URL
  init?: RequestInit | undefined
}

type SavedFeedback = {
  feedbackId: string
  orderId: string
  customerId: string
  restaurantId: string
  content: string | null
  rating: number
  status: string
  createdAt: Date
}

type OrderProjection = {
  orderId: string
  customerId: string
  restaurantId: string
  status: string
}

type ActiveRoleIntrospectionResponse = {
  activeRoleSessionRef: string
  roleId: string
  role: 'CUSTOMER' | 'MANAGER' | 'OWNER'
  contextId: string | null
  contextType: 'RESTAURANT' | 'ORGANIZATION' | null
  contextName: string | null
  sessionVersion: number
  idleExpiresAt: string
  absoluteExpiresAt: string
}

const jwtVerifyCalls: Array<{
  token: string
  options: JoseVerifyOptions
}> = []

const fetchCalls: FetchCall[] = []
const originalFetch = globalThis.fetch

let nextPayload: Record<string, unknown> | null = null
let nextIntrospectionResponse: ActiveRoleIntrospectionResponse | null = null
let shouldRejectToken = false

mock.module('jose', () => ({
  createRemoteJWKSet: (url: URL) => ({ url: url.toString() }),
  jwtVerify: async (
    token: string,
    _jwks: unknown,
    options: JoseVerifyOptions,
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

const createIntrospectionResponse = (
  overrides: Partial<ActiveRoleIntrospectionResponse> & {
    role: ActiveRoleIntrospectionResponse['role']
    contextId: string | null
    contextType: ActiveRoleIntrospectionResponse['contextType']
  },
): ActiveRoleIntrospectionResponse => ({
  ...overrides,
  activeRoleSessionRef: 'ars-feedback-123',
  roleId: `role-${overrides.role.toLowerCase()}`,
  role: overrides.role,
  contextId: overrides.contextId,
  contextType: overrides.contextType,
  contextName:
    overrides.contextType === 'RESTAURANT' ? 'Spizzala' : 'Cauppo Group',
  sessionVersion: 1,
  idleExpiresAt: '2026-04-24T19:00:00.000Z',
  absoluteExpiresAt: '2026-05-01T11:00:00.000Z',
})

const createFeedbackRepository = (seed: SavedFeedback[] = []) => {
  const records = new Map(
    seed.map((feedback) => [feedback.feedbackId, feedback]),
  )

  return {
    async findByOrderId(orderId: string) {
      return seed.find((feedback) => feedback.orderId === orderId) ?? null
    },
    async save(feedback: SavedFeedback) {
      records.set(feedback.feedbackId, feedback)
      return feedback
    },
    async findById(feedbackId: string) {
      return records.get(feedbackId) ?? null
    },
    async updateStatus(feedbackId: string, newStatus: string) {
      const feedback = records.get(feedbackId)

      if (!feedback) {
        return null
      }

      const updatedFeedback = {
        ...feedback,
        status: newStatus,
      }

      records.set(feedbackId, updatedFeedback)

      return updatedFeedback
    },
    async bulkUpdateStatus() {
      return { updated: 0 }
    },
    async listByRestaurant(restaurantId: string) {
      return [...records.values()].filter(
        (feedback) => feedback.restaurantId === restaurantId,
      )
    },
    async listAll(filters?: { restaurantId?: string }) {
      return [...records.values()].filter(
        (feedback) =>
          !filters?.restaurantId ||
          feedback.restaurantId === filters.restaurantId,
      )
    },
    async listByCustomer(customerId: string) {
      return [...records.values()].filter(
        (feedback) => feedback.customerId === customerId,
      )
    },
  }
}

const createOrderProjectionRepository = (seed: OrderProjection[] = []) => ({
  async upsert() {},
  async findByOrderId(orderId: string) {
    return seed.find((projection) => projection.orderId === orderId) ?? null
  },
})

const buildApp = (options?: {
  feedbackSeed?: SavedFeedback[]
  orderProjectionSeed?: OrderProjection[]
}) =>
  createApp({
    feedbackRepository: createFeedbackRepository(options?.feedbackSeed),
    orderProjectionRepository: createOrderProjectionRepository(
      options?.orderProjectionSeed,
    ),
    publisher: {
      async publishSubmitted(_event: unknown) {},
    },
  })

const readFetchHeaders = (call: FetchCall) => new Headers(call.init?.headers)

const readFetchBody = (call: FetchCall) =>
  JSON.parse(String(call.init?.body ?? '{}'))

const enableProofOnlyIngress = () => {
  process.env.ACTIVE_ROLE_PROOF_ONLY_ENABLED = 'true'
}

const disableProofOnlyIngress = () => {
  process.env.ACTIVE_ROLE_PROOF_ONLY_ENABLED = 'false'
}

const enableLegacyOnlyGateMode = () => {
  process.env.CAUPPO_ACTIVE_ROLE_GATE_A_MODE = 'legacy-only'
}

const disableLegacyOnlyGateMode = () => {
  process.env.CAUPPO_ACTIVE_ROLE_GATE_A_MODE = 'dual'
}

const expectActiveRoleIntrospectionAttempt = (subject: string) => {
  expect(fetchCalls).toHaveLength(1)

  const [call] = fetchCalls

  if (!call) {
    throw new Error('Expected one active-role introspection call')
  }

  expect(String(call.input)).toContain(
    '/internal/v1/auth/active-role/introspect',
  )
  expect(call.init?.method).toBe('POST')

  const headers = readFetchHeaders(call)

  expect(headers.get('content-type')).toMatch(/application\/json/i)
  expect(headers.get('x-cauppo-active-role')).toBe('ars-feedback-123')
  expect(headers.get('x-cauppo-internal-service')).toBe('feedback-service')

  const body = readFetchBody(call) as {
    subject?: string
    zitadelSessionId?: string
    clientId?: string
  }

  expect(body.subject).toBe(subject)
  expect(body.zitadelSessionId).toBe('sid-feedback-123')
  expect(body.clientId).toBe('cauppo-web-pkce')
}

describe('Sprint 19 Task 4.4: feedback-service live dual-mode REST consumer contract', () => {
  beforeEach(() => {
    jwtVerifyCalls.length = 0
    fetchCalls.length = 0
    shouldRejectToken = false
    nextPayload = {
      iss: 'https://auth.example.com',
      sub: 'user-1',
      sid: 'sid-feedback-123',
      client_id: 'cauppo-web-pkce',
    }
    nextIntrospectionResponse = createIntrospectionResponse({
      role: 'OWNER',
      contextId: 'org-1',
      contextType: 'ORGANIZATION',
    })
    globalThis.fetch = (async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      fetchCalls.push({ input, init })

      return new Response(JSON.stringify(nextIntrospectionResponse), {
        status: 200,
        headers: {
          'content-type': 'application/json',
        },
      })
    }) as typeof fetch
  })

  afterEach(() => {
    disableProofOnlyIngress()
    disableLegacyOnlyGateMode()
    globalThis.fetch = originalFetch
  })

  it('keeps non-allowlisted /v1 active-role ingress behind the proof-only boundary', async () => {
    nextPayload = {
      iss: 'https://auth.example.com',
      sub: 'customer-legacy-2',
      role: 'CUSTOMER',
      restaurantId: 'rest-legacy-2',
    }

    const response = await buildApp().request('/v1/proof-lane-preview', {
      method: 'GET',
      headers: {
        Authorization: 'Bearer legacy-customer-token',
        'X-Cauppo-Active-Role': 'ars-feedback-123',
      },
    })

    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({
      error: {
        code: 'FORBIDDEN',
        message:
          'Active-role public ingress is proof-only and disabled for this runtime',
      },
    })
    expect(fetchCalls).toHaveLength(0)
  })

  it('verifies the shared bearer before active-role resolution on the live allowlist', async () => {
    shouldRejectToken = true

    const response = await buildApp().request('/v1/owner/feedback', {
      headers: {
        Authorization: 'Bearer invalid-owner-token',
        'X-Cauppo-Active-Role': 'ars-feedback-123',
      },
    })

    expect(response.status).toBe(401)
    expect(await response.json()).toMatchObject({
      error: {
        code: 'UNAUTHORIZED',
        message: 'Invalid or expired access token',
      },
    })
    expect(jwtVerifyCalls).toEqual([
      {
        token: 'invalid-owner-token',
        options: {
          issuer: 'https://auth.example.com',
          audience: 'feedback-shared-audience',
        },
      },
    ])
    expect(fetchCalls).toHaveLength(0)
  })

  it('routes customer submission through active-role introspection on the live dual-mode allowlist', async () => {
    nextPayload = {
      iss: 'https://auth.example.com',
      sub: 'customer-1',
      sid: 'sid-feedback-123',
      client_id: 'cauppo-web-pkce',
    }
    nextIntrospectionResponse = createIntrospectionResponse({
      role: 'CUSTOMER',
      contextId: 'rest-1',
      contextType: 'RESTAURANT',
    })

    const response = await buildApp({
      orderProjectionSeed: [
        {
          orderId: 'ord-1',
          customerId: 'customer-1',
          restaurantId: 'rest-1',
          status: 'SERVED',
        },
      ],
    }).request('/v1/feedback', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer customer-token',
        'Content-Type': 'application/json',
        'X-Cauppo-Active-Role': 'ars-feedback-123',
      },
      body: JSON.stringify({
        orderId: 'ord-1',
        content: 'Great service',
        rating: 5,
      }),
    })

    expect(jwtVerifyCalls[0]?.options).toEqual({
      issuer: 'https://auth.example.com',
      audience: 'feedback-shared-audience',
    })
    expect(response.status).toBe(201)
    expectActiveRoleIntrospectionAttempt('customer-1')
  })

  it('fails closed when a protected feedback route omits the active-role header in dual mode', async () => {
    nextPayload = {
      iss: 'https://auth.example.com',
      sub: 'customer-legacy-1',
      role: 'CUSTOMER',
      restaurantId: 'rest-legacy-1',
    }

    const response = await buildApp({
      orderProjectionSeed: [
        {
          orderId: 'ord-legacy-1',
          customerId: 'customer-legacy-1',
          restaurantId: 'rest-legacy-1',
          status: 'SERVED',
        },
      ],
    }).request('/v1/feedback', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer legacy-customer-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        orderId: 'ord-legacy-1',
        content: 'Still works in legacy-only mode',
        rating: 4,
      }),
    })

    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({
      error: {
        code: 'FORBIDDEN',
        message:
          'Active-role session header is required for this protected route',
      },
    })
    expect(fetchCalls).toHaveLength(0)
  })

  it('preserves rollback-safe legacy-only fallback when the shared gate mode is rolled back', async () => {
    enableLegacyOnlyGateMode()

    nextPayload = {
      iss: 'https://auth.example.com',
      sub: 'customer-legacy-1',
      role: 'CUSTOMER',
      restaurantId: 'rest-legacy-1',
    }

    const response = await buildApp({
      orderProjectionSeed: [
        {
          orderId: 'ord-legacy-1',
          customerId: 'customer-legacy-1',
          restaurantId: 'rest-legacy-1',
          status: 'SERVED',
        },
      ],
    }).request('/v1/feedback', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer legacy-customer-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        orderId: 'ord-legacy-1',
        content: 'Still works in legacy-only mode',
        rating: 4,
      }),
    })

    expect(response.status).toBe(201)
    expect(fetchCalls).toHaveLength(0)
  })

  it('fails closed when legacy bearer claims and the active-role session disagree', async () => {
    nextPayload = {
      iss: 'https://auth.example.com',
      sub: 'owner-1',
      role: 'OWNER',
      contextId: 'org-legacy-1',
      contextType: 'ORGANIZATION',
      sid: 'sid-feedback-123',
      client_id: 'cauppo-web-pkce',
    }
    nextIntrospectionResponse = createIntrospectionResponse({
      role: 'MANAGER',
      contextId: 'rest-1',
      contextType: 'RESTAURANT',
    })

    const response = await buildApp().request('/v1/owner/feedback', {
      headers: {
        Authorization: 'Bearer owner-token',
        'X-Cauppo-Active-Role': 'ars-feedback-123',
      },
    })

    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({
      error: {
        code: 'FORBIDDEN',
        message: 'Bearer role context does not match the active-role session',
      },
    })
    expectActiveRoleIntrospectionAttempt('owner-1')
  })

  it('routes manager moderation through active-role introspection on the live dual-mode allowlist', async () => {
    nextPayload = {
      iss: 'https://auth.example.com',
      sub: 'manager-1',
      sid: 'sid-feedback-123',
      client_id: 'cauppo-web-pkce',
    }
    nextIntrospectionResponse = createIntrospectionResponse({
      role: 'MANAGER',
      contextId: 'rest-1',
      contextType: 'RESTAURANT',
    })

    const response = await buildApp({
      feedbackSeed: [
        {
          feedbackId: 'fb-1',
          orderId: 'ord-1',
          customerId: 'customer-1',
          restaurantId: 'rest-1',
          content: 'Needs review',
          rating: 3,
          status: 'SUBMITTED',
          createdAt: new Date('2026-04-24T12:00:00Z'),
        },
      ],
    }).request('/v1/manager/feedback/fb-1/read', {
      method: 'PATCH',
      headers: {
        Authorization: 'Bearer manager-token',
        'X-Cauppo-Active-Role': 'ars-feedback-123',
      },
    })

    expect(response.status).toBe(200)
    expectActiveRoleIntrospectionAttempt('manager-1')
  })

  it('routes owner read-only feedback through active-role introspection on the live dual-mode allowlist', async () => {
    nextPayload = {
      iss: 'https://auth.example.com',
      sub: 'owner-1',
      sid: 'sid-feedback-123',
      client_id: 'cauppo-web-pkce',
    }
    nextIntrospectionResponse = createIntrospectionResponse({
      role: 'OWNER',
      contextId: 'org-1',
      contextType: 'ORGANIZATION',
    })

    const response = await buildApp().request('/v1/owner/feedback', {
      headers: {
        Authorization: 'Bearer owner-token',
        'X-Cauppo-Active-Role': 'ars-feedback-123',
      },
    })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      total: 0,
      items: [],
      byRestaurant: [],
    })
    expectActiveRoleIntrospectionAttempt('owner-1')
  })
})
