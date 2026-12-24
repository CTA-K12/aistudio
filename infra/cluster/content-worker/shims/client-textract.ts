/**
 * Fork (CTA): stands in for @aws-sdk/client-textract in the content-worker
 * bundle. Pages are read on this server (../local-ocr.ts).
 *
 * Like Textract, starting a job returns at once and the caller polls. One
 * document is read at a time, beside the queue, so a long scan does not hold up
 * other files. The job id names the source object: after a restart the next
 * poll simply starts the reading again.
 */
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3"
import { readScannedText, type OcrLineBlock } from "../local-ocr"

interface StartInput {
  DocumentLocation: { S3Object: { Bucket?: string; Name: string } }
}
interface GetInput {
  JobId: string
  NextToken?: string
}
interface TextractResult {
  JobId?: string
  JobStatus?: "IN_PROGRESS" | "SUCCEEDED"
  Blocks?: OcrLineBlock[]
  NextToken?: string
}

export class StartDocumentTextDetectionCommand {
  constructor(readonly input: StartInput) {}
}
export class GetDocumentTextDetectionCommand {
  constructor(readonly input: GetInput) {}
}

type Outcome = { blocks: OcrLineBlock[] } | { error: unknown }
interface OcrJob {
  startedAt: number
  outcome?: Outcome
}

const JOB_PREFIX = "local-ocr:"
/** Results nobody collected (the item was deleted) are dropped after this. */
const UNCLAIMED_MS = 2 * 60 * 60 * 1000
const jobs = new Map<string, OcrJob>()
let queue: Promise<void> = Promise.resolve()
const s3 = new S3Client({})

function jobIdFor(bucket: string | undefined, key: string): string {
  return JOB_PREFIX + Buffer.from(JSON.stringify([bucket ?? "", key])).toString("base64url")
}

async function readSource(jobId: string): Promise<OcrLineBlock[]> {
  if (!jobId.startsWith(JOB_PREFIX)) throw new Error("Unknown OCR job")
  const [bucket, key] = JSON.parse(
    Buffer.from(jobId.slice(JOB_PREFIX.length), "base64url").toString("utf8"),
  ) as [string, string]
  const object = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }))
  if (!object.Body) throw new Error("The file to read is empty")
  return readScannedText(await object.Body.transformToByteArray())
}

function startJob(jobId: string): void {
  if (jobs.has(jobId)) return
  for (const [id, job] of jobs) {
    if (job.outcome && Date.now() - job.startedAt > UNCLAIMED_MS) jobs.delete(id)
  }
  const job: OcrJob = { startedAt: Date.now() }
  jobs.set(jobId, job)
  queue = queue.then(async () => {
    try {
      job.outcome = { blocks: await readSource(jobId) }
    } catch (error) {
      job.outcome = { error }
    }
  })
}

export class TextractClient {
  constructor(_config?: unknown) {}

  async send(
    command: StartDocumentTextDetectionCommand | GetDocumentTextDetectionCommand,
  ): Promise<TextractResult> {
    if (command instanceof StartDocumentTextDetectionCommand) {
      const { Bucket, Name } = command.input.DocumentLocation.S3Object
      const jobId = jobIdFor(Bucket, Name)
      startJob(jobId)
      return { JobId: jobId }
    }
    const { JobId } = command.input
    const outcome = jobs.get(JobId)?.outcome
    if (!outcome) {
      startJob(JobId)
      return { JobStatus: "IN_PROGRESS" }
    }
    jobs.delete(JobId)
    if ("error" in outcome) throw outcome.error
    return { JobStatus: "SUCCEEDED", Blocks: outcome.blocks }
  }

  destroy(): void {}
}
