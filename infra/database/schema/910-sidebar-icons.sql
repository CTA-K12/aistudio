-- 910: sidebar icons for Ideas and Admin on a fresh database (fork only).
--
-- 005-initial-data.sql stores icon names from an older icon set ('Lightbulb',
-- 'Settings'). The sidebar doesn't know them and falls back to the house icon.
-- Use the icons upstream's own menu uses (scripts/db/seed-local.sql).
--
-- Only the old names are replaced, so an icon chosen in Admin -> Navigation is
-- kept, and running this twice changes nothing.

UPDATE navigation_items SET icon = 'IconBulb'
WHERE link = '/ideas' AND icon = 'Lightbulb';

UPDATE navigation_items SET icon = 'IconShield'
WHERE link = '/admin' AND icon = 'Settings';
