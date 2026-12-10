# Migrating from geohub-cms

GeoHub (from 0.1.0) is a new monorepo that merges `geohub-cms` (root),
`geohub-cms-backend` (→ `apps/api`) and `geohub-cms-frontend` (→ `apps/web`).
The commit history of both submodules is preserved.

## Breaking changes

| geohub-cms | GeoHub |
|---|---|
| `sql/schema.sql` schema run on every start | Versioned migrations in `apps/api/migrations` |
| Admin `suhendra` + built-in hash in `seed.sql` | Admin created from `GEOHUB_ADMIN_*` when the DB is empty |
| Unauthenticated `GET /api/assets` returns **all** assets (private ones included) | Only assets the caller may see |
| Dataset data stored in `assets.config.data` (blob, max 2 MB) | `features` table + `GET/PUT /api/assets/{id}/features`; `config.data` on dataset create/update is moved automatically |
| Martin (`/tiles/dataset_*`) with no access control | `GET /api/tiles/{asset}/{z}/{x}/{y}.pbf` with policies |
| 24-hour JWT in `localStorage` | 15-minute access token in memory + rotating HttpOnly refresh cookie |
| `GET /api/teams/{id}/toggle` | `POST /api/teams/{id}/join` / `leave` |
| `/api/dashboards`, `/api/items`, `/api/maps` (static data) | Assets of type `app`/`map` |
| Asset types `layer`, `application`, `document` | `service`, `app`, `file` (the client maps old values) |
| OGC proxy without auth, DNS could be rebound | Login required, IP pinned, no redirects |
| `.npmrc` `strict-ssl=false` | Removed |

## Moving old data

The new schema is not upgraded in place from the old DB. The recommended path:

1. Run GeoHub against a new DB.
2. Export the old assets (`SELECT title, description, asset_type, access, tags, config FROM assets`) and `POST /api/assets` each row with the owner's account — a dataset's `config.data` is moved into the `features` table automatically; old types are mapped as in the table above.
3. Old user logins: bcrypt hashes can be copied into `users.password_hash`; they are upgraded to Argon2id on first login.

## Cutting a layer over from ArcGIS

During the transition a layer imported through the ArcGIS connector stays a read-only mirror while editing continues in ArcGIS. Cut-over is per layer; there is no two-way sync. On the layer's cut-over day:

1. Make sure the last scheduled refresh succeeded (run history on the imported dataset), and agree on a time after which nobody edits that layer in ArcGIS.
2. Stop edits to the layer in ArcGIS.
3. Run *Perbarui sekarang* (Refresh now) once more to pick up the final changes.
4. Compare the feature count in GeoHub with the count in ArcGIS. Do not continue if they differ; investigate first.
5. Click *Lepaskan dari sumber* (Detach, `POST /api/assets/{id}/import/detach`). GeoHub is now the master and the dataset is editable.
6. Tell the QGIS users. Anyone with an existing read-only clone runs *Ambil terbaru* (Get latest) in the GeoHub plugin and accepts *Aktifkan edit* (Enable editing); everyone else clones the dataset fresh.
