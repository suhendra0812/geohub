-- Feature history: every create / update / delete of a hosted feature is kept
-- as a full snapshot. `features` stays the source of truth; this table is
-- append-only except for schema edits (rename / drop field), which rewrite
-- keys here too so old snapshots follow the current schema.
--
-- Rollback: DROP TRIGGER features_history ON features; DROP FUNCTION features_history();
--           DROP TABLE sync_conflicts, feature_history, history_meta;

CREATE TABLE feature_history (
    id         BIGSERIAL PRIMARY KEY,
    feature_id UUID NOT NULL,
    asset_id   UUID NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    version    INT NOT NULL,
    op         TEXT NOT NULL CHECK (op IN ('create', 'update', 'delete')),
    geom       GEOMETRY(Geometry, 4326),
    props      JSONB NOT NULL DEFAULT '{}'::jsonb,
    actor      UUID REFERENCES users(id) ON DELETE SET NULL,
    at         TIMESTAMPTZ NOT NULL,
    UNIQUE (feature_id, version)
);
CREATE INDEX feature_history_feature_idx ON feature_history(feature_id, version DESC);
CREATE INDEX feature_history_asset_at_idx ON feature_history(asset_id, at);

-- When history recording started (as-of reads before this are approximate).
CREATE TABLE history_meta (
    started_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO history_meta DEFAULT VALUES;

CREATE OR REPLACE FUNCTION features_history() RETURNS trigger AS $$
BEGIN
    IF current_setting('geohub.skip_history', true) = 'on' THEN
        RETURN NULL;
    END IF;
    IF TG_OP = 'INSERT' THEN
        INSERT INTO feature_history (feature_id, asset_id, version, op, geom, props, actor, at)
        VALUES (NEW.id, NEW.asset_id, NEW.version, CASE WHEN NEW.deleted THEN 'delete' ELSE 'create' END,
                NEW.geom, NEW.props, NEW.updated_by, NEW.updated_at);
        RETURN NULL;
    END IF;
    IF OLD.geom IS NOT DISTINCT FROM NEW.geom AND OLD.props = NEW.props AND OLD.deleted = NEW.deleted THEN
        RETURN NULL;
    END IF;
    IF NOT OLD.deleted AND NEW.deleted THEN
        INSERT INTO feature_history (feature_id, asset_id, version, op, geom, props, actor, at)
        VALUES (NEW.id, NEW.asset_id, NEW.version, 'delete', OLD.geom, OLD.props, NEW.updated_by, NEW.updated_at);
    ELSE
        INSERT INTO feature_history (feature_id, asset_id, version, op, geom, props, actor, at)
        VALUES (NEW.id, NEW.asset_id, NEW.version, 'update', NEW.geom, NEW.props, NEW.updated_by, NEW.updated_at);
    END IF;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER features_history AFTER INSERT OR UPDATE ON features
    FOR EACH ROW EXECUTE FUNCTION features_history();

-- Existing live features get one 'create' snapshot so as-of reads work from now on.
INSERT INTO feature_history (feature_id, asset_id, version, op, geom, props, actor, at)
SELECT id, asset_id, version, 'create', geom, props, created_by, updated_at FROM features WHERE NOT deleted;

-- Sync edits that lost against a newer server version, kept for review.
CREATE TABLE sync_conflicts (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    asset_id       UUID NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    feature_id     UUID NOT NULL,
    op             TEXT NOT NULL CHECK (op IN ('upsert', 'delete')),
    base_version   INT,
    server_version INT,
    submitted      JSONB,
    user_id        UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at    TIMESTAMPTZ,
    resolved_by    UUID REFERENCES users(id) ON DELETE SET NULL,
    resolution     TEXT CHECK (resolution IN ('applied', 'dismissed'))
);
CREATE INDEX sync_conflicts_open_idx ON sync_conflicts(asset_id) WHERE resolved_at IS NULL;
