-- Per-organization branding: the app name, logo and home-page hero that
-- replace the GeoHub defaults. Images are small and served publicly (the
-- sign-in page shows them), so they live here rather than in object storage.
CREATE TABLE org_branding (
    org_id          UUID PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
    app_name        TEXT NOT NULL DEFAULT '' CHECK (char_length(app_name) <= 40),
    hero_title      TEXT NOT NULL DEFAULT '' CHECK (char_length(hero_title) <= 120),
    hero_subtitle   TEXT NOT NULL DEFAULT '' CHECK (char_length(hero_subtitle) <= 300),
    -- Off when the logo already contains the name (a wordmark).
    show_app_name   BOOLEAN NOT NULL DEFAULT true,
    logo            BYTEA,
    logo_type       TEXT,
    hero_image      BYTEA,
    hero_image_type TEXT,
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER org_branding_touch BEFORE UPDATE ON org_branding FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
