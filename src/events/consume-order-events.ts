import type { ChannelModel, ConsumeMessage } from 'amqplib'

import type {
  OrderCreatedPayload,
  OrderProjectionEvent,
  OrderStatusChangedPayload,
} from '../contracts/events/order-projection'
import {
  type OrderProjectionRepository,
  processOrderEvent,
} from '../domains/feedback/order-projection'

const ORDER_EXCHANGE = 'cauppo.orders'
const ORDER_QUEUE = 'feedback.orders'
const ORDER_ROUTING_KEYS = ['order.created', 'order.status_changed'] as const

type OrderEnvelope = {
  occurredAt: string
  payload: unknown
}

const toOrderProjectionEvent = (
  message: ConsumeMessage,
  parsedEnvelope: OrderEnvelope,
): OrderProjectionEvent => {
  switch (message.fields.routingKey) {
    case 'order.created':
      return {
        routingKey: 'order.created',
        occurredAt: parsedEnvelope.occurredAt,
        payload: parsedEnvelope.payload as OrderCreatedPayload,
      }

    case 'order.status_changed':
      return {
        routingKey: 'order.status_changed',
        occurredAt: parsedEnvelope.occurredAt,
        payload: parsedEnvelope.payload as OrderStatusChangedPayload,
      }

    default:
      throw new Error(
        `Unsupported order routing key: ${message.fields.routingKey}`,
      )
  }
}

export async function startOrderProjectionConsumer(
  connection: ChannelModel,
  repo: OrderProjectionRepository,
): Promise<void> {
  const channel = await connection.createChannel()

  await channel.assertExchange(ORDER_EXCHANGE, 'topic', { durable: true })
  await channel.assertQueue(ORDER_QUEUE, { durable: true })

  for (const routingKey of ORDER_ROUTING_KEYS) {
    await channel.bindQueue(ORDER_QUEUE, ORDER_EXCHANGE, routingKey)
  }

  await channel.consume(ORDER_QUEUE, async (message: ConsumeMessage | null) => {
    if (!message) {
      return
    }

    try {
      const parsedEnvelope = JSON.parse(
        message.content.toString(),
      ) as OrderEnvelope
      const event = toOrderProjectionEvent(message, parsedEnvelope)

      await processOrderEvent(event, repo)
      channel.ack(message)
    } catch {
      channel.nack(message, false, false)
    }
  })
}
