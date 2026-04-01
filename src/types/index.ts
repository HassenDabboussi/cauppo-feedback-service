export type DependencyStatus = 'ok' | `error: ${string}`

export type HealthStatus = 'ok' | 'degraded'

declare module 'hono' {
  interface ContextVariableMap {
    traceId: string
  }
}

export type DependencyChecks = {
  postgres: DependencyStatus
  redis: DependencyStatus
  rabbitmq: DependencyStatus
}

export type HealthResponse = {
  status: HealthStatus
  service: 'feedback-service'
  version: '0.1.0'
  timestamp: string
  checks: DependencyChecks
}
