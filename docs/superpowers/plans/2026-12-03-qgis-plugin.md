# GeoHub for QGIS Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** QGIS users can view GeoHub datasets through a read-only OGC API Features endpoint and edit them through a GeoHub QGIS plugin (clone → edit → push over the existing `/sync` API).

**Architecture:** The Rust API gains a thin `/ogc` router that formats the existing policy-filtered feature queries as OGC API Features Part 1 (read-only). A new Python QGIS plugin in `apps/qgis-plugin/` keeps all decision logic (schema mapping, geometry round-trip, change detection, push/pull planning) in a pure `core` package tested with pytest, and a thin QGIS layer for network, GeoPackage I/O, browser and dialogs. The web image serves the plugin zip and a private `plugins.xml`.

**Tech Stack:** Rust 1.98 / axum 0.8 / sqlx 0.9 / PostGIS · Python 3 + PyQt (`qgis.PyQt`), QGIS 4.x (Qt6/PyQt6), pytest · nginx-unprivileged · React (two small UI additions).

**Spec:** `docs/superpowers/specs/2026-12-03-qgis-plugin-design.md` (read its "Calls made after the builder check" — they override the Design section).

## Global Constraints

- No new server write logic for features: QGIS writes only through `POST /api/assets/{id}/sync` (`features::push`).
- Every `/ogc` response goes through `acl::dataset_access`; hidden columns never appear; out-of-policy rows are indistinguishable from non-existent rows; a row-restricted caller never receives the full `assets.extent`.
- Output CRS is CRS84 only; JSON only (`application/json`, `application/geo+json`); no HTML.
- Plugin: **QGIS 4.x only** (Qt6/PyQt6 through `qgis.PyQt`; fully scoped enums, e.g. `Qt.AlignmentFlag.AlignLeft`); Python stdlib + what QGIS ships (`qgis`, `qgis.PyQt`, `osgeo`); no pip dependencies at runtime; no Windows-only code. Dev machine: QGIS 4.4.0, Python 3.12, GDAL 3.13 at `C:\OSGeo4W` (`python-qgis.bat` runs headless scripts).
- Plugin code stays **portable to QGIS 3.40** so that support can be switched on later without rewrites (metadata stays `qgisMinimumVersion=4.0` for now): import Qt only via `qgis.PyQt` (never `PyQt5`/`PyQt6`); fully scoped enums; `exec()` not `exec_()`; field types via `QMetaType.Type`; any version difference goes in `geohub_qgis/compat.py` and nowhere else; no QGIS APIs marked deprecated in 3.40. Task 3's `conftest.py` also fails on a direct `PyQt5`/`PyQt6` import or `exec_(` anywhere under `geohub_qgis/`.
- **No code, tests or text copied from the GratisGIS plugin (AGPL-3.0).**
- Docs/comments in English. GeoHub web strings via `tx('Indonesian', 'English')`. Plugin UI strings in Indonesian.
- API key auth: `Authorization: Bearer ghk_…`. The key lives only in the QGIS Auth Manager.
- Server gates: `cargo fmt --all -- --check`, `cargo clippy --workspace --all-targets --locked -- -D warnings`, `cargo test --workspace --locked`, E2E in `apps/api/tests/e2e.rs`. Web gates: `npm run typecheck && npm run build`. Plugin gate: `python -m pytest apps/qgis-plugin/tests`.

## Review Focus

1. A push interrupted mid-way (network drop after batch 1 of 3): rows the server accepted are rebased, everything else stays pending and is re-sent next time — never sent twice as a create, never lost. → test in Task 4.
2. A row-restricted user listing `/ogc/collections`: must not see the full extent or collections they cannot read rows from. → E2E in Task 1.
3. A user who edits a read-only (unregistered) field anyway, e.g. with the field calculator: the change is never pushed, and a row changed only there produces no op. → test in Task 4.
4. A feature originally `Point` edited into a 2-part `MultiPoint`: stays Multi (cannot be demoted), a 1-part Multi goes back to `Point`. → test in Task 3.
5. `/ogc/.../items` edge inputs: offset past the end (empty, no `next`), `limit` over 10 000 (clamped), malformed `bbox` (400), unknown or other-asset `fid` (404). → E2E in Task 2.

---

## File Structure

**Server**
- Create `apps/api/src/routes/ogc_features.rs` — OGC API Features read handlers (landing, conformance, collections, items, item) and their helpers. (Kept apart from `ogc.rs`, which is the outbound proxy.)
- Modify `apps/api/src/routes/mod.rs` — register `/ogc*` routes.
- Modify `apps/api/src/state.rs` — `ogc_api_limiter`.
- Modify `apps/api/src/config.rs` — optional `public_url`.
- Modify `apps/web/nginx.conf`, `apps/web/vite.config.ts` — proxy `/ogc`, serve `/qgis/`.
- Modify `apps/api/tests/e2e.rs` — `ogc_features()` test.

