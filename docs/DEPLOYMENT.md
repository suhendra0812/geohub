# Deployment

How GeoHub moves from a laptop to a server. For local work see [DEVELOPMENT.md](DEVELOPMENT.md); for what `APP_ENV` changes see [runtime modes](modules/runtime-modes.md).

## Environments

| | Development | Staging | Production |
|---|---|---|---|
| Where | a developer's machine | a separate host | the live host |
| `APP_ENV` | `development` | `production` | `production` |
| `GEOHUB_ENV_LABEL` (shown beside the logo) | empty: shows `DEV` | `STAGING` | empty: shows nothing |
| Images | built from source | released images | released images |
| Data | seed or throwaway | test data, or an anonymised copy | real |
| Updated by | the developer | a release candidate tag | a final release tag |

Staging runs in production mode on purpose: the network rules and the `Secure` cookie only apply there, so a feature that works only in development is caught before a release.

## Released images

Pushing a tag `vX.Y.Z` runs the Release workflow. After the GitHub Release is created it builds the API and web images and publishes them to GHCR:

```
ghcr.io/<owner>/geohub-api:X.Y.Z   (and :latest)
ghcr.io/<owner>/geohub-web:X.Y.Z   (and :latest)
```

Both carry the `org.opencontainers.image.version` label. GHCR packages start private: after the first publish, set each package to **Public** in its GitHub package settings (once), or log in on the server with a token that has `read:packages`. Public packages cost nothing.

Always pin a version on a server. Do not run `latest` in production.

## The front door

Staging and production run the containers with the same shape: `proxy` (Caddy) is the only service reachable from outside, `web` serves the static app and is internal, the API and the database publish no port.

```text
browser ──▶ proxy ──┬─ /api /ogc /health ─▶ api ─▶ db
 (80/443)           └─ everything else  ─▶ web (static files)
browser ──▶ proxy ──── s3 host ───────────▶ storage   (presigned uploads and downloads)
```

- `docker-compose.yml` has no front door: `api` and `web` are internal, and the storage is published on `STORAGE_PORT` for development on the host.
- `docker-compose.prod.yml` adds `proxy`, which serves HTTPS on 80/443 for two hostnames, one for the app (`SITE_ADDRESS`) and one for the storage (`S3_SITE_ADDRESS`), because presigned URLs are signed for a host. Set `GEOHUB_PUBLIC_URL`, `S3_PUBLIC_ENDPOINT` and `CORS_ALLOWED_ORIGINS` to the matching `https://` URLs. Port 80 redirects to HTTPS. The storage host answers CORS (preflight, `PUT`, `GET`, `HEAD`) for the app origin only, because the bucket has no CORS rules of its own and the browser uploads from the app origin to the storage host.

Staging and production use the same two compose files and differ only in their env file:

| | Staging | Production |
|---|---|---|
| `SITE_ADDRESS` / `S3_SITE_ADDRESS` | `geohub.test` / `s3.geohub.test` | your domain / `s3.` + your domain |
| `PROXY_TLS` | `internal` (Caddy's own CA) | an email address: Let's Encrypt, automatic |
| Images | pulled, or built with `GEOHUB_PULL_POLICY=build` | pulled, pinned `APP_VERSION` |

**Staging on one machine (`*.test`).** `.test` names do not resolve and no public CA issues for them. Add `127.0.0.1 geohub.test s3.geohub.test` to the hosts file, and trust the root certificate that Caddy created: `docker cp <project>-proxy:/data/caddy/pki/authorities/local/root.crt .`, then import it into the system store (Firefox keeps its own). Keep the `proxy-data` volume: it holds that CA, and deleting it makes a new one.

**Production.** Point DNS for both names at the host, open 80 and 443, set `PROXY_TLS` to a contact email, and Caddy obtains and renews the certificates. There is nothing to run for renewal.

## First install

```sh
git clone <geohub-url> geohub && cd geohub
cp .env.example .env     # set every secret, APP_VERSION, SITE_ADDRESS, S3_SITE_ADDRESS, PROXY_TLS and the https URLs
```

```sh
docker compose -f docker-compose.yml -f docker-compose.prod.yml pull
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --no-build
```

`docker-compose.prod.yml` needs Docker Compose 2.24 or newer. It replaces the two built images with the released ones and refuses to start when `APP_VERSION`, `SITE_ADDRESS`, `S3_SITE_ADDRESS` or `PROXY_TLS` is empty. Set `GEOHUB_REGISTRY` in `.env` to pull from a mirror instead of `ghcr.io/<owner>`. On a machine where no release has published images yet (a local staging), set `GEOHUB_PULL_POLICY=build` and run `up -d --build`.

## Updating

1. Read the version's section in [CHANGELOG.md](../CHANGELOG.md), especially anything about migrations.
2. Back up the database and the object storage (below).
3. Change `APP_VERSION` in `.env`, then run the same `pull` and `up -d --no-build` commands.
4. Check `GET /api/health` reports the new version and the sign-in works.

Migrations run when the API starts and are never edited after release, so an update moves the schema forward.

## Rolling back

Set `APP_VERSION` back to the previous version and run `up -d --no-build`. This is safe when the new version added no migration. A migration is not undone by an older image: restore the database backup taken before the update instead.

## Backups

Back up two things, and test a restore once before going live:

- **Database** (`pgdata` volume; the container is `<COMPOSE_PROJECT_NAME>-db`, `geohub-db` by default): `docker exec geohub-db pg_dump -U <user> -Fc <db> > geohub-$(date +%F).dump`
- **Object storage** (`objects` volume, the files, rasters and attachments): copy the volume or sync the bucket.

Keep copies off the host. Restoring the database alone leaves files out of step with it, so restore both from the same moment.

## Checklist before go-live

- `APP_ENV=production` and `GEOHUB_PUBLIC_URL` is `https://…`
- `JWT_SECRET` and `GEOHUB_SECRETS_KEY` are long random values, kept outside git
- `GEOHUB_ADMIN_PASSWORD` removed from `.env` after the first start
- Only `proxy` (80 and 443) publishes ports; the API, the database and the storage do not
- A backup exists and a restore was tried
