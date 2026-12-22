/** @jest-environment node */
/* eslint-disable no-var -- jest.mock factories are hoisted above let/const (SWC), so mocks they assign must be var */

var mockQueue: {
  enqueueClusterMessage: jest.Mock
  receiveClusterMessages: jest.Mock
  deleteClusterMessages: jest.Mock
}
jest.mock("@/lib/content-worker/queue", () => {
  const actual = jest.requireActual("@/lib/content-worker/queue")
  mockQueue = {
    enqueueClusterMessage: jest.fn(),
    receiveClusterMessages: jest.fn(),
    deleteClusterMessages: jest.fn(),
  }
  return { ...actual, ...mockQueue }
})

import {
  DeleteMessageBatchCommand,
  ReceiveMessageCommand,
  SendMessageCommand,
  SQSClient,
} from "../../../infra/cluster/content-worker/shims/client-sqs"

describe("SQS stand-in for the content worker", () => {
  const client = new SQSClient({})

  beforeEach(() => jest.clearAllMocks())

  it("sends to the named Postgres queue with the delay", async () => {
    mockQueue.enqueueClusterMessage.mockResolvedValueOnce("12")
    const result = await client.send(
      new SendMessageCommand({
        QueueUrl: "cta-pg://embedding",
        MessageBody: "{}",
        DelaySeconds: 30,
      }),
    )
    expect(mockQueue.enqueueClusterMessage).toHaveBeenCalledWith(
      "embedding",
      "{}",
      30,
    )
    expect(result).toEqual({ MessageId: "12" })
  })

  it("refuses real SQS URLs", async () => {
    await expect(
      client.send(
        new SendMessageCommand({
          QueueUrl: "https://sqs.us-west-2.amazonaws.com/1/q",
          MessageBody: "{}",
        }),
      ),
    ).rejects.toThrow("Not a cluster queue URL")
  })

  it("receives in SQS's response shape", async () => {
    const sentAt = new Date(1_700_000_000_000)
    mockQueue.receiveClusterMessages.mockResolvedValueOnce([
      { id: "5", body: "b", receiveCount: 2, sentAt },
    ])
    const result = await client.send(
      new ReceiveMessageCommand({
        QueueUrl: "cta-pg://embedding-dlq",
        MaxNumberOfMessages: 10,
        VisibilityTimeout: 60,
      }),
    )
    expect(mockQueue.receiveClusterMessages).toHaveBeenCalledWith(
      "embedding-dlq",
      10,
      60,
    )
    expect(result).toEqual({
      Messages: [
        {
          MessageId: "5",
          ReceiptHandle: "5",
          Body: "b",
          Attributes: {
            ApproximateReceiveCount: "2",
            SentTimestamp: String(sentAt.getTime()),
          },
        },
      ],
    })
  })

  it("reports batch deletes that no longer exist as failed", async () => {
    mockQueue.deleteClusterMessages.mockResolvedValueOnce(["5"])
    const result = await client.send(
      new DeleteMessageBatchCommand({
        QueueUrl: "cta-pg://embedding-dlq",
        Entries: [
          { Id: "a", ReceiptHandle: "5" },
          { Id: "b", ReceiptHandle: "6" },
        ],
      }),
    )
    expect(result.Successful).toEqual([{ Id: "a" }])
    expect(result.Failed).toEqual([
      expect.objectContaining({ Id: "b", Code: "ReceiptHandleIsInvalid" }),
    ])
  })
})
