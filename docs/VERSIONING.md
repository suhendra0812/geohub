# Versioning

GeoHub uses [Semantic Versioning](https://semver.org/) in its `0.x` form, with no pre-release labels (no `-alpha` or `-beta`). This page covers both how versions are numbered and how a version is published.

## Numbering

| Change | Bump | Example |
|---|---|---|
| A milestone: new module or feature set (see [MILESTONES.md](MILESTONES.md)) | minor | 0.7.0 → 0.8.0 |
| Fixes only, no new behaviour | patch | 0.7.0 → 0.7.1 |
| First release that commits to a stable API and data model | major | 0.x → 1.0.0 |

While the major version is 0, a minor version may change an API or require a manual step. Its CHANGELOG entry says so under **Changed** or **Removed**.

## Where the version lives

| Place | Role |
|---|---|
| `Cargo.toml` → `[workspace.package] version` | API version (`env!("CARGO_PKG_VERSION")`), reported by `GET /api/health` |
| `apps/web/package.json` → `version` | Web version (`apps/web/src/config/version.ts`), shown in the footer and in the settings of GeoHub Field, and saved in map configs. The dev server adds the distance to the last tag, from git at start: `0.14.0+5.g1a1e4e9` is 5 commits later. Released images and saved maps carry the plain version |
| Git tag `vX.Y.Z` on `main` | The release itself |
| `docker-compose.yml` → default of `APP_VERSION` | Tag of the `geohub/api` and `geohub/web` images (also tagged `latest`) and their `org.opencontainers.image.version` label; `scripts/bump-version.sh` sets it and the Release workflow checks it |
| `ghcr.io/<owner>/geohub-api`, `geohub-web` | Published by the Release workflow with the same version tag and `latest`; `docker-compose.prod.yml` pulls them |
| `APP_VERSION` (env / compose build arg) | Optional override for both images and the image tags |

CI fails when the Cargo and web versions differ.

Database migrations (`apps/api/migrations/NNNN_*.sql`) are numbered on their own and run on start. A migration is never edited once it is in a released version; add a new one instead. `GET /api/health` reports the schema version next to the app version.

## Publishing a version

1. Move the entries under `## [Unreleased]` in `CHANGELOG.md` into a new `## [X.Y.Z] - YYYY-MM-DD` section. Update the compare links at the bottom.
2. Run the bump script. It sets the Cargo and web versions, refreshes the lock files, and refuses a version without a CHANGELOG section:
   ```sh
   bash scripts/bump-version.sh X.Y.Z
   ```
3. Commit as `chore: release X.Y.Z`, open a PR, and merge it once CI is green.
4. Tag the merge commit on `main` and push the tag:
   ```sh
   git switch main && git pull
   git tag -a vX.Y.Z -m "GeoHub X.Y.Z"
   git push origin vX.Y.Z
   ```
5. The `Release` workflow (`.github/workflows/release.yml`) does two things:
   - checks that the tag matches both versions;
   - creates the GitHub Release, with that version's CHANGELOG section as its notes.

Images are built from the tagged commit with `docker compose build`; they are tagged `X.Y.Z` and `latest`.

## History

Before 0.x, the code carried `1.0.0-alpha.1`, and it was never tagged. The milestones up to 0.6.0 were tagged afterwards on their merge commits (see [MILESTONES.md](MILESTONES.md)), and 0.7.0 is the first version published through this process.
