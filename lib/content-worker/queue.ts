import { sql } from "drizzle-orm"
import { executeQuery, getDb, toPgRows } from "@/lib/db/drizzle-client"

/**
 * Fork (CTA): a Postgres queue standing in for SQS on the cluster.
 *
 * Upstream's content Lambdas talk to SQS. In the content-worker Deployment
 * (infra/cluster/content-worker) the SQS client is swapped for one that calls
 * these functions, and queue URLs use the `cta-pg://<queue>` form. Semantics
 * follow SQS where the Lambdas depend on them: delayed delivery, a visibility
 * lease while a message is being worked, a receive count, and a dead-letter
 * queue after too many receives. Table: content_worker_messages (migration 908).
 */

export const CLUSTER_QUEUE_URL_PREFIX = "cta-pg://"

export const CLUSTER_QUEUES = {
  contentProcessing: "content-processing",
  contentProcessingDlq: "content-processing-dlq",
  embedding: "embedding",
  embeddingDlq: "embedding-dlq",
} as const

export function clusterQueueUrl(queue: string): string {
  return `${CLUSTER_QUEUE_URL_PREFIX}${queue}`
}

export function isClusterQueueUrl(url: string | undefined | null): boolean {
  return typeof url === "string" && url.startsWith(CLUSTER_QUEUE_URL_PREFIX)
}

/** The queue name in a `cta-pg://<queue>` URL. */
export function clusterQueueName(url: string): string {
  if (!isClusterQueueUrl(url)) {
    throw new Error(`Not a cluster queue URL: ${url}`)
  }
  const name = url.slice(CLUSTER_QUEUE_URL_PREFIX.length)
  if (!/^[a-z][a-z0-9-]{0,62}$/.test(name)) {
    throw new Error(`Invalid cluster queue name: ${name}`)
  }
  return name
}

export interface ClusterQueueMessage {
  id: string
  body: string
  receiveCount: number
  sentAt: Date
}

interface ClusterQueueRow {
  id: string | number
  body: string
  receive_count: number
  created_at: Date | string
}

function clampSeconds(value: number | undefined, max: number): number {
  if (value === undefined || !Number.isFinite(value)) return 0
  return Math.min(Math.max(0, Math.floor(value)), max)
}

/** Add a message; it becomes receivable after `delaySeconds` (SQS caps it at 900). */
export async function enqueueClusterMessage(
  queue: string,
  body: string,
  delaySeconds?: number,
): Promise<string> {
  const delay = clampSeconds(delaySeconds, 900)
  const result = await executeQuery(
    (db) =>
      db.execute(sql`
        INSERT INTO content_worker_messages (queue, body, visible_at)
        VALUES (${queue}, ${body}, NOW() + make_interval(secs => ${delay}))
        RETURNING id
      `),
    "contentWorkerQueue.enqueue",
  )
  const [row] = toPgRows<{ id: string | number }>(result)
  if (!row) throw new Error("Cluster queue insert returned no row")
  return String(row.id)
}

/**
 * Claim up to `maxMessages` receivable messages. Each claimed message is hidden
 * for `visibilitySeconds` and its receive count goes up by one, as in SQS: if
 * the claimer dies, the message comes back when the lease ends.
 */
export async function receiveClusterMessages(
  queue: string,
  maxMessages: number,
  visibilitySeconds: number,
): Promise<ClusterQueueMessage[]> {
  const limit = Math.min(Math.max(1, Math.floor(maxMessages)), 10)
  const lease = clampSeconds(visibilitySeconds, 12 * 60 * 60)
  // The worker polls every few seconds; getDb() skips executeQuery's per-call
  // info logging, which would otherwise log every empty poll. Errors still
  // reach the caller, which logs them.
  const result = await getDb().execute(sql`
        UPDATE content_worker_messages message
        SET receive_count = message.receive_count + 1,
            visible_at = NOW() + make_interval(secs => ${lease})
        WHERE message.id IN (
          SELECT candidate.id
          FROM content_worker_messages candidate
          WHERE candidate.queue = ${queue}
            AND candidate.visible_at <= NOW()
          ORDER BY candidate.visible_at, candidate.id
          LIMIT ${limit}
          FOR UPDATE SKIP LOCKED
        )
        RETURNING message.id, message.body, message.receive_count, message.created_at
      `)
  return toPgRows<ClusterQueueRow>(result)
    .map((row) => ({
      id: String(row.id),
      body: row.body,
      receiveCount: Number(row.receive_count),
      sentAt: new Date(row.created_at),
    }))
    .sort((left, right) => Number(left.id) - Number(right.id))
}

/** Acknowledge messages (SQS DeleteMessage). Returns the ids that existed. */
export async function deleteClusterMessages(
  queue: string,
  ids: string[],
): Promise<string[]> {
  const numericIds = ids.filter((id) => /^\d+$/.test(id))
  if (numericIds.length === 0) return []
  const result = await executeQuery(
    (db) =>
      db.execute(sql`
        DELETE FROM content_worker_messages
        WHERE queue = ${queue}
          AND id IN (${sql.join(
            numericIds.map((id) => sql`${id}::bigint`),
            sql`, `,
          )})
        RETURNING id
      `),
    "contentWorkerQueue.delete",
  )
  return toPgRows<{ id: string | number }>(result).map((row) => String(row.id))
}

/**
 * A claimed message failed. Below `maxReceiveCount` it comes back after
 * `retryDelaySeconds`; at the limit it moves to `deadLetterQueue` (receive
 * count reset, as a redrive into a fresh queue would) or, with no dead-letter
 * queue, is dropped. Returns where the message went.
 */
export async function releaseFailedClusterMessage(
  message: Pick<ClusterQueueMessage, "id" | "receiveCount">,
  options: {
    maxReceiveCount: number
    retryDelaySeconds: number
    deadLetterQueue?: string
  },
): Promise<"retry" | "dead-letter" | "dropped"> {
  if (message.receiveCount < options.maxReceiveCount) {
    const delay = clampSeconds(options.retryDelaySeconds, 12 * 60 * 60)
    await executeQuery(
      (db) =>
        db.execute(sql`
          UPDATE content_worker_messages
          SET visible_at = NOW() + make_interval(secs => ${delay})
          WHERE id = ${message.id}::bigint
        `),
      "contentWorkerQueue.retry",
    )
    return "retry"
  }
  if (options.deadLetterQueue) {
    await executeQuery(
      (db) =>
        db.execute(sql`
          UPDATE content_worker_messages
          SET queue = ${options.deadLetterQueue},
              receive_count = 0,
              visible_at = NOW()
          WHERE id = ${message.id}::bigint
        `),
      "contentWorkerQueue.deadLetter",
    )
    return "dead-letter"
  }
  await executeQuery(
    (db) =>
      db.execute(sql`
        DELETE FROM content_worker_messages WHERE id = ${message.id}::bigint
      `),
    "contentWorkerQueue.drop",
  )
  return "dropped"
}
