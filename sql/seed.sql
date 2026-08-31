-- GeoHub Portal seed data (idempotent)
-- Run by the backend on startup.
-- Only the default admin account and the portal organization are seeded.
-- All other sample content (users, assets, teams, dashboards, notifications, activity)
-- has been removed.

-- Default admin account
-- Password defaults to: geohub2024
INSERT INTO users (id, username, email, password_hash, display_name, access_level, is_active)
VALUES
    ('00000000-0000-0000-0000-000000000001','suhendra','suhendra@geohub.id','$2b$10$rDd2r2q910abFTU.JtzjceLei.IkFAHlhIrPAcbg9gkCjbR9pF/ES','Suhendra','admin',TRUE)
ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash;

INSERT INTO user_roles (user_id, role_id)
SELECT u.id, r.id FROM users u, roles r
WHERE u.username = 'suhendra' AND r.name = 'admin'
ON CONFLICT DO NOTHING;

-- Organization
INSERT INTO organizations (id, name, description, location, website, founded, logo_emoji, storage_used_bytes)
VALUES (
    '10000000-0000-0000-0000-000000000001','GeoHub Indonesia',
    'Platform geospasial terpadu untuk pemerintah, lembaga riset, dan publik Indonesia.',
    'Jakarta, Indonesia','https://geohub.id','15 Januari 2024','🌐',4509715661
)
ON CONFLICT (id) DO NOTHING;
