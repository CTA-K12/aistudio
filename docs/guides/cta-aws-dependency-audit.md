# AWS dependency audit (CTA cluster)

Read-only code audit, 2026-12-21: which features work on the CTA cluster,
where there is no AWS at all (no credentials, buckets, queues, Lambdas,
DynamoDB tables, KMS or Secrets Manager). Line numbers are as of that date.

Verdicts: **works**, **partial** (part of it fails), **broken**.

## Works with no changes

- Nexus chat (all three vendors), image attachments (sent inline), Decision
  Capture chat and save, Model Compare with text models.
- Assistant Architect: build, run, share (execution is in-process).
- Ideas, Rooms (create/edit), MCP connectors (MCP OAuth or inline
  client ID/secret), Users, Roles, Activity, Tools, AI Models, Navigation,
  Settings (except logo upload).
- Startup is AWS-free (`instrumentation.ts`). Atrium events are skipped
  (no `ATRIUM_EVENTS_TOPIC_ARN`).

## What staff will hit, most likely first

| Feature | Verdict | What the user sees | Cause | Fix |
|---|---|---|---|---|
| Nexus: attach a document (PDF, Word, even .txt) | broken | "File upload failed — config error"; the model answers without the document | `/api/documents/v2/upload` needs DynamoDB `DOCUMENT_JOBS_TABLE`, S3, SQS and a Lambda | New code, small: extract in-process with `lib/document-processing.ts` (pdf-parse, mammoth) |
| Repositories: upload a file | broken | "Failed to get upload URL" | `DOCUMENTS_BUCKET_NAME` unset; then SQS + file-processor Lambda (RDS Data API, DynamoDB, Textract) | Object storage + an in-process ingestion worker (reuse `lib/repositories/content-platform` parsers) |
| Assistant Architect: knowledge from repositories | partial, silent | Assistant answers with no repository knowledge, no warning | Vector search needs Bedrock Titan; keyword fallback requires every prompt word to match | Embeddings to OpenAI (setting) + ingestion worker |
| Repositories: add a URL | broken, misleading | "URL added successfully", then the item shows failed | Lambda `URL_PROCESSOR_FUNCTION_NAME` | Ingestion worker |
| Repositories: add text | partial | Saved, but keyword search only | Chunks embedded only by the `embedding-generator` Lambda | Ingestion worker + OpenAI embeddings |
| Repositories: delete | broken | Error toast, repository stays (even empty) | S3 ListObjectVersions before the DB delete (`storage-cleanup.ts:167`) | Object storage, or skip when no storage |
| Assistant Architect: file-upload inputs | broken | "Temporary repository uploads are unavailable…" | Needs the content platform (flags off) | Object storage + content path |
| Nexus memory ("remember that I…") | partial | "The memory could not be saved"; auto-extraction errors after every turn | **On** (migration 162 seeds `NEXUS_MEMORY_ENABLED=true`); needs Bedrock Titan, Comprehend, a Bedrock extraction model | Turn off now (setting); later OpenAI embeddings (512 dims) + non-Bedrock extraction |
| Nexus: "make me a Word doc / slides" | broken, handled | The model says the file couldn't be created | `generate_document` writes to S3 | Object storage (downloads are proxied by the app) |
| Image generation (Nexus and Compare) | broken | 500 / error toast **after the vendor has charged** | Image saved to S3 (`generated-image-bucket.ts`) | Object storage; Compare also needs `isSafeImageUrl` (`lib/utils/image-validation.ts:26`) widened; until then deactivate image models |
| Atrium: save version / publish | partial, **data loss** | Error toast, but the version row commits pointing at a file never written; reader pages show an empty body with no error | S3 write after the DB commit (`version-service.ts:582`) | Object storage (or `ATRIUM_LOCAL_STORAGE_DIR` on an RWX volume, partial) |
| Settings: logo upload | broken | "Failed to upload logo" | S3 | Object storage; workaround: file in `public/branding/` + `BRANDING_LOGO_URL` |
| Rooms: add students/sections | partial, silent | Pickers always empty | Search only OneRoster tables, which are empty | Roster sync, or free-form emails |
| Decision Capture: duplicates, semantic search | partial | "Entity resolution unavailable…"; text matching only | Bedrock Titan v2 (`lib/graph/graph-embeddings.ts`) | OpenAI embedder at 512 dims (new code) |
| Groups: sync now | partial | Rules save; sync fails with a toast | Lambda `psd-group-sync-{env}`; worker uses Secrets Manager, CloudWatch, AWS→Google federation | CronJob; core logic is AWS-free |
| Rosters (OneRoster): sync | broken | Error toast | Lambda + Secrets Manager | CronJob with credentials from a Secret |
| Repositories: Google Drive | broken | Can't connect | Flags off; sync Lambda + queue | Later (content pipeline) |
| Agent Dashboard (`/admin/agents`) | partial | Cost, Triage, Credentials tabs error | It monitors PSD's Google Chat agent platform: an OpenClaw container on Bedrock AgentCore Runtime, the agent-router Lambda, DynamoDB, EventBridge Scheduler, Secrets Manager, Cost Explorer. None of it exists here | Nothing to show until the agent platform is rebuilt on the cluster (a separate project) |
| Skills (`/skills`) | broken, harmless | Empty catalog; publish errors | Skill files in S3 (`AGENT_WORKSPACE_BUCKET`); the `agent-skill-builder` Lambda scans, packages and marks skills clean, and only clean skills are listed | Object storage + run the builder as a k8s Job or in-process (plain Node) |
| OAuth provider (`/api/oauth/*`) | broken | 500; OAuth bearer tokens 401 | Signing keys from KMS / Secrets Manager ARN | New code: signing keys from a k8s Secret. API keys (`sk-`) are unaffected |

