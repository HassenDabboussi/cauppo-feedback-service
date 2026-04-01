import type amqplib from 'amqplib'

const FEEDBACK_EXCHANGE = 'cauppo.feedback'
const FEEDBACK_SUBMITTED_ROUTING_KEY = 'feedback.submitted'

export type FeedbackPublisher = {
  publishSubmitted(payload: Record<string, unknown>): Promise<void>
}

export function makeFeedbackPublisher(
  channel: amqplib.Channel,
): FeedbackPublisher {
  return {
    async publishSubmitted(payload: Record<string, unknown>): Promise<void> {
      await channel.assertExchange(FEEDBACK_EXCHANGE, 'topic', {
        durable: true,
      })

      channel.publish(
        FEEDBACK_EXCHANGE,
        FEEDBACK_SUBMITTED_ROUTING_KEY,
        Buffer.from(JSON.stringify(payload)),
        {
          contentType: 'application/json',
        },
      )
    },
  }
}
