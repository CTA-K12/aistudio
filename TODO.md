# TODO (MESD / CTA fork)

Fork-only working list. Upstream (psd401/aistudio) tracks its own work in
GitHub issues; this file is ours. Bigger phases are in the deployment plan.

## Testing

- [ ] **E2E / test database model setup.** `scripts/db/seed-local.sql` deletes
  every `ai_models` row and reloads upstream's (Peninsula's) list, and the
  browser suite (`scripts/test/e2e-local.sh`) runs that seed. So a run wipes
  the local MESD catalog (re-apply with `bun run db:mesd-models`), and the E2E
  specs run against Bedrock/preview models we don't use. Decide: a separate
  E2E database, or an MESD seed the specs pass against.
- [ ] Get the full browser (E2E) suite passing, or know which specs need AWS.
  Known failure 2026-12-22: `admin-model-default-reasoning` (all 3 attempts).
- [x] Browser suite is opt-in on push (`RUN_E2E=1 git push`, or
  `bun run test:e2e:local`); GitHub runs lint, types and unit tests on pushes
  to main (`.github/workflows/cta-ci.yml`).
- [x] The pre-push hook needs Node 22 (fails under Node 18 with
  ERR_REQUIRE_ESM on `next-auth/jwt`): `.nvmrc` added, so `nvm use` in the
  repo picks 22.
- [ ] `tests/unit/lib/agent-workspace/command-executor-runtime.test.ts` fails
  locally ("env: node: No such file or directory"); environment only.

## Models and routing

- [ ] Try the line-up in migration `901-mesd-model-catalog.sql` (Claude
  Haiku/Sonnet/Opus 5.5, GPT-6 Luna / 6.2 Sol / 6.3 Astra, Gemini 3.5
  Flash-Lite / 4 Hydrogen / 4 Neon) before it reaches QA.
- [ ] GPT-6 and Gemini 4 tiers rest on launch coverage, not a vendor spec
  table; confirm against the OpenAI and Google model pages. Gemini 4 Carbon
  (slower, deeper thinking) is the alternative high tier.
- [ ] Fill in GPT-6 and Gemini 4 costs (Admin → AI Models) from the vendors'
  price pages.
- [ ] Newer image models are available (`gpt-image-2`, Gemini Nano Banana
  2.1/3); the catalog keeps the ones verified to exist.
- [x] The router classifier works with Claude 5.x as the judge
  (`classifierCallOptions`: no `temperature`, no forced `tool_choice`, room for
  thinking). Gemini 3.5 Flash-Lite stays the judge.
- [ ] Nexus memory extraction/import still sends `temperature: 0`, which
  Claude 5.x rejects (memory is off anyway; see Known upstream gaps).
- [ ] Try Admin → Routing Review and the thumbs up/down on Nexus answers
  (migration 903). Feedback on an answer streamed in the current session maps
  to the conversation's latest answer, so the buttons show there only on the
  last answer; answers loaded from history are matched exactly.
- [ ] Admin → Activity Dashboard (upstream) lets admins open any Nexus
  conversation and read every message in full, with the user's name. Decided
  2026-12-21: leave as is for now; revisit after using it a while.
- [ ] Web fetch can't read www.multnomahesd.org: the site sits behind a
  Cloudflare bot challenge (`cf-mitigated: challenge`, HTTP 403 for any
  non-browser client). Ask the web team for a Cloudflare skip rule for AI
  Studio's outbound IP (the cluster's egress IP) once it's hosted.

## Privacy and compliance

- [x] HIPAA: AI Studio is not meant to be HIPAA compliant (decided
  2026-12-21; there is no OpenAI BAA). Vendor and AWS BAAs aren't needed.
  Staff are trained not to enter student/staff personal data, and the safety
  gate backs that up.
- [ ] Vertex AI: turn off prompt caching for the project (zero data retention).
- [ ] Gemini uses Vertex's `global` endpoint; decide whether US-only
  processing is required.
- [x] Retention decided: conversations 1 year, attachments 30 days (in the
  QA/prod ConfigMaps).
- [ ] Retention isn't enforced yet: upstream's sweep is an AWS Lambda. Run its
  AWS-free core (`infra/lambdas/nexus-conversation-retention/sweep.ts`) as a
  CronJob once file storage (Phase 3) exists.
- [x] Input safety without AWS: local personal-identifier gate, then OpenAI
  moderation (`SAFETY_PII_BLOCK`, `SAFETY_OPENAI_MODERATION`; see
  `docs/features/k12-content-safety.md`).
- [x] Admin on/off switches for both checks: Admin → Settings → Content
  safety (the env vars are the default until an admin saves a switch).
- [x] Student IDs: MESD uses Oregon SSIDs (10 digits). Caught when labeled
  ("SSID: …", "student ID …", 5–10 digits) or as two or more different bare
  10-digit numbers. A district's own format can be added as
  `SAFETY_STUDENT_ID_PATTERN` (a setting under Content Safety, or the env var).
- [ ] Confirm the SSID format with ODE's Consolidated Collections guide (it was
  taken from Infinite Campus's Oregon documentation).
