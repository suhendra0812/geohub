-- File export: one dataset written to a file for the user who asked, as that user may read it.
-- The fingerprint (policies and schema at export time) lets a download be refused once access
-- rules changed. Rows (and their objects) are removed by housekeeping after 24 hours.
CREATE TABLE file_exports (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id         UUID NOT NULL REFERENCES organizations ON DELETE CASCADE,
    user_id        UUID NOT NULL REFERENCES users ON DELETE CASCADE,
    asset_id       UUID NOT NULL REFERENCES assets ON DELETE CASCADE,
    format         TEXT NOT NULL CHECK (format IN ('shp', 'gpkg', 'kml', 'csv', 'xlsx', 'dxf')),
    crs            TEXT NOT NULL,
    status         TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'ok', 'error')),
    message        TEXT,
    progress_done  BIGINT NOT NULL DEFAULT 0,
    progress_total BIGINT,
    feature_count  BIGINT,
    warnings       JSONB NOT NULL DEFAULT '[]'::jsonb,
    fingerprint    TEXT NOT NULL,
    storage_key    TEXT,
    filename       TEXT,
    size_bytes     BIGINT,
    heartbeat_at   TIMESTAMPTZ DEFAULT now(),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at    TIMESTAMPTZ
);
CREATE INDEX file_exports_user_status_idx ON file_exports(user_id, status);
CREATE INDEX file_exports_created_idx ON file_exports(created_at);
