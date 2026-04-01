import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

import { loadConfig } from '../config/env'

export type DrizzleDb = ReturnType<typeof drizzle>

let queryClient: ReturnType<typeof postgres> | undefined
let db: ReturnType<typeof drizzle> | undefined

const getQueryClient = () => {
  if (queryClient) {
    return queryClient
  }

  const config = loadConfig()

  queryClient = postgres(config.DATABASE_URL, {
    connect_timeout: 2,
    idle_timeout: 5,
    max: 1,
  })

  return queryClient
}

export const getDb = () => {
  if (db) {
    return db
  }

  db = drizzle(getQueryClient())

  return db
}

export const checkDatabaseConnection = async () => {
  const client = getQueryClient()

  await client`select 1`
}
