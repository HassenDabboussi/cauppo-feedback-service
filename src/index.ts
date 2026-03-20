import { serve } from 'bun'

import app from './app'
import { loadConfig } from './config/env'

const runtimeConfig = loadConfig({ strict: true })

const server = serve({
  port: runtimeConfig.PORT,
  fetch: app.fetch,
})

console.log(`[feedback-service] listening on http://localhost:${server.port}`)