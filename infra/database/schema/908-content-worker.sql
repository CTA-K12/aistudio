-- 908: run upstream's content platform on the CTA cluster (fork only).
--
-- Upstream processes repository content in two Lambdas fed by SQS
-- (unified-content-processor, embedding-generator). On the cluster the same
-- Lambda code runs in the content-worker Deployment
-- (infra/cluster/content-worker), and this table takes SQS's place: one row per
-- message, claimed with FOR UPDATE SKIP LOCKED. See lib/content-worker/queue.ts.
--
-- Then the platform is switched on. Without it, repositories use the legacy
-- path, which upstream's readiness gate reports as "failed" and which assistants
-- and Nexus refuse to search. The services this cluster lacks are switched off:
-- Textract/Bedrock OCR, the GuardDuty malware-scan wait, and Cohere reranking on
-- Bedrock. Only rows still on upstream's seeded values change.

CREATE TABLE IF NOT EXISTS content_worker_messages (
  id BIGSERIAL PRIMARY KEY,
  queue TEXT NOT NULL,
  body TEXT NOT NULL,
  receive_count INTEGER NOT NULL DEFAULT 0,
  visible_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS content_worker_messages_ready_idx
  ON content_worker_messages (queue, visible_at, id);

UPDATE settings
SET value = 'true', updated_at = NOW()
WHERE key IN (
    'CONTENT_PLATFORM_ENABLED',
    'CONTENT_DUAL_WRITE_ENABLED',
    'CONTENT_READ_V2_ENABLED',
    'CONTENT_REPOSITORY_CUTOVER_ENABLED',
    'CONTENT_NEXUS_CUTOVER_ENABLED',
    'CONTENT_ASSISTANT_ARCHITECT_CUTOVER_ENABLED'
  )
  AND value = 'false';

UPDATE settings
SET value = 'disabled', updated_at = NOW()
WHERE key = 'CONTENT_OCR_STRATEGY' AND value = 'auto';

UPDATE settings
SET value = 'false', updated_at = NOW()
WHERE key IN ('CONTENT_MALWARE_SCAN_REQUIRED', 'CONTENT_RETRIEVAL_RERANK_ENABLED')
  AND value = 'true';
