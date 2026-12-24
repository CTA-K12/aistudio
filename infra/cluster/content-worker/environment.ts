/**
 * Fork (CTA): environment for upstream's content Lambdas running on the
 * cluster. worker.ts imports this module FIRST: the Lambda modules read their
 * required variables when they load, so the defaults must already be set.
 */
import {
  CLUSTER_QUEUES,
  clusterQueueUrl,
} from "../../../lib/content-worker/queue"

/** Secret id the Secrets Manager stand-in answers with DATABASE_URL's user. */
export const CLUSTER_DATABASE_SECRET_ID = "cta-cluster:database-url"

/**
 * The content processor copies database settings from its secret into DB_*
 * variables on its first run (DB_SSL="true", DB_MAX_CONNECTIONS="2", ...).
 * On the cluster those would downgrade DB_SSL=verify-full and break a local
 * DB_SSL=false, and any pool built afterwards would use them. These keys keep
 * the values the pod started with.
 */
const PINNED_KEYS = [
  "DB_HOST",
  "DB_PORT",
  "DB_NAME",
  "DB_USER",
  "DB_PASSWORD",
  "DB_SSL",
  "DB_MAX_CONNECTIONS",
] as const

function databaseHostFromUrl(): string {
  try {
    return new URL(process.env.DATABASE_URL ?? "").hostname || "localhost"
  } catch {
    return "localhost"
  }
}

export function clusterWorkerDefaults(): Record<string, string> {
  return {
    CONTENT_PROCESSING_QUEUE_URL: clusterQueueUrl(
      CLUSTER_QUEUES.contentProcessing,
    ),
    CONTENT_PROCESSING_DLQ_URL: clusterQueueUrl(
      CLUSTER_QUEUES.contentProcessingDlq,
    ),
    EMBEDDING_QUEUE_URL: clusterQueueUrl(CLUSTER_QUEUES.embedding),
    EMBEDDING_DLQ_URL: clusterQueueUrl(CLUSTER_QUEUES.embeddingDlq),
    // Bedrock Data Automation is not available; the stand-in client fails
    // before these are used, but the processor requires them to be set.
    BDA_DATA_AUTOMATION_PROJECT_ARN: "unavailable-on-cluster",
    BDA_DATA_AUTOMATION_PROFILE_ARN: "unavailable-on-cluster",
    DATABASE_SECRET_ARN: CLUSTER_DATABASE_SECRET_ID,
    DATABASE_HOST: databaseHostFromUrl(),
    ENVIRONMENT: "cluster",
    // Images are searchable by the text in them; none is sent to be described.
    CONTENT_IMAGE_CAPTIONS: "off",
  }
}

/**
 * Replace process.env with a copy whose PINNED_KEYS ignore writes. Plain
 * assignment keeps working for every other key.
 */
export function pinDatabaseEnvironment(): void {
  const pinned = new Map<string, string | undefined>(
    PINNED_KEYS.map((key) => [key, process.env[key]]),
  )
  const environment: NodeJS.ProcessEnv = { ...process.env }
  process.env = new Proxy(environment, {
    set(target, key, value: unknown) {
      if (typeof key === "string" && pinned.has(key)) return true
      Reflect.set(target, key, value === undefined ? undefined : String(value))
      return true
    },
    deleteProperty(target, key) {
      if (typeof key === "string" && pinned.has(key)) return true
      return Reflect.deleteProperty(target, key)
    },
  })
}

for (const [key, value] of Object.entries(clusterWorkerDefaults())) {
  if (!process.env[key]) process.env[key] = value
}
pinDatabaseEnvironment()
