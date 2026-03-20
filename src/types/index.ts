export type DependencyStatus = 'up' | 'down'

export type DependencyChecks = {
  postgres: DependencyStatus
  redis: DependencyStatus
  rabbitmq: DependencyStatus
}

export type HealthResponse = {
  status: 'ok'
  service: 'feedback-service'
  version: '0.1.0'
  timestamp: string
  checks: DependencyChecks
}