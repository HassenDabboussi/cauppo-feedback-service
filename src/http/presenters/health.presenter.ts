import type { DependencyChecks, HealthResponse } from '../../types'

export const presentHealthResponse = (
  checks: DependencyChecks,
): HealthResponse => {
  const status = Object.values(checks).every(
    (checkStatus) => checkStatus === 'ok',
  )
    ? 'ok'
    : 'degraded'

  return {
    status,
    service: 'feedback-service',
    version: '0.1.0',
    timestamp: new Date().toISOString(),
    checks,
  }
}