- [ ] Try the safety gate in Nexus: an SSN, "DOB: 4/12/2014", two parent
  phone numbers should each be stopped with a notice; one email shouldn't.
- [ ] Moderation adds about a second to each new message. If that's
  noticeable, run it alongside the routing judge instead of before it.
- [ ] Names and addresses aren't caught. Option: a Microsoft Presidio sidecar
  (about 0.5–1 GB, 10–50 ms) that warns, with "send anyway".

## CTA cluster (Phase 2)

- [x] Gateway listeners for `aistudio-qa.apps.mesd.k12.or.us` and
  `aistudio.apps.mesd.k12.or.us` (cluster operator).
- [x] Databases, roles and extensions (vector, pg_trgm) on appdev-pg-test
  and appdev-pg-prod (2026-12-21).
- [ ] pgvector isn't in the `percona_postgres` Ansible role's packages: add it
  there so a rebuilt server keeps it.
- [x] Egress: no outbound blocks on the cluster (2026-12-21).
- [ ] Rotate the QA Anthropic API key (its value was printed into a Claude
  session on 2026-12-21), then update BitWarden and the QA Secret.
- [ ] QA and prod share one Vertex key and project (decided 2026-12-21).
  Revisit if QA use eats into prod's Vertex quota: a separate prod service
  account, or a prod project.
- [x] First QA deploy (2026-12-21, v1.0.0): 178/178 migrations, route
  accepted on ListenerSet apps-2. Building on a Mac needs Docker Desktop's
  Rosetta emulation on and ~16 GB for the Docker VM (build heap 6 GB).
- [ ] File storage: an S3 bucket per environment in the AppDev AWS account
  (decided 2026-12-21; the worker disks can't hold a Longhorn-backed store).
  Upstream's S3 code works unchanged. Setup and settings:
  `docs/guides/cta-object-storage.md`.
- [ ] Atrium artifact previews need a separate sandbox origin
  (`ATRIUM_SANDBOX_ORIGIN`; PSD serves `infra/sandbox-host/render.html` from
  CloudFront). Until then artifacts don't preview; documents are unaffected.
  Option: serve that page from its own hostname on the cluster.
- [ ] After the first deploy, try `readOnlyRootFilesystem: true`.
- [ ] Voice sessions end at the route's 900s timeout.

## Branding and admin

- [ ] Logo upload needs object storage (Phase 3). Until then, put the file in
  `public/branding/` and set `BRANDING_LOGO_URL` to its path.
- [ ] Sweep for leftover Peninsula / PSD text in pages we use.
- [ ] QA/prod: the first admin needs a one-time role grant in the database
  (SQL in `docs/guides/cta-cluster-deploy.md`).
- [ ] Students: when they're allowed, add `students.mesd.k12.or.us` to
  `AUTH_GOOGLE_ALLOWED_DOMAINS`. `AUTH_STUDENT_EMAIL_DOMAINS` (already set)
  gives them the student role.

## Known upstream gaps

- [ ] Nexus memory is hard-wired to Bedrock (Titan embeddings, extraction
  model) and AWS Comprehend, but it is **on**: migration 162 seeds
  `NEXUS_MEMORY_ENABLED=true`. Turn it off until replaced.
- [x] Embeddings on OpenAI text-embedding-3-small (2026-12-22, migration
  907): repository search, Decision Capture, memory. Search cutoff capped at
  0.3 (`EMBEDDING_MAX_SIMILARITY_THRESHOLD`); tune after real use.
- [x] Repository files, URLs and text, Nexus document attachments and
  assistant file inputs (2026-12-22, migration 908): upstream's content
  platform on, its Lambdas run in the content-worker Deployment with a
  Postgres queue (`docs/guides/cta-content-worker.md`).
- [ ] Content worker in QA: add `s3:GetObjectTagging` and
  `s3:PutObjectTagging` to both IAM users before deploying; delete the test
  repositories made on the legacy path.
- [x] OCR for scanned PDFs and images on our own server, and an identifier check
  on files before indexing, with its own admin switch (2026-12-23, migration 909).
- [ ] Decide on image captions (would send every picture to an AI vendor), and on
  pictures attached in a chat, which go to the model unchecked today.
- [ ] Published Atrium documents are embedded without the file check.
- [ ] Audio and video through AssemblyAI.
- [ ] Remove `lib/repositories/legacy-chunk-embeddings.ts` (907's save-time
  embedding) once the legacy path is confirmed unused.
- [ ] AWS dependency audit (2026-12-21): see
  `docs/guides/cta-aws-dependency-audit.md` for every feature that needs
  AWS on the cluster and the fix for each.
- [x] Upstream migrations 049, 053 and 083 inserted admin nav rows under a
  parent row (id 11) a fresh database doesn't have. Now guarded, so a new
  database migrates cleanly (all 178 files, verified on an empty database).
- [x] `scripts/db/run-migrations.ts` split `DO $$ … $$;` blocks apart and
  skipped the initial schema files; it now splits like psql and creates the
  schema on an empty database.
