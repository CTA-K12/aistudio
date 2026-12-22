-- 904: MESD branding settings rows (fork only).
--
-- System Settings lists only settings that have a row, and upstream ships no
-- branding rows, so a new database showed just the logo (from 902) and used
-- code defaults for the rest: "Your Organization" as the org name. Seed the
-- rows with MESD's values so they show under Branding and admins can edit
-- them. A row that already exists is left alone.
--
-- BRANDING_APP_URL is not seeded: it differs between QA and prod, and when it
-- is unset the app uses NEXT_PUBLIC_APP_URL from each environment's ConfigMap.

INSERT INTO settings (key, value, description, category, is_secret)
VALUES
    ('BRANDING_ORG_NAME', 'MESD',
     'Organization name displayed across the application', 'branding', false),
    ('BRANDING_APP_NAME', 'AI Studio',
     'Application name displayed in titles and headers', 'branding', false),
    ('BRANDING_PRIMARY_COLOR', '#1B365D',
     'Primary brand color as hex value (e.g., #1B365D)', 'branding', false),
    ('BRANDING_SUPPORT_URL', 'https://cascadetech.freshservice.com',
     'Organization website or support URL', 'branding', false)
ON CONFLICT (key) DO NOTHING;