**Plugin** (separate private repo `suhendra0812/geohub-qgis-plugin`, cloned next to geohub at `D:/Users/suhendra/Development/geohub-qgis-plugin`; moved there with its history on 2026-12-08 — paths below that start with `apps/qgis-plugin/` now mean that repo's root)
- `geohub_qgis/metadata.txt`, `geohub_qgis/__init__.py` (`classFactory`), `geohub_qgis/plugin.py` (menu/actions).
- `geohub_qgis/core/` — pure Python, **must not import `qgis` or `osgeo`**: `schema.py`, `geometry.py`, `changes.py`, `push.py`, `pull.py`.
- `geohub_qgis/qgis_io/` — QGIS-dependent: `client.py`, `connection.py`, `browser.py`, `clone.py`, `sync.py`, `dialogs.py`.
- `tests/` — pytest for `core` only.
- `build_zip.py` — packages `geohub_qgis/` into `geohub_qgis-<version>.zip`.
- `plugins.xml.template`.

**Distribution / web / docs**
- Modify `apps/web/Dockerfile`, `docker-compose.yml`, `.env.example`, `.github/workflows/ci.yml`.
- Create `apps/web/docker-entrypoint.d/40-geohub-qgis.sh`.
- Modify `apps/web/src/pages/settings/SecurityPage.tsx`, `apps/web/src/pages/workspace/AssetDetailsPage.tsx`.
- Modify `docs/MIGRATION.md`, `README.md`, `docs/ARCHITECTURE.md`.

---

### Task 1: OGC landing, conformance and collections

**Files:**
- Create: `apps/api/src/routes/ogc_features.rs`
- Modify: `apps/api/src/routes/mod.rs` (add `pub mod ogc_features;` and routes next to `/api/ogc/proxy`), `apps/api/src/state.rs:14-42`, `apps/api/src/config.rs`, `apps/web/nginx.conf`, `apps/web/vite.config.ts:9-11,49`, `docker-compose.yml` (api env), `.env.example`
- Test: `apps/api/tests/e2e.rs` (new `#[tokio::test] async fn ogc_features()`)

**Interfaces:**
- Produces: `fn base_url(state: &AppState, headers: &HeaderMap) -> String` (no trailing slash; `config.public_url` if set, else `X-Forwarded-Proto` (default `http`) + `Host`); `async fn readable_collection(state, p: Option<&Principal>, id: Uuid) -> Result<(AssetHead, DataAccess)>` (404 unless a non-table dataset with `access.can_read()`); `fn collection_json(base: &str, head: &AssetHead, bbox: Option<[f64; 4]>) -> Value`; `fn check_rate(state, p: Option<&Principal>, meta: &ReqMeta) -> Result<()>`. Task 2 uses all four.
- Config: `Config.public_url: Option<String>` from env `GEOHUB_PUBLIC_URL` (trimmed, trailing `/` removed, must start with `http://` or `https://` else startup error).
- State: `ogc_api_limiter: RateLimiter::new(600, Duration::from_secs(60))`, keyed by user id when authenticated, else by IP.

- [ ] **Step 1: Write the failing E2E test** `ogc_features()` (skip when `GEOHUB_E2E_URL` unset, same as `end_to_end`). Fixture: admin creates dataset `Sites-ogc {run}` with points A (Cikarang, 107.15,-6.30), B (Jakarta, 106.80,-6.20), a table via `new_table`, a worker in a team, team share `view`, and a policy `row_filter district = Cikarang, fields [name, district]` for the team. Assertions:
  ```rust
  // landing + conformance (anonymous)
  let (s, l) = anon.get("/ogc").await; assert_eq!(s, 200);
  assert!(links(&l).contains(&"conformance") && links(&l).contains(&"data"));
  let (_, c) = anon.get("/ogc/conformance").await;
  assert!(c["conformsTo"].as_array().unwrap().contains(&json!("http://www.opengis.net/spec/ogcapi-features-1/1.0/conf/core")));
  assert!(c["conformsTo"].as_array().unwrap().contains(&json!("http://www.opengis.net/spec/ogcapi-features-1/1.0/conf/geojson")));
  // admin sees the dataset with the full extent, never the table
  let ids = coll_ids(&admin.get("/ogc/collections").await.1);
  assert!(ids.contains(&ds) && !ids.contains(&table));
  let (_, full) = admin.get(&format!("/ogc/collections/{ds}")).await;
  assert_eq!(full["extent"]["spatial"]["bbox"][0], json!([106.8, -6.3, 107.15, -6.2]));
  assert_eq!(full["extent"]["spatial"]["crs"], "http://www.opengis.net/def/crs/OGC/1.3/CRS84");
  // row-restricted worker: extent of Cikarang only (degenerate box at A)
  let (_, w) = worker.get(&format!("/ogc/collections/{ds}")).await;
  assert_eq!(w["extent"]["spatial"]["bbox"][0], json!([107.15, -6.3, 107.15, -6.3]));
  // anonymous: private dataset is 404, absent from list
  assert_eq!(anon.get(&format!("/ogc/collections/{ds}")).await.0, 404);
  assert_eq!(anon.get(&format!("/ogc/collections/{table}")).await.0, 404);
  ```
  (`links(v)` = the `rel` values; `coll_ids(v)` = `collections[].id`. Compare floats with a 1e-9 tolerance helper if exact equality is flaky.)

- [ ] **Step 2: Run it to verify it fails** — start the stack (`docker compose up -d --build db storage api`), run `GEOHUB_E2E_URL=http://127.0.0.1:8080 GEOHUB_E2E_PASSWORD=… cargo test -p geohub-api --test e2e ogc_features -- --nocapture`. Expected: FAIL, `/ogc` returns 404.

- [ ] **Step 3: Implement** in `ogc_features.rs`:
  - `landing` → `{title: "GeoHub", links: [self, conformance (rel "conformance"), data (rel "data", href "{base}/ogc/collections")]}`; links `type` `application/json`.
  - `conformance` → exactly the core and geojson classes above plus OAS30, and `/ogc/api` serves an OpenAPI 3.0 document (QGIS 4.4 requires a `service-desc` link — added in Task 1b).
  - `collections` → list non-table datasets visible to the caller using `acl::VISIBLE_SQL` + `visible_binds`, `a.type = 'dataset' AND COALESCE(a.config->>'kind','') <> 'table'`, ordered by title; for each, `acl::dataset_access`; skip when `!access.can_read()`. Extent rule: `RowScope::All` → `assets.extent`; `RowScope::Filter` → `ST_Extent(f.geom)` over `features f WHERE asset_id = $1 AND NOT deleted AND {row_predicate}`; null extent → omit `extent`.
  - `collection` (`/ogc/collections/{id}`) → `readable_collection` then the same JSON.
  - Collection JSON: `id` (uuid), `title`, `itemType: "feature"`, `crs: [CRS84]`, `extent.spatial {bbox: [[…]], crs: CRS84}`, links `self` and `items` (`{base}/ogc/collections/{id}/items`, type `application/geo+json`).
  - All handlers take `MaybeAuth`, `ReqMeta`, `HeaderMap`; call `check_rate` first.
  - Routes: `/ogc`, `/ogc/conformance`, `/ogc/collections`, `/ogc/collections/{id}`.
  - nginx: `location /ogc { proxy_pass http://api:8080; proxy_set_header Host $http_host; … same headers as /api/ }`. Vite: add `'/ogc'` to `proxy` and `/^\/ogc/`, `/^\/qgis\//` to `navigateFallbackDenylist`.
  - Compose api env: `GEOHUB_PUBLIC_URL: ${GEOHUB_PUBLIC_URL:-}`; `.env.example`: `GEOHUB_PUBLIC_URL=` with a comment ("public base URL, e.g. https://gis.jababeka.com — used in OGC links and the QGIS plugin repository").

- [ ] **Step 4: Run the E2E test and the gates** — expected: `ogc_features` PASS; fmt, clippy, unit tests clean.

- [ ] **Step 5: Commit** — `feat(api): OGC API Features landing, conformance and collections`

### Task 2: OGC items and single item

**Files:**
- Modify: `apps/api/src/routes/ogc_features.rs`, `apps/api/src/routes/mod.rs`
- Test: `apps/api/tests/e2e.rs` (extend `ogc_features()`)

**Interfaces:**
- Consumes: Task 1 helpers.
- Produces: `GET /ogc/collections/{id}/items?limit&offset&bbox` and `GET /ogc/collections/{id}/items/{fid}`. The plugin does **not** consume these (it uses `/sync`); QGIS's own OAPIF provider does.

- [ ] **Step 1: Extend the failing E2E test** (add a second admin dataset `other_ds` with one point to the Task 1 fixture)
  ```rust
  let (s, fc) = worker.get(&format!("/ogc/collections/{ds}/items")).await;
  assert_eq!(s, 200);
  assert_eq!(fc["type"], "FeatureCollection");
  assert_eq!(fc["numberReturned"], 1);
  assert!(fc.get("numberMatched").is_none());
  let f0 = &fc["features"][0];
  assert_eq!(f0["properties"]["name"], "A");
  assert!(f0["properties"].get("pop").is_none(), "hidden column");
  let b_id = /* B's id via admin /api/assets/{ds}/features */;
  assert_eq!(worker.get(&format!("/ogc/collections/{ds}/items/{b_id}")).await.0, 404, "out of policy");
  assert_eq!(admin.get(&format!("/ogc/collections/{ds}/items/{}", Uuid::new_v4())).await.0, 404);
  assert_eq!(admin.get(&format!("/ogc/collections/{other_ds}/items/{b_id}")).await.0, 404, "fid of another asset");
  // paging: admin, limit=1 → next link with offset=1; offset=2 → empty, no next
  let (_, p1) = admin.get(&format!("/ogc/collections/{ds}/items?limit=1")).await;
  assert_eq!(p1["numberReturned"], 1);
  assert!(next_href(&p1).unwrap().contains("offset=1"));
  let (_, p3) = admin.get(&format!("/ogc/collections/{ds}/items?limit=1&offset=2")).await;
  assert_eq!(p3["numberReturned"], 0); assert!(next_href(&p3).is_none());
  // bbox around B only
  let (_, bb) = admin.get(&format!("/ogc/collections/{ds}/items?bbox=106.7,-6.25,106.9,-6.15")).await;
  assert_eq!(bb["numberReturned"], 1);
  assert_eq!(admin.get(&format!("/ogc/collections/{ds}/items?bbox=1,2,3")).await.0, 400);
  assert_eq!(admin.get(&format!("/ogc/collections/{ds}/items?limit=999999")).await.0, 200);
  // read-only API key can read
  ```
  Also create a read-only API key for the worker (`POST /api/me/api-keys {name, read_only: true}`) and assert `items` returns 200 with that bearer.

- [ ] **Step 2: Run it** — expected FAIL (404 on `/items`).

- [ ] **Step 3: Implement** `items` and `item`:
  - `limit` default 1000, clamp 1..=10 000; `offset` default 0, min 0; `bbox` = 4 comma floats else 400 `"invalid bbox"`.
  - Query like `features::read` (reuse `masked_props`, `row_predicate`, `bind_all_as`) but `ORDER BY f.id LIMIT $limit+1 OFFSET $offset`; features carry `id`, `geometry`, `properties` (no `version`).
  - Response: `type`, `features` (≤ limit), `numberReturned`, `timeStamp` (RFC 3339 now), links `self` and, when limit+1 rows came back, `next` (same query string with `offset=offset+limit`). Content type `application/geo+json`, `Cache-Control: private, no-cache`.
  - `item`: one row by `f.id = $fid AND f.asset_id = $id AND NOT f.deleted AND {pred}`; none → 404 (`AppError::NotFound`); `!access.can_read()` → 404.

- [ ] **Step 4: Run E2E + gates** — expected PASS.

- [ ] **Step 5: Commit** — `feat(api): OGC API Features items with policies, paging and bbox`

### Task 3: Plugin scaffold, schema mapping and geometry round-trip (pure core)

**Files:**
- Create: `apps/qgis-plugin/geohub_qgis/{__init__.py,metadata.txt,plugin.py}`, `geohub_qgis/core/{__init__.py,schema.py,geometry.py}`, `apps/qgis-plugin/tests/{conftest.py,test_schema.py,test_geometry.py}`, `apps/qgis-plugin/build_zip.py`, `apps/qgis-plugin/README.md`, `apps/qgis-plugin/pyproject.toml` (pytest config only: `testpaths = ["tests"]`, `pythonpath = ["."]`)
- Modify: `.github/workflows/ci.yml` (new `qgis-plugin` job: setup-python 3.12, `pip install pytest`, `python -m pytest apps/qgis-plugin/tests`, `python apps/qgis-plugin/build_zip.py --out dist/`, upload `dist/*.zip` as artifact `geohub-qgis-plugin`)

**Interfaces:**
- Produces (`core/schema.py`):
  ```python
  FieldKind = Literal["text", "integer", "decimal", "boolean", "date", "datetime"]
  @dataclass(frozen=True)
  class FieldSpec:
      name: str; kind: FieldKind; alias: str; required: bool
      default: Any; domain: dict | None; readonly: bool
  def date_kind(values: Iterable[Any]) -> Literal["date", "datetime"]
  def field_specs(schema: list[dict], readable: list[str] | None, props: Iterable[Mapping[str, Any]]) -> list[FieldSpec]
  ```
  `schema` = `config.schema` entries (`name`, `alias`, `dataType`, `required`, `default`, `domain`); `readable` = pull's `fields` (`None` = all). Registered fields not in `readable` are dropped. Properties seen in `props` but not in `schema` → `FieldSpec(kind="text", readonly=True, alias=name)`, appended sorted by name. Schema `date` → `date_kind(values of that field)`.
- Produces (`core/geometry.py`):
  ```python
  Family = Literal["point", "line", "polygon", "none", "collection"]
  def family(geojson_type: str | None) -> Family
  def to_multi(geom: dict | None) -> dict | None
  def restore_type(geom: dict | None, original_type: str | None) -> dict | None
  def dominant_type(types: Iterable[str]) -> str   # most frequent original type within one family; ties → single type
  ```
  `restore_type`: a 1-part Multi* whose `original_type` is the single type → single geometry; ≥2 parts → unchanged Multi; `original_type None` (new feature) → caller passes the layer's `dominant_type`.
- `metadata.txt`: `name=GeoHub`, `qgisMinimumVersion=4.0`, `qgisMaximumVersion=4.99`, `supportsQt6=True`, `version=0.1.0`, `author=PT Jababeka`, `about`/`description` in Indonesian, `experimental=True`. `build_zip.py --out DIR` reads `version` from it and writes `DIR/geohub_qgis-<version>.zip` (top-level folder `geohub_qgis/`, excluding `__pycache__`). Prints the path.
- `plugin.py`: `class GeoHubPlugin` with `initGui()` creating menu *GeoHub* (actions wired in Tasks 6–8; for now only *Tentang GeoHub* showing the version) and `unload()`.

- [ ] **Step 1: Write failing tests**
  ```python
  def test_date_kind_detects_time():
      assert date_kind(["2026-01-02", None]) == "date"
      assert date_kind(["2026-01-02", "2026-01-02T08:00:00+07:00"]) == "datetime"
  def test_field_specs_filters_and_marks_unregistered():
      schema = [{"name": "nama", "alias": "Nama", "dataType": "text", "required": True},
                {"name": "rahasia", "dataType": "text"},
                {"name": "tgl", "dataType": "date"}]
      specs = field_specs(schema, ["nama", "tgl", "extra"], [{"nama": "A", "tgl": "2026-01-02", "extra": 1}])
      assert [s.name for s in specs] == ["nama", "tgl", "extra"]
      assert specs[0].required and specs[0].alias == "Nama"
      assert specs[1].kind == "date"
      assert specs[2].kind == "text" and specs[2].readonly
  def test_field_specs_readable_none_means_all(): ...  # 'rahasia' kept
  def test_restore_type_single_part_multi_back_to_point():
      g = {"type": "MultiPoint", "coordinates": [[1, 2]]}
      assert restore_type(g, "Point") == {"type": "Point", "coordinates": [1, 2]}
  def test_restore_type_keeps_multi_with_two_parts():
      g = {"type": "MultiPoint", "coordinates": [[1, 2], [3, 4]]}
      assert restore_type(g, "Point") == g
  def test_family_and_to_multi():
      assert family("LineString") == "line" and family(None) == "none" and family("GeometryCollection") == "collection"
      assert to_multi({"type": "Polygon", "coordinates": [[[0,0],[1,0],[1,1],[0,0]]]})["type"] == "MultiPolygon"
  def test_dominant_type(): assert dominant_type(["Point", "MultiPoint", "Point"]) == "Point"
  ```
  `conftest.py` asserts nothing under `geohub_qgis/core` imports `qgis` or `osgeo` (grep the source files).

- [ ] **Step 2: Run** `python -m pytest apps/qgis-plugin/tests -q` — expected FAIL (ImportError).
- [ ] **Step 3: Implement** the signatures above plus scaffold, `build_zip.py`, CI job.
- [ ] **Step 4: Run tests and** `python apps/qgis-plugin/build_zip.py --out dist/` — expected PASS and `dist/geohub_qgis-0.1.0.zip`.
- [ ] **Step 5: Commit** — `feat(qgis): plugin scaffold with schema and geometry mapping`

### Task 4: Change detection and push planning (pure core)

**Files:**
- Create: `geohub_qgis/core/changes.py`, `geohub_qgis/core/push.py`, `tests/test_changes.py`, `tests/test_push.py`

**Interfaces:**
- Consumes: `restore_type` (Task 3).
- Produces (`core/changes.py`):
  ```python
  @dataclass(frozen=True)
  class Baseline: geohub_id: str; version: int; hash: str; props: dict
  @dataclass(frozen=True)
  class LocalRow:
      geohub_id: str; wkb: bytes | None; geometry: dict | None  # GeoJSON as read from the GPKG
      attrs: dict; geomtype: str | None; layer_type: str          # layer's dominant_type
  @dataclass(frozen=True)
  class Change:
      kind: Literal["create", "update", "delete"]; geohub_id: str
      base_version: int | None; row: LocalRow | None; changed_props: dict
  def row_hash(wkb: bytes | None, attrs: Mapping[str, Any]) -> str
  def detect_changes(rows: Iterable[LocalRow], baselines: Mapping[str, Baseline], readonly: set[str]) -> list[Change]
  ```
  `row_hash` = sha256 hex of `wkb or b""` + canonical JSON of `attrs` (sorted keys, `separators=(",", ":")`, `default=str`), **excluding readonly fields** (callers pass them in `readonly`; `detect_changes` strips them before hashing). Update = hash differs; `changed_props` = keys whose value differs from `baseline.props` (readonly excluded). Create = no baseline (all non-readonly, non-None attrs). Delete = baseline without row.
- Produces (`core/push.py`):
  ```python
  MAX_OPS = 1000
  def build_ops(changes: list[Change]) -> list[dict]
  def batches(ops: list[dict], size: int = MAX_OPS) -> list[list[dict]]
  @dataclass
  class PushOutcome:
      accepted: list[tuple[str, int | None]]     # (id, new version); None for accepted deletes
      conflicts: list[tuple[str, dict]]          # (id, server feature)
      rejected: list[tuple[str, str, str]]       # (id, status 'denied'|'error', message)
  def classify(results: list[dict]) -> PushOutcome
  ```
  Op shape exactly as the server: upsert `{"op":"upsert","id","base_version"(omit for create),"geometry": restore_type(row.geometry, row.geomtype or row.layer_type),"properties": changed_props}` — geometry is always sent for creates and updates. Delete `{"op":"delete","id","base_version"}`. Ids not present in `results` are in no list (still pending).

- [ ] **Step 1: Write failing tests**
  ```python
  def test_unchanged_row_is_not_a_change(): ...  # row_hash equal → []
  def test_create_update_delete():
      # baseline a (v3), b (v1); rows: a changed 'kondisi', c new; b missing
      ch = {c.geohub_id: c for c in detect_changes(rows, base, set())}
      assert ch["a"].kind == "update" and ch["a"].base_version == 3 and ch["a"].changed_props == {"kondisi": "rusak"}
      assert ch["c"].kind == "create" and ch["c"].base_version is None
      assert ch["b"].kind == "delete" and ch["b"].base_version == 1
  def test_readonly_field_edit_is_ignored():  # Review Focus 3
      # only 'extra' (readonly) differs → no change; with 'nama' too → changed_props has only 'nama'
  def test_build_ops_restores_single_geometry():
      op = build_ops([create_with_multipoint_1_part_layer_type_point])[0]
      assert op["geometry"]["type"] == "Point" and "base_version" not in op
  def test_batches_split_at_1000(): assert [len(b) for b in batches(list(range(2500)))] == [1000, 1000, 500]
  def test_classify_partial_results_leaves_rest_pending():  # Review Focus 1
      out = classify([{"id": "a", "status": "ok", "version": 4},
                      {"id": "b", "status": "conflict", "server": {"id": "b"}},
                      {"id": "c", "status": "denied", "message": "x"}])
      assert out.accepted == [("a", 4)] and out.conflicts == [("b", {"id": "b"})]
      assert out.rejected == [("c", "denied", "x")]
  ```
- [ ] **Step 2: Run** — FAIL (ImportError).
- [ ] **Step 3: Implement** the signatures.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** — `feat(qgis): change detection and push planning`

### Task 5: Pull merge planning (pure core)

**Files:**
- Create: `geohub_qgis/core/pull.py`, `tests/test_pull.py`

**Interfaces:**
- Consumes: `Baseline` (Task 4).
- Produces:
  ```python
  @dataclass(frozen=True)
  class Incoming: id: str; version: int; deleted: bool; feature: dict | None   # one entry of pull "changes"
  @dataclass
  class PullPlan: upsert: list[Incoming]; delete: list[str]; conflicts: list[Incoming]
  def plan_pull(incoming: list[Incoming], baselines: Mapping[str, Baseline], locally_changed: set[str]) -> PullPlan
  ```
  Rules: id not locally changed → `deleted` ? `delete` (only if a baseline exists) : `upsert`; id locally changed (update or delete) and `version != baseline.version` → `conflicts`; locally changed and same version → skip (nothing new). Incoming with no baseline and not local → `upsert`.

- [ ] **Step 1: Write failing tests** — one test per rule above, plus `test_tombstone_for_unknown_id_is_ignored` (`delete` empty).
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** — `feat(qgis): pull merge planning`

### Task 6: Connect, browse and view (QGIS side)

**Files:**
- Create: `geohub_qgis/qgis_io/{__init__.py,client.py,connection.py,browser.py,dialogs.py}`
- Modify: `geohub_qgis/plugin.py`

**Interfaces:**
- Produces (`client.py`):
  ```python
  class ApiError(Exception): status: int; message: str
  class GeoHubClient:
      def __init__(self, base_url: str, authcfg: str) -> None
      def me(self) -> dict                                   # GET /api/me
      def assets(self, **filters) -> list[dict]              # GET /api/assets (type=dataset)
      def folders(self) -> list[dict]                        # GET /api/folders
      def asset(self, asset_id: str) -> dict                 # GET /api/assets/{id}
      def pull(self, asset_id: str, since: int, limit: int = 5000) -> dict
      def push(self, asset_id: str, ops: list[dict]) -> dict # POST /api/assets/{id}/sync
  ```
  Uses `QgsBlockingNetworkRequest` with `authcfg` applied (so QGIS proxy settings apply); JSON in/out; non-2xx → `ApiError` with the server's `error.message`. Called only from `QgsTask`s, never on the UI thread for pull/push.
- Produces (`connection.py`): `Connection(name, base_url, authcfg)`; `load_connections() -> list[Connection]`, `save_connection(c)`, stored in `QgsSettings` under `geohub/connections/<name>`; `create_auth_config(name, api_key) -> str` creates an **APIHeader** auth config with header `Authorization: Bearer <key>` in the QGIS Auth Manager and returns its id (verify the method key name against QGIS 4.4 — `authmethod_apiheader` is installed on the dev machine; if it does not work, stop and report — do not put the key in URLs or settings).
- Connect dialog (*GeoHub → Hubungkan…*): fields *Nama koneksi*, *URL portal*, *API key*; on OK calls `me()`, shows "Terhubung sebagai {display_name}"; the key is never written to `QgsSettings`.
- Browser provider: root *GeoHub* → one node per connection → *Konten Saya* (folders → datasets), *Dibagikan ke saya*, *Organisasi*. Dataset context menu: *Tambahkan ke peta* (non-table only) → `QgsVectorLayer(f"url='{base}/ogc' typename='{id}' authcfg='{authcfg}'", title, "OAPIF")`; *Clone untuk edit…* (wired in Task 7).

- [ ] **Step 1: Manual acceptance checklist** (no QGIS in CI) — write it into `apps/qgis-plugin/README.md` § Manual tests: connect with a valid key / a wrong key (error message shown); browse three nodes; add an OGC layer of a row-restricted dataset as the restricted user and see only permitted rows and columns.
- [ ] **Step 2: Implement** the interfaces.
- [ ] **Step 3: Run the checklist** against a local stack in QGIS 4.4 (install via `build_zip.py` → *Plugins → Install from ZIP*). Expected: all items pass. Record the QGIS version used in the commit message.
- [ ] **Step 4: Run** `python -m pytest apps/qgis-plugin/tests` — still PASS (core untouched).
- [ ] **Step 5: Commit** — `feat(qgis): connect, browse and view GeoHub datasets`

### Task 7: Clone to GeoPackage

**Files:**
- Create: `geohub_qgis/qgis_io/clone.py`
- Modify: `geohub_qgis/qgis_io/browser.py`, `geohub_qgis/qgis_io/dialogs.py`

**Interfaces:**
- Consumes: `GeoHubClient.pull/asset` (Task 6), `field_specs`, `family`, `to_multi`, `dominant_type` (Task 3), `row_hash`, `Baseline` (Task 4).
- Produces:
  ```python
  @dataclass
  class CloneInfo: path: str; asset_id: str; layers: dict[str, str]  # family → gpkg layer name
  def clone_dataset(client: GeoHubClient, conn: Connection, asset_id: str, folder: str, feedback: QgsFeedback) -> CloneInfo
  @dataclass
  class CloneMeta:
      portal_url: str; connection: str; asset_id: str; title: str; cursor: int
      can_write: bool; imported: bool; fields: list[str] | None
      readonly_fields: list[str]; layer_types: dict[str, str]; cloned_at: str
  def open_clone(path: str) -> CloneMeta      # reads geohub_meta
  def read_rows(path: str) -> tuple[list[LocalRow], dict[str, Baseline]]
  def write_rows(path: str, upserts: list[dict], deletes: list[str], versions: dict[str, int]) -> None  # writes rows, then re-reads them to store baselines
  ```
  GeoPackage contents exactly as spec Design §Clone and Calls 3, 4, 7: one layer per family (`<title>_titik`, `<title>_garis`, `<title>_area`, `<title>_tanpa_geometri`), multi types, system columns `geohub_id`, `geohub_version`, `geohub_geomtype` (hidden, not editable); tables `geohub_baseline(geohub_id TEXT PK, version INT, hash TEXT, props TEXT)`, `geohub_meta(key TEXT PK, value TEXT)` with keys `portal_url`, `connection`, `asset_id`, `title`, `cursor`, `can_write`, `imported`, `fields` (JSON), `readonly_fields` (JSON), `layer_types` (JSON family → dominant type), `cloned_at`, and `geohub_conflicts(geohub_id TEXT PK, server TEXT, source TEXT)` (`source` = `push`|`pull`). Baseline hashes are always computed from rows **read back** from the GeoPackage. Default value of `geohub_id` = `uuid('WithoutBraces')`. Field widgets: coded domain → Value Map (labels), range → Range, required → not-null constraint, readonly → not editable. GeometryCollection rows skipped and counted. Layers added to the project in a group named after the dataset; if `can_write` is false → layer read-only and the group name suffixed "(hanya baca)"; if `imported` → message bar "Diimpor dari sumber data — bisa diedit setelah dilepas dari sumber".
  Schema source: `client.asset(id)["config"]["schema"]` (never `/schema`). Default folder: `<QGIS profile>/GeoHub/`.

- [ ] **Step 1: Add manual tests** to the README: clone a mixed dataset (points + polygons + null geometry + one GeometryCollection) → 3 layers + skip count 1; domains show as dropdowns; a hidden-by-policy field absent; clone an imported dataset → read-only with the message; clone as viewer → read-only.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Run the manual tests** — all pass.
- [ ] **Step 4: Run** pytest — PASS.
- [ ] **Step 5: Commit** — `feat(qgis): clone datasets to GeoPackage`

### Task 8: Push, pull, conflicts and re-clone

**Files:**
- Create: `geohub_qgis/qgis_io/sync.py`
- Modify: `geohub_qgis/qgis_io/dialogs.py`, `geohub_qgis/plugin.py`

**Interfaces:**
- Consumes: Tasks 4, 5, 7.
- Produces: `push_clone(path, client, feedback) -> PushOutcome`, `pull_clone(path, client, feedback) -> PullPlan`, `resolve_conflict(path, geohub_id, keep: Literal["server", "mine"]) -> None`, `reclone(path, client, feedback) -> CloneInfo`.
  - Push: refuse while any of the clone's layers has unsaved edits (ask *Simpan edit sekarang?* → commit → continue). Summary dialog (n dibuat / diubah / dihapus) → batches → after **each** batch apply `classify`: accepted → update baseline + `geohub_version`; conflicts → insert into `geohub_conflicts` (source `push`); rejected → list in the result dialog; `denied` rows get a *Hapus dari salinan lokal* button. A network error aborts remaining batches; already-applied batches stay applied.
  - Pull: loop `pull(since=cursor)` while `has_more`; `plan_pull` with `locally_changed` from `detect_changes`; apply upserts/deletes via `write_rows`; conflicts → `geohub_conflicts` (source `pull`); store cursor; re-read `can_write`; if it changed from false to true, offer *Aktifkan edit* (sets layers editable, removes "(hanya baca)").
  - Conflict dialog: list rows in `geohub_conflicts`, show *Milik saya* vs *Server* attributes side by side; *Pakai versi server* → overwrite local row and baseline with the server copy; *Pakai versi saya* → set baseline version to the server version (props/hash unchanged, so the row stays pending and the next push overwrites intentionally). Either removes the conflict row.
  - Re-clone (*Clone ulang*): new clone into a temp path, then re-apply pending local changes by `geohub_id` (updates/creates written over the fresh rows, deletes removed), then replace the file (keep a `.bak` until success).
  - Menu *GeoHub*: *Hubungkan…*, *Kirim edit*, *Ambil terbaru*, *Konflik…*, *Clone ulang*, *Tentang*. The three sync actions also on the layer context menu of clone layers.
- [ ] **Step 1: Add manual tests** to the README: create/update/delete then push → visible in GeoHub with history entries; edit the same feature in Map Studio first → push shows a conflict and it appears in *Pengaturan → Konflik sinkron*; resolve both ways; pull brings others' edits without touching pending ones; kill the network after the first batch of a 1 500-edit push → re-push sends only the rest; close/reopen QGIS with pending edits → still pending; detach an imported dataset in GeoHub → *Ambil terbaru* offers *Aktifkan edit*; read-only key → *Kirim edit* disabled.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Run the manual tests** — all pass.
- [ ] **Step 4: Run** pytest — PASS.
- [ ] **Step 5: Commit** — `feat(qgis): push, pull, conflict resolution and re-clone`

### Task 9: Plugin distribution through the web image

**Files:**
- Create (in the **geohub-qgis-plugin** repo): `plugins.xml.template` (repo root). Create (geohub): `apps/web/docker-entrypoint.d/40-geohub-qgis.sh`
- Modify (geohub): `apps/web/Dockerfile`, `apps/web/nginx.conf`, `docker-compose.yml` (web service), `.env.example`, `.github/workflows/ci.yml` (jobs that build the web image check out `suhendra0812/geohub-qgis-plugin` into `../geohub-qgis-plugin` with `actions/checkout` + `repository:` + `token: ${{ secrets.QGIS_PLUGIN_REPO_TOKEN }}` + `path:`; the e2e job does not build web and needs nothing), `README.md` (clone both repos side by side)

**Interfaces:**
- Produces: `GET /qgis/geohub_qgis-<version>.zip` (static) and `GET /qgis/plugins.xml` (rendered at start).
- Dockerfile: new stage `FROM python:3.12-alpine AS qgis` with `COPY --from=qgisplugin . /src` and `RUN python /src/build_zip.py --out /out && sed "s/@VERSION@/$(…version…)/g" /src/plugins.xml.template > /out/plugins.xml.template`; final stage copies `/out/*.zip` to `/usr/share/nginx/qgis/` and the template to `/etc/geohub/plugins.xml.template`, plus the entrypoint script to `/docker-entrypoint.d/` (mode 0755).
- Compose web: `build.additional_contexts: { qgisplugin: ../geohub-qgis-plugin }` (sibling checkout, user decision 2026-12-08); `environment: { GEOHUB_PUBLIC_URL: ${GEOHUB_PUBLIC_URL:-} }`. If the sibling folder is missing, `docker compose build web` must fail with a clear message (document it in README).
- Entrypoint: if `GEOHUB_PUBLIC_URL` is empty → log "GEOHUB_PUBLIC_URL not set; QGIS plugin repository disabled" and exit 0; else `envsubst '${GEOHUB_PUBLIC_URL}' < template > /tmp/qgis/plugins.xml`.
- `plugins.xml.template`: one `<pyqgis_plugin name="GeoHub" version="@VERSION@">` with `qgis_minimum_version 4.0`, `qgis_maximum_version 4.99`, `file_name geohub_qgis-@VERSION@.zip`, `download_url ${GEOHUB_PUBLIC_URL}/qgis/geohub_qgis-@VERSION@.zip`.
- nginx: `location = /qgis/plugins.xml { alias /tmp/qgis/plugins.xml; default_type application/xml; add_header Cache-Control "no-cache"; }`, `location /qgis/ { alias /usr/share/nginx/qgis/; add_header Cache-Control "no-cache"; }`.

- [ ] **Step 1: Write the check** (a shell snippet in the README § Distribution, also run by hand now): `docker compose build web && GEOHUB_PUBLIC_URL=http://localhost:5173 docker compose up -d web && curl -fsS localhost:5173/qgis/plugins.xml | grep -q 'download_url>http://localhost:5173/qgis/geohub_qgis-0.1.0.zip' && curl -fsSI localhost:5173/qgis/geohub_qgis-0.1.0.zip | grep -q '200'`.
- [ ] **Step 2: Run it** — FAIL (404).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run it** — PASS; with `GEOHUB_PUBLIC_URL` empty, `/qgis/plugins.xml` → 404 and the container is healthy. In QGIS: *Plugins → Settings → Add repository* `http://localhost:5173/qgis/plugins.xml` → GeoHub installable.
- [ ] **Step 5: Commit** — `feat(web): serve the GeoHub QGIS plugin repository`

### Task 10: Web hints and docs

**Files:**
- Modify: `apps/web/src/pages/settings/SecurityPage.tsx` (API keys section), `apps/web/src/pages/workspace/AssetDetailsPage.tsx:323` (`Overview`), `docs/MIGRATION.md`, `README.md`, `docs/ARCHITECTURE.md`

**Interfaces:**
- SecurityPage: below the API key list, a block *Hubungkan QGIS* / *Connect QGIS*: steps (1) add repository `{origin}/qgis/plugins.xml`, (2) install *GeoHub*, (3) create an API key here (read-only for viewing only), (4) *GeoHub → Hubungkan…* with URL `{origin}`. Uses `window.location.origin`.
- Overview: for `asset.type === 'dataset'` and `asset.config?.kind !== 'table'`, a row *URL OGC API Features* with `{origin}/ogc/collections/{asset.id}` and a copy button (reuse the page's existing copy pattern if any, else `navigator.clipboard.writeText`).
- `docs/MIGRATION.md`: new section "Cutting a layer over from ArcGIS" with the runbook from the spec (final refresh → stop edits in ArcGIS for that layer → *Perbarui sekarang* → compare counts → *Lepaskan dari sumber* → QGIS users run *Ambil terbaru* / *Aktifkan edit* or clone).
- README: Features bullet "QGIS" + `/ogc` and `/qgis/plugins.xml`; Repository layout notes the plugin lives in the separate private repo `geohub-qgis-plugin`, cloned next to `geohub`. ARCHITECTURE: one paragraph on `/ogc` and the plugin's use of `/sync`.

- [ ] **Step 1: Implement.**
- [ ] **Step 2: Run** `cd apps/web && npm run typecheck && npm run build` — PASS.
- [ ] **Step 3: Check in the browser** (dev server): settings page shows the block with the right origin; a dataset's overview shows the OGC URL; a table's does not.
- [ ] **Step 4: Commit** — `docs: QGIS connection hints, OGC URL and ArcGIS cut-over runbook`
