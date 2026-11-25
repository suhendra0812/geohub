-- GeoHub v1 schema.
-- Conventions: UUID PKs, TIMESTAMPTZ, EPSG:4326 storage, JSONB for flexible config.

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE OR REPLACE FUNCTION touch_updated_at() RETURNS trigger AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END;
$$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------- organisation
CREATE TABLE organizations (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug                TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
    name                TEXT NOT NULL,
    description         TEXT NOT NULL DEFAULT '',
    settings            JSONB NOT NULL DEFAULT '{}'::jsonb,
    storage_quota_bytes BIGINT NOT NULL DEFAULT 10737418240,
    storage_used_bytes  BIGINT NOT NULL DEFAULT 0,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER organizations_touch BEFORE UPDATE ON organizations FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE users (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id              UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    username            TEXT NOT NULL UNIQUE CHECK (username ~ '^[A-Za-z0-9._-]{3,64}$'),
    email               TEXT NOT NULL UNIQUE,
    display_name        TEXT NOT NULL,
    password_hash       TEXT NOT NULL,
    role                TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('viewer','member','publisher','admin')),
    privileges_granted  TEXT[] NOT NULL DEFAULT '{}',
    privileges_revoked  TEXT[] NOT NULL DEFAULT '{}',
    is_active           BOOLEAN NOT NULL DEFAULT TRUE,
    failed_logins       INT NOT NULL DEFAULT 0,
    locked_until        TIMESTAMPTZ,
    password_changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_login_at       TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX users_org_idx ON users(org_id);
CREATE TRIGGER users_touch BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- Refresh-token sessions (one row per device). Only a SHA-256 of the token is stored.
CREATE TABLE sessions (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash    BYTEA NOT NULL UNIQUE,
    user_agent    TEXT NOT NULL DEFAULT '',
    ip            TEXT NOT NULL DEFAULT '',
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_used_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at    TIMESTAMPTZ NOT NULL,
    revoked_at    TIMESTAMPTZ
);
CREATE INDEX sessions_user_idx ON sessions(user_id) WHERE revoked_at IS NULL;

-- Personal API keys (ghk_...). Shown once; only SHA-256 stored.
CREATE TABLE api_keys (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name          TEXT NOT NULL,
    prefix        TEXT NOT NULL,
    key_hash      BYTEA NOT NULL UNIQUE,
    read_only     BOOLEAN NOT NULL DEFAULT TRUE,
    expires_at    TIMESTAMPTZ,
    last_used_at  TIMESTAMPTZ,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    revoked_at    TIMESTAMPTZ
);
CREATE INDEX api_keys_user_idx ON api_keys(user_id);

-- ---------------------------------------------------------------- teams
CREATE TABLE teams (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id      UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    access      TEXT NOT NULL DEFAULT 'org' CHECK (access IN ('private','org','public')),
    -- open: org members may join themselves; closed: managers add members.
    open        BOOLEAN NOT NULL DEFAULT FALSE,
    owner_id    UUID REFERENCES users(id) ON DELETE SET NULL,
    tags        TEXT[] NOT NULL DEFAULT '{}',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX teams_org_idx ON teams(org_id);
CREATE TRIGGER teams_touch BEFORE UPDATE ON teams FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE team_members (
    team_id   UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    user_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role      TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member','manager')),
    joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (team_id, user_id)
);
CREATE INDEX team_members_user_idx ON team_members(user_id);

-- ---------------------------------------------------------------- assets (content)
-- One table for every kind of content: maps, datasets (hosted features),
-- services (OGC/XYZ), tile packages, files, apps and forms.
CREATE TABLE assets (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id        UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    owner_id      UUID REFERENCES users(id) ON DELETE SET NULL,
    asset_type    TEXT NOT NULL CHECK (asset_type IN ('map','dataset','service','tile','file','app','form')),
    title         TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
    description   TEXT NOT NULL DEFAULT '',
    tags          TEXT[] NOT NULL DEFAULT '{}',
    access        TEXT NOT NULL DEFAULT 'private' CHECK (access IN ('private','org','public')),
    config        JSONB NOT NULL DEFAULT '{}'::jsonb,
    extent        GEOMETRY(Geometry, 4326),
    storage_key   TEXT,
    size_bytes    BIGINT NOT NULL DEFAULT 0,
    content_type  TEXT,
    thumbnail_key TEXT,
    view_count    BIGINT NOT NULL DEFAULT 0,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    search        tsvector
);
CREATE INDEX assets_org_idx ON assets(org_id, updated_at DESC);
CREATE INDEX assets_owner_idx ON assets(owner_id);
CREATE INDEX assets_type_idx ON assets(asset_type);
CREATE INDEX assets_search_idx ON assets USING GIN (search);
CREATE INDEX assets_extent_idx ON assets USING GIST (extent);
CREATE TRIGGER assets_touch BEFORE UPDATE ON assets FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
CREATE OR REPLACE FUNCTION assets_search_update() RETURNS trigger AS $$
BEGIN
    NEW.search :=
        setweight(to_tsvector('simple', coalesce(NEW.title, '')), 'A') ||
        setweight(to_tsvector('simple', array_to_string(NEW.tags, ' ')), 'B') ||
        setweight(to_tsvector('simple', coalesce(NEW.description, '')), 'C');
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER assets_search BEFORE INSERT OR UPDATE OF title, tags, description ON assets
    FOR EACH ROW EXECUTE FUNCTION assets_search_update();

CREATE TABLE asset_shares (
    asset_id       UUID NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    principal_type TEXT NOT NULL CHECK (principal_type IN ('user','team')),
    principal_id   UUID NOT NULL,
    permission     TEXT NOT NULL CHECK (permission IN ('view','edit','manage')),
    expires_at     TIMESTAMPTZ,
    granted_by     UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (asset_id, principal_type, principal_id)
);
CREATE INDEX asset_shares_principal_idx ON asset_shares(principal_type, principal_id);

-- Conditional FK: principal_id must reference users or teams.
CREATE OR REPLACE FUNCTION asset_shares_check_principal() RETURNS trigger AS $$
BEGIN
    IF NEW.principal_type = 'user' AND NOT EXISTS (SELECT 1 FROM users WHERE id = NEW.principal_id) THEN
        RAISE EXCEPTION 'unknown user %', NEW.principal_id USING ERRCODE = '23503';
    ELSIF NEW.principal_type = 'team' AND NOT EXISTS (SELECT 1 FROM teams WHERE id = NEW.principal_id) THEN
        RAISE EXCEPTION 'unknown team %', NEW.principal_id USING ERRCODE = '23503';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER asset_shares_principal BEFORE INSERT OR UPDATE ON asset_shares FOR EACH ROW EXECUTE FUNCTION asset_shares_check_principal();
CREATE OR REPLACE FUNCTION cleanup_principal_shares() RETURNS trigger AS $$
BEGIN
    DELETE FROM asset_shares WHERE principal_type = TG_ARGV[0] AND principal_id = OLD.id;
    RETURN OLD;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER users_cleanup_shares AFTER DELETE ON users FOR EACH ROW EXECUTE FUNCTION cleanup_principal_shares('user');
CREATE TRIGGER teams_cleanup_shares AFTER DELETE ON teams FOR EACH ROW EXECUTE FUNCTION cleanup_principal_shares('team');

-- Row/field-level policies for dataset assets (see crates/policy).
CREATE TABLE asset_policies (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    asset_id   UUID NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    name       TEXT NOT NULL,
    rule       JSONB NOT NULL,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX asset_policies_asset_idx ON asset_policies(asset_id);

CREATE TABLE favorites (
    user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    asset_id   UUID NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, asset_id)
);

-- ---------------------------------------------------------------- features (hosted data)
-- All hosted vector data lives in one table keyed by asset. `seq` is a global,
-- monotonically increasing change counter used as the offline sync cursor.
CREATE SEQUENCE feature_seq;
CREATE TABLE features (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    asset_id   UUID NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    geom       GEOMETRY(Geometry, 4326),
    props      JSONB NOT NULL DEFAULT '{}'::jsonb,
    version    INT NOT NULL DEFAULT 1,
    seq        BIGINT NOT NULL DEFAULT nextval('feature_seq'),
    deleted    BOOLEAN NOT NULL DEFAULT FALSE,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX features_asset_seq_idx ON features(asset_id, seq);
CREATE INDEX features_live_geom_idx ON features USING GIST (geom) WHERE NOT deleted;
CREATE INDEX features_asset_live_idx ON features(asset_id) WHERE NOT deleted;

CREATE OR REPLACE FUNCTION features_bump() RETURNS trigger AS $$
BEGIN
    NEW.seq := nextval('feature_seq');
    NEW.version := OLD.version + 1;
    NEW.updated_at := now();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER features_bump BEFORE UPDATE ON features FOR EACH ROW EXECUTE FUNCTION features_bump();

-- Files attached to features (photos, audio, documents) live in object storage.
CREATE TABLE attachments (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    asset_id     UUID NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    feature_id   UUID REFERENCES features(id) ON DELETE CASCADE,
    storage_key  TEXT NOT NULL UNIQUE,
    filename     TEXT NOT NULL,
    content_type TEXT NOT NULL,
    size_bytes   BIGINT NOT NULL DEFAULT 0,
    status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','ready')),
    created_by   UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX attachments_feature_idx ON attachments(feature_id);

-- ---------------------------------------------------------------- audit (append-only)
CREATE TABLE audit_log (
    id          BIGSERIAL PRIMARY KEY,
    org_id      UUID,
    actor_id    UUID,
    actor_name  TEXT NOT NULL DEFAULT '',
    credential  TEXT NOT NULL DEFAULT 'session',
    action      TEXT NOT NULL,
    target_type TEXT,
    target_id   UUID,
    target_name TEXT,
    ip          TEXT,
    details     JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_org_idx ON audit_log(org_id, created_at DESC);
CREATE INDEX audit_log_target_idx ON audit_log(target_id);

CREATE OR REPLACE FUNCTION audit_log_immutable() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'audit_log is append-only'; END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER audit_log_no_update BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION audit_log_immutable();

CREATE TABLE notifications (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    message    TEXT NOT NULL,
    link       TEXT,
    read       BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications(user_id, created_at DESC);
