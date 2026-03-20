import type { DependencyChecks, HealthResponse } from '../../types'

export const presentHealthResponse = (
  checks: DependencyChecks,
): HealthResponse => ({
  status: 'ok',
  service: 'feedback-service',
  version: '0.1.0',
  timestamp: new Date().toISOString(),
  checks,
})