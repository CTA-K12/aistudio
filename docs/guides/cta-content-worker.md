# Repository content worker (CTA cluster)

Repositories, Nexus document attachments and file inputs on assistants all go
through upstream's content platform. It turns a file, a URL or pasted text
into searchable chunks: extract, chunk, embed, then publish an index
"generation". Upstream runs it in two Lambdas fed by SQS. On the cluster the
same Lambda code runs in a Deployment, `aistudio-{env}-content-worker`, and a
Postgres table takes SQS's place. Added 2026-12-22, migration 908.

## How it fits together

- The app writes each job to `repository_processing_jobs`, as upstream does,
  then sends a wake-up. With no `CONTENT_PROCESSING_QUEUE_URL` set, the
  wake-up goes to the Postgres queue `content_worker_messages`
  (`lib/content-worker/queue.ts`) instead of SQS.
- The worker (`infra/cluster/content-worker/worker.ts`) runs three loops:
  - processing messages, passed to `infra/lambdas/unified-content-processor`;
  - embedding messages, passed to `infra/lambdas/embedding-generator`;
  - the processor's scheduled maintenance every minute: re-sending missed
    jobs, recovering embeddings, cleanups and retention.
- The Lambda code is upstream's, unchanged. `scripts/build-content-worker.mjs`
  bundles it with stand-ins for the AWS clients the cluster lacks
  (`infra/cluster/content-worker/shims`):
  - SQS goes to the Postgres queue, keeping SQS's delay, visibility lease,
    receive count and dead-letter queue. The limits are upstream's: processing
    5 receives, embeddings 3.
  - Secrets Manager: database credentials come from `DATABASE_URL`.
  - CloudWatch metrics are dropped.
  - Textract, Bedrock and Bedrock Data Automation fail the item at once with
    "… is not available on this server".
- The image builds the bundle beside the voice and collab handlers. The
  Deployment runs `node content-worker-bundle.cjs` with the web pod's
  ConfigMap and Secret.
- Fork edits to upstream code:
  - `dispatch-service.ts`: the Postgres fallback.
  - `embedding-generator`: the OpenAI key may come from the environment.
  - Retrieval v2: the `EMBEDDING_MAX_SIMILARITY_THRESHOLD` cap, as on the
    legacy search path.

## Settings (migration 908)

| Setting | Value | Why |
|---|---|---|
| `CONTENT_PLATFORM_ENABLED`, `CONTENT_DUAL_WRITE_ENABLED`, `CONTENT_READ_V2_ENABLED` | true | The platform on |
| `CONTENT_REPOSITORY_CUTOVER_ENABLED`, `CONTENT_NEXUS_CUTOVER_ENABLED`, `CONTENT_ASSISTANT_ARCHITECT_CUTOVER_ENABLED` | true | Repositories, Nexus attachments and assistant file inputs use it |
| `CONTENT_OCR_STRATEGY` | disabled | No Textract. Scanned PDFs fail: "PDF contains scanned pages but OCR is disabled" |
| `CONTENT_MALWARE_SCAN_REQUIRED` | false | No GuardDuty scan to wait for |
| `CONTENT_RETRIEVAL_RERANK_ENABLED` | false | Cohere reranking is on Bedrock; search uses rank fusion |
| `CONTENT_LEGACY_RETIREMENT_ENABLED` | false (unchanged) | |

Embeddings use the settings from migration 907 (OpenAI
`text-embedding-3-small`, 1536 dimensions).

## What works and what doesn't

Works: pasted text, PDFs with a text layer, Word, Excel, PowerPoint, plain
text, Markdown, CSV and web pages (URLs).

Not yet:
- Scanned PDFs and the text in images (OCR). Later: a vision model behind the
  Textract and Bedrock stand-ins.
- Image captions.
- Audio and video. Later: AssemblyAI.

Repositories made before migration 908 on the legacy path stay "failed" in
readiness, and assistants and Nexus refuse them. Delete them and add the
content again. Repository readiness shows "degraded" when some items failed
(for example, a scanned PDF); the rest is still searchable.

## Infrastructure needed

- The IAM user needs `s3:GetObjectTagging` and `s3:PutObjectTagging` on the
  bucket, besides the actions in `cta-object-storage.md`: uploads carry a
  "temporary" tag until processed.
- Outbound HTTPS from the worker pod to S3, OpenAI and any site added as a
  URL item.

## Operating it

- Logs: `kubectl -n appdev logs deploy/aistudio-qa-content-worker`. The
  Lambdas log one JSON line per step. "Content worker message failed" means a
  handler failed and the message was retried or dead-lettered.
- Queue depth:
  `SELECT queue, count(*), max(receive_count) FROM content_worker_messages GROUP BY queue;`
- Dead letters: messages in `content-processing-dlq` and `embedding-dlq`. The
  maintenance pass acknowledges ones whose work has since recovered, as
  upstream's DLQ reconciliation does.
- One message is worked at a time per queue. Several replicas are safe (rows
  are claimed with `FOR UPDATE SKIP LOCKED`), but maintenance would then run
  in each, so keep `replicas: 1` unless volume calls for more.
- Optional tuning variables: `CONTENT_WORKER_POLL_MS` (default 2000) and
  `CONTENT_WORKER_MAINTENANCE_MS` (default 60000).

## Local development

```bash
bun run dev:local              # the app
bun run content-worker:local   # the worker, next to it
```

Both need S3. Any S3-compatible server works locally. For example, Versity's
gateway (`docker run -p 7070:7070 -e ROOT_ACCESS_KEY=… -e ROOT_SECRET_KEY=…
versity/versitygw --region us-west-2 --virtual-domain localhost posix /tmp`)
works with `AWS_ENDPOINT_URL_S3=http://localhost:7070`,
`AWS_REGION=us-west-2`, `DOCUMENTS_BUCKET_NAME` and the keys set for both
processes. Browser uploads also need a CORS rule on the bucket for
`http://localhost:3000`.

To typecheck the worker with upstream's Lambda types, install infra's own
dependencies first (`cd infra && bun install --frozen-lockfile`), then run
`bunx tsc -p infra/cluster/content-worker/tsconfig.json`.

## PDF support in the image

`pdf-parse` needs `@napi-rs/canvas`, which Next's file tracing does not copy
into the standalone build. QA v1.0.2 shipped without it, and every PDF failed
with "DOMMatrix is not defined". `next.config.mjs` now includes it, and the
Dockerfile's final stage reads a small PDF (`scripts/check-pdf-runtime.cjs`), so
an image that cannot read PDFs fails to build.
