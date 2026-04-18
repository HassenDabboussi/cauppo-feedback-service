import type { Context, MiddlewareHandler } from 'hono'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import { z } from 'zod'

import { config } from '../../config/env'
import { jsonError } from '../errors'

const roleSchema = z.enum([
  'CUSTOMER',
  'WAITER',
  'CHEF',
  'CASHIER',
  'MANAGER',
  'OWNER',
])

const authClaimsSchema = z.object({
  sub: z.string().min(1),
  role: roleSchema,
  restaurantId: z.string().min(1).nullable(),
})

const readRuntimeValue = (keys: string[], fallback: string) => {
  for (const key of keys) {
    const value = process.env[key]?.trim()

    if (value) {
      return value
    }
  }

  return fallback
}

const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>()

const resolveCanonicalIssuer = () =>
  readRuntimeValue(
    ['USER_SERVICE_ZITADEL_ISSUER_URL', 'USER_SERVICE_ZITADEL_ISSUER'],
    config.ZITADEL_ISSUER_URL || config.ZITADEL_ISSUER,
  )

const resolveCanonicalJwksUrl = () =>
  readRuntimeValue(
    ['USER_SERVICE_ZITADEL_JWKS_URL', 'ZITADEL_JWKS_URL'],
    new URL('/oauth/v2/keys', resolveCanonicalIssuer()).toString(),
  )

const resolveCanonicalAudience = () =>
  readRuntimeValue(
    [
      'ZITADEL_SHARED_PROJECT_AUDIENCE',
      'USER_SERVICE_ZITADEL_AUDIENCE',
      'USER_SERVICE_JWT_AUDIENCE',
    ],
    config.ZITADEL_AUDIENCE || config.JWT_AUDIENCE,
  )

const getZitadelJwks = (jwksUrl: string) => {
  const cachedJwks = jwksCache.get(jwksUrl)

  if (cachedJwks) {
    return cachedJwks
  }

  const nextJwks = createRemoteJWKSet(new URL(jwksUrl))
  jwksCache.set(jwksUrl, nextJwks)

  return nextJwks
}

const parseBearerToken = (authorizationHeader?: string): string | null => {
  if (!authorizationHeader) {
    return null
  }

  const match = authorizationHeader.match(/^Bearer\s+(.+)$/i)
  const token = match?.[1]?.trim()

  return token && token.length > 0 ? token : null
}

const deriveRestaurantId = (payload: Record<string, unknown>) => {
  if (typeof payload.restaurantId === 'string' && payload.restaurantId.trim()) {
    return payload.restaurantId.trim()
  }

  if (payload.restaurantId === null) {
    return null
  }

  if (
    payload.contextType === 'RESTAURANT' &&
    typeof payload.contextId === 'string' &&
    payload.contextId.trim()
  ) {
    return payload.contextId.trim()
  }

  return null
}

const unauthorizedResponse = (
  context: Pick<Context, 'get' | 'json' | 'req'>,
  message: string,
) => {
  const errorResponse = jsonError(context, 'UNAUTHORIZED', message, 401)

  return context.json(errorResponse.body, errorResponse.status)
}

const verifyAccessToken = async (token: string) => {
  try {
    const canonicalIssuer = resolveCanonicalIssuer()
    const canonicalAudience = resolveCanonicalAudience()
    const zitadelJwks = getZitadelJwks(resolveCanonicalJwksUrl())

    const { payload } = await jwtVerify(token, zitadelJwks, {
      issuer: canonicalIssuer,
      audience: canonicalAudience,
    })

    const parsedClaims = authClaimsSchema.safeParse({
      sub: payload.sub,
      role: payload.role,
      restaurantId: deriveRestaurantId(payload),
    })

    if (!parsedClaims.success) {
      return null
    }

    return parsedClaims.data
  } catch {
    return null
  }
}

export const authMiddleware: MiddlewareHandler = async (context, next) => {
  const accessToken = parseBearerToken(context.req.header('authorization'))

  if (!accessToken) {
    return unauthorizedResponse(context, 'Authorization header is required')
  }

  const claims = await verifyAccessToken(accessToken)

  if (!claims) {
    return unauthorizedResponse(context, 'Invalid or expired access token')
  }

  context.set('auth', claims)
  await next()
  return undefined
}
