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

const contextTypeSchema = z.enum(['RESTAURANT', 'ORGANIZATION'])

const activeRoleIntrospectionResponseSchema = z.object({
  activeRoleSessionRef: z.string().min(1),
  roleId: z.string().min(1),
  role: roleSchema,
  contextId: z.string().min(1).nullable(),
  contextType: contextTypeSchema.nullable(),
  contextName: z.string().min(1).nullable(),
  sessionVersion: z.number().int().positive(),
  idleExpiresAt: z.string().min(1),
  absoluteExpiresAt: z.string().min(1),
})

export type AuthClaims = {
  sub: string
  roleId: string | null
  role: z.infer<typeof roleSchema>
  restaurantId: string | null
  contextId: string | null
  contextType: z.infer<typeof contextTypeSchema> | null
  contextName: string | null
  activeRoleSessionRef: string | null
}

type VerifiedAccessToken = {
  subject: string
  issuer: string
  zitadelSessionId: string | null
  clientId: string | null
  legacyClaims: AuthClaims | null
}

declare module 'hono' {
  interface ContextVariableMap {
    auth: AuthClaims
  }
}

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

const resolveUserServiceBaseUrl = () =>
  readRuntimeValue(
    ['USER_SERVICE_INTERNAL_URL', 'USER_SERVICE_BASE_URL', 'USER_SERVICE_URL'],
    'http://user-service:3001',
  )

const isActiveRoleProofOnlyEnabled = () =>
  readRuntimeValue(
    ['CAUPPO_ACTIVE_ROLE_PROOF_ONLY_ENABLED', 'ACTIVE_ROLE_PROOF_ONLY_ENABLED'],
    config.ACTIVE_ROLE_PROOF_ONLY_ENABLED ? 'true' : 'false',
  ) === 'true'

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

const buildContextId = (payload: Record<string, unknown>) => {
  if (typeof payload.contextId === 'string' && payload.contextId.trim()) {
    return payload.contextId.trim()
  }

  return null
}

const buildContextType = (payload: Record<string, unknown>) => {
  const parsedContextType = contextTypeSchema.safeParse(payload.contextType)

  return parsedContextType.success ? parsedContextType.data : null
}

const buildContextName = (payload: Record<string, unknown>) => {
  if (typeof payload.contextName === 'string' && payload.contextName.trim()) {
    return payload.contextName.trim()
  }

  return null
}

const buildRoleId = (payload: Record<string, unknown>) => {
  if (typeof payload.roleId === 'string' && payload.roleId.trim()) {
    return payload.roleId.trim()
  }

  return null
}

const toLegacyAuthClaims = (
  payload: Record<string, unknown>,
): AuthClaims | null => {
  const parsedRole = roleSchema.safeParse(payload.role)

  if (
    !parsedRole.success ||
    typeof payload.sub !== 'string' ||
    !payload.sub.trim()
  ) {
    return null
  }

  const contextId = buildContextId(payload)
  const contextType = buildContextType(payload)

  return {
    sub: payload.sub.trim(),
    roleId: buildRoleId(payload),
    role: parsedRole.data,
    restaurantId: deriveRestaurantId(payload),
    contextId,
    contextType,
    contextName: buildContextName(payload),
    activeRoleSessionRef: null,
  }
}

const parseActiveRoleSessionRef = (headerValue?: string) => {
  const candidate = headerValue?.trim()

  return candidate && candidate.length > 0 ? candidate : null
}

const deriveRestaurantIdFromResolvedContext = (
  contextType: AuthClaims['contextType'],
  contextId: string | null,
) => (contextType === 'RESTAURANT' ? contextId : null)

const unauthorizedResponse = (
  context: Pick<Context, 'get' | 'json' | 'req'>,
  message: string,
) => {
  const errorResponse = jsonError(context, 'UNAUTHORIZED', message, 401)

  return context.json(errorResponse.body, errorResponse.status)
}

