import type { Context } from 'hono'

import { getDependencyChecks } from '../../lib/health'
import { presentHealthResponse } from '../presenters/health.presenter'

export const getHealth = async (context: Context) => {
  const checks = await getDependencyChecks()

  return context.json(presentHealthResponse(checks))
}
