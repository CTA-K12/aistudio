# Direct Google sign-in and direct Anthropic (no AWS)

AI Studio was built to sign in through AWS Cognito and to reach Claude through
Amazon Bedrock. A deployment that does not run on AWS can instead:

- sign in directly with **Google Workspace** (`AUTH_PROVIDER=google`), and
- call **Claude on Anthropic's own API** (provider `anthropic`).

Both are opt-in. With neither set, the app behaves exactly as before
(`AUTH_PROVIDER` defaults to `cognito`, and the `amazon-bedrock` provider is unchanged).

## Google sign-in

### 1. Create the OAuth client (Google Cloud console)

1. Pick or create a Google Cloud project owned by your Workspace.
2. **APIs & Services → OAuth consent screen**: user type **Internal** if every
   allowed domain is in this one Workspace; **External** if staff sign in from
   more than one Workspace (the app's domain allow-list is then the only gate,
   so it must be set). Scopes: `openid`, `email`, `profile`. Nothing else is
   needed.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID**,
   type **Web application**. Add one **Authorized redirect URI** per environment:
   - `http://localhost:3000/api/auth/callback/google` (local dev)
   - `https://<qa-host>/api/auth/callback/google`
   - `https://<prod-host>/api/auth/callback/google`
4. Copy the client ID and secret into your secret store.

### 2. Configure the app

```bash
AUTH_PROVIDER=google
AUTH_URL=https://<this-environment's-host>
AUTH_SECRET=<openssl rand -base64 32>
AUTH_GOOGLE_ID=<client id>.apps.googleusercontent.com
AUTH_GOOGLE_SECRET=<client secret>
AUTH_GOOGLE_ALLOWED_DOMAINS=example.org        # comma-separated
```

`AUTH_GOOGLE_ALLOWED_DOMAINS` is **required**: with it empty, nobody can sign in
(fail-closed). The Cognito variables are not needed. `/api/health` checks for the
Google set when `AUTH_PROVIDER=google`.

### How it behaves

- **Who can sign in:** the Google ID token must have `email_verified: true`, and
  both its `hd` (hosted domain) claim and the email's domain must be on the
  allow-list (`lib/auth/auth-provider.ts`). Domains match whole, never by
  suffix, so a `students.` sub-domain is refused unless it is listed itself.
  Consumer Gmail accounts have no `hd` and are refused. A refused sign-in lands
  on `/auth/error?error=AccessDenied`. With one allowed domain, Google's account
  picker is pre-filtered to it (`hd`); with several, it shows every account.
- **Users and roles:** unchanged. The first sign-in creates the user
  (just-in-time); Google's stable account ID is stored in `users.cognito_sub`,
  which is just "the identity provider's subject" despite the name. An existing
  user row with the same email is linked instead of duplicated. New users get
  the default role from `lib/auth/default-role.ts`: with
  `AUTH_STUDENT_EMAIL_DOMAINS` set (e.g. `students.example.org`), accounts on
  those domains get `student` and everyone else `staff`; unset, upstream's
  rule applies (all-digit usernames → `student`). A student domain must also
  be on `AUTH_GOOGLE_ALLOWED_DOMAINS` before students can sign in at all.
- **Staying signed in:** Google asks for consent once per user (unless an
  admin has marked the app trusted, when it never asks); after that, a user
  already signed in to Google goes straight through. The app session lasts
  `SESSION_MAX_AGE` (default 24h) from sign-in and is not tied to Google's
  one-hour tokens, so no refresh token is requested or stored. When the session
  ends, the next sign-in is again silent while the Google session is active.
- **Signing out:** Google has no relying-party logout, so sign-out ends the AI
  Studio session only; the user stays signed in to Google.

### What does not work without Cognito

Features that pass the user's Cognito token to Peninsula's own services do not
apply to a Google deployment: the agent platform's `/agent-connect-data`
refresh-token capture and the PSD data MCP server passthrough. They were AWS
AgentCore features and are not part of a Google/on-prem deployment.

## Claude on the Anthropic API

1. Create an API key in the Anthropic Console. Confirm the organization's
   data-retention and privacy terms meet your policy before staff use it.
2. Set it in **Admin → Settings → AI providers → `ANTHROPIC_API_KEY`** (stored in
   the database), or as the `ANTHROPIC_API_KEY` environment variable (used when
   the setting is empty).
3. In **Admin → Models**, add models with provider **Anthropic** and Anthropic's
   model IDs (for example `claude-sonnet-4-5`), not Bedrock's
   `us.anthropic.…` IDs. The adapter refuses Bedrock-style IDs.

The `anthropic` provider shares the Bedrock Claude adapter's model table
(timeouts, capability flags, cost estimates, 32K default output cap), takes part
in routing and provider fallback, and can receive PDF attachments the same way
Bedrock Claude does. See `lib/streaming/provider-adapters/anthropic-adapter.ts`.

## Only the providers you use (`AI_PROVIDERS`)

Upstream treats Amazon Bedrock as always available. A deployment without AWS
should list the providers it really uses:

```bash
AI_PROVIDERS=anthropic,openai,google
```

Unset keeps upstream's behavior (every provider). When set
(`lib/ai/enabled-providers.ts`):

- **Admin → AI Models** offers only these providers, and hides model rows
  for any other provider (they could never run here).
- Routing skips other providers, and the provider factory refuses them with
  a configuration error, so a leftover Bedrock row fails loudly instead of
  quietly trying AWS.

Migration `901-mesd-model-catalog.sql` sets the catalog: Claude, GPT and
Gemini with explicit light/medium/high tiers, and switches off or deletes
rows this deployment cannot reach. `bun run db:mesd-models` re-applies it
locally. Re-run it after `bun run db:seed` or a `git push`,
whose E2E hook re-seeds the local model table with upstream's list.

## Gemini on Vertex AI (no AWS)

Upstream reaches Vertex AI through AWS workload identity federation, which only
works on AWS. Elsewhere, set `GOOGLE_VERTEX_AUTH=adc` and the app uses Google
Application Default Credentials instead (`lib/ai/google-provider.ts`); it wins
over both the AWS variables and the `GOOGLE_API_KEY` setting.

1. In a Google Cloud project with billing linked, enable the **Vertex AI API**
   (`aiplatform.googleapis.com`).
2. Create a service account (e.g. `aistudio-vertex`) and grant it **Vertex AI
   User** (`roles/aiplatform.user`) on that project only.
3. Create a JSON key for it. If the organization policy
   `iam.disableServiceAccountKeyCreation` blocks this, an org admin must allow
   keys for this one project.
4. Configure the app:

```bash
GOOGLE_VERTEX_AUTH=adc
GOOGLE_VERTEX_PROJECT_ID=<project id, not the display name>
GOOGLE_APPLICATION_CREDENTIALS=/absolute/path/to/key.json   # keep it outside the repo
```

In Kubernetes, store the key as a Secret, mount it as a file, and point
`GOOGLE_APPLICATION_CREDENTIALS` at the mounted path. Chat and image models use
the `global` location; Gemini Live uses `us`. In **Admin → Models**, Gemini
models keep provider **Google** and Google's model IDs.

With `GOOGLE_VERTEX_AUTH=adc` and no key file, the credentials of
`gcloud auth application-default login` are used, which is handy on a laptop
with the Google Cloud CLI installed.

## Fork migrations

Fork-only migrations are numbered **900+** (e.g.
`900-anthropic-api-key-setting.sql`) so they never collide with upstream's
sequential numbers. The run order comes from `migrationFiles` in
`infra/database/migrations.json`, not from the number.
