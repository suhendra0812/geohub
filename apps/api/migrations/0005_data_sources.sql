-- Data sources (asset type 'datasource') and scheduled import into datasets.

-- Credentials of a data source, sealed with AES-256-GCM (see src/secrets.rs).
CREATE TABLE datasource_secrets (
    asset_id    UUID PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
    nonce       BYTEA NOT NULL,
    ciphertext  BYTEA NOT NULL,
    key_version INT NOT NULL DEFAULT 1,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE import_runs (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    dataset_id   UUID NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    status       TEXT NOT NULL CHECK (status IN ('queued', 'running', 'ok', 'error')),
    started_at   TIMESTAMPTZ,
    finished_at  TIMESTAMPTZ,
    rows_added   INT,
    rows_updated INT,
    rows_deleted INT,
    message      TEXT,
    warnings     JSONB NOT NULL DEFAULT '[]',
    triggered_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX import_runs_dataset_idx ON import_runs(dataset_id, created_at DESC);
-- Never two queued/running runs of one dataset.
CREATE UNIQUE INDEX import_runs_active_idx ON import_runs(dataset_id) WHERE status IN ('queued', 'running');

CREATE TABLE import_schedule (
    dataset_id  UUID PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
    next_run_at TIMESTAMPTZ,
    failures    INT NOT NULL DEFAULT 0,
    paused      BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX import_schedule_due_idx ON import_schedule(next_run_at) WHERE NOT paused;

-- Rows fetched by a run before they are applied in one transaction.
CREATE UNLOGGED TABLE import_staging (
    run_id UUID NOT NULL,
    id     UUID NOT NULL,
    geom   geometry(Geometry, 4326),
    props  JSONB NOT NULL,
    PRIMARY KEY (run_id, id)
);

-- Who changed a feature when it was not a user (e.g. "Sumber data: Hidran").
ALTER TABLE feature_history ADD COLUMN actor_label TEXT;

CREATE OR REPLACE FUNCTION features_history() RETURNS trigger AS $$
DECLARE
    label TEXT := NULLIF(current_setting('geohub.actor_label', true), '');
BEGIN
    IF current_setting('geohub.skip_history', true) = 'on' THEN
        RETURN NULL;
    END IF;
    IF TG_OP = 'INSERT' THEN
        INSERT INTO feature_history (feature_id, asset_id, version, op, geom, props, actor, actor_label, at)
        VALUES (NEW.id, NEW.asset_id, NEW.version, CASE WHEN NEW.deleted THEN 'delete' ELSE 'create' END,
                NEW.geom, NEW.props, NEW.updated_by, label, NEW.updated_at);
        RETURN NULL;
    END IF;
    IF OLD.geom IS NOT DISTINCT FROM NEW.geom AND OLD.props = NEW.props AND OLD.deleted = NEW.deleted THEN
        RETURN NULL;
    END IF;
    IF NOT OLD.deleted AND NEW.deleted THEN
        INSERT INTO feature_history (feature_id, asset_id, version, op, geom, props, actor, actor_label, at)
        VALUES (NEW.id, NEW.asset_id, NEW.version, 'delete', OLD.geom, OLD.props, NEW.updated_by, label, NEW.updated_at);
    ELSE
        INSERT INTO feature_history (feature_id, asset_id, version, op, geom, props, actor, actor_label, at)
        VALUES (NEW.id, NEW.asset_id, NEW.version, 'update', NEW.geom, NEW.props, NEW.updated_by, label, NEW.updated_at);
    END IF;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;
