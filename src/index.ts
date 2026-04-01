import amqplib from 'amqplib'
import { serve } from 'bun'

import { createApp } from './app'
import { loadConfig } from './config/env'
import { getDb } from './db'
import { startOrderProjectionConsumer } from './events/consume-order-events'
import { makeFeedbackPublisher } from './events/publish-feedback-submitted'
import { makeFeedbackRepository } from './persistence/feedback-repository'
import { makeOrderProjectionRepository } from './persistence/order-projection-repository'

const runtimeConfig = loadConfig({ strict: true })

const start = async () => {
  const db = getDb()
  const feedbackRepository = makeFeedbackRepository(db)
  const orderProjectionRepository = makeOrderProjectionRepository(db)
  const rabbitMqConnection = await amqplib.connect(runtimeConfig.RABBITMQ_URL)
  const rabbitMqChannel = await rabbitMqConnection.createChannel()
  await startOrderProjectionConsumer(
    rabbitMqConnection,
    orderProjectionRepository,
  )
  const app = createApp({
    feedbackRepository,
    orderProjectionRepository,
    publisher: makeFeedbackPublisher(rabbitMqChannel),
  })

  const server = serve({
    port: runtimeConfig.PORT,
    fetch: app.fetch,
  })

  console.log(`[feedback-service] listening on http://localhost:${server.port}`)
}

void start().catch((error) => {
  console.error('[feedback-service] failed to start', error)
  process.exit(1)
})
