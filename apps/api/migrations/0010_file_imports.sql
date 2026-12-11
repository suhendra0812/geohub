-- File import: an uploaded vector file and the one inspect or import job that runs on it.
-- The row holds the job, so an upload never has two active jobs. Rows (and their objects)
-- are removed by housekeeping after 24 hours.
CREATE TABLE file_imports (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id       UUID NOT NULL REFERENCES organizations ON DELETE CASCADE,
    user_id      UUID NOT NULL REFERENCES users ON DELETE CASCADE,
    filename     TEXT NOT NULL,
    size_bytes   BIGINT NOT NULL,
    storage_key  TEXT NOT NULL,
    job          TEXT CHECK (job IN ('inspect', 'import')),
    status       TEXT NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading', 'queued', 'running', 'ok', 'error')),
    heartbeat_at TIMESTAMPTZ,
    message      TEXT,
    inspect      JSONB,
    result       JSONB,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX file_imports_created_idx ON file_imports(created_at);
CREATE INDEX file_imports_active_idx ON file_imports(heartbeat_at) WHERE status IN ('queued', 'running');
