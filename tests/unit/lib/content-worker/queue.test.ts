/** @jest-environment node */
/* eslint-disable no-var -- jest.mock factories are hoisted above let/const (SWC), so mocks they assign must be var */

// jest.setup.js mocks @/lib/db/drizzle-client globally; add getDb here.
var mockExecute: jest.Mock
jest.mock("@/lib/db/drizzle-client", () => {
  mockExecute = jest.fn()
  return {
    executeQuery: jest.fn((fn: (db: { execute: jest.Mock }) => unknown) =>
      fn({ execute: mockExecute }),
    ),
    getDb: jest.fn(() => ({ execute: mockExecute })),
    toPgRows: jest.fn((result: unknown) =>
      result == null ? [] : Array.from(result as ArrayLike<unknown>),
    ),
  }
})

import {
  CLUSTER_QUEUES,
  clusterQueueName,
  clusterQueueUrl,
  deleteClusterMessages,
  enqueueClusterMessage,
  isClusterQueueUrl,
  receiveClusterMessages,
  releaseFailedClusterMessage,
} from "@/lib/content-worker/queue"

describe("cluster queue URLs", () => {
  it("round-trips a queue name", () => {
    const url = clusterQueueUrl(CLUSTER_QUEUES.embedding)
    expect(url).toBe("cta-pg://embedding")
    expect(isClusterQueueUrl(url)).toBe(true)
    expect(clusterQueueName(url)).toBe("embedding")
  })

  it("does not treat SQS URLs as cluster queues", () => {
    expect(
      isClusterQueueUrl("https://sqs.us-west-2.amazonaws.com/1/queue"),
    ).toBe(false)
    expect(isClusterQueueUrl(undefined)).toBe(false)
    expect(() =>
      clusterQueueName("https://sqs.us-west-2.amazonaws.com/1/queue"),
    ).toThrow("Not a cluster queue URL")
  })

  it("rejects malformed queue names", () => {
    expect(() => clusterQueueName("cta-pg://Bad Name")).toThrow(
      "Invalid cluster queue name",
    )
  })
})

describe("cluster queue operations", () => {
  beforeEach(() => {
    mockExecute.mockReset()
  })

  it("returns the new message id", async () => {
    mockExecute.mockResolvedValueOnce([{ id: 42 }])
    await expect(
      enqueueClusterMessage("content-processing", "{}", 5),
    ).resolves.toBe("42")
    expect(mockExecute).toHaveBeenCalledTimes(1)
  })

  it("maps claimed rows to messages in id order", async () => {
    const sent = new Date("2026-12-22T10:00:00Z")
    mockExecute.mockResolvedValueOnce([
      { id: "9", body: "b", receive_count: 2, created_at: sent.toISOString() },
      { id: "3", body: "a", receive_count: 1, created_at: sent },
    ])
    const messages = await receiveClusterMessages("embedding", 5, 60)
    expect(messages).toEqual([
      { id: "3", body: "a", receiveCount: 1, sentAt: sent },
      { id: "9", body: "b", receiveCount: 2, sentAt: sent },
    ])
  })

  it("skips non-numeric receipt handles when deleting", async () => {
    await expect(deleteClusterMessages("embedding", ["x"])).resolves.toEqual([])
    expect(mockExecute).not.toHaveBeenCalled()

    mockExecute.mockResolvedValueOnce([{ id: 7 }])
    await expect(
      deleteClusterMessages("embedding", ["7", "x"]),
    ).resolves.toEqual(["7"])
  })

  it("retries below the receive limit", async () => {
    mockExecute.mockResolvedValueOnce([])
    await expect(
      releaseFailedClusterMessage(
        { id: "1", receiveCount: 2 },
        { maxReceiveCount: 3, retryDelaySeconds: 30, deadLetterQueue: "dlq" },
      ),
    ).resolves.toBe("retry")
  })

  it("dead-letters at the receive limit", async () => {
    mockExecute.mockResolvedValueOnce([])
    await expect(
      releaseFailedClusterMessage(
        { id: "1", receiveCount: 3 },
        { maxReceiveCount: 3, retryDelaySeconds: 30, deadLetterQueue: "dlq" },
      ),
    ).resolves.toBe("dead-letter")
  })

  it("drops at the receive limit with no dead-letter queue", async () => {
    mockExecute.mockResolvedValueOnce([])
    await expect(
      releaseFailedClusterMessage(
        { id: "1", receiveCount: 3 },
        { maxReceiveCount: 3, retryDelaySeconds: 30 },
      ),
    ).resolves.toBe("dropped")
  })
})
