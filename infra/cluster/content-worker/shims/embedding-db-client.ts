/**
 * Fork (CTA): replaces infra/lambdas/embedding-generator/db-client.ts inside
 * the content-worker bundle. Upstream's version reads credentials from Secrets
 * Manager and forces `ssl: 'require'`; on the cluster the connection comes
 * from DATABASE_URL and DB_SSL, as for the app. The connection is kept for the
 * life of the worker, so closeDb (called after every Lambda invocation) is a
 * no-op until shutdown.
 */
import postgres from "postgres"
import { drizzle } from "drizzle-orm/postgres-js"
import * as schema from "../../../lambdas/embedding-generator/schema"
import { databaseSslMode } from "../../../../lib/db/ssl-mode"

export type DrizzleClient = ReturnType<typeof drizzle<typeof schema>>

let client: postgres.Sql | null = null
let db: DrizzleClient | null = null

export async function getDb(): Promise<DrizzleClient> {
  if (!db) {
    const url = process.env.DATABASE_URL
    if (!url) throw new Error("DATABASE_URL is required by the content worker")
    client = postgres(url, {
      ssl: databaseSslMode(),
      max: 2,
      idle_timeout: 60,
      connect_timeout: 10,
      connection: { application_name: "aistudio-content-worker-embeddings" },
    })
    db = drizzle(client, { schema })
  }
  return db
}

/** Called by the Lambda handler after each record; the pool stays open. */
export async function closeDb(): Promise<void> {}

/** Called by the worker on shutdown. */
export async function closeEmbeddingDbForShutdown(): Promise<void> {
  if (client) {
    await client.end({ timeout: 5 })
    client = null
    db = null
  }
}
