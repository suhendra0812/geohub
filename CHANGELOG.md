# Changelog

All notable changes to GeoHub are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [docs/VERSIONING.md](docs/VERSIONING.md). Each minor version is one milestone; see [docs/MILESTONES.md](docs/MILESTONES.md).

## [Unreleased]

### Added
- App Builder: the order of the widgets on a phone can be set with up and down buttons in the app settings.
- App Builder: widgets can be searched, and selected with the keyboard. The top bar says whether the app is saved.

### Changed
- App Builder: new editor. The widget and settings panels close, and float over the canvas below 1100px, so apps can be edited on a tablet or phone. Settings are in sections that fold, and the page without apps shows the templates.
- App Builder: charts have new colors that start with emerald, also in saved apps. Colors set by hand stay. In a new *Operations Dashboard* the donut chart has a legend.

## [0.17.0] - 2026-12-23

### Added
- Organization branding: choose the accent color of the app in *Organization → Branding*: emerald, teal, blue, violet, magenta, orange or slate. The logo mark, icons, buttons and links follow it in both themes.
- Search from anywhere in the portal with `Ctrl K` (`⌘ K` on a Mac): assets, apps and pages.
- Every asset type has its own icon color, the same in the Catalogue, Home, the search and Map Studio. Map Studio, GeoHub Field and App Builder have the color of what they make: a map, a field deployment and an app.
- Catalogue: selecting an item shows a summary beside the list, with a map preview, layers, tags, *Open* and *Share*.
- Map Studio: the basemap *Automatic (theme)* is light in the light theme and dark in the dark theme, also in App Builder. New maps start with it; saved maps keep theirs. GeoHub Field always shows the light one.
- Map Studio: the map scale (1:n) and zoom level are in the toolbar, the attribute table can be collapsed to its header, and the top bar says whether the map is saved.
- Map Studio: the lists of color palettes and ramps, also for rasters, show their colors.

### Changed
- New look: slate surfaces, emerald actions, rounder cards and pill buttons, in both themes. The logo, the Map Studio icon and the icons of the installed app are emerald too. The font and the contour lines stay.
- The navigation sits in the middle of the top bar. The theme switch moved to the profile menu.
- Catalogue: scopes and asset types are in a sidebar, and *Create asset* and *Create app* are one *Create* menu, which can also create a folder. In *My assets*, the check boxes to move several items appear after *Select*. A click selects an item; a double click or *Open* opens it.
- Home: *Quick access* is gone, since it repeated the top navigation.
- Map Studio: the map fills the window and the panels float over it. *Zoom to* and the saved view use the part of the map between the panels. Below 1100px only one side panel is open at a time.
- Map Studio: on a wide screen the layers and the properties panel both start open. Each closes with X (the properties with the X at the top of the settings bar, while the X in a panel closes that panel only) and opens again from a button in its corner of the map; the one for the layers shows how many there are. The map credits are in the bottom right corner; below 1280px they are an (i) button that opens them.
- Map Studio on a phone: the buttons on the map are a bar at the top centre, as on a wide screen, instead of a column on the left.
- Map Studio: layer cards have a switch to show the layer and one row of icon buttons. The settings bar is grouped into appearance (*Style*, *Labels*, *Pop-up*) and data (*Filter*, *Fields*, *Expressions*, *Source*).
- Every list of choices, on every page, looks like the other menus of GeoHub (Chrome and Edge; other browsers show their own list).
- Creating an asset goes in steps, one part at a time, and ends with a review of everything before it is saved. This is the same for datasets, tables, file imports, rasters, files, services, tile services, databases and apps.
- New vector dataset: a field is added with *Add* and then listed under the form, where it can be removed. A new table can have its fields from the start too.
- Asset overview: the map preview is there only for assets that can draw their data, which are datasets with geometry and processed rasters. A raster shows its image instead of its outline. The same goes for the summary in the Catalogue and the public page.
- Databases and external services: the *Database* tab is now *Connection*. It shows the settings as a table, and the form only after *Edit*. *Browse data* has the list beside the rows, opened one level at a time with one search for the whole source and one pager, and shows the first 100 rows instead of 20.
- Every text field looks the same, also where it had the look of the browser, such as the fields of a new vector dataset.
- Lists and tables are shown in pages of 10, with 25, 50 or 100 as a choice under the list. This includes the Catalogue, which showed the first 100 assets only, the public home page, App Builder, teams, members, the audit log, the data and settings of an asset, Map Studio and GeoHub Field. In App Builder, a new *Table* has 10 rows per page; saved tables keep their number.
- Catalogue: the type *Databases & Services* is now *Database*. ArcGIS and REST connections are shown, and filtered, as *External service* everywhere. In Indonesian, *Tile Service* is *Layanan tile* and a field deployment is *Peta Field*.
- One word per concept in the whole app: *My assets* instead of *My content*, *asset* instead of *item*, *No folder* instead of the user name in the folder list. In Indonesian also *jenis*, *kolom*, *file* and *layer* instead of *tipe*, *field*, *berkas* and *lapisan*.

