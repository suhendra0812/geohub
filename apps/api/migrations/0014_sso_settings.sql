-- Single sign-on provider chosen in the admin UI. At most one row. When there is a row it wins over
-- the GEOHUB_OIDC_* environment; deleting it falls back to the environment.
-- The client secret is sealed with AES-256-GCM (secrets.rs), like data source credentials.
CREATE TABLE sso_settings (
    id                  BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
    enabled             BOOLEAN NOT NULL DEFAULT TRUE,
    issuer              TEXT NOT NULL,
    client_id           TEXT NOT NULL,
    client_secret       BYTEA NOT NULL,
    client_secret_nonce BYTEA NOT NULL,
    scopes              TEXT NOT NULL DEFAULT 'openid email profile',
    label               TEXT NOT NULL DEFAULT 'Single sign-on',
    provision_org       TEXT,
    link_by_email       BOOLEAN NOT NULL DEFAULT TRUE,
    updated_by          UUID REFERENCES users(id) ON DELETE SET NULL,
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
