-- Fork migration (MESD/CTA). Fork-only migrations are numbered 900+ so they
-- never collide with upstream's sequential numbers; the run order comes from
-- the migrationFiles array in migrations.json, not from the number.
--
-- Settings row for Claude through Anthropic's own API (provider `anthropic`),
-- so the key can be managed in Admin → Settings like the other provider keys.
INSERT INTO settings (key, value, category, description, is_secret)
VALUES ('ANTHROPIC_API_KEY', '', 'ai_providers', 'Anthropic API key for Claude models (direct, without Bedrock)', true)
ON CONFLICT (key) DO NOTHING;
