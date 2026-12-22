-- 907: OpenAI embeddings instead of Bedrock (fork only).
--
-- The CTA cluster has no Bedrock. Upstream seeds every embedding setting with
-- a Titan model, so repository search, the Decision Capture graph and Nexus
-- memory had no working embeddings. Point them at OpenAI's
-- text-embedding-3-small:
-- - repositories (1536 dimensions, as Titan v1: the vector column is unchanged)
--   use it through the stock `openai` embedding provider;
-- - the graph and memory (512-dimension columns) use it through
--   lib/ai/openai-embedding.ts, which asks OpenAI for 512 dimensions.
-- Only rows still on upstream's seeded values change; a model an admin chose
-- is kept.

UPDATE settings
SET value = 'openai', updated_at = NOW()
WHERE key = 'EMBEDDING_MODEL_PROVIDER' AND value IN ('amazon-bedrock', 'bedrock');

UPDATE settings
SET value = 'text-embedding-3-small', updated_at = NOW()
WHERE key = 'EMBEDDING_MODEL_ID' AND value = 'amazon.titan-embed-text-v1';

UPDATE settings
SET value = 'text-embedding-3-small', updated_at = NOW()
WHERE key IN ('GRAPH_EMBEDDING_MODEL_ID', 'MEMORY_EMBEDDING_MODEL_ID')
  AND value = 'amazon.titan-embed-text-v2:0';

-- Repository search callers default to a 0.7 similarity cutoff (tuned for
-- Titan). text-embedding-3-small scores a good match around 0.4-0.6 and an
-- unrelated one under 0.2, so cap the cutoff at 0.3 (read by vectorSearch in
-- lib/repositories/search-service.ts). Admins can tune it in Settings.
INSERT INTO settings (key, value, description, category, is_secret)
VALUES (
    'EMBEDDING_MAX_SIMILARITY_THRESHOLD',
    '0.3',
    'Highest similarity cutoff repository search uses (0-1). Callers asking for more are capped to this; suits OpenAI text-embedding-3 models.',
    'embeddings',
    false
)
ON CONFLICT (key) DO NOTHING;
