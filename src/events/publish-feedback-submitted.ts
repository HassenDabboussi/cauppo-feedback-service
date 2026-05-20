import type amqplib from 'amqplib'

const FEEDBACK_EXCHANGE = 'cauppo.feedback'
export const FEEDBACK_SUBMITTED_ROUTING_KEY = 'feedback.submitted'

export type FeedbackSubmittedEvent = {
  eventId: string
  eventType: typeof FEEDBACK_SUBMITTED_ROUTING_KEY
  eventVersion: '2.0.0'
  source: 'feedback-service'
  occurredAt: string
  traceId: string
  tenant: {
    organizationId: string | null
    restaurantId: string
  }
  actor: {
    userId: string
    role: 'CUSTOMER'
  }
  payload: {
    feedbackId: string
    organizationId: string | null
    restaurantId: string
    customerId: string
    orderId: string
    rating: number
    commentPresent: boolean
    submittedAt: string
  }
}

export type FeedbackPublisher = {
  publishSubmitted(event: FeedbackSubmittedEvent): Promise<void>
}

export function makeFeedbackPublisher(
  channel: amqplib.Channel,
): FeedbackPublisher {
  return {
    async publishSubmitted(event: FeedbackSubmittedEvent): Promise<void> {
      await channel.assertExchange(FEEDBACK_EXCHANGE, 'topic', {
        durable: true,
      })

      channel.publish(
        FEEDBACK_EXCHANGE,
        FEEDBACK_SUBMITTED_ROUTING_KEY,
        Buffer.from(JSON.stringify(event)),
        {
          contentType: 'application/json',
        },
      )
    },
  }
}
