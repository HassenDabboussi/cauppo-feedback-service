import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, test } from 'bun:test'

const currentFile = fileURLToPath(import.meta.url)
const currentDir = dirname(currentFile)
const feedbackServiceRoot = resolve(currentDir, '..', '..')
const packageJsonPath = resolve(feedbackServiceRoot, 'package.json')
const tsconfigPath = resolve(feedbackServiceRoot, 'tsconfig.json')

type PackageJsonShape = {
  scripts?: Record<string, string>
}

type TsConfigShape = {
  compilerOptions?: Record<string, unknown>
}

function readPackageJson() {
  return JSON.parse(readFileSync(packageJsonPath, 'utf8')) as PackageJsonShape
}

function readTsconfig() {
  return JSON.parse(readFileSync(tsconfigPath, 'utf8')) as TsConfigShape
}

function formatScripts(scripts: Record<string, string>) {
  return Object.entries(scripts)
    .map(([name, command]) => `${name}: ${command}`)
    .join('\n')
}

function collectDeclaredSuiteCommands(
  scripts: Record<string, string>,
  entryName: string,
  seen = new Set<string>(),
): string[] {
  if (seen.has(entryName)) {
    return []
  }

  seen.add(entryName)

  const command = scripts[entryName]

  if (!command) {
    return []
  }

  const referencedScriptNames = [...command.matchAll(/bun run ([\w:-]+)/g)]
    .map((match) => match[1])
    .filter((name): name is string => Boolean(name))

  return [
    command,
    ...referencedScriptNames.flatMap((name) =>
      collectDeclaredSuiteCommands(scripts, name, seen),
    ),
  ]
}

describe('feedback-service provenance wrapper red phase', () => {
  test('keeps failing until host-run verification pins repo-root test provenance and includes type-check-equivalent proof in the declared suite', () => {
    const packageJson = readPackageJson()
    const tsconfig = readTsconfig()
    const scripts = packageJson.scripts ?? {}
    const rawRuntimeSuite = scripts.test ?? ''
    const declaredSuiteCommands = collectDeclaredSuiteCommands(scripts, 'test')
    const typeCheckScript = scripts['type-check'] ?? ''
    const hostVerificationEntries = Object.entries(scripts).filter(
      ([name, command]) =>
        /(verify|check|test)/i.test(name) ||
        /envs\/.env\.test|CAUPPO_TEST_ENV_APPROVED|CAUPPO_ENV_PROVENANCE|tsc --noEmit|bun test/.test(
          command,
        ),
    )
    const provenanceAwareEntries = hostVerificationEntries.filter(
      ([, command]) =>
        /envs\/.env\.test|CAUPPO_TEST_ENV_APPROVED|CAUPPO_ENV_PROVENANCE/.test(
          command,
        ),
    )
    const declaredSuiteIncludesTypeCheck = declaredSuiteCommands.some(
      (command) => /bun run type-check|bunx tsc --noEmit/.test(command),
    )
    const declaredSuitePinsApprovedProvenance = declaredSuiteCommands.some(
      (command) =>
        /envs\/.env\.test|CAUPPO_TEST_ENV_APPROVED|CAUPPO_ENV_PROVENANCE/.test(
          command,
        ),
    )
    const tsconfigSupportsStrictTypeCheck =
      tsconfig.compilerOptions?.strict === true &&
      tsconfig.compilerOptions?.noImplicitReturns === true &&
      tsconfig.compilerOptions?.noUncheckedIndexedAccess === true &&
      tsconfig.compilerOptions?.exactOptionalPropertyTypes === true

    const failures: string[] = []

    if (rawRuntimeSuite === 'bun test') {
      failures.push(
        'package.json still exposes a raw runtime-only `test` script (`bun test`), so host-run verification can appear green without any repo-root provenance guard.',
      )
    }

    if (provenanceAwareEntries.length === 0) {
      failures.push(
        'No declared host-run verification script pins repo-root `envs/.env.test` or an equivalent provenance guard (`CAUPPO_TEST_ENV_APPROVED` / `CAUPPO_ENV_PROVENANCE`).',
      )
    }

    if (!declaredSuitePinsApprovedProvenance) {
      failures.push(
        'The declared `test` suite chain does not consume repo-root `envs/.env.test` or an equivalent provenance guard, so package-level host verification still permits unapproved provenance.',
      )
    }

    if (!declaredSuiteIncludesTypeCheck) {
      failures.push(
        'The declared `test` suite chain does not include `bunx tsc --noEmit` or `bun run type-check`, so runtime tests alone still satisfy the package-level suite contract.',
      )
    }

    if (!typeCheckScript) {
      failures.push(
        'package.json does not declare a reusable `type-check` script.',
      )
    }

    if (!tsconfigSupportsStrictTypeCheck) {
      failures.push(
        'tsconfig.json is missing one or more zero-error guard flags (`strict`, `noImplicitReturns`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`).',
      )
    }

    if (failures.length > 0) {
      throw new Error(
        [
          'Expected feedback-service host-run verification to stay behind a provenance-enforced package wrapper that consumes repo-root test inputs and includes type-check-equivalent proof in the declared automated suite, but the current package surface still leaves the regression open.',
          ...failures,
          'Current package scripts:',
          formatScripts(scripts),
        ].join('\n'),
      )
    }
  })
})
