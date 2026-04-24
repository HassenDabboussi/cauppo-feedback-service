import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import './load-approved-test-env'

const isolatedTestEnvRelativePath = 'envs/.env.test'
const isolatedTestHostRunSuiteTestFiles = [
  'tests/integration/test-provenance-wrapper.red.test.ts',
  'tests/smoke.test.ts',
]
const currentFile = fileURLToPath(import.meta.url)
const testsDir = path.dirname(currentFile)
const feedbackServiceRoot = path.resolve(testsDir, '..')
const repoRoot = path.resolve(feedbackServiceRoot, '..')
const bunExecutable = process.platform === 'win32' ? 'bun.exe' : 'bun'

function normalizePath(value: string) {
  return value.replaceAll('\\', '/').replace(/\/+/g, '/').replace(/\/$/, '')
}

function assertApprovedHostEnvPath(envPathArgument: string | undefined) {
  if (!envPathArgument) {
    throw new Error(
      `Isolated-test host-run verification requires the repo-root env argument ${isolatedTestEnvRelativePath}.`,
    )
  }

  const normalizedArgument = normalizePath(envPathArgument)
  const normalizedApprovedRelativePath = normalizePath(
    isolatedTestEnvRelativePath,
  )
  const normalizedApprovedAbsolutePath = normalizePath(
    path.resolve(repoRoot, isolatedTestEnvRelativePath),
  )
  const normalizedResolvedArgument = normalizePath(
    path.resolve(repoRoot, envPathArgument),
  )

  if (
    normalizedArgument !== normalizedApprovedRelativePath &&
    normalizedArgument !== normalizedApprovedAbsolutePath &&
    normalizedResolvedArgument !== normalizedApprovedAbsolutePath
  ) {
    throw new Error(
      `Isolated-test host-run verification must consume ${isolatedTestEnvRelativePath}; received ${envPathArgument}.`,
    )
  }
}

const [, , envPathArgument, ...testArgs] = process.argv

assertApprovedHostEnvPath(envPathArgument)

const effectiveTestArgs =
  testArgs.length > 0 ? testArgs : isolatedTestHostRunSuiteTestFiles

const result = spawnSync(bunExecutable, ['test', ...effectiveTestArgs], {
  cwd: feedbackServiceRoot,
  env: {
    ...process.env,
    CAUPPO_TEST_EXECUTION_MODE: 'host-run',
  },
  stdio: 'inherit',
})

if (result.status !== 0) {
  process.exit(result.status ?? 1)
}
