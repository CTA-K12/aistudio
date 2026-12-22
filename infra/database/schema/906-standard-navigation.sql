-- 906: standard sidebar on a fresh database (fork only).
--
-- A database built from migrations alone gets upstream's 2024 menu from
-- 005-initial-data.sql ("Chat" -> /chat and "Architect" -> /architect, both
-- routes long gone) plus flat rows from later migrations, and no Dashboard or
-- Nexus. Upstream's own environments were arranged by hand; the layout they
-- use is the one in scripts/db/seed-local.sql. Bring a fresh database to that
-- layout. Atrium and Skills (added by later migrations, not in the seed) stay
-- top-level after Utilities.
--
-- Additive and keyed by link or section label, so running it twice changes
-- nothing. No DO $$ blocks (the local statement splitter can't parse them).
--
-- Assistant Architect's capability row is created by the app's boot-time
-- capability sync. On a database the app has never started against, the menu
-- row is inserted ungated (capability_id NULL); the page itself still checks
-- the capability.

-- 1) Remove the dead links. navigation_item_roles has no FK: clear it first.
DELETE FROM navigation_item_roles
WHERE navigation_item_id IN (
  SELECT id FROM navigation_items WHERE link IN ('/chat', '/architect')
);
DELETE FROM navigation_items WHERE link IN ('/chat', '/architect');

-- 2) Dashboard and Nexus.
INSERT INTO navigation_items (label, icon, link, position, type, is_active, description)
SELECT 'Dashboard', 'IconHome', '/dashboard', 0, 'link', true, ''
WHERE NOT EXISTS (SELECT 1 FROM navigation_items WHERE link = '/dashboard');

INSERT INTO navigation_items (label, icon, link, position, type, is_active, description)
SELECT 'Nexus', 'IconRobot', '/nexus', 10, 'link', true, ''
WHERE NOT EXISTS (SELECT 1 FROM navigation_items WHERE link = '/nexus');

-- 3) Sections. Empty ones are hidden by the navigation API; published
--    assistants are placed in them.
INSERT INTO navigation_items (label, icon, link, position, type, is_active)
SELECT v.label, v.icon, NULL, v.position, 'section', true
FROM (VALUES
  ('Instructional', 'IconChalkboard', 20),
  ('Operational', 'IconBuildingBank', 30),
  ('Administrative', 'IconBriefcase', 40),
  ('Experiments', 'IconFlask', 50),
  ('Utilities', 'IconTools', 60)
) AS v(label, icon, position)
WHERE NOT EXISTS (
  SELECT 1 FROM navigation_items n WHERE n.type = 'section' AND n.label = v.label
);

-- 4) Utilities: Assistant Architect, Model Compare, Repositories, Decision
--    Capture.
INSERT INTO navigation_items (label, icon, link, parent_id, capability_id, position, type, is_active)
SELECT 'Assistant Architect', 'IconBraces', '/utilities/assistant-architect',
       (SELECT id FROM navigation_items WHERE type = 'section' AND label = 'Utilities' ORDER BY id LIMIT 1),
       (SELECT id FROM capabilities WHERE identifier = 'assistant-architect'),
       10, 'link', true
WHERE NOT EXISTS (SELECT 1 FROM navigation_items WHERE link = '/utilities/assistant-architect');

UPDATE navigation_items
SET parent_id = (SELECT id FROM navigation_items WHERE type = 'section' AND label = 'Utilities' ORDER BY id LIMIT 1),
    position = CASE link
      WHEN '/compare' THEN 20
      WHEN '/repositories' THEN 30
      WHEN '/nexus/decision-capture' THEN 40
    END,
    -- 015 made Model Compare administrator-only; the model-compare capability
    -- (administrator and staff by default) is the gate, as in the seed.
    requires_role = CASE WHEN link = '/compare' THEN NULL ELSE requires_role END
WHERE parent_id IS NULL
  AND link IN ('/compare', '/repositories', '/nexus/decision-capture');

-- 5) Instructional: Rooms (staff) and My Rooms (students).
UPDATE navigation_items
SET parent_id = (SELECT id FROM navigation_items WHERE type = 'section' AND label = 'Instructional' ORDER BY id LIMIT 1),
    position = CASE link WHEN '/rooms/manage' THEN 10 ELSE 20 END
WHERE parent_id IS NULL
  AND link IN ('/rooms/manage', '/rooms');

-- 6) Top-level order after the sections.
UPDATE navigation_items SET position = 62 WHERE parent_id IS NULL AND link = '/atrium';
UPDATE navigation_items SET position = 64 WHERE parent_id IS NULL AND link = '/skills';
UPDATE navigation_items SET position = 70 WHERE parent_id IS NULL AND link = '/ideas';
UPDATE navigation_items SET position = 80 WHERE parent_id IS NULL AND link = '/admin';
