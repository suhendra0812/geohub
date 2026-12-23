-- Accent color of the organization: buttons, links, the GeoHub mark. The name of
-- one of the choices in routes/branding.rs; empty means the default (emerald).
ALTER TABLE org_branding ADD COLUMN accent TEXT NOT NULL DEFAULT '';
