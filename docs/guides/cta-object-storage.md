# File storage on the CTA cluster

AI Studio stores files through the S3 API: uploads, generated images and
documents, Atrium content, the logo, Skills. On the CTA cluster that is an
S3 bucket in the AppDev AWS account, one per environment, used by upstream's
S3 code unchanged (decided 2026-12-21). The audit in
`cta-aws-dependency-audit.md` lists what it fixes.

Why not in the cluster: a store on Longhorn needs three copies of every
volume, and the worker disks (195 GB, 163 GB free, 25% kept in reserve) can't
hold that. MinIO's community edition is also in maintenance mode.

## Set up in the AppDev account (per environment)

- **Bucket** `cta-appdev-aistudio-qa-documents` /
  `cta-appdev-aistudio-prod-documents`, in `us-west-2` (created 2026-12-21;
  IAM keys in BitWarden as `aws-svc-appdev-aistudio-qa` / `-prod`):
  - Block Public Access on; default encryption on.
  - Versioning on, with a lifecycle rule that expires noncurrent versions
    after 30 days. (The app also removes versions itself when it deletes a
    repository.)
- **CORS** (browsers upload and download with presigned URLs):
  origin = the app URL (`https://aistudio-qa.apps.mesd.k12.or.us`, or
  prod's); methods GET, PUT, POST, HEAD; headers `*`; expose `ETag`.
- **IAM user** limited to that bucket, with access keys (rotate them on a
  schedule). Actions: `s3:GetObject`, `s3:GetObjectVersion`,
  `s3:PutObject`, `s3:DeleteObject`, `s3:DeleteObjectVersion`,
  `s3:ListBucket`, `s3:ListBucketVersions`, `s3:AbortMultipartUpload`,
  `s3:ListMultipartUploadParts`, `s3:GetObjectTagging`, `s3:PutObjectTagging`
  (the last two since 2026-12-22, for the content worker: repository uploads
  are tagged until processed). No bucket creation: the app only creates a
  bucket when the one it's given doesn't exist.

## App configuration

ConfigMap (commented block in `.k8s/aistudio-{qa,prod}-env-configmap.yaml.dist`):

| Key | Value |
|---|---|
| `AWS_REGION` | `us-west-2` |
| `DOCUMENTS_BUCKET_NAME` | the bucket name |

Secret: `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` (the IAM user's keys).

The `AWS_REGION` *setting* (Admin → Settings, category storage) must be empty
or `us-west-2`: a database setting wins over the environment variable, and
upstream seeds it as `us-east-1`. Migration 905 clears that seed. With the
wrong region, S3 calls fail as "UnknownError" (S3 answers with a redirect).

Nothing else changes: the browser policy (CSP) already allows
`*.amazonaws.com`, and the SDK picks up the keys from the environment.

## Checking it

After applying the ConfigMap and Secret and restarting the pod:

1. Admin → Settings → Branding: upload a logo; it shows in the header.
2. Nexus: ask an image model for a picture; it displays and is still there
   after a reload.
3. Nexus: "make me a short Word document about …"; the download works.
4. Atrium: create a document, save a version, open the published page.
5. Repositories: create one and delete it.

Uploading files into repositories and attaching documents in Nexus also need
the content worker (`cta-content-worker.md`).
