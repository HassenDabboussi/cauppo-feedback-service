import { z } from 'zod'

const isUrl = (value: string) => {
  try {
    new URL(value)
    return true
  } catch {
    return false
  }
}

const urlString = z.string().min(1).refine(isUrl, {
  message: 'must be a valid URL',
})

const booleanString = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true')

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3002),
  NODE_ENV: z
    .enum(['development', 'test', 'staging', 'production'])
    .default('development'),
  CAUPPO_ENV: z
    .enum(['development', 'test', 'staging', 'production'])
    .default('development'),
  CAUPPO_TRACE_HEADER: z.string().min(1).default('x-trace-id'),
  DATABASE_URL: urlString,
  REDIS_URL: urlString,
  RABBITMQ_URL: urlString,
  ZITADEL_ISSUER: urlString,
  ZITADEL_ISSUER_URL: urlString,
  ZITADEL_AUDIENCE: z.string().min(1).default('feedback-service'),
  JWT_AUDIENCE: z.string().min(1).default('feedback-service'),
  ZITADEL_CLIENT_ID: z.string().min(1),
  ACTIVE_ROLE_PROOF_ONLY_ENABLED: booleanString,
})

type EnvConfig = z.infer<typeof envSchema>

const fallbackEnv: Record<keyof EnvConfig, string | number> = {
  PORT: 3002,
  NODE_ENV: 'development',
  CAUPPO_ENV: 'development',
  CAUPPO_TRACE_HEADER: 'x-trace-id',
  DATABASE_URL:
    'postgresql://placeholder:placeholder@localhost:5432/cauppo_feedback',
  REDIS_URL: 'redis://localhost:6379',
  RABBITMQ_URL: 'amqp://guest:guest@localhost:5672',
  ZITADEL_ISSUER: 'http://localhost:8080',
  ZITADEL_ISSUER_URL: 'http://localhost:8080',
  ZITADEL_AUDIENCE: 'feedback-service',
  JWT_AUDIENCE: 'feedback-service',
  ZITADEL_CLIENT_ID: 'placeholder-client-id',
  ACTIVE_ROLE_PROOF_ONLY_ENABLED: 'false',
}

const approvedTestProvenance = 'isolated-test' as const

const isApprovedTestDatabaseUrl = (value: unknown) =>
  typeof value === 'string' && /_test($|\?)/.test(value)

const isTestRuntime = (source: Record<string, unknown>) =>
  source.NODE_ENV === 'test' ||
  source.CAUPPO_ENV === 'test' ||
  source.CAUPPO_TEST_ENV_APPROVED === 'true'

const reportUnsafeTestEnvAndExit = (message: string) => {
  console.error('[feedback-service] unsafe test environment configuration')
  console.error(message)
  process.exit(1)
}

const assertApprovedTestEnv = (source: Record<string, unknown>) => {
  if (!isTestRuntime(source)) {
    return
  }

  if (source.NODE_ENV !== 'test') {
    reportUnsafeTestEnvAndExit(
      'NODE_ENV must be test for approved feedback-service test entrypoints.',
    )
  }

  if (source.CAUPPO_ENV !== 'test') {
    reportUnsafeTestEnvAndExit(
      'CAUPPO_ENV must be test for approved feedback-service test entrypoints.',
    )
  }

  if (source.CAUPPO_TEST_ENV_APPROVED !== 'true') {
    reportUnsafeTestEnvAndExit(
      'CAUPPO_TEST_ENV_APPROVED=true is required before feedback-service can boot in test mode.',
    )
  }

  if (source.CAUPPO_ENV_PROVENANCE !== approvedTestProvenance) {
    reportUnsafeTestEnvAndExit(
      'CAUPPO_ENV_PROVENANCE must be isolated-test for approved feedback-service test entrypoints.',
    )
  }

  if (!isApprovedTestDatabaseUrl(source.DATABASE_URL)) {
    reportUnsafeTestEnvAndExit(
      `DATABASE_URL must target a _test database for feedback-service test execution. Received ${String(source.DATABASE_URL ?? '<missing>')}.`,
    )
  }
}

const buildEnvSource = (strict: boolean) => {
  if (strict || isTestRuntime(process.env)) {
    return process.env
  }

  return {
    ...fallbackEnv,
    ...process.env,
  }
}

const formatEnvIssues = (error: z.ZodError<unknown>) => {
  const missing = new Set<string>()
  const invalid: string[] = []

  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? 'unknown')
    const isMissing =
      issue.code === 'invalid_type' && issue.received === 'undefined'

    if (isMissing) {
      missing.add(key)
      continue
    }

    invalid.push(`${key}: ${issue.message}`)
  }

  return {
    missing: [...missing],
    invalid,
  }
}

const reportEnvErrorAndExit = (error: z.ZodError<unknown>) => {
  const { missing, invalid } = formatEnvIssues(error)

  console.error('[feedback-service] invalid environment configuration')

  if (missing.length > 0) {
    console.error('Missing required environment variables:')
    for (const key of missing) {
      console.error(`- ${key}`)
    }
  }

  if (invalid.length > 0) {
    console.error('Invalid environment variables:')
    for (const message of invalid) {
      console.error(`- ${message}`)
    }
  }

  process.exit(1)
}

export const loadConfig = (options: { strict?: boolean } = {}): EnvConfig => {
  const strict = options.strict ?? false
  const source = buildEnvSource(strict)
  const failClosed = strict || isTestRuntime(source)

  try {
    assertApprovedTestEnv(source)

    return envSchema.parse(source)
  } catch (error) {
    if (failClosed && error instanceof z.ZodError) {
      reportEnvErrorAndExit(error)
    }

    if (failClosed && error instanceof Error) {
      reportUnsafeTestEnvAndExit(error.message)
    }

    if (error instanceof z.ZodError) {
      return envSchema.parse(fallbackEnv)
    }

    throw error
  }
}

export const config = loadConfig()
