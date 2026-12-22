-- 905: S3 region from the environment (fork only).
--
-- Upstream's 005-initial-data.sql seeds the AWS_REGION setting as us-east-1,
-- and a database setting wins over the environment variable. Our buckets are
-- in us-west-2 (AWS_REGION in each environment's ConfigMap), so S3 calls went
-- to the wrong region and failed: S3 answers with a redirect, logged as
-- "UnknownError". Clear the seeded value so the ConfigMap decides. A region an
-- admin set on purpose (anything but the seed) is kept.

UPDATE settings
SET value = NULL, updated_at = NOW()
WHERE key = 'AWS_REGION' AND value = 'us-east-1';
