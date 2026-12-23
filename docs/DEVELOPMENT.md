# Development

## Local development

Two env files, both from `.env.example` and both ignored by git: **`.env.local`** for development on your machine, **`.env`** for the containers of staging and production (what `docker compose` reads on its own).

Two ways to run the stack. Both need Docker for PostGIS and object storage.

**Everything in containers** (closest to production, no Rust or Node toolchain needed). The stack has no plain-http front door: the app is reached through the HTTPS `proxy` of `docker-compose.prod.yml`, exactly as in staging. Set `SITE_ADDRESS`, `S3_SITE_ADDRESS`, `PROXY_TLS`, the three `https://` URLs and `GEOHUB_PULL_POLICY=build` in `.env` as described in [DEPLOYMENT.md](DEPLOYMENT.md) (*Staging on one machine*), then:

```sh
cp .env.example .env                                  # first time: set the secrets
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build api web   # after code changes
```

The compose project name (`COMPOSE_PROJECT_NAME`, default `geohub`) names the containers (`<name>-db`, `-storage`, `-api`, `-web`, `-proxy`) and the volumes (`<name>_pgdata`, ...). To run two stacks on one machine, give each its own `COMPOSE_PROJECT_NAME`, ports and secrets (for example `geohub-dev` and `geohub-stg`, each with its own env file: `docker compose --env-file <file> ...`). Changing the name of an existing stack makes compose use new, empty volumes, so copy the data over first. For the end-to-end tests against a stack with another name, set `GEOHUB_E2E_API_CONTAINER` to its API container.

The images are tagged with the version in `docker-compose.yml` (`geohub/api:X.Y.Z`). The web app is a PWA, so after a rebuild clear the service worker (or hard refresh) to see the new build.

**API and web on the host** (fast edit loop). One command starts `db` and `storage` with compose, then the API (`cargo run`) and, once the API answers, the web app (Vite), with prefixed logs:

```sh
node scripts/dev.mjs      # or: npm run dev
```

The root `package.json` only holds shortcuts (no dependencies, no version): `npm run dev`, `npm run infra:up` (db and storage), `npm run infra:down` and `npm run infra:logs`. The API is Rust and `apps/web` is the only JavaScript package, so there is no workspace tooling (pnpm, Turborepo) to configure.

- Web: <http://localhost:5173> (Vite's own dev server, no proxy). API: <http://localhost:8080>. Vite proxies `/api`, `/ogc` and `/health` to the API. Change the ports with `DEV_WEB_PORT` and `DEV_API_PORT` in `.env`.
- It reads `.env.local` (`cp .env.example .env.local`, then set the secrets), builds `DATABASE_URL` and the storage endpoints for `localhost`, and runs the API with `APP_ENV=development`. Ctrl+C stops the API and the web app; `db` and `storage` keep running (`npm run infra:down`).
- It builds `geohub-ingest` first, because file import runs that binary and `cargo run` builds only the API. The first build takes a few minutes; later ones are incremental. The web app opens only after the API is up: wait for `✔ ready`.
- Do not run it next to the full container stack on the same database: stop `api` and `web` first (`docker compose --env-file .env.local stop api web`), or two APIs run migrations and schedulers twice. The script warns when it sees the container.

By hand, the same thing is:

```sh
docker compose --env-file .env.local up -d db storage
cd apps/api && cargo build -p geohub-ingest && cargo run -p geohub-api   # needs the env vars below
cd apps/web && npm ci && npm run dev                                      # Vite on :5173, proxies /api → :8080
```

API variables for a local run: `DATABASE_URL`, `JWT_SECRET`, `S3_ENDPOINT`,
`S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET`, `GEOHUB_ADMIN_*` (see
[`apps/api/src/config.rs`](../apps/api/src/config.rs)). `APP_ENV=development` opens private hosts and plain http for trying external services; production stays closed, see [runtime modes](modules/runtime-modes.md). Deploying to a server is covered in [DEPLOYMENT.md](DEPLOYMENT.md).

## Testing

```sh
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace                                 # unit tests (policy, auth, SSRF, rate limit)

# end-to-end against a running stack
GEOHUB_E2E_URL=http://127.0.0.1:8080 GEOHUB_E2E_PASSWORD=... cargo test -p geohub-api --test e2e
# optional: also run the checks that need direct database access
GEOHUB_E2E_DB_URL=postgres://geohub:...@127.0.0.1:5432/geohub

cd apps/web && npm run typecheck && npm test && npm run build   # npm test: Vitest, logic only (sync, snapping, geometry)
cd apps/web && npm run format                          # Prettier, write; config in apps/web/.prettierrc
```

CI (`.github/workflows/ci.yml`) runs the Rust checks, the web tests and build, and the end-to-end tests on every pull request that changes more than Markdown or `docs/`. The **Changelog** check runs on every pull request.

Clippy rules live in `[workspace.lints]` in `Cargo.toml`, so `cargo clippy` in an editor uses the same rules as CI; format rules live in `rustfmt.toml` (rustfmt reads no other file).

The E2E tests verify: login/refresh/logout, sharing to teams, row+column policies
(REST **and** vector tile content), offline sync (create/update/conflict/denial),
feature history (per-snapshot policies, `as_of`, restore, stored conflicts),
anonymous access, read-only API keys, presigned upload/download to object storage,
the SSRF guard, and the audit log.

### Test data

Delete test data as soon as a test is done, so it does not fill the database and the object storage. This covers everything a test created: datasets, maps, apps, rasters, files, data sources, teams, users, API keys and unfinished uploads.

The one exception is the use-case data: the real, public OpenStreetMap datasets and what is built on them stay.

The E2E tests leave their users, teams and assets behind. Run them against a throwaway stack and remove it with its volumes afterwards, not against the development or staging stack:

```sh
export API_PORT=38080 DB_PORT=35432 STORAGE_PORT=39000   # free ports, next to the other stacks
docker compose --env-file .env.local -p geohub-e2e up -d --build --wait db storage api
GEOHUB_E2E_URL=http://127.0.0.1:38080 GEOHUB_E2E_PASSWORD=... cargo test -p geohub-api --test e2e
docker compose --env-file .env.local -p geohub-e2e down -v                     # removes only the geohub-e2e containers and volumes
```

For manual testing, delete what you created from the app (Catalogue, then members and teams) when you finish.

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
apps/ingest     File import reader (terrio, pure Rust): inspects and reads uploaded vector files
apps/web        React + Vite + PWA (Map Studio, Catalogue, Field, App Builder, Admin)
crates/policy   Pure authorization model (roles, sharing, row/column policies → parameterized SQL)
docs/           Architecture, modules, milestones, versioning, deployment
infra/          Placeholder CA bundle for image builds (EXTRA_CA_FILE overrides it)
scripts/        Maintenance scripts (version bump)
.github/        CI, Changelog check and Release workflows
```

## QGIS plugin

The QGIS plugin lives in its own repository, [`geohub-qgis`](https://github.com/suhendra0812/geohub-qgis), with its own version and release cycle (see its `docs/VERSIONING.md`). It talks to this API only: OGC API Features for reading, `/sync` for clone, edit and push, `/api/tiles` for large datasets, and the items API for publishing layers. It is released there as a zip (*Plugins > Manage and Install Plugins > Install from ZIP*); this repository does not build or serve it.

A change to one of those endpoints can break the plugin, so check its stated compatibility range before changing them, and note the change in the CHANGELOG. How the plugin is tested and what it supports is in [modules/ogc-qgis.md](modules/ogc-qgis.md).
