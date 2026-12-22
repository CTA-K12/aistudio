/**
 * Fork (CTA): runs upstream's repository content Lambdas on the cluster.
 *
 * Upstream (AWS): SQS -> unified-content-processor (extract, chunk, index),
 * SQS -> embedding-generator, and an EventBridge rule that runs the processor's
 * maintenance (outbox re-send, cleanups, retention) every minute.
 *
 * Here: one long-running process calls the same handlers, unchanged. The AWS
 * clients they use are swapped at build time for the stand-ins in ./shims
 * (scripts/build-content-worker.mjs), and SQS is the Postgres queue in
 * lib/content-worker/queue.ts. Queue limits mirror upstream's CDK settings
 * (infra/lib/processing-stack.ts, constructs/processing/unified-content-processing.ts).
 */
import "./environment"
import { randomUUID } from "node:crypto"
import type { Context, SQSEvent, SQSRecord } from "aws-lambda"
import { handler as contentHandler } from "../../lambdas/unified-content-processor/index"
import { handler as embeddingHandler } from "../../lambdas/embedding-generator/index"
import {
  CLUSTER_QUEUES,
  deleteClusterMessages,
  receiveClusterMessages,
  releaseFailedClusterMessage,
  type ClusterQueueMessage,
} from "../../../lib/content-worker/queue"
import { executeQuery } from "../../../lib/db/drizzle-client"
import { sql } from "drizzle-orm"
import { closeEmbeddingDbForShutdown } from "./shims/embedding-db-client"
import { createLogger } from "../../../lib/logger"

const log = createLogger({ module: "content-worker" })

interface QueueSettings {
  queue: string
  deadLetterQueue: string
  /** How long a claimed message stays hidden (the Lambda timeout, plus margin). */
  visibilitySeconds: number
  maxReceiveCount: number
  retryDelaySeconds: number
  handle: (event: SQSEvent, context: Context) => Promise<string[]>
}

const PROCESSING: QueueSettings = {
  queue: CLUSTER_QUEUES.contentProcessing,
  deadLetterQueue: CLUSTER_QUEUES.contentProcessingDlq,
  visibilitySeconds: 30 * 60,
  maxReceiveCount: 5,
  retryDelaySeconds: 60,
  async handle(event, context) {
    const response = await contentHandler(event, context)
    return (response?.batchItemFailures ?? []).map(
      (failure) => failure.itemIdentifier,
    )
  },
}

const EMBEDDING: QueueSettings = {
  queue: CLUSTER_QUEUES.embedding,
  deadLetterQueue: CLUSTER_QUEUES.embeddingDlq,
  visibilitySeconds: 15 * 60,
  maxReceiveCount: 3,
  retryDelaySeconds: 30,
  async handle(event) {
    await embeddingHandler(event)
    return []
  },
}

function positiveInteger(raw: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(raw ?? "", 10)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback
}

const POLL_INTERVAL_MS = positiveInteger(process.env.CONTENT_WORKER_POLL_MS, 2000)
const MAINTENANCE_INTERVAL_MS = positiveInteger(
  process.env.CONTENT_WORKER_MAINTENANCE_MS,
  60_000,
)

let stopping = false
const wakers = new Set<() => void>()

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms)
    function done() {
      clearTimeout(timer)
      wakers.delete(done)
      resolve()
    }
    wakers.add(done)
  })
}

export function lambdaContext(functionName: string, timeoutMs: number): Context {
  const deadline = Date.now() + timeoutMs
  return {
    callbackWaitsForEmptyEventLoop: false,
    functionName,
    functionVersion: "$LATEST",
    invokedFunctionArn: `cluster:${functionName}`,
    memoryLimitInMB: "0",
    awsRequestId: randomUUID(),
    logGroupName: functionName,
    logStreamName: functionName,
    getRemainingTimeInMillis: () => Math.max(0, deadline - Date.now()),
    done: () => undefined,
    fail: () => undefined,
    succeed: () => undefined,
  }
}

