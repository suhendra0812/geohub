# Development

## Local development

```sh
docker compose up -d db storage                       # PostGIS + RustFS
cd apps/api && cargo run                              # API on :8080 (reads .env / env vars)
cd apps/web && npm ci && npm run dev                  # Vite on :5173, proxies /api → :8080
```

API variables for a local run: `DATABASE_URL`, `JWT_SECRET`, `S3_ENDPOINT`,
`S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET`, `GEOHUB_ADMIN_*` (see
[`apps/api/src/config.rs`](../apps/api/src/config.rs)). `APP_ENV` selects development or
production behaviour, see [runtime modes](modules/runtime-modes.md).

## Testing

```sh
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace                                 # unit tests (policy, auth, SSRF, rate limit)

# end-to-end against a running stack
GEOHUB_E2E_URL=http://127.0.0.1:8080 GEOHUB_E2E_PASSWORD=... cargo test -p geohub-api --test e2e
# optional: also run the checks that need direct database access
GEOHUB_E2E_DB_URL=postgres://geohub:...@127.0.0.1:5432/geohub

cd apps/web && npm run typecheck && npm run build
```

Clippy rules live in `[workspace.lints]` in `Cargo.toml`, so `cargo clippy` in an editor uses the same rules as CI; format rules live in `rustfmt.toml` (rustfmt reads no other file).

The E2E tests verify: login/refresh/logout, sharing to teams, row+column policies
(REST **and** vector tile content), offline sync (create/update/conflict/denial),
feature history (per-snapshot policies, `as_of`, restore, stored conflicts),
anonymous access, read-only API keys, presigned upload/download to object storage,
the SSRF guard, and the audit log.

## Pull requests

A pull request adds an entry under `## [Unreleased]` in [CHANGELOG.md](../CHANGELOG.md), grouped as Added, Changed, Fixed or Removed, written for the people who use GeoHub. The **Changelog** check fails without one. A change that needs no entry (tooling, a refactor, tests, a docs-only edit) takes the `no-changelog` label instead; add the label and the check passes again. The release notes are built from the CHANGELOG, so an entry that is missing is a line missing from the release.

## Public URL

**Production must set `GEOHUB_PUBLIC_URL`** (e.g. `https://gis.example.com`). Without it the OGC API
(`/ogc`, including the OpenAPI `servers` URL) builds its links from the request's
`Host` and `X-Forwarded-Proto` headers, which a client controls; those responses
are sent `Cache-Control: private, no-cache` so they are never shared, but the
links are only trustworthy with a fixed public URL.

## Repository layout

```
apps/api        Rust API (axum) + SQL migrations + E2E tests
apps/web        React + Vite + PWA (Map Studio, Catalogue, Field, App Builder, Admin)
crates/policy   Pure authorization model (roles, sharing, row/column policies → parameterized SQL)
docs/           Architecture, modules, milestones, versioning
scripts/        Maintenance scripts (version bump)
```

The QGIS plugin lives in a separate private repository, `geohub-qgis`, and is built and
released there as a zip; this repository does not build or serve it.

The git history of `geohub-cms-backend` and `geohub-cms-frontend` is preserved
(imported with `git subtree` into `apps/api` and `apps/web`).