Voice mode is off by default (`VOICE_ENABLED`); it needs settings and
WebSocket passthrough, not AWS.

## Object storage

Decided 2026-12-21: an S3 bucket per environment in the AppDev AWS account,
used by upstream's S3 code as is (`AWS_REGION`, `DOCUMENTS_BUCKET_NAME`,
IAM user keys in the Secret). See `cta-object-storage.md`. Skills and the
agent workspace use a second bucket (`AGENT_WORKSPACE_BUCKET`), not set up.

## Settings that point at AWS today

`EMBEDDING_MODEL_PROVIDER=amazon-bedrock`, `EMBEDDING_MODEL_ID=amazon.titan-embed-text-v1`
(1536 dims; `openai` / `text-embedding-3-small` is supported and matches),
`CONTENT_IMAGE_CAPTION_MODEL_ID` (Nova), `CONTENT_RETRIEVAL_RERANK_MODEL_ID`
(Cohere on Bedrock), `CONTENT_VISUAL_EMBEDDING_MODEL_ID` (Cohere on Bedrock),
`NEXUS_MEMORY_ENABLED=true`. All `CONTENT_*` feature flags are off.

Also: with no AWS credentials, each AWS SDK call probes for credentials
(instance metadata) before failing, so failures can take a few seconds.

## Fixed since the audit

- 2026-12-21: file storage on S3 (see `cta-object-storage.md`). Atrium,
  logo upload, image and document generation, repository delete work.
- 2026-12-22: embeddings on OpenAI `text-embedding-3-small` (migration 907).
  Repository search (1536 dimensions), the Decision Capture graph and Nexus
  memory (512, via `lib/ai/openai-embedding.ts`) no longer need Bedrock.
  Text items are embedded when saved (`lib/repositories/legacy-chunk-embeddings.ts`),
  and `EMBEDDING_MAX_SIMILARITY_THRESHOLD` (0.3) caps search's Titan-era 0.7
  cutoff. Memory still needs its extraction model and Comprehend replaced.
- 2026-12-22: upstream's content platform runs on the cluster: the content
  worker Deployment runs the `unified-content-processor` and
  `embedding-generator` Lambdas, with a Postgres queue for SQS (migration
  908, `cta-content-worker.md`). Repository files, URLs and text, Nexus
  document attachments and assistant file inputs work; repositories report
  "searchable" readiness. Not yet: OCR for scanned PDFs, image captions,
  audio and video. The similarity cap now also applies to retrieval v2; the
  save-time embedding of legacy text items from 907 is no longer used.
