-- 909: read scanned PDFs and images on the server (fork only).
--
-- Migration 908 switched OCR off because the cluster has no Textract. The
-- content worker now reads scans itself with Tesseract
-- (infra/cluster/content-worker/local-ocr.ts), so upstream's default is back.

UPDATE settings
SET value = 'auto', updated_at = NOW()
WHERE key = 'CONTENT_OCR_STRATEGY' AND value = 'disabled';
