# Deploying to the CTA cluster (QA and prod)

AI Studio runs on the CTA on-prem Kubernetes cluster like ACCESS and ORMed2:
images in Harbor, the `appdev` namespace, an Envoy Gateway `HTTPRoute`, and a
Percona PostgreSQL 17 database (pg_tde) on `appdev-pg-test` (QA) or
`appdev-pg-prod` (prod). No AWS service is involved.

| | QA | Prod |
|---|---|---|
| URL | `https://aistudio-qa.apps.mesd.k12.or.us` | `https://aistudio.apps.mesd.k12.or.us` |
| Database | `aistudio_qa` on appdev-pg-test | `aistudio` on appdev-pg-prod |
| Manifests | `.k8s/aistudio-qa-*` | `.k8s/aistudio-prod-*` |

Every deploy after setup is one command: `./bin/deploy.sh qa` (or `prod`).

## One-time setup

### 1. Cluster operator

- **Gateway listeners** (done): `aistudio-qa-mesd-https`
  (hostname `aistudio-qa.apps.mesd.k12.or.us`) and `aistudio-mesd-https`
  (`aistudio.apps.mesd.k12.or.us`) on the ListenerSet `apps-2` in namespace
  `default`, admitting routes from `appdev`. The HTTPRoute's `parentRefs` in
  `.k8s/aistudio-<env>-deployment.yaml` name that ListenerSet and listener.
- **pgvector on both Postgres servers.** The `percona_postgres` Ansible role
  installs server, contrib, pg_tde and pgaudit, but not pgvector, and AI
  Studio's migrations create `vector` columns. Add Percona's pgvector package
  for PostgreSQL 17 to `pg_packages`. Then test it on appdev-pg-test before
  prod: create a `tde_heap` table with a `vector` column and an HNSW index,
  insert rows, query them, and restart the server. pgvector indexes on
  encrypted tables are the combination nobody here has run yet.
- **Egress** from the cluster to `api.anthropic.com`, `api.openai.com`,
  `aiplatform.googleapis.com`, `oauth2.googleapis.com` and `accounts.google.com`.

### 2. Database (DBA, as a superuser)

```sql
-- on appdev-pg-test (QA); in prod the role and database are both "aistudio", on appdev-pg-prod
CREATE ROLE aistudio_qa LOGIN PASSWORD '...';          -- password into BitWarden
CREATE DATABASE aistudio_qa OWNER aistudio_qa;          -- inherits pg_tde from template1
\c aistudio_qa
CREATE EXTENSION IF NOT EXISTS vector;                   -- needs superuser
CREATE EXTENSION IF NOT EXISTS pg_trgm;
```

The migrations' own `CREATE EXTENSION IF NOT EXISTS` then do nothing. The
first migration run creates the whole schema on the empty database (the
initial setup files 001–005, then every migration).

### 3. Google

- Add `https://aistudio-qa.apps.mesd.k12.or.us/api/auth/callback/google` (and
  the prod one) to the OAuth client's redirect URIs. Use a separate prod
  client if you keep testing and prod apart.
- The Vertex AI service account key goes into a Secret (next step). Use one
  key per environment, or at least one per Google Cloud project.

### 4. ConfigMap and Secrets

```bash
cp .k8s/aistudio-qa-env-configmap.yaml.dist .k8s/aistudio-qa-env-configmap.yaml
cp .k8s/aistudio-qa-secrets.yaml.dist       .k8s/aistudio-qa-secrets.yaml
# fill both in (secrets from BitWarden); the copies are gitignored
kctl-new apply -f .k8s/aistudio-qa-env-configmap.yaml
kctl-new apply -f .k8s/aistudio-qa-secrets.yaml
kctl-new -n appdev create secret generic aistudio-qa-vertex \
  --from-file=vertex-sa.json=/path/to/vertex-key.json
```

`DATABASE_URL` points at the Postgres server's DNS name. `DB_SSL=verify-full`
(in the ConfigMap) makes the app check the server certificate against the
system CA store, as ACCESS does with `sslmode=verify-full`.

### 5. First deploy, then the first admin

```bash
docker login appdev-registry.apps.cascadetech.org
./bin/deploy.sh qa --dry-run     # check what it will do
./bin/deploy.sh qa
```

Sign in once with the account that should be the first admin, then give it the
role (later admins can be managed in Admin → User Management):

```sql
INSERT INTO user_roles (user_id, role_id, source)
SELECT u.id, r.id, 'manual' FROM users u, roles r
 WHERE u.email = 'someone@cascadetech.org' AND r.name = 'administrator'
ON CONFLICT DO NOTHING;
UPDATE users SET role_version = COALESCE(role_version, 0) + 1
 WHERE email = 'someone@cascadetech.org';
```

## What a deploy does

`bin/deploy.sh <env>`:

1. builds the web image (`Dockerfile`, for `linux/amd64`, with that
   environment's `NEXT_PUBLIC_APP_URL` compiled in) and the migration image
   (`Dockerfile.migrate`);
2. pushes both to Harbor with the next version tag;
3. writes the tag into `.k8s/aistudio-<env>-deployment.yaml` and
   `-migrate-job.yaml` (the version source of truth, so commit them after);
4. runs the migration Job and waits for it. If it fails, the script stops and
   the running version is unchanged;
5. applies the Deployment/Service/HTTPRoute and waits for the rollout.

Prod refuses to deploy from a dirty working tree and asks for a typed
confirmation.

## How the pod runs

- **PodSecurity "restricted":** uid/gid 1001 (the image's `nextjs` user),
  no privilege escalation, all capabilities dropped. The image's root
  entrypoint (it `chown`s ECS volumes) is skipped: `command` starts
  `node voice-server.js` directly, and `/tmp` and `/app/.next/cache` are
  `emptyDir`s.
- **Probes:** startup and readiness use `/api/healthz`, which stays
  "starting" until the database schema matches the code. Liveness is TCP only,
  so a database blip does not restart the pod.
- **Timeouts:** Envoy Gateway's default is 15 seconds, which would cut every AI
  answer. The routes that stream (`/api/nexus`, `/api/assistant-architect`,
  `/api/v1`, `/api/compare*`, `/api/mcp`) get 900s, everything else 120s.
  Voice sessions through `/api/nexus/voice` end at 15 minutes as a result.

## Not done yet

- **Retention sweep.** Conversations should be deleted after a year and
  attachments after 30 days (`NEXUS_CONVERSATION_RETENTION_DAYS`,
  `NEXUS_ATTACHMENT_RETENTION_DAYS` in the ConfigMap). Upstream runs the sweep
  as an AWS Lambda (`infra/lambdas/nexus-conversation-retention`). Its logic is
  separated from AWS (`sweep.ts`), so a CronJob can reuse it once file storage
  (Phase 3) exists. Until then nothing is deleted automatically.
- **File uploads** (Phase 3): an S3-compatible store on Longhorn.
- **`readOnlyRootFilesystem`** is not set yet; try it after the first QA
  deploy shows which other paths Next.js writes to.