### Fixed
- GeoHub Field: when the session ended during a sync, unsent changes were listed as refused by the server. The sync now stops and asks to sign in again.
- Data source: *Cancel* while editing the connection drops what was typed. It stayed in the form until the page was reloaded, passwords included.
- Catalogue on a small screen: the *Create* menu opened partly off the screen.
- Map Studio: the scale bar showed twice the real distance.
- Map Studio: the map tools no longer cover the title of the *Edit attributes* window.
- Map Studio: the message after a failed save was red text on red.
- Map Studio on a phone: the two panel buttons no longer cover the page buttons of the attribute table.

## [0.16.0] - 2026-12-23

### Added
- GeoHub Field: a form that was not saved is kept on the device, with its photos and changed geometry, when the app closes. The list of maps marks it, and the map offers to continue or discard it.
- Automated tests for the web app: offline sync, conflicts, snapping, geometry editing and number formatting. They run on every pull request (`npm test`).
- GeoHub Field: *Offline basemap* in the menu of a map downloads the basemap of a chosen area, so it is there without a connection. Up to 50 MB per area; maps with satellite imagery, OpenStreetMap or OpenTopoMap use OpenFreeMap Liberty there while offline.

### Fixed
- Years are shown as `2019` instead of `2,019` in popups, the attribute table and GeoHub Field. This applies to fields named as a year (*tahun*, *thn*, *year*, *yr*); the *Thousands separator* setting of a field still decides when it is set.
- `node scripts/dev.mjs` no longer picks up settings from `.env`, which made development call itself `STAGING` beside a staging install.

## [0.15.0] - 2026-12-23

### Added
- GeoHub Field: the geometry of an existing feature can be changed. *Edit geometry* in the form makes its points movable: drag one, drag the middle of a segment to add one, remove one, or move it to the pin or the GPS position. Every step can be undone, and it works offline.
- GeoHub Field: the form and the feature panel show the coordinates of a point, the length of a line or the area of a polygon.
- GeoHub Field: a legend, a compass that turns the map back to north, *Copy* for a feature's attributes, and *Directions* to a feature (opens Google Maps).
- GeoHub Field: an *Account & settings* page, opened from the avatar on the start page: who is signed in, theme, language, map buttons on the left, and sign out. Signing out warns when changes are not sent yet.
- Snapping, in the Edit panel of Map Studio and in GeoHub Field: a point that is drawn or dragged snaps to the nearest corner, else the nearest edge, of any visible layer, and marks show what it snapped to. It is on by default and can be turned off in the Edit panel and in the settings of Field.
- GeoHub Field: a list of what is not sent yet, for all maps or one: new, changed and deleted features, the fields that changed, and attachments, with the server's reason when it refused one. An entry opens its feature on the map.
- GeoHub Field: each map on the device has a menu: *Reload* loads the map and all its data again and keeps unsent changes, *Sync* sends and gets the changes of that map only, *Add to favorites* lists it first (the same favorites as in the catalogue; works offline), and *Remove from device*.
- A deployment that is not production is marked beside the logo (also on the sign-in page and in GeoHub Field) and in the tab title: *DEV* in development, and whatever `GEOHUB_ENV_LABEL` says elsewhere, e.g. `STAGING`. Production shows nothing.
- The version in the footer shows the API version too when it is tapped, and *Account & settings* in GeoHub Field shows both. In development it says how far the code is past the last release, e.g. `v0.14.0+5.g1a1e4e9`.

