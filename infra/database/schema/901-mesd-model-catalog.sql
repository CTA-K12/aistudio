-- 901: MESD model catalog (fork only). Claude, GPT and Gemini direct from
-- each vendor with three routing tiers, no Bedrock, plus the Nexus router
-- settings that point at them.
--
-- Fork-only migrations are numbered 900+ (see docs/guides/google-auth.md).
-- Idempotent: also re-applied to the local database by `bun run
-- db:mesd-models`, because the local seed (scripts/db/seed-local.sql, run by
-- the pre-push E2E hook) replaces every ai_models row with upstream's list.
--
-- No BEGIN/COMMIT and no temp tables: the migration runner executes one
-- statement at a time.
--
-- Tiers are set in provider_metadata.modelRouterTier, which the router reads
-- before guessing from the name. Explicit on purpose: name inference reads
-- GPT-6 "sol" as high and doesn't know "astra" or Gemini 4 "hydrogen"/"neon".
--
-- Costs are per 1K tokens; Claude's are Anthropic's list prices. GPT-6 and
-- Gemini 4 costs are left empty until confirmed from the vendors' price pages.

INSERT INTO ai_models (
    name, model_id, provider, description, capabilities, max_tokens,
    active, nexus_enabled, architect_enabled, provider_metadata,
    input_cost_per_1k_tokens, output_cost_per_1k_tokens, cached_input_cost_per_1k_tokens
) VALUES
-- Claude (Anthropic API)
('Claude Haiku 5.5', 'claude-haiku-5-5', 'anthropic',
 'Anthropic''s fastest Claude model, for quick questions and everyday tasks',
 '["chat", "function_calling", "json_mode", "image_analysis", "streaming", "thinking"]',
 1000000, true, true, true, '{"modelRouterTier": "light"}', 0.000100, 0.000500, NULL),
('Claude Sonnet 5.5', 'claude-sonnet-5-5', 'anthropic',
 'Anthropic''s balance of intelligence and speed, for writing, analysis and coding',
 '["chat", "function_calling", "json_mode", "image_analysis", "streaming", "thinking"]',
 1000000, true, true, true, '{"modelRouterTier": "medium"}', 0.002000, 0.010000, 0.000100),
('Claude Opus 5.5', 'claude-opus-5-5', 'anthropic',
 'Anthropic''s most capable everyday Claude model, for complex reasoning and long, detailed work',
 '["chat", "function_calling", "json_mode", "image_analysis", "streaming", "thinking"]',
 1000000, true, true, true, '{"modelRouterTier": "high"}', 0.004000, 0.020000, 0.000200),
-- GPT (OpenAI API)
('GPT-6 Luna', 'gpt-6-luna', 'openai',
 'OpenAI''s fast, low-cost GPT-6 model for quick questions and high volume',
 '["chat", "function_calling", "json_mode", "image_analysis", "streaming", "reasoning", "web_search", "code_interpreter"]',
 400000, true, true, true, '{"modelRouterTier": "light"}', NULL, NULL, NULL),
('GPT-6.2 Sol', 'gpt-6.2-sol', 'openai',
 'OpenAI''s everyday GPT-6 work model, for writing, planning and analysis',
 '["chat", "function_calling", "json_mode", "image_analysis", "streaming", "reasoning", "web_search", "code_interpreter"]',
 400000, true, true, true, '{"modelRouterTier": "medium"}', NULL, NULL, NULL),
('GPT-6.3 Astra', 'gpt-6.3-astra', 'openai',
 'OpenAI''s flagship reasoning model, for the hardest multi-step work',
 '["chat", "function_calling", "json_mode", "image_analysis", "streaming", "reasoning", "thinking", "web_search", "code_interpreter"]',
 400000, true, true, true, '{"modelRouterTier": "high"}', NULL, NULL, NULL),
-- Gemini (Vertex AI)
('Gemini 3.5 Flash-Lite', 'gemini-3.5-flash-lite', 'google',
 'Google''s fastest, lowest-cost Gemini model for quick questions',
 '["chat", "function_calling", "json_mode", "image_analysis", "streaming", "web_search"]',
 1048576, true, true, true, '{"modelRouterTier": "light"}', NULL, NULL, NULL),
('Gemini 4 Hydrogen', 'gemini-4-hydrogen', 'google',
 'Google''s fast everyday Gemini 4 model, for writing, planning and analysis',
 '["chat", "function_calling", "json_mode", "image_analysis", "streaming", "thinking", "web_search"]',
 1048576, true, true, true, '{"modelRouterTier": "medium"}', NULL, NULL, NULL),
('Gemini 4 Neon', 'gemini-4-neon', 'google',
 'Google''s high-capability Gemini 4 model, for complex reasoning and analysis',
 '["chat", "function_calling", "json_mode", "image_analysis", "streaming", "thinking", "web_search"]',
 1048576, true, true, true, '{"modelRouterTier": "high"}', NULL, NULL, NULL)
ON CONFLICT (model_id) DO UPDATE SET
    name = EXCLUDED.name,
    provider = EXCLUDED.provider,
    description = EXCLUDED.description,
    capabilities = EXCLUDED.capabilities,
    max_tokens = EXCLUDED.max_tokens,
    active = true,
    nexus_enabled = true,
    architect_enabled = true,
    provider_metadata = COALESCE(ai_models.provider_metadata, '{}'::jsonb) || EXCLUDED.provider_metadata,
    input_cost_per_1k_tokens = EXCLUDED.input_cost_per_1k_tokens,
    output_cost_per_1k_tokens = EXCLUDED.output_cost_per_1k_tokens,
    cached_input_cost_per_1k_tokens = EXCLUDED.cached_input_cost_per_1k_tokens;

