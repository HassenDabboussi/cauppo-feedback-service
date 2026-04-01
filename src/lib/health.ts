import { connect as connectRabbitMq } from 'amqplib'
import Redis from 'ioredis'

import { config } from '../config/env'
import { checkDatabaseConnection } from '../db'
import type { DependencyChecks, DependencyStatus } from '../types'

const toErrorMessage = (error: unknown) => {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message
  }

  if (typeof error === 'string' && error.trim().length > 0) {
    return error
  }

  return 'unknown error'
}

const toDependencyStatus = async (
  check: () => Promise<void>,
): Promise<DependencyStatus> => {
  try {
    await check()
    return 'ok'
  } catch (error) {
    return `error: ${toErrorMessage(error)}`
  }
}

const checkRedisConnection = async () => {
  const redis = new Redis(config.REDIS_URL, {
    enableOfflineQueue: false,
    lazyConnect: true,
    maxRetriesPerRequest: 1,
  })

  // Health checks treat connection refusal as a normal error state.
  redis.on('error', () => {})

  try {
    await redis.connect()
    await redis.ping()
  } finally {
    redis.disconnect()
  }
}

const checkRabbitMqConnection = async () => {
  const connection = await connectRabbitMq(config.RABBITMQ_URL)

  try {
    const channel = await connection.createChannel()
    await channel.close()
  } finally {
    await connection.close()
  }
}

export const getDependencyChecks = async (): Promise<DependencyChecks> => {
  const [postgres, redis, rabbitmq] = await Promise.all([
    toDependencyStatus(checkDatabaseConnection),
    toDependencyStatus(checkRedisConnection),
    toDependencyStatus(checkRabbitMqConnection),
  ])

  return {
    postgres,
    redis,
    rabbitmq,
  }
}