### Changed
- Map Studio: bookmarks, basemap, screenshot and measuring moved from the toolbox on the map to the top bar, beside *Save*; on a phone they are one button with a menu. Zoom, home, compass, GPS, 3D and full screen stay on the map and are always visible. *Deploy to Field* is its own button beside *Save* instead of an item in the save menu.
- Map Studio: the button that reset the zoom to the whole country is now a home button that goes back to the view the map was last saved with.
- GeoHub Field has a new layout. The map fills the screen, with the compass, legend, layer list, GPS and add buttons in one stack near the thumb. The add button opens the form at once, and points are placed with the pin in the middle of the map. The tabs at the bottom are gone: the list of maps is the start page, and sync issues open from there or from the map when there are any.
- GeoHub Field: the phone's back button closes the open panel instead of leaving the map, and a form with unsaved input asks before it is discarded.

### Fixed
- GeoHub Field: the number of unsent changes on a map also counts its related records and attachments.
- GeoHub Field: a related record no longer keeps its *not synced* mark after it was sent, its form is named after the relation (*New Inspection*) instead of *New feature*, and an error in a form goes away as soon as a value is changed.
- Map Studio: on a touch screen, a dragged corner of a shape follows the finger.
- Map Studio: a long map name no longer pushes the save buttons off a phone's screen.

## [0.14.0] - 2026-12-22

### Added
- Field deployments: *Deploy to Field* in the Map Studio save menu offers a saved map to GeoHub Field as an item of its own, with its own sharing, link and QR code. A map can have several. A deployment gives no access by itself: its *Sharing* settings list who still lacks the map or its datasets and can add that access.
- Map Studio: *Editable in Field* in a layer's *Source* tab, off by default. Officers still need edit permission on the dataset.
- A `proxy` service (Caddy) is the front door of the container stack: it routes `/api`, `/ogc` and `/health` to the API and everything else to the web image. It lives in `docker-compose.prod.yml` and serves HTTPS on ports 80 and 443 for the app and for the object storage (`SITE_ADDRESS`, `S3_SITE_ADDRESS`, `PROXY_TLS`): Caddy's own CA for staging (`geohub.test`), Let's Encrypt for production. Staging and production now use the same compose files. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).
- The Release workflow publishes the API and web images to GHCR (`geohub-api` and `geohub-web`, tagged with the version and `latest`). `docker-compose.prod.yml` runs those images instead of building from source, and [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) describes environments, install, update, rollback and backups.

### Changed
- GeoHub Field works with maps instead of datasets. Officers download a field deployment and see the map as configured in Map Studio: symbols, labels, pop-ups, filters, calculated fields, legend, basemap and starting view. Offline editing stays, on the layers marked *Editable in Field*. **Field is empty until maps are deployed and shared.** Datasets already on a device are listed under *Old data*, and their unsent edits are still sent.
- GeoHub Field keeps an edit or attachment the server refuses until the officer discards it, and one refused dataset no longer stops the others from syncing.
- Development reads `.env.local` (`scripts/dev.mjs` and the `infra:*` scripts); `.env` is for staging and production. Rename an existing development `.env` to `.env.local`.
- `docker-compose.prod.yml` no longer publishes the API and database ports on the host.
- The web image serves the static app with Caddy instead of nginx and no longer proxies the API (the `proxy` service does). It has no host port: `WEB_PORT` is gone, and `docker compose up` alone no longer serves the app (development runs on the host, see the README; staging and production use `docker-compose.prod.yml`). nginx is gone from the project.

### Fixed
- GeoHub Field no longer overwrites a change someone else made while the form was open; it reports a conflict. A server fault or a refused row no longer deletes the feature from the device.
- GeoHub Field no longer signs the officer out when the connection drops while the session is being renewed, and opens from the device when the server cannot be reached.
- Tab strips and menus that do not fit a small screen, such as the asset settings and the Organization page, show a scroll bar.
- Map Studio opens a saved map at its saved position, zoom, pitch and bearing. It used to open at the default view, and saving again stored that view. Changing the basemap keeps the position too.
- Map Studio no longer marks a map as changed as soon as it is opened.
- Saving a reopened map keeps the features of its WFS layers and its description. Both used to be cleared. A map that already lost its WFS features needs the layer added again.

## [0.13.0] - 2026-12-21

### Added
- Map Studio: the *Style* tab of a hosted raster. A single-band raster (a DEM, say) can be drawn with a color ramp (pseudocolor: ramp, minimum and maximum, continuous or discrete, inverted), and any hosted raster has brightness, contrast, saturation, hue and resampling settings. The choice is saved with the map.
- Docker images are tagged with the release version as well as `latest` (`geohub/api:0.12.0`, `geohub/web:0.12.0`) and carry the `org.opencontainers.image.version` label. `scripts/bump-version.sh` keeps the default tag in `docker-compose.yml` in step, and the Release workflow checks it.

