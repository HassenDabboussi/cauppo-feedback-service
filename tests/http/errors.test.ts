import { describe, expect, test } from 'bun:test'

import { jsonError } from '../../src/http/errors'

const createContext = (traceId?: string) =>
  ({
    get: () => traceId,
    req: {
      path: '/v1/feedback',
      header: (name?: string) => (name ? undefined : {}),
    },
  }) as unknown as Parameters<typeof jsonError>[0]

describe('jsonError', () => {
  test('emits an empty details array when no details are supplied', () => {
    const result = jsonError(
      createContext(),
      'INTERNAL_ERROR',
      'Something went wrong',
      500,
    )

    expect(result.body.error).toEqual({
      code: 'INTERNAL_ERROR',
      message: 'Something went wrong',
      details: [],
    })
  })

  test('preserves supplied details', () => {
    const details = [{ field: 'rating', message: 'Must be between 1 and 5' }]

    const result = jsonError(
      createContext('trace-123'),
      'VALIDATION_ERROR',
      'Invalid input',
      422,
      details,
    )

    expect(result.body.error).toEqual({
      code: 'VALIDATION_ERROR',
      message: 'Invalid input',
      details,
    })
  })
})
