import type { MiddlewareHandler } from 'hono'

export const authMiddleware: MiddlewareHandler = async (_context, next) => {
  // TODO: Replace with Zitadel JWKS verification in Sprint 7+ auth integration.
  await next()
}
