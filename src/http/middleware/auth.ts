import type { MiddlewareHandler } from 'hono'

export const authMiddleware: MiddlewareHandler = async (_context, next) => {
  await next()
}