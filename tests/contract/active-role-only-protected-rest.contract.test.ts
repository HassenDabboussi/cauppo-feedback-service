import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, test } from 'bun:test'

const currentDirectory = dirname(fileURLToPath(import.meta.url))
const feedbackServiceRoot = resolve(currentDirectory, '../..')

const envConfigPath = resolve(feedbackServiceRoot, 'src/config/env.ts')
const authMiddlewarePath = resolve(
  feedbackServiceRoot,
  'src/http/middleware/auth.ts',
)
const architecturePath = resolve(feedbackServiceRoot, 'ARCHITECTURE.md')

const envConfigSource = readFileSync(envConfigPath, 'utf8')
const authMiddlewareSource = readFileSync(authMiddlewarePath, 'utf8')
const architectureSource = readFileSync(architecturePath, 'utf8')

describe('Gate B active-role-only contract - feedback-service protected REST', () => {
  test('red: runtime gate configuration no longer models legacy-only or dual protected-rest modes', () => {
    expect(envConfigSource).toContain("'active-role-only'")
    expect(envConfigSource).not.toContain(
      "const activeRoleGateModes = ['legacy-only', 'dual'] as const",
    )
    expect(envConfigSource).not.toContain(".default('dual')")
  })

  test('red: protected REST auth middleware no longer falls back to legacy bearer claims on migrated routes', () => {
    expect(authMiddlewareSource).not.toContain('isLegacyOnlyGateMode')
    expect(authMiddlewareSource).not.toContain('claims.legacyClaims')
    expect(authMiddlewareSource).not.toContain(
      "context.set('auth', claims.legacyClaims)",
    )
    expect(architectureSource).not.toContain('runs in explicit `dual` mode')
    expect(architectureSource).not.toContain(
      'still permits legacy bearer fallback',
    )
  })
})
