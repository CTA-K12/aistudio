-- 902: neutral default logo (fork only).
--
-- Upstream's default BRANDING_LOGO_URL is /logo.png, Peninsula School
-- District's seal, which then appears beside our own org name in every page
-- header. Point the default at a neutral placeholder instead. Only a logo
-- still on upstream's default (or empty) changes; an uploaded or custom logo
-- is kept. Admins replace it in System Settings -> Branding.

INSERT INTO settings (key, value, description, category, is_secret)
VALUES (
    'BRANDING_LOGO_URL',
    '/branding/ai-studio-mark.png',
    'Logo shown in the navigation and page headers',
    'branding',
    false
)
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
WHERE settings.value IS NULL OR settings.value IN ('', '/logo.png');
