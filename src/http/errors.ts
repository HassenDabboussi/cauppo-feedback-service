import type { Context } from 'hono'

export type ErrorDetail = {
  field: string
  message: string
}

export type ErrorStatus = 400 | 401 | 403 | 404 | 409 | 422 | 500 | 501 | 503

type ErrorContext = Pick<Context, 'get' | 'req'>

export const getTraceId = (context: ErrorContext) => {
  const traceId = context.get('traceId')

  if (typeof traceId === 'string' && traceId.trim().length > 0) {
    return traceId
  }

  const requestTraceId = context.req.header('X-Trace-ID')?.trim()

  if (requestTraceId && requestTraceId.length > 0) {
    return requestTraceId
  }

  return crypto.randomUUID()
}

export const jsonError = (
  context: ErrorContext,
  code: string,
  message: string,
  status: ErrorStatus,
  details?: ErrorDetail[],
) => ({
  body: {
    error: {
      code,
      message,
      ...(details ? { details } : {}),
    },
    traceId: getTraceId(context),
    timestamp: new Date().toISOString(),
    path: context.req.path,
  },
  status,
})
