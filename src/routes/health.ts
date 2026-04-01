import { Hono } from 'hono'

import { getHealth } from '../http/handlers/health.handler'

export const healthRoute = new Hono()

healthRoute.get('/', getHealth)
