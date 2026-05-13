import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const approvedHostTestEnvFile = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../envs/.env.test',
)

const envMappings = {
  CAUPPO_ENV: 'CAUPPO_ENV',
  NODE_ENV: 'NODE_ENV',
  CAUPPO_ENV_PROVENANCE: 'CAUPPO_ENV_PROVENANCE',
  CAUPPO_TEST_ENV_APPROVED: 'CAUPPO_TEST_ENV_APPROVED',
  CAUPPO_TRACE_HEADER: 'CAUPPO_TRACE_HEADER',
  PORT: 'FEEDBACK_SERVICE_PORT',
  DATABASE_URL: 'FEEDBACK_SERVICE_DATABASE_URL',
  REDIS_URL: 'FEEDBACK_SERVICE_REDIS_URL',
  RABBITMQ_URL: 'FEEDBACK_SERVICE_RABBITMQ_URL',
  ZITADEL_ISSUER: 'FEEDBACK_SERVICE_ZITADEL_ISSUER',
  ZITADEL_ISSUER_URL: 'FEEDBACK_SERVICE_ZITADEL_ISSUER_URL',
  ZITADEL_AUDIENCE: 'FEEDBACK_SERVICE_ZITADEL_AUDIENCE',
  JWT_AUDIENCE: 'FEEDBACK_SERVICE_JWT_AUDIENCE',
  ZITADEL_CLIENT_ID: 'FEEDBACK_SERVICE_ZITADEL_CLIENT_ID',
} as const

const hostRunHostOverrides = new Map([
  ['postgres', '127.0.0.1'],
  ['redis', '127.0.0.1'],
  ['rabbitmq', '127.0.0.1'],
  ['zitadel', '127.0.0.1'],
])

function parseDotEnv(envFilePath: string) {
  if (!fs.existsSync(envFilePath)) {
    throw new Error(
      `Isolated-test feedback-service env file not found: ${envFilePath}`,
    )
  }

  const entries: Record<string, string> = {}

  for (const rawLine of fs.readFileSync(envFilePath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim()

    if (line.length === 0 || line.startsWith('#')) {
      continue
    }

    const separatorIndex = line.indexOf('=')

    if (separatorIndex <= 0) {
      continue
    }

    const key = line.slice(0, separatorIndex).trim()
    let value = line.slice(separatorIndex + 1).trim()

    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1)
    }

    entries[key] = value
  }

  return entries
}

function expectValue(
  entries: Record<string, string>,
  key: string,
  expected: string,
) {
  if (entries[key] !== expected) {
    throw new Error(
      `Isolated-test feedback-service env must declare ${key}=${expected}, received ${entries[key] ?? '<missing>'}`,
    )
  }
}

function applyEnvValue(runtimeKey: string, value: string) {
  const normalizedValue = normalizeHostRunValue(runtimeKey, value)
  const currentValue = process.env[runtimeKey]

  if (currentValue !== undefined && currentValue !== normalizedValue) {
    throw new Error(
      `Refusing to override ${runtimeKey}=${currentValue} with isolated-test feedback-service value ${normalizedValue}`,
    )
  }

  process.env[runtimeKey] = normalizedValue
}

function normalizeHostRunValue(runtimeKey: string, value: string) {
  if (
    runtimeKey !== 'DATABASE_URL' &&
    runtimeKey !== 'REDIS_URL' &&
    runtimeKey !== 'RABBITMQ_URL'
  ) {
    return value
  }

  try {
    const url = new URL(value)
    const mappedHost = hostRunHostOverrides.get(url.hostname)

    if (!mappedHost) {
      return value
    }

    url.hostname = mappedHost

    return url.toString()
  } catch {
    return value
  }
}

const entries = parseDotEnv(approvedHostTestEnvFile)

expectValue(entries, 'CAUPPO_ENV', 'test')
expectValue(entries, 'NODE_ENV', 'test')
expectValue(entries, 'CAUPPO_ENV_PROVENANCE', 'isolated-test')
expectValue(entries, 'CAUPPO_TEST_ENV_APPROVED', 'true')

const databaseUrl = entries.FEEDBACK_SERVICE_DATABASE_URL

if (!databaseUrl || !/_test($|\?)/.test(databaseUrl)) {
  throw new Error(
    `Isolated-test feedback-service env must route FEEDBACK_SERVICE_DATABASE_URL to a _test database, received ${databaseUrl ?? '<missing>'}`,
  )
}

for (const [runtimeKey, sourceKey] of Object.entries(envMappings)) {
  const sourceValue = entries[sourceKey]

  if (!sourceValue) {
    throw new Error(
      `Isolated-test feedback-service env is missing ${sourceKey}`,
    )
  }

  applyEnvValue(runtimeKey, sourceValue)
}
