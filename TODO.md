# TODO (MESD / CTA fork)

Fork-only working list. Upstream (psd401/aistudio) tracks its own work in
GitHub issues; this file is ours. Bigger phases are in the deployment plan.

## Testing

- [ ] **E2E / test database model setup.** `scripts/db/seed-local.sql` deletes
  every `ai_models` row and reloads upstream's (Peninsula's) list, and the
  pre-push hook (`scripts/test/e2e-local.sh`) runs that seed. So a push wipes
  the local MESD catalog (re-apply with `bun run db:mesd-models`), and the E2E
  specs run against Bedrock/preview models we don't use. Decide: a separate
  E2E database, or an MESD seed the specs pass against.
- [ ] Get the full pre-push E2E suite passing (or know which specs need AWS).
- [ ] The pre-push hook needs Node 22 (fails under Node 18 with
  ERR_REQUIRE_ESM on `next-auth/jwt`). Add an `.nvmrc` with `22`, or have the
  hook check the version first.
- [ ] `tests/unit/lib/agent-workspace/command-executor-runtime.test.ts` fails
  locally ("env: node: No such file or directory"); environment only.

## Models and routing

- [ ] Try the line-up in `scripts/db/mesd-model-catalog.sql` (Claude
  Haiku/Sonnet/Opus 5.5, GPT-6 Luna / 6.2 Sol / 6.3 Astra, Gemini 3.5
  Flash-Lite / 4 Hydrogen / 4 Neon), then turn it into a 900+ migration so QA
  and prod get the same catalog and router settings.
- [ ] GPT-6 and Gemini 4 tiers rest on launch coverage, not a vendor spec
  table; confirm against the OpenAI and Google model pages. Gemini 4 Carbon
  (slower, deeper thinking) is the alternative high tier.
- [ ] Fill in GPT-6 and Gemini 4 costs (Admin → AI Models) from the vendors'
  price pages.
- [ ] Newer image models are available (`gpt-image-2`, Gemini Nano Banana
  2.1/3); the catalog keeps the ones verified to exist.
- [ ] Claude 5.x rejects `temperature`, which the router classifier and Nexus
  memory extraction/import send (`temperature: 0`); the classifier also forces
  `tool_choice`, which Sonnet/Opus 5.5 reject. Fix before Claude can be the
  judge (Gemini 3.5 Flash-Lite is the judge for now).
- [ ] Web fetch can't read www.multnomahesd.org: the site sits behind a
  Cloudflare bot challenge (`cf-mitigated: challenge`, HTTP 403 for any
  non-browser client). Ask the web team for a Cloudflare skip rule for AI
  Studio's outbound IP (the cluster's egress IP) once it's hosted.

## Privacy and compliance

- [ ] Confirm whether the Google HIPAA BAA covers Google Cloud / Vertex AI.
- [ ] Vertex AI: turn off prompt caching for the project (zero data retention).
- [ ] Gemini uses Vertex's `global` endpoint; decide whether US-only
  processing is required.
- [ ] Confirm the appdev AWS account's BAA status (AWS Artifact), if any AWS
  service stays in use.
- [ ] Decide retention: chat attachments and conversation history (days).
- [ ] Decide what replaces Bedrock Guardrails and Comprehend PII checks.

## Branding and admin

- [ ] Logo upload needs object storage (Phase 3). Until then, put the file in
  `public/branding/` and set `BRANDING_LOGO_URL` to its path.
- [ ] Sweep for leftover Peninsula / PSD text in pages we use.
- [ ] QA/prod: the first admin needs a one-time role grant in the database.
- [ ] Students: `lib/auth/default-role.ts` uses Peninsula's all-digit rule.
  Switch to `students.mesd.k12.or.us` before students are allowed.

## Known upstream gaps

- [ ] Nexus memory extraction is hard-wired to Bedrock and gated by AWS
  Comprehend; it stays off until replaced.
- [ ] Upstream migrations 049 and 053 log foreign-key errors on
  `navigation_items` in a fresh local database.
