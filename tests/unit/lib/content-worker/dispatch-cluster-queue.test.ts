/** @jest-environment node */
/* eslint-disable no-var -- jest.mock factories are hoisted above let/const (SWC), so mocks they assign must be var */

var mockSqsSend: jest.Mock
jest.mock("@aws-sdk/client-sqs", () => {
  mockSqsSend = jest.fn()
  return {
    SQSClient: jest.fn(() => ({ send: mockSqsSend })),
    SendMessageCommand: jest.fn((input: unknown) => ({ input })),
  }
})

var mockEnqueue: jest.Mock
jest.mock("@/lib/content-worker/queue", () => {
  const actual = jest.requireActual("@/lib/content-worker/queue")
  mockEnqueue = jest.fn(async () => "1")
  return { ...actual, enqueueClusterMessage: mockEnqueue }
})

import { executeQuery } from "@/lib/db/drizzle-client"
import { dispatchContentProcessingJob } from "@/lib/repositories/content-platform/dispatch-service"

const mockExecuteQuery = jest.mocked(executeQuery)

const message = {
  jobId: "11111111-2222-4333-8444-555555555555",
  itemVersionId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
}

describe("content dispatch on the cluster (fork)", () => {
  const original = process.env.CONTENT_PROCESSING_QUEUE_URL

  beforeEach(() => {
    jest.clearAllMocks()
    delete process.env.CONTENT_PROCESSING_QUEUE_URL
  })

  afterAll(() => {
    if (original === undefined) delete process.env.CONTENT_PROCESSING_QUEUE_URL
    else process.env.CONTENT_PROCESSING_QUEUE_URL = original
  })

  it("queues in Postgres when no SQS queue is configured", async () => {
    mockExecuteQuery
      .mockResolvedValueOnce([{ id: message.jobId }])
      .mockResolvedValueOnce([])

    await dispatchContentProcessingJob(message)

    expect(mockEnqueue).toHaveBeenCalledWith(
      "content-processing",
      JSON.stringify(message),
    )
    expect(mockSqsSend).not.toHaveBeenCalled()
    // eligibility check, then the queued-status update
    expect(mockExecuteQuery).toHaveBeenCalledTimes(2)
  })

  it("still uses SQS when a queue URL is configured", async () => {
    process.env.CONTENT_PROCESSING_QUEUE_URL =
      "https://sqs.us-west-2.amazonaws.com/1/content"
    mockExecuteQuery
      .mockResolvedValueOnce([{ id: message.jobId }])
      .mockResolvedValueOnce([])
    mockSqsSend.mockResolvedValueOnce({ MessageId: "m" })

    await dispatchContentProcessingJob(message)

    expect(mockSqsSend).toHaveBeenCalledTimes(1)
    expect(mockEnqueue).not.toHaveBeenCalled()
  })
})