### Changed
- Map Studio Catalogue tab: the scope is a dropdown with *All* (the default), *My assets* and *Shared with me*.
- Map Studio toolbox is closed by default on every screen size; click the wrench button to open it.

### Fixed
- The Release workflow no longer fails when the GitHub Release already exists.

## [0.12.0] - 2026-12-21

### Changed
- *Workspace* is now *Catalogue* (*Katalog* in Indonesian). The routes keep the `/workspace` paths.
- Map Studio: the Catalogue tab lists assets (datasets, rasters, external services, tile services) with a type filter, and the built-in sample datasets are gone. The *Source* tab of the layer panel shows only the layer name, its type and a link to the asset details page.

- Map Studio menu: the left navigation rail is gone. A menu button beside the Map Studio icon opens the links, theme and sign out, on every screen size.
- Map Studio on a phone: the layers and properties panels are bottom sheets of the same height, opened from two buttons at the bottom centre and closed with X only (no drag handle). The map toolbox sits in the top-left corner. Only one panel is open at a time: the menu, layers, properties, Edit panel and attribute table close each other (on a wide screen the layers and properties panels can stay open together).
- Map Studio top bar: the *Map Studio* title is gone; the map name is shown instead (default *Untitled map*). The menu shows who is signed in above *Sign out*. On a wide screen opening the menu keeps the layers panel open. The map toolbox is a grid of four columns. On a phone the sheets rise from the bottom, fill down to the bottom edge with the two panel buttons inside, and the properties tabs have a visible scroll bar.
- Saving a map: the "N layers added" line is gone and a new map can be saved into one of my folders.
- Map Studio toolbox: the tools open to the right of the show/hide button, which has its own box on the left.
- Map Studio only offers what a layer supports: a raster or tile service layer has no *Table* button and its properties panel shows only *Source*; a vector layer drawn from tiles hides *Filter*, *Fields* and *Expressions*.
- Map Studio Catalogue tab follows the search order of the Catalogue: pick *My assets* or *Shared with me*, then the type, then search; a sort menu (last modified, newest, title, most viewed) sits beside the type filter.
- Catalogue: an ArcGIS REST or API data source is labelled *Service* instead of *Database*, the type filter reads *Databases & Services*, and datasets, databases and services each have their own icon (also in the *Create asset* menu).

### Removed
- Map Studio no longer imports data itself: the *Import* tab (GeoJSON upload, import from file, OGC import) is gone, so data is added from the Catalogue.

### Fixed
- The layer sheet on a phone no longer clips its tabs and heading behind oversized rounded corners.

## [0.11.0] - 2026-12-18

### Added
- Single sign-on settings in the admin UI (*Administration → Single sign-on*): provider, client secret (stored encrypted), connection test and the redirect URI to register. They replace the `GEOHUB_OIDC_*` environment until removed. Migration `0014`.
- `APP_ENV=development` opens private and loopback hosts and plain http for data sources, the OGC proxy and single sign-on, so external services can be tried without listing them. See [runtime modes](docs/modules/runtime-modes.md).

### Changed
- An unset `APP_ENV` now means production (it meant development), and a value other than `production` or `development` stops the API.
- Production refuses plain http to public hosts for data sources, the OGC proxy and single sign-on, and requires an https `GEOHUB_PUBLIC_URL` (plain `http://localhost` still passes).
- Single sign-on requests to the provider go through the outbound network guard: in production an identity provider on a private network must be listed in `GEOHUB_DATASOURCE_PRIVATE_HOSTS`.
- CI: dependencies build unoptimised and the end-to-end job runs alongside `rust`.
- Type names: *Data source* is now *Database* and *Service (OGC)* is *External Service*. In *Create asset*, *External services* lists ArcGIS REST service, OGC service (WMS/WFS) and API service, and a new *Tile Service* category holds WMTS service, XYZ Tiles and TMS (new raster tile-URL services, saved as `tile` items).
- Workspace: creating is split into two buttons. *Create asset* groups the entries as Create new (vector dataset, table), Import file, Raster, Database, External services (ArcGIS REST, API, OGC) and Upload file; *Create app* holds Map Studio and App Builder.
- The new-asset pages share one layout, the one of the file-import flow: the source-specific part first, then a card with title, description, folder and access. Table and file upload now have their own pages instead of a browser prompt and a file picker; the admin "Reset 2FA" confirmation is an in-app dialog too. The folder being viewed is the default folder.
- Database and external-service items are read-only for now: the *Import as dataset* action is hidden, so data is browsed and previewed live and not copied. Datasets imported earlier keep working.