-- Image generation models (Nexus image requests; not in Assistant Architect).
-- A fresh database has none: upstream's come from the local seed only.
INSERT INTO ai_models (
    name, model_id, provider, description, capabilities, max_tokens,
    active, nexus_enabled, architect_enabled,
    input_cost_per_1k_tokens, output_cost_per_1k_tokens
) VALUES
('Nano Banana 2', 'gemini-3.1-flash-image', 'google',
 'Fast and affordable image generation model that creates high-quality images up to 4K resolution',
 '["chat", "image_generation", "image_analysis", "streaming"]',
 1048576, true, true, false, 0.000250, 0.001500),
('Gemini 3 Pro Image (Nano Banana Pro)', 'gemini-3-pro-image', 'google',
 'Image generation with advanced text rendering, for diagrams, infographics and visual learning materials',
 '["chat", "image_generation", "image_analysis", "streaming"]',
 200000, true, true, false, 0.002000, 0.120000),
('GPT Image 1.5', 'gpt-image-1.5', 'openai',
 'OpenAI image generation model for visuals in presentations and projects',
 '["image_generation"]',
 4096, true, true, false, 0.010000, 0.040000)
ON CONFLICT (model_id) DO NOTHING;

-- Gemini image models: Vertex AI serves the GA IDs; upstream's seed still has
-- the retired -preview IDs, which return 404.
UPDATE ai_models SET model_id = 'gemini-3-pro-image'
WHERE model_id = 'gemini-3-pro-image-preview'
  AND NOT EXISTS (SELECT 1 FROM ai_models WHERE model_id = 'gemini-3-pro-image');
UPDATE ai_models SET model_id = 'gemini-3.1-flash-image'
WHERE model_id = 'gemini-3.1-flash-image-preview'
  AND NOT EXISTS (SELECT 1 FROM ai_models WHERE model_id = 'gemini-3.1-flash-image');

-- Everything else goes: Bedrock and other providers outside AI_PROVIDERS,
-- older GPT/Gemini text models, and IDs the vendors no longer serve (the
-- last three kept IDs are the image models). Delete where nothing refers to
-- the row; switch the rest off.
DELETE FROM ai_models m
WHERE m.model_id NOT IN (
    'claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5',
    'gpt-6-luna', 'gpt-6.2-sol', 'gpt-6.3-astra',
    'gemini-3.5-flash-lite', 'gemini-4-hydrogen', 'gemini-4-neon',
    'gpt-image-1.5', 'gemini-3-pro-image', 'gemini-3.1-flash-image'
)
  AND NOT EXISTS (SELECT 1 FROM nexus_messages x WHERE x.model_id = m.id)
  AND NOT EXISTS (SELECT 1 FROM chain_prompts x WHERE x.model_id = m.id)
  AND NOT EXISTS (
      SELECT 1 FROM model_comparisons x WHERE x.model1_id = m.id OR x.model2_id = m.id
  );

UPDATE ai_models
SET active = false, nexus_enabled = false, architect_enabled = false
WHERE model_id NOT IN (
    'claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5',
    'gpt-6-luna', 'gpt-6.2-sol', 'gpt-6.3-astra',
    'gemini-3.5-flash-lite', 'gemini-4-hydrogen', 'gemini-4-neon',
    'gpt-image-1.5', 'gemini-3-pro-image', 'gemini-3.1-flash-image'
);

-- Nexus router: create the setting when an admin has never saved it (a fresh
-- QA or prod database), then point the classifier and specialists at this
-- catalog either way.
INSERT INTO settings (key, value, description, category, is_secret)
VALUES (
    'NEXUS_ROUTER_CONFIG_V1',
    '{"version": "1", "classifier": {"provider": "google", "modelId": "gemini-3.5-flash-lite", "timeoutMs": 4000}, "families": {"openai": {"light": [], "medium": [], "high": []}, "anthropic": {"light": [], "medium": [], "high": []}, "google": {"light": [], "medium": [], "high": []}}, "auto": {"light": [], "medium": [], "high": []}, "specialists": {"imageModels": [], "instructionModels": [], "webSearchModels": [], "psdDataConnectorName": "psd-data"}, "confidenceFloor": 0.55}',
    'Nexus classifier, tier, family, web-search, image, instruction, and PSD-data routing configuration',
    'ai',
    false
)
ON CONFLICT (key) DO NOTHING;

-- The classifier gets 4s (upstream: 2.5s): test calls to Vertex
-- AI sometimes took just over 2.5s and fell back to the medium tier. An empty
-- instructionModels list lets lesson-planning requests use the normal tiers.
UPDATE settings
SET value = jsonb_set(
        jsonb_set(
            jsonb_set(
                jsonb_set(
                    value::jsonb,
                    '{classifier}',
                    COALESCE(value::jsonb -> 'classifier', '{}'::jsonb)
                        || '{"provider": "google", "modelId": "gemini-3.5-flash-lite", "timeoutMs": 4000}'::jsonb
                ),
                '{specialists,imageModels}',
                '["gemini-3.1-flash-image", "gemini-3-pro-image", "gpt-image-1.5"]'::jsonb
            ),
            '{specialists,webSearchModels}',
            '["gemini-4-hydrogen", "gpt-6.2-sol"]'::jsonb
        ),
        '{specialists,instructionModels}',
        '[]'::jsonb
    )::text,
    updated_at = NOW()
WHERE key = 'NEXUS_ROUTER_CONFIG_V1' AND value IS NOT NULL AND value <> '';

-- Decision capture must name a model in the catalog.
UPDATE settings SET value = 'gemini-4-hydrogen', updated_at = NOW()
WHERE key = 'DECISION_CAPTURE_MODEL';