export function toSqsRecord(queue: string, message: ClusterQueueMessage): SQSRecord {
  return {
    messageId: message.id,
    receiptHandle: message.id,
    body: message.body,
    attributes: {
      ApproximateReceiveCount: String(message.receiveCount),
      SentTimestamp: String(message.sentAt.getTime()),
      SenderId: "content-worker",
      ApproximateFirstReceiveTimestamp: String(Date.now()),
    },
    messageAttributes: {},
    md5OfBody: "",
    eventSource: "cta:postgres-queue",
    eventSourceARN: `cta-pg://${queue}`,
    awsRegion: process.env.AWS_REGION ?? "",
  }
}

/** Handle one claimed message; acknowledge it or hand it back for retry. */
export async function handleMessage(
  settings: QueueSettings,
  message: ClusterQueueMessage,
): Promise<void> {
  let failed: boolean
  try {
    const failures = await settings.handle(
      { Records: [toSqsRecord(settings.queue, message)] },
      lambdaContext(`content-worker-${settings.queue}`, settings.visibilitySeconds * 1000),
    )
    failed = failures.includes(message.id)
  } catch (error) {
    log.error("Content worker handler threw", {
      queue: settings.queue,
      messageId: message.id,
      receiveCount: message.receiveCount,
      error: error instanceof Error ? error.message : String(error),
    })
    failed = true
  }
  if (!failed) {
    await deleteClusterMessages(settings.queue, [message.id])
    return
  }
  const outcome = await releaseFailedClusterMessage(message, {
    maxReceiveCount: settings.maxReceiveCount,
    retryDelaySeconds: settings.retryDelaySeconds,
    deadLetterQueue: settings.deadLetterQueue,
  })
  log.warn("Content worker message failed", {
    queue: settings.queue,
    messageId: message.id,
    receiveCount: message.receiveCount,
    outcome,
  })
}

async function consume(settings: QueueSettings): Promise<void> {
  while (!stopping) {
    let messages: ClusterQueueMessage[] = []
    try {
      messages = await receiveClusterMessages(
        settings.queue,
        1,
        settings.visibilitySeconds,
      )
    } catch (error) {
      log.error("Content worker could not read its queue", {
        queue: settings.queue,
        error: error instanceof Error ? error.message : String(error),
      })
    }
    if (messages.length === 0) {
      await sleep(POLL_INTERVAL_MS)
      continue
    }
    for (const message of messages) {
      try {
        await handleMessage(settings, message)
      } catch (error) {
        // The lease ends on its own and the message comes back.
        log.error("Content worker could not settle a message", {
          queue: settings.queue,
          messageId: message.id,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
  }
}

async function maintain(): Promise<void> {
  while (!stopping) {
    try {
      await contentHandler(
        {
          version: "0",
          id: randomUUID(),
          "detail-type": "Scheduled Event",
          source: "aws.events",
          account: "",
          time: new Date().toISOString(),
          region: process.env.AWS_REGION ?? "",
          resources: [],
          detail: {},
        },
        lambdaContext("content-worker-maintenance", 15 * 60 * 1000),
      )
    } catch (error) {
      log.error("Content worker maintenance failed", {
        error: error instanceof Error ? error.message : String(error),
      })
    }
    await sleep(MAINTENANCE_INTERVAL_MS)
  }
}

async function main(): Promise<void> {
  // Open the app's pool now, while DB_* still hold the pod's values.
  await executeQuery((db) => db.execute(sql`SELECT 1`), "contentWorker.startup")
  log.info("Content worker started", {
    pollIntervalMs: POLL_INTERVAL_MS,
    maintenanceIntervalMs: MAINTENANCE_INTERVAL_MS,
  })

  const loops = Promise.all([consume(PROCESSING), consume(EMBEDDING), maintain()])

  const shutdown = (signal: string) => {
    if (stopping) return
    stopping = true
    log.info("Content worker stopping; finishing current work", { signal })
    for (const wake of wakers) wake()
  }
  process.on("SIGTERM", () => shutdown("SIGTERM"))
  process.on("SIGINT", () => shutdown("SIGINT"))

  await loops
  await closeEmbeddingDbForShutdown()
  log.info("Content worker stopped")
  process.exit(0)
}

if (process.env.CONTENT_WORKER_NO_START !== "true") {
  main().catch((error: unknown) => {
    log.error("Content worker failed to start", {
      error: error instanceof Error ? error.message : String(error),
    })
    process.exit(1)
  })
}