### Fixed
- Previewing a SQL Server table or view could crash the API (a typed-NULL column was read as text), and a view or table without a primary key could not be previewed ("no usable key field"). A preview now falls back to the first column for ordering and shows rows with an empty key.

## [0.10.0] - 2026-12-17

### Added
- Public home: visitors who are not signed in see the organization's public content at the root URL, with a Sign in button at the top right; a public item opens on a read-only page (`/p/:id`). Signed-in users still get the portal home.
- Two-step verification: password accounts can turn on an authenticator-app code (TOTP) with 10 one-time recovery codes from *Account security*. Sign-in then asks for the code (`POST /api/auth/mfa`); turning it off needs the password and a code; admins can reset it for a member who lost the device.
- Single sign-on with one OpenID Connect provider (Keycloak, Entra ID and the like): authorization code flow with PKCE, ID token verified against the provider's keys, accounts linked by email or created as viewers. New settings `GEOHUB_OIDC_*`.
- Migration `0013`: `recovery_codes`, `user_identities` and the TOTP columns of `users`.

### Changed
- Sign-in answers `{"mfa_required": true, "mfa_token": …}` instead of a session for an account with two-step verification on.

## [0.9.0] - 2026-12-16

### Added
- Hosted rasters: upload a GeoTIFF from *Create → Raster*; it is converted to a Cloud Optimized GeoTIFF in EPSG:3857 and added as a layer in Map Studio, read in the browser from storage through an access-checked range proxy. A single-band numeric raster gets a color ramp. New asset type `raster`, `geohub-ingest raster`, and migration `0012`.

### Changed
- Web design system: sizes, spacing, breakpoints and controls come from shared tokens (`docs/design-system.md`); touch screens get taller controls and 16px inputs.
- Uploading a new asset file clears the raster processing state.

### Fixed
- Choices on the *Import from file* page are laid out like the export dialog.

## [0.8.0] - 2026-12-11

### Added
- File import: upload a zipped Shapefile, GeoPackage, KML/KMZ, CSV, Excel (`.xlsx`), DXF or GeoJSON file and import one layer into a new dataset, or a spreadsheet into a table. The layer, geometry type and CRS are chosen on upload; mixed files are imported one geometry type at a time. Available from Workspace (*Create → Import from file*) and the Map Studio add-data panel.
- `geohub-ingest`, a child process shipped in the API image that reads uploaded files under memory, CPU and time limits. New settings: `GEOHUB_INGEST_TMP`, `GEOHUB_INGEST_BIN`, `GEOHUB_INGEST_MEMORY_MB`.
- File export: signed-in users export a dataset to Shapefile (zip), GeoPackage, KML, CSV, Excel or DXF in EPSG:4326, EPSG:32748 or another EPSG code, from *Export* on the dataset page. The file holds only the rows and fields the user may read; a download is refused once the dataset's policies or schema changed. CSV, Excel and KML use domain labels and field aliases.
- `geohub-ingest write`, and the `export-tmp` volume for export scratch files (`GEOHUB_EXPORT_TMP`).

### Changed
- The API creates `GEOHUB_EXPORT_TMP` at start-up and refuses to start when it is not writable. Compose mounts the new `export-tmp` volume there; other deployments must provide a writable directory.
- Radio options in data-source and export dialogs sit next to their labels.

## [0.7.0] - 2026-12-10

### Added
- App Builder: the Map widget can link to a saved Map Studio map. The map is read on every load and rendered with Map Studio's renderer. Legend and Layers widgets follow it.
- App Builder: a hosted dataset layer of a saved map can be the data source of any widget (`map:<mapId>/<layerId>`), and keeps the layer's filter and calculated fields.
- App Builder: a new app can start from a saved map and layer.
- Versioning: `CHANGELOG.md`, `scripts/bump-version.sh`, a release workflow that runs on `v*` tags, and a CI check that the API and web versions match.

### Changed
- Data sources: the ArcGIS form now asks only for the portal URL plus the fields of the chosen authentication. A rejected token reports the server's error details.
- The QGIS plugin is no longer built into or served by the web image. It is released as a zip from the `geohub-qgis` repository.
- CI runs the E2E suite serially (`--test-threads=1`), because the tests share one IP and the login rate limit.
- Documentation is reorganized per module (`docs/modules/`) and milestone (`docs/MILESTONES.md`).
- Version numbering restarts at 0.x without pre-release labels (previously `1.0.0-alpha.1`).

