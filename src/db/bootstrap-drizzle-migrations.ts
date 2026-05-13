import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'

import postgres from 'postgres'

type MigrationJournal = {
  entries: Array<{
    when: number
    tag: string
  }>
}

type CountRow = {
  count: number
}

type ColumnRow = {
  udt_name: string
}

const databaseUrl = process.env.DATABASE_URL

if (!databaseUrl) {
  throw new Error('DATABASE_URL is required for feedback migration bootstrap')
}

const journalUrl = new URL(
  '../../drizzle/migrations/meta/_journal.json',
  import.meta.url,
)

const hashMigration = async (tag: string) => {
  const migrationUrl = new URL(
    `../../drizzle/migrations/${tag}.sql`,
    import.meta.url,
  )
  const contents = await readFile(migrationUrl, 'utf8')

  return createHash('sha256').update(contents).digest('hex')
}

const readJournal = async () => {
  const contents = await readFile(journalUrl, 'utf8')

  return JSON.parse(contents) as MigrationJournal
}

const getColumnType = async (
  sql: postgres.Sql,
  tableName: string,
  columnName: string,
) => {
  const rows = await sql<ColumnRow[]>`
    select udt_name
    from information_schema.columns
    where table_schema = 'public'
      and table_name = ${tableName}
      and column_name = ${columnName}
  `

  return rows[0]?.udt_name ?? null
}

const hasTable = async (sql: postgres.Sql, tableName: string) => {
  const rows = await sql<CountRow[]>`
    select count(*)::int as count
    from information_schema.tables
    where table_schema = 'public'
      and table_name = ${tableName}
  `

  return rows[0]?.count === 1
}

const repairLegacySchema = async (sql: postgres.Sql) => {
  if (await hasTable(sql, 'customer_feedback')) {
    await sql.unsafe(
      'alter table public.customer_feedback alter column content drop not null',
    )

    if (
      (await getColumnType(sql, 'customer_feedback', 'customer_id')) === 'uuid'
    ) {
      await sql.unsafe(
        'alter table public.customer_feedback alter column customer_id type text using customer_id::text',
      )
    }
  }

  if (await hasTable(sql, 'order_feedback_projection')) {
    if (
      (await getColumnType(sql, 'order_feedback_projection', 'customer_id')) ===
      'uuid'
    ) {
      await sql.unsafe(
        'alter table public.order_feedback_projection alter column customer_id type text using customer_id::text',
      )
    }

    const projectionAlterStatements = [
      'alter table public.order_feedback_projection add column if not exists restaurant_name text',
      'alter table public.order_feedback_projection add column if not exists restaurant_logo_url text',
      'alter table public.order_feedback_projection add column if not exists service_mode text',
      'alter table public.order_feedback_projection add column if not exists table_number text',
      'alter table public.order_feedback_projection add column if not exists total_price double precision',
      'alter table public.order_feedback_projection add column if not exists item_count integer',
      'alter table public.order_feedback_projection add column if not exists accepted_by_id text',
      'alter table public.order_feedback_projection add column if not exists served_at timestamp with time zone',
    ]

    for (const statement of projectionAlterStatements) {
      await sql.unsafe(statement)
    }
  }
}

const ensureMigrationTable = async (sql: postgres.Sql) => {
  await sql.unsafe('create schema if not exists drizzle')
  await sql.unsafe(`
    create table if not exists drizzle.__drizzle_migrations (
      id serial primary key,
      hash text not null,
      created_at bigint
    )
  `)
}

const bootstrapExistingDatabase = async (sql: postgres.Sql) => {
  const hasFeedbackTablesAlready =
    (await hasTable(sql, 'customer_feedback')) ||
    (await hasTable(sql, 'order_feedback_projection'))

  await repairLegacySchema(sql)
  await ensureMigrationTable(sql)

  const migrationRows = await sql<CountRow[]>`
    select count(*)::int as count
    from drizzle.__drizzle_migrations
  `

  const appliedMigrationCount = migrationRows[0]?.count ?? 0

  if (!hasFeedbackTablesAlready || appliedMigrationCount > 0) {
    return
  }

  const journal = await readJournal()

  for (const entry of journal.entries) {
    const hash = await hashMigration(entry.tag)

    await sql`
      insert into drizzle.__drizzle_migrations (hash, created_at)
      values (${hash}, ${entry.when})
    `
  }

  console.log(
    `[feedback-service] bootstrapped ${journal.entries.length} existing feedback migrations`,
  )
}

const sql = postgres(databaseUrl, {
  max: 1,
})

try {
  await bootstrapExistingDatabase(sql)
} finally {
  await sql.end()
}