const forbiddenResponse = (
  context: Pick<Context, 'get' | 'json' | 'req'>,
  message: string,
) => {
  const errorResponse = jsonError(context, 'FORBIDDEN', message, 403)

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

    if (typeof payload.sub !== 'string' || !payload.sub.trim()) {
      return null
    }

    return {
      subject: payload.sub.trim(),
      issuer:
        typeof payload.iss === 'string' && payload.iss.trim()
          ? payload.iss.trim()
          : canonicalIssuer,
      zitadelSessionId:
        typeof payload.sid === 'string' && payload.sid.trim()
          ? payload.sid.trim()
          : null,
      clientId:
        typeof payload.client_id === 'string' && payload.client_id.trim()
          ? payload.client_id.trim()
          : null,
      legacyClaims: toLegacyAuthClaims(payload),
    } satisfies VerifiedAccessToken
  } catch {
    return null
  }
}

const resolveActiveRoleClaims = async (
  context: Pick<Context, 'get' | 'req'>,
  verifiedAccessToken: VerifiedAccessToken,
  activeRoleSessionRef: string,
): Promise<AuthClaims | null> => {
  try {
    const endpoint = new URL(
      '/internal/v1/auth/active-role/introspect',
      resolveUserServiceBaseUrl(),
    )
    const headers = new Headers({
      'content-type': 'application/json',
      'x-cauppo-active-role': activeRoleSessionRef,
      'x-cauppo-internal-service': 'feedback-service',
    })
    const traceId = context.get('traceId')

    if (typeof traceId === 'string' && traceId.trim()) {
      headers.set('x-trace-id', traceId.trim())
    }

    const response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        issuer: verifiedAccessToken.issuer,
        subject: verifiedAccessToken.subject,
        zitadelSessionId: verifiedAccessToken.zitadelSessionId,
        clientId: verifiedAccessToken.clientId,
      }),
    })

    if (!response.ok) {
      return null
    }

    const parsedResponse = activeRoleIntrospectionResponseSchema.safeParse(
      await response.json().catch(() => null),
    )

    if (!parsedResponse.success) {
      return null
    }

    return {
      sub: verifiedAccessToken.subject,
      roleId: parsedResponse.data.roleId,
      role: parsedResponse.data.role,
      restaurantId: deriveRestaurantIdFromResolvedContext(
        parsedResponse.data.contextType,
        parsedResponse.data.contextId,
      ),
      contextId: parsedResponse.data.contextId,
      contextType: parsedResponse.data.contextType,
      contextName: parsedResponse.data.contextName,
      activeRoleSessionRef: parsedResponse.data.activeRoleSessionRef,
    }
  } catch {
    return null
  }
}

const matchesResolvedAuthClaims = (
  legacyClaims: AuthClaims,
  resolvedClaims: AuthClaims,
) => {
  if (legacyClaims.role !== resolvedClaims.role) {
    return false
  }

  if (
    legacyClaims.restaurantId &&
    legacyClaims.restaurantId !== resolvedClaims.restaurantId
  ) {
    return false
  }

  if (
    legacyClaims.contextId &&
    legacyClaims.contextId !== resolvedClaims.contextId
  ) {
    return false
  }

  if (
    legacyClaims.contextType &&
    legacyClaims.contextType !== resolvedClaims.contextType
  ) {
    return false
  }

  return true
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

  const activeRoleSessionRef = parseActiveRoleSessionRef(
    context.req.header('x-cauppo-active-role'),
  )

  if (activeRoleSessionRef) {
    if (!isActiveRoleProofOnlyEnabled()) {
      return forbiddenResponse(
        context,
        'Active-role public ingress is proof-only and disabled for this runtime',
      )
    }

    if (!claims.zitadelSessionId || !claims.clientId) {
      return unauthorizedResponse(
        context,
        'Active-role resolution requires session-bound bearer claims',
      )
    }

    const resolvedClaims = await resolveActiveRoleClaims(
      context,
      claims,
      activeRoleSessionRef,
    )

    if (!resolvedClaims) {
      return forbiddenResponse(context, 'Unable to resolve active-role session')
    }

    if (
      claims.legacyClaims &&
      !matchesResolvedAuthClaims(claims.legacyClaims, resolvedClaims)
    ) {
      return forbiddenResponse(
        context,
        'Bearer role context does not match the active-role session',
      )
    }

    context.set('auth', resolvedClaims)
    await next()
    return undefined
  }

  if (!claims.legacyClaims) {
    return unauthorizedResponse(
      context,
      'Active-role session is required for this token',
    )
  }

  context.set('auth', claims.legacyClaims)
  await next()
  return undefined
}