### Fixed
- App Builder: linked maps keep OGC layers, layer stacking and pop-up fields.
- E2E: a rate-limited login waits out the window once and retries.

## [0.6.0] - 2026-12-10

### Added
- OGC API Features Part 1, read-only, at `/ogc`: landing page, conformance, an OpenAPI description, collections and items. It reads under the same permissions and row/column policies as REST.
- GeoHub QGIS plugin (separate repository): view datasets over OGC, and clone, edit and push over the sync API.
- Web: a *Connect QGIS* (Connect QGIS) block in account security settings, and the OGC URL on dataset overviews.
- An ArcGIS layer cut-over runbook in `docs/MIGRATION.md`.

### Fixed
- OpenAPI paths are server-relative, so they no longer resolve to `/ogc/ogc`.
- Row-restricted callers get an extent computed under their policy in collection lists.
- OGC responses are sent `Cache-Control: private, no-cache`.

## [0.5.0] - 2026-12-02

### Added
- A topographic-sheet visual theme.
- Organization branding: app name, logo, favicon and home-page hero, in *Organization → Branding*.

### Fixed
- Only active API keys count toward the 20-key limit.
- The home hero keeps its photo in proportion and stays readable on mobile.

## [0.4.0] - 2026-12-02

### Added
- Data source assets for PostgreSQL/PostGIS, MySQL/MariaDB, SQLite, SQL Server, REST and ArcGIS REST, with credentials sealed using AES-256-GCM.
- A shared outbound network guard with the `GEOHUB_DATASOURCE_PRIVATE_HOSTS` allowlist.
- Imported datasets: read-only mirrors with stable ids, transactional refreshes, run history and detach.
- An import scheduler with run leases, concurrency limits and pause after failures.

### Fixed
- `config.import` can only be set through the import routes.
- Data source credentials stay bound to the host they were entered for.
- Empty or repeated source keys fail the run, and single-part geometries fit Multi datasets.
- Security advisories: bumped react-router and dompurify.

## [0.3.0] - 2026-12-02

### Added
- Table datasets (no geometry).
- 1:N relations from spatial datasets to tables, with relation-key validation on every write path.
- Related records, counts and `related_parents`. Share, visibility and delete can include related tables.
- Web: the parent and its tables are shown as one package. Related records in GeoHub Field work offline.

## [0.2.0] - 2026-11-30

### Added
- Feature history, recorded by a trigger, with a per-feature history endpoint and panel.
- Reading a dataset as of a past time (`as_of`).
- Restoring a feature to an earlier version.
- Stored sync conflicts that the dataset manager can apply or dismiss.

### Fixed
- Layer save compares geometry exactly, and checks write scope before storing conflicts.

## [0.1.0] - 2026-11-27

### Added
- A monorepo with a Rust API rewritten around the `geohub-policy` engine, S3 object storage and MVT tiles.
- Row and column policies, sharing with expiry, API keys, and an audit log.
- GeoHub Field, an offline PWA.
- Workspace with personal folders, an asset details page and a dataset schema editor.
- Map Studio with Map Viewer–style layer properties and an Edit panel.
- App Builder with templates and 21 widgets.
- Light and dark themes.

[Unreleased]: https://github.com/suhendra0812/geohub/compare/v0.17.0...HEAD
[0.17.0]: https://github.com/suhendra0812/geohub/compare/v0.16.0...v0.17.0
[0.16.0]: https://github.com/suhendra0812/geohub/compare/v0.15.0...v0.16.0
[0.15.0]: https://github.com/suhendra0812/geohub/compare/v0.14.0...v0.15.0
[0.14.0]: https://github.com/suhendra0812/geohub/compare/v0.13.0...v0.14.0
[0.13.0]: https://github.com/suhendra0812/geohub/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/suhendra0812/geohub/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/suhendra0812/geohub/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/suhendra0812/geohub/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/suhendra0812/geohub/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/suhendra0812/geohub/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/suhendra0812/geohub/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/suhendra0812/geohub/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/suhendra0812/geohub/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/suhendra0812/geohub/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/suhendra0812/geohub/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/suhendra0812/geohub/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/suhendra0812/geohub/releases/tag/v0.1.0
