import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, test } from 'bun:test'

import {
  FEEDBACK_FINAL_ACTIVE_ROLE_NOTES,
  FEEDBACK_FINAL_ACTIVE_ROLE_REQUIRED_HEADERS,
  FEEDBACK_FINAL_ACTIVE_ROLE_RETIRED_SURFACES,
  type FeedbackFinalActiveRoleProtectedRouteRequest,
  type FeedbackFinalActiveRoleResolvedContext,
} from '../../contracts/auth/final-active-role.contract'

const currentDirectory = dirname(fileURLToPath(import.meta.url))
const feedbackServiceRoot = resolve(currentDirectory, '../..')
const authMiddlewarePath = resolve(
  feedbackServiceRoot,
  'src/http/middleware/auth.ts',
)
const authMiddlewareSource = readFileSync(authMiddlewarePath, 'utf8')

describe('Sprint 22 final active-role consumer contract - feedback-service', () => {
  test('defines only the approved protected-route carrier and retired legacy surfaces', () => {
    const protectedRouteRequest: FeedbackFinalActiveRoleProtectedRouteRequest =
      {
        headers: {
          authorization: 'Bearer signed-zitadel-access-token',
          'x-cauppo-active-role': 'ars-feedback-123',
        },
      }

    expect(FEEDBACK_FINAL_ACTIVE_ROLE_REQUIRED_HEADERS).toEqual({
      authorization: 'authorization',
      activeRole: 'x-cauppo-active-role',
    })
    expect(protectedRouteRequest.headers.authorization).toMatch(/^Bearer\s+/)
    expect(protectedRouteRequest.headers['x-cauppo-active-role']).toBe(
      'ars-feedback-123',
    )
    expect(FEEDBACK_FINAL_ACTIVE_ROLE_RETIRED_SURFACES).toEqual([
      'complement-token',
      'selected-role-in-bearer',
    ])
    expect(FEEDBACK_FINAL_ACTIVE_ROLE_NOTES).toContain(
      'Complement-token assumptions are retired',
    )
    expect(FEEDBACK_FINAL_ACTIVE_ROLE_NOTES).toContain(
      'Selected-role bearer metadata is retired runtime history',
    )
  })

  test('keeps protected-route role resolution bound to active-role introspection without legacy bearer fallback', () => {
    const resolvedContext: FeedbackFinalActiveRoleResolvedContext = {
      sub: 'zitadel-user-123',
      roleId: 'role-feedback-owner',
      role: 'OWNER',
      contextId: 'org-123',
      contextType: 'ORGANIZATION',
      contextName: 'Cauppo Group',
      activeRoleSessionRef: 'ars-feedback-123',
    }

    expect(resolvedContext.activeRoleSessionRef).toBe('ars-feedback-123')
    expect(authMiddlewareSource).toContain(
      "context.req.header('x-cauppo-active-role')",
    )
    expect(authMiddlewareSource).toContain(
      'Active-role session header is required for this protected route',
    )
    expect(authMiddlewareSource).toContain('resolveActiveRoleClaims(')
    expect(authMiddlewareSource).not.toContain('selected-role')
    expect(authMiddlewareSource).not.toContain('selectedRole')
    expect(authMiddlewareSource).not.toContain('complement-token')
    expect(authMiddlewareSource).not.toContain('legacyClaims')
  })
})
