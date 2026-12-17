-- TOTP multi-factor authentication and single sign-on identities.

-- The secret is sealed with AES-256-GCM (secrets.rs). `totp_enabled_at` stays NULL
-- while an enrollment is pending. `totp_last_step` rejects a replayed code.
ALTER TABLE users
    ADD COLUMN totp_secret       BYTEA,
    ADD COLUMN totp_secret_nonce BYTEA,
    ADD COLUMN totp_enabled_at   TIMESTAMPTZ,
    ADD COLUMN totp_last_step    BIGINT;

-- One-time recovery codes; only a SHA-256 of each is stored.
CREATE TABLE recovery_codes (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code_hash  BYTEA NOT NULL,
    used_at    TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, code_hash)
);

-- An account at an OpenID Connect provider linked to a user.
CREATE TABLE user_identities (
    issuer     TEXT NOT NULL,
    subject    TEXT NOT NULL,
    user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    email      TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (issuer, subject)
);
CREATE INDEX user_identities_user_idx ON user_identities(user_id);
