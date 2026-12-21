# Deployment

How GeoHub moves from a laptop to a server. For local work see [DEVELOPMENT.md](DEVELOPMENT.md); for what `APP_ENV` changes see [runtime modes](modules/runtime-modes.md).

## Environments

| | Development | Staging | Production |
|---|---|---|---|
| Where | a developer's machine | a separate host | the live host |
| `APP_ENV` | `development` | `production` | `production` |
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

## First install

```sh
git clone <geohub-url> geohub && cd geohub
cp .env.example .env     # set every secret, GEOHUB_PUBLIC_URL (https), APP_VERSION
```

Put a TLS reverse proxy (Caddy or nginx) in front of the `web` port; the API and database ports are bound to `127.0.0.1` and stay that way. Then:

```sh
docker compose -f docker-compose.yml -f docker-compose.prod.yml pull
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --no-build
```

`docker-compose.prod.yml` replaces the two built images with the released ones and refuses to start when `APP_VERSION` is empty. Set `GEOHUB_REGISTRY` in `.env` to pull from a mirror instead of `ghcr.io/<owner>`.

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
- Only the reverse proxy is reachable from outside; `5432`, `8080` and the storage console are not
- A backup exists and a restore was tried
