/**
 * Fork (CTA): stands in for @aws-sdk/client-sqs inside the content-worker
 * bundle (see scripts/build-content-worker.mjs). Only `cta-pg://<queue>` URLs
 * are accepted; they go to the Postgres queue in lib/content-worker/queue.ts.
 * Covers the commands upstream's content Lambdas and the code they import use.
 */
import {
  clusterQueueName,
  deleteClusterMessages,
  enqueueClusterMessage,
  receiveClusterMessages,
} from "../../../../lib/content-worker/queue"

interface SendMessageInput {
  QueueUrl: string
  MessageBody: string
  DelaySeconds?: number
}

interface SendMessageBatchInput {
  QueueUrl: string
  Entries: Array<{ Id: string; MessageBody: string; DelaySeconds?: number }>
}

interface ReceiveMessageInput {
  QueueUrl: string
  MaxNumberOfMessages?: number
  VisibilityTimeout?: number
  WaitTimeSeconds?: number
}

interface DeleteMessageInput {
  QueueUrl: string
  ReceiptHandle: string
}

interface DeleteMessageBatchInput {
  QueueUrl: string
  Entries: Array<{ Id: string; ReceiptHandle: string }>
}

class Command<Input> {
  constructor(readonly input: Input) {}
}

export class SendMessageCommand extends Command<SendMessageInput> {}
export class SendMessageBatchCommand extends Command<SendMessageBatchInput> {}
export class ReceiveMessageCommand extends Command<ReceiveMessageInput> {}
export class DeleteMessageCommand extends Command<DeleteMessageInput> {}
export class DeleteMessageBatchCommand extends Command<DeleteMessageBatchInput> {}

type SqsCommand =
  | SendMessageCommand
  | SendMessageBatchCommand
  | ReceiveMessageCommand
  | DeleteMessageCommand
  | DeleteMessageBatchCommand

/** SQS's default visibility timeout, used when a receive does not set one. */
const DEFAULT_VISIBILITY_SECONDS = 30

export class SQSClient {
  // The real client takes a config object; nothing in it applies here.
  constructor(_config?: unknown) {}

  async send(command: SqsCommand): Promise<Record<string, unknown>> {
    if (command instanceof SendMessageCommand) {
      const { QueueUrl, MessageBody, DelaySeconds } = command.input
      const id = await enqueueClusterMessage(
        clusterQueueName(QueueUrl),
        MessageBody,
        DelaySeconds,
      )
      return { MessageId: id }
    }
    if (command instanceof SendMessageBatchCommand) {
      const queue = clusterQueueName(command.input.QueueUrl)
      const successful: Array<{ Id: string; MessageId: string }> = []
      for (const entry of command.input.Entries) {
        const id = await enqueueClusterMessage(
          queue,
          entry.MessageBody,
          entry.DelaySeconds,
        )
        successful.push({ Id: entry.Id, MessageId: id })
      }
      return { Successful: successful, Failed: [] }
    }
    if (command instanceof ReceiveMessageCommand) {
      const { QueueUrl, MaxNumberOfMessages, VisibilityTimeout } = command.input
      const messages = await receiveClusterMessages(
        clusterQueueName(QueueUrl),
        MaxNumberOfMessages ?? 1,
        VisibilityTimeout ?? DEFAULT_VISIBILITY_SECONDS,
      )
      return {
        Messages: messages.map((message) => ({
          MessageId: message.id,
          ReceiptHandle: message.id,
          Body: message.body,
          Attributes: {
            ApproximateReceiveCount: String(message.receiveCount),
            SentTimestamp: String(message.sentAt.getTime()),
          },
        })),
      }
    }
    if (command instanceof DeleteMessageCommand) {
      await deleteClusterMessages(clusterQueueName(command.input.QueueUrl), [
        command.input.ReceiptHandle,
      ])
      return {}
    }
    if (command instanceof DeleteMessageBatchCommand) {
      const queue = clusterQueueName(command.input.QueueUrl)
      const deleted = new Set(
        await deleteClusterMessages(
          queue,
          command.input.Entries.map((entry) => entry.ReceiptHandle),
        ),
      )
      return {
        Successful: command.input.Entries.filter((entry) =>
          deleted.has(entry.ReceiptHandle),
        ).map((entry) => ({ Id: entry.Id })),
        Failed: command.input.Entries.filter(
          (entry) => !deleted.has(entry.ReceiptHandle),
        ).map((entry) => ({
          Id: entry.Id,
          Code: "ReceiptHandleIsInvalid",
          SenderFault: true,
          Message: "Message is no longer in the queue",
        })),
      }
    }
    throw new Error("Unsupported SQS command on the content worker")
  }

  destroy(): void {}
}
