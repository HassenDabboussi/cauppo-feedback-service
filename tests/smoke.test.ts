import { describe, expect, it } from 'bun:test'

import { createApp } from '../src/app'

const buildApp = () =>
  createApp({
    feedbackRepository: {
      async findByOrderId() {
        return null
      },
      async save(feedback) {
        return feedback
      },
      async findById() {
        return null
      },
      async listByCustomer() {
        return []
      },
      async updateStatus() {
        return null
      },
      async bulkUpdateStatus() {
        return { updated: 0 }
      },
      async listByRestaurant() {
        return []
      },
      async listAll() {
        return []
      },
    },
    orderProjectionRepository: {
      async upsert() {},
      async findByOrderId() {
        return null
      },
    },
    publisher: {
      async publishSubmitted(_event: unknown) {},
    },
  })

describe('feedback-service scaffold', () => {
  it('boots the test runner', () => {
    expect(true).toBe(true)
  })

  it('mounts feedback and review routes on the production app', async () => {
    const app = buildApp()

    const submitResponse = await app.request('/v1/feedback', {
      method: 'POST',
    })
    const ownerResponse = await app.request('/v1/owner/feedback')

    expect(submitResponse.status).toBe(401)
    expect(ownerResponse.status).toBe(401)
  })
})
