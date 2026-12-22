/** @jest-environment node */
/* eslint-disable no-var -- jest.mock factories are hoisted above let/const (SWC), so mocks they assign must be var */

// The worker imports upstream's Lambda handlers; replace them so the test
// exercises only the worker's queue handling.
var mockContentHandler: jest.Mock
var mockEmbeddingHandler: jest.Mock
jest.mock("../../../infra/lambdas/unified-content-processor/index", () => {
  mockContentHandler = jest.fn()
  return { handler: mockContentHandler }
})
jest.mock("../../../infra/lambdas/embedding-generator/index", () => {
  mockEmbeddingHandler = jest.fn()
  return { handler: mockEmbeddingHandler }
})

var mockQueue: {
  deleteClusterMessages: jest.Mock
  releaseFailedClusterMessage: jest.Mock
}
jest.mock("@/lib/content-worker/queue", () => {
  const actual = jest.requireActual("@/lib/content-worker/queue")
  mockQueue = {
    deleteClusterMessages: jest.fn(async () => []),
    releaseFailedClusterMessage: jest.fn(async () => "retry"),
  }
  return { ...actual, ...mockQueue }
})

jest.mock("../../../infra/cluster/content-worker/shims/embedding-db-client", () => ({
  closeEmbeddingDbForShutdown: jest.fn(),
}))

const savedEnv = process.env

// Typed locally: importing worker.ts's types would pull upstream's Lambdas into
// the root typecheck, which lacks infra's Textract and Bedrock packages in CI.
interface WorkerModule {
  handleMessage(
    settings: {
      queue: string
      deadLetterQueue: string
      visibilitySeconds: number
      maxReceiveCount: number
      retryDelaySeconds: number
      handle: (event: unknown, context: unknown) => Promise<string[]>
    },
    message: { id: string; body: string; receiveCount: number; sentAt: Date },
  ): Promise<void>
  lambdaContext(
    functionName: string,
    timeoutMs: number,
  ): { getRemainingTimeInMillis(): number; awsRequestId: string }
}
let worker: WorkerModule

beforeAll(() => {
  process.env = { ...savedEnv, CONTENT_WORKER_NO_START: "true", DB_SSL: "false" }
  // The env must be set before the worker module loads, so require, not import.
  worker = require("../../../infra/cluster/content-worker/worker")
})

afterAll(() => {
  process.env = savedEnv
})

const message = {
  id: "41",
  body: '{"jobId":"j","itemVersionId":"v"}',
  receiveCount: 1,
  sentAt: new Date(),
}

const processing = {
  queue: "content-processing",
  deadLetterQueue: "content-processing-dlq",
  visibilitySeconds: 60,
  maxReceiveCount: 5,
  retryDelaySeconds: 60,
}

describe("content worker environment", () => {
  it("sets the Lambda variables and keeps DB_SSL as the pod started", () => {
    expect(process.env.CONTENT_PROCESSING_QUEUE_URL).toBe(
      "cta-pg://content-processing",
    )
    expect(process.env.EMBEDDING_DLQ_URL).toBe("cta-pg://embedding-dlq")
    // The content processor writes DB_SSL="true" on its first run.
    process.env.DB_SSL = "true"
    expect(process.env.DB_SSL).toBe("false")
    process.env.SOMETHING_ELSE = "x"
    expect(process.env.SOMETHING_ELSE).toBe("x")
  })
})

describe("content worker message handling", () => {
  beforeEach(() => jest.clearAllMocks())

  it("acknowledges a message the handler processed", async () => {
    const handle = jest.fn(async () => [])
    await worker.handleMessage({ ...processing, handle }, message)
    expect(handle).toHaveBeenCalledWith(
      {
        Records: [
          expect.objectContaining({
            messageId: "41",
            body: message.body,
            attributes: expect.objectContaining({ ApproximateReceiveCount: "1" }),
          }),
        ],
      },
      expect.objectContaining({ functionName: "content-worker-content-processing" }),
    )
    expect(mockQueue.deleteClusterMessages).toHaveBeenCalledWith(
      "content-processing",
      ["41"],
    )
    expect(mockQueue.releaseFailedClusterMessage).not.toHaveBeenCalled()
  })

  it("hands back a message the handler reported as failed", async () => {
    const handle = jest.fn(async () => ["41"])
    await worker.handleMessage({ ...processing, handle }, message)
    expect(mockQueue.deleteClusterMessages).not.toHaveBeenCalled()
    expect(mockQueue.releaseFailedClusterMessage).toHaveBeenCalledWith(message, {
      maxReceiveCount: 5,
      retryDelaySeconds: 60,
      deadLetterQueue: "content-processing-dlq",
    })
  })

  it("hands back a message when the handler throws", async () => {
    const handle = jest.fn(async () => {
      throw new Error("boom")
    })
    await worker.handleMessage({ ...processing, handle }, message)
    expect(mockQueue.releaseFailedClusterMessage).toHaveBeenCalled()
    expect(mockQueue.deleteClusterMessages).not.toHaveBeenCalled()
  })

  it("gives the handler a Lambda-style deadline", () => {
    const context = worker.lambdaContext("x", 10_000)
    expect(context.getRemainingTimeInMillis()).toBeGreaterThan(9_000)
    expect(context.awsRequestId).toMatch(/^[0-9a-f-]{36}$/)
  })
})
