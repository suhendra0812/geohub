//! What an export reads: the caller's view of a dataset, profiled, then streamed as the
//! NDJSON `geohub-ingest write` takes (a schema line, then `{"g", "p"}` lines).
//!
//! Both run in the caller's `REPEATABLE READ, READ ONLY` transaction, so the profile describes
//! exactly the rows the stream writes. Hidden rows never leave the database (the row policy is
//! in the `WHERE`), and only the schema fields the caller may read are written.

use std::collections::{BTreeMap, HashMap};

use geohub_policy::{DataAccess, FieldScope, Principal};
use serde_json::{json, Map, Value};
use sqlx::{Postgres, Transaction};
use tokio::io::{AsyncWrite, AsyncWriteExt, BufWriter};
use uuid::Uuid;

use super::Format;
use crate::acl::{bind_all_as, row_predicate, AssetHead};
use crate::error::Result;
use crate::routes::features::masked_props;
use crate::routes::schema::{read_schema, Domain};

/// Features per page of [`stream`].
const PAGE: i64 = 5000;

/// The schema line of an export.
#[derive(Debug)]
pub struct ExportSchema {
    pub fields: Vec<ExportField>,
    /// `Point`, `MultiPoint`, `MultiLineString`, `MultiPolygon`, `Geometry` (mixed), or `None` for a table.
    pub geometry: Option<String>,
    /// Coded values are written as their labels.
    pub display: bool,
    /// `{"count", "bbox", "has_z", "fields": {name: {"max_bytes", "min_int"?, "max_int"?}}}`.
    pub profile: Value,
    /// User-facing notes on what the export changed (in Indonesian).
    pub warnings: Vec<String>,
    /// Per field, the coded values to replace with their labels (display only).
    labels: HashMap<String, Vec<(Value, String)>>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ExportField {
    pub name: String,
    pub ty: String,
    pub alias: Option<String>,
}

/// One property key's values among the visible rows.
#[derive(sqlx::FromRow)]
struct KeyStats {
    key: String,
    max_bytes: Option<i32>,
    n: i64,
    n_number: i64,
    n_int: i64,
    min_int: Option<String>,
    max_int: Option<String>,
    n_bool: i64,
    n_date: i64,
}

impl KeyStats {
    /// Whether every value fits `ty`; integers must also fit an `i64`.
    fn fits(&self, ty: &str) -> bool {
        match ty {
            "integer" => self.n_int == self.n && self.int_range().is_some(),
            "decimal" => self.n_number == self.n,
            "boolean" => self.n_bool == self.n,
            "date" => self.n_date == self.n,
            _ => true,
        }
    }

    fn int_range(&self) -> Option<(i64, i64)> {
        Some((self.min_int.as_deref()?.parse().ok()?, self.max_int.as_deref()?.parse().ok()?))
    }
}

/// Profiles the rows and fields `access` lets `p` read, for writing as `format`.
pub async fn profile(
    tx: &mut Transaction<'_, Postgres>,
    asset: &AssetHead,
    access: &DataAccess,
    p: &Principal,
    format: Format,
) -> Result<ExportSchema> {
    let (config,): (Value,) = sqlx::query_as("SELECT config FROM assets WHERE id = $1").bind(asset.id).fetch_one(&mut **tx).await?;
    let fields_list = access.fields.as_list();

    // $1 asset, then policy binds.
    let pred = row_predicate(&access.read_rows, Some(p), "f.props", "f.geom", 2);
    let sql = format!(
        "SELECT c, ST_XMin(b), ST_YMin(b), ST_XMax(b), ST_YMax(b), kinds
           FROM (SELECT count(*) AS c, ST_Extent(f.geom) AS b,
                        array_agg(DISTINCT GeometryType(f.geom)) FILTER (WHERE f.geom IS NOT NULL) AS kinds
                   FROM features f
                  WHERE f.asset_id = $1 AND NOT f.deleted AND {pred}) x",
        pred = pred.sql
    );
    type Head = (i64, Option<f64>, Option<f64>, Option<f64>, Option<f64>, Option<Vec<String>>);
    let q = sqlx::query_as::<_, Head>(sqlx::AssertSqlSafe(sql)).bind(asset.id);
    let (count, x0, y0, x1, y1, kinds) = bind_all_as(q, &pred.binds).fetch_one(&mut **tx).await?;
    let bbox = match (x0, y0, x1, y1) {
        (Some(a), Some(b), Some(c), Some(d)) => json!([a, b, c, d]),
        _ => Value::Null,
    };
    let geometry =
        geometry_of(&kinds.unwrap_or_default()).or_else(|| config.get("geometry_type").and_then(Value::as_str).and_then(declared_geometry));

    // $1 asset, $2 fields, then policy binds.
    let pred = row_predicate(&access.read_rows, Some(p), "f.props", "f.geom", 3);
    let sql = format!(
        "SELECT e.k AS key,
                max(octet_length(e.v #>> '{{}}')) AS max_bytes,
                count(*) AS n,
                count(*) FILTER (WHERE jsonb_typeof(e.v) = 'number') AS n_number,
                count(*) FILTER (WHERE jsonb_typeof(e.v) = 'number' AND e.v::numeric = trunc(e.v::numeric)) AS n_int,
                min(trunc(e.v::numeric)) FILTER (WHERE jsonb_typeof(e.v) = 'number')::text AS min_int,
                max(trunc(e.v::numeric)) FILTER (WHERE jsonb_typeof(e.v) = 'number')::text AS max_int,
                count(*) FILTER (WHERE jsonb_typeof(e.v) = 'boolean') AS n_bool,
                count(*) FILTER (WHERE jsonb_typeof(e.v) = 'string' AND (e.v #>> '{{}}') ~ '^\\d{{4}}-\\d{{2}}-\\d{{2}}') AS n_date
           FROM features f, jsonb_each({props}) e(k, v)
          WHERE f.asset_id = $1 AND NOT f.deleted AND jsonb_typeof(e.v) <> 'null' AND {pred}
          GROUP BY e.k",
        props = masked_props(2),
        pred = pred.sql
    );
    let q = sqlx::query_as::<_, KeyStats>(sqlx::AssertSqlSafe(sql)).bind(asset.id).bind(&fields_list);
    let stats: HashMap<String, KeyStats> =
        bind_all_as(q, &pred.binds).fetch_all(&mut **tx).await?.into_iter().map(|s| (s.key.clone(), s)).collect();

    let display = format.uses_display_values();
    let mut fields = Vec::new();
    let mut profile_fields = Map::new();
    let mut warnings = Vec::new();
    let mut labels = HashMap::new();
    let schema = read_schema(&config);
    for def in schema.iter().filter(|d| access.fields.allows(&d.name)) {
        let s = stats.get(&def.name);
        let mut ty = def.data_type.clone();
        if s.is_some_and(|s| !s.fits(&ty)) {
            warnings.push(format!("kolom '{}' berisi nilai yang bukan {}; diekspor sebagai teks", def.name, ty));
            ty = "text".into();
        }
        let mut max_bytes = s.and_then(|s| s.max_bytes).unwrap_or(0).max(0) as usize;
        if let (true, Some(Domain::Coded { values })) = (display, &def.domain) {
            let coded: Vec<(Value, String)> =
                values.iter().filter(|c| !c.label.is_empty()).map(|c| (c.code.clone(), c.label.clone())).collect();
            if !coded.is_empty() {
                ty = "text".into();
                max_bytes = max_bytes.max(coded.iter().map(|(_, l)| l.len()).max().unwrap_or(0));
                labels.insert(def.name.clone(), coded);
            }
        }
        let mut fp = json!({"max_bytes": max_bytes.max(1)});
        if ty == "integer" {
            // Shapefile sizes integer columns from these; without them wide values are cut.
            if let Some((lo, hi)) = s.and_then(KeyStats::int_range) {
                fp["min_int"] = json!(lo);
                fp["max_int"] = json!(hi);
            }
        }
        profile_fields.insert(def.name.clone(), fp);
        let alias = Some(def.alias.trim()).filter(|a| !a.is_empty() && *a != def.name).map(str::to_string);
        fields.push(ExportField { name: def.name.clone(), ty, alias });
    }
    if access.fields == FieldScope::All {
        let known: std::collections::HashSet<&str> = schema.iter().map(|d| d.name.as_str()).collect();
        let extra: BTreeMap<&str, &KeyStats> =
            stats.iter().filter(|(k, _)| !known.contains(k.as_str()) && !k.starts_with("__")).map(|(k, s)| (k.as_str(), s)).collect();
        for (key, s) in extra {
            warnings.push(format!("kolom '{key}' tidak ada di skema; diekspor sebagai teks"));
            profile_fields.insert(key.to_string(), json!({"max_bytes": s.max_bytes.unwrap_or(0).max(1)}));
            fields.push(ExportField { name: key.to_string(), ty: "text".into(), alias: None });
        }
    }

    Ok(ExportSchema {
        fields,
        geometry,
        display,
        profile: json!({"count": count, "bbox": bbox, "has_z": false, "fields": profile_fields}),
        warnings,
        labels,
    })
}

/// The schema geometry of the PostGIS `GeometryType`s found: one family, or `Geometry`.
fn geometry_of(kinds: &[String]) -> Option<String> {
    let family = |k: &str| match k {
        "POINT" | "MULTIPOINT" => "point",
        "LINESTRING" | "MULTILINESTRING" => "line",
        "POLYGON" | "MULTIPOLYGON" => "polygon",
        _ => "other",
    };
    let first = family(kinds.first()?);
    if first == "other" || kinds.iter().any(|k| family(k) != first) {
        return Some("Geometry".into());
    }
    Some(
        match first {
            "point" if kinds.iter().any(|k| k == "MULTIPOINT") => "MultiPoint",
            "point" => "Point",
            "line" => "MultiLineString",
            _ => "MultiPolygon",
        }
        .into(),
    )
}

/// The schema geometry of a dataset's declared `geometry_type`, for a layer with no visible geometry.
fn declared_geometry(t: &str) -> Option<String> {
    Some(
        match t {
            "Point" => "Point",
            "MultiPoint" => "MultiPoint",
            "LineString" | "MultiLineString" => "MultiLineString",
            "Polygon" | "MultiPolygon" => "MultiPolygon",
            "Geometry" | "GeometryCollection" => "Geometry",
            _ => return None,
        }
        .into(),
    )
}

/// Writes the schema line and the visible features to `out`, in `seq` order, and returns how
/// many features were written. `on_progress` gets the running count after each page.
pub async fn stream(
    tx: &mut Transaction<'_, Postgres>,
    asset_id: Uuid,
    access: &DataAccess,
    p: &Principal,
    schema: &ExportSchema,
    out: impl AsyncWrite + Unpin,
    mut on_progress: impl FnMut(u64),
) -> Result<u64> {
    let mut out = BufWriter::new(out);
    let fields: Vec<Value> = schema
        .fields
        .iter()
        .map(|f| {
            let mut v = json!({"name": f.name, "type": f.ty});
            if let Some(a) = &f.alias {
                v["alias"] = json!(a);
            }
            v
        })
        .collect();
    let line = json!({"schema": {"fields": fields, "geometry": schema.geometry, "display": schema.display, "profile": schema.profile}});
    write_line(&mut out, &line).await?;

    // $1 asset, $2 fields, $3 last seq, $4 page size, then policy binds.
    let pred = row_predicate(&access.read_rows, Some(p), "f.props", "f.geom", 5);
    let sql = format!(
        "SELECT f.seq, ST_AsGeoJSON(ST_Force2D(f.geom))::jsonb, {props}
           FROM features f
          WHERE f.asset_id = $1 AND NOT f.deleted AND f.seq > $3 AND {pred}
          ORDER BY f.seq LIMIT $4",
        props = masked_props(2),
        pred = pred.sql
    );
    let fields_list = access.fields.as_list();
    let mut last = 0i64;
    let mut written = 0u64;
    loop {
        let q = sqlx::query_as::<_, (i64, Option<Value>, Value)>(sqlx::AssertSqlSafe(sql.as_str()))
            .bind(asset_id)
            .bind(&fields_list)
            .bind(last)
            .bind(PAGE);
        let rows = bind_all_as(q, &pred.binds).fetch_all(&mut **tx).await?;
        let Some((seq, _, _)) = rows.last() else { break };
        last = *seq;
        let full = rows.len() as i64 == PAGE;
        for (_, g, props) in rows {
            write_line(&mut out, &json!({"g": g, "p": schema.props(&props)})).await?;
            written += 1;
        }
        on_progress(written);
        if !full {
            break;
        }
    }
    out.flush().await.map_err(write_error)?;
    Ok(written)
}

impl ExportSchema {
    /// A feature's output properties: the schema fields only, labels substituted, text as text.
    fn props(&self, props: &Value) -> Value {
        let mut p = Map::new();
        for f in &self.fields {
            let Some(v) = props.get(&f.name).filter(|v| !v.is_null()) else { continue };
            let v = match self.labels.get(&f.name).and_then(|coded| label_of(coded, v)) {
                Some(label) => Value::String(label.to_string()),
                None if f.ty == "text" && !v.is_string() => Value::String(v.to_string()),
                None => v.clone(),
            };
            p.insert(f.name.clone(), v);
        }
        Value::Object(p)
    }
}

/// The label of `v` in a coded domain; a code stored as `1` matches a value `"1"` and back.
fn label_of<'a>(coded: &'a [(Value, String)], v: &Value) -> Option<&'a str> {
    let text = |x: &Value| x.as_str().map(str::to_string).unwrap_or_else(|| x.to_string());
    coded.iter().find(|(code, _)| code == v || text(code) == text(v)).map(|(_, l)| l.as_str())
}

async fn write_line(out: &mut (impl AsyncWrite + Unpin), v: &Value) -> Result<()> {
    let mut bytes = serde_json::to_vec(v).map_err(|e| crate::error::AppError::internal(format!("export line: {e}")))?;
    bytes.push(b'\n');
    out.write_all(&bytes).await.map_err(write_error)
}

fn write_error(e: std::io::Error) -> crate::error::AppError {
    crate::error::AppError::internal(format!("write export input: {e}"))
}

/// DB tests: they run against `GEOHUB_TEST_DATABASE_URL` (a migrated GeoHub database, such as
/// the compose one) and skip when it is unset. Each test makes its own organization and removes it.
#[cfg(test)]
mod tests {
    use super::*;
    use geohub_policy::{Credential, Filter, Operand, Permission, Role, RowScope};
    use sqlx::PgPool;

    struct Fixture {
        db: PgPool,
        org: Uuid,
        asset: AssetHead,
    }

    impl Fixture {
        /// A dataset with `config` and features `(geometry WKT or None, props)`.
        async fn new(config: Value, features: &[(Option<&str>, Value)]) -> Option<Fixture> {
            let Ok(url) = std::env::var("GEOHUB_TEST_DATABASE_URL") else {
                eprintln!("skipping: GEOHUB_TEST_DATABASE_URL is not set");
                return None;
            };
            let db = PgPool::connect(&url).await.expect("connect");
            let slug = format!("export-test-{}", &Uuid::new_v4().simple().to_string()[..8]);
            let (org,): (Uuid,) = sqlx::query_as("INSERT INTO organizations (slug, name) VALUES ($1, $1) RETURNING id")
                .bind(&slug)
                .fetch_one(&db)
                .await
                .unwrap();
            let (id,): (Uuid,) =
                sqlx::query_as("INSERT INTO assets (org_id, asset_type, title, config) VALUES ($1, 'dataset', 'Ekspor', $2) RETURNING id")
                    .bind(org)
                    .bind(&config)
                    .fetch_one(&db)
                    .await
                    .unwrap();
            let f = Fixture {
                db,
                org,
                asset: AssetHead {
                    id,
                    org_id: org,
                    owner_id: None,
                    asset_type: "dataset".into(),
                    title: "Ekspor".into(),
                    access: "private".into(),
                    storage_key: None,
                    size_bytes: 0,
                    content_type: None,
                    imported: false,
                },
            };
            for (wkt, props) in features {
                f.insert(*wkt, props.clone()).await;
            }
            Some(f)
        }

        async fn insert(&self, wkt: Option<&str>, props: Value) {
            sqlx::query("INSERT INTO features (asset_id, geom, props) VALUES ($1, ST_GeomFromText($2, 4326), $3)")
                .bind(self.asset.id)
                .bind(wkt)
                .bind(props)
                .execute(&self.db)
                .await
                .unwrap();
        }

        fn principal(&self) -> Principal {
            Principal {
                user_id: Uuid::new_v4(),
                username: "ekspor".into(),
                org_id: self.org,
                role: Role::Member,
                teams: vec![],
                privileges: Default::default(),
                credential: Credential::Session,
            }
        }

        async fn snapshot(&self) -> Transaction<'static, Postgres> {
            let mut tx = self.db.begin().await.unwrap();
            sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY").execute(&mut *tx).await.unwrap();
            tx
        }

        /// Profiles and streams; returns the schema and the NDJSON lines.
        async fn export(&self, access: &DataAccess, format: Format) -> (ExportSchema, Vec<Value>) {
            let p = self.principal();
            let mut tx = self.snapshot().await;
            let schema = profile(&mut tx, &self.asset, access, &p, format).await.unwrap();
            let mut out = Vec::new();
            let n = stream(&mut tx, self.asset.id, access, &p, &schema, &mut out, |_| {}).await.unwrap();
            let lines: Vec<Value> =
                out.split(|&b| b == b'\n').filter(|l| !l.is_empty()).map(|l| serde_json::from_slice(l).unwrap()).collect();
            assert_eq!(lines.len() as u64, n + 1, "a schema line, then one line per feature");
            (schema, lines)
        }

        async fn drop_org(self) {
            sqlx::query("DELETE FROM organizations WHERE id = $1").bind(self.org).execute(&self.db).await.unwrap();
        }
    }

    fn all() -> DataAccess {
        DataAccess {
            permission: Permission::View,
            read_rows: RowScope::All,
            fields: FieldScope::All,
            write_rows: RowScope::None,
            restricted: false,
        }
    }

    fn field(name: &str, ty: &str) -> Value {
        json!({"name": name, "dataType": ty})
    }

    fn names(schema: &ExportSchema) -> Vec<&str> {
        schema.fields.iter().map(|f| f.name.as_str()).collect()
    }

    #[tokio::test]
    async fn profile_reports_max_bytes_and_families() {
        let config = json!({"schema": [field("nama", "text"), field("lebar", "integer")], "geometry_type": "Point"});
        let Some(f) = Fixture::new(
            config,
            &[
                (Some("POINT(106.8 -6.2)"), json!({"nama": "Blok ä", "lebar": 7})),
                (Some("POINT(106.9 -6.3)"), json!({"nama": "A", "lebar": 12345678901_i64})),
            ],
        )
        .await
        else {
            return;
        };
        let (schema, _) = f.export(&all(), Format::Gpkg).await;
        assert_eq!(schema.geometry.as_deref(), Some("Point"));
        assert_eq!(schema.profile["count"], 2);
        assert_eq!(schema.profile["bbox"], json!([106.8, -6.3, 106.9, -6.2]));
        assert_eq!(schema.profile["fields"]["nama"]["max_bytes"], "Blok ä".len());
        assert_eq!(schema.profile["fields"]["lebar"]["min_int"], 7);
        assert_eq!(schema.profile["fields"]["lebar"]["max_int"], 12345678901_i64);
        assert!(schema.warnings.is_empty(), "{:?}", schema.warnings);
        f.drop_org().await;
    }

    #[tokio::test]
    async fn profile_mixed_families_gives_geometry() {
        let Some(f) = Fixture::new(
            json!({"schema": [field("nama", "text")]}),
            &[(Some("POINT(106.8 -6.2)"), json!({"nama": "a"})), (Some("LINESTRING(106.8 -6.2, 106.9 -6.3)"), json!({"nama": "b"}))],
        )
        .await
        else {
            return;
        };
        let (schema, _) = f.export(&all(), Format::Gpkg).await;
        assert_eq!(schema.geometry.as_deref(), Some("Geometry"));
        f.drop_org().await;
    }

    #[tokio::test]
    async fn unregistered_keys_included_only_when_all_fields() {
        let Some(f) =
            Fixture::new(json!({"schema": [field("nama", "text")]}), &[(None, json!({"nama": "a", "catatan": 5, "__sys": 1}))]).await
        else {
            return;
        };
        let (schema, lines) = f.export(&all(), Format::Csv).await;
        assert_eq!(names(&schema), ["nama", "catatan"]);
        assert_eq!(schema.geometry, None);
        assert_eq!(schema.warnings.len(), 1, "{:?}", schema.warnings);
        assert_eq!(lines[1]["p"], json!({"nama": "a", "catatan": "5"}));

        let only = DataAccess { fields: FieldScope::Only(["nama".to_string()].into()), ..all() };
        let (schema, lines) = f.export(&only, Format::Csv).await;
        assert_eq!(names(&schema), ["nama"]);
        assert_eq!(lines[1]["p"], json!({"nama": "a"}));
        f.drop_org().await;
    }

    #[tokio::test]
    async fn mismatched_values_widen_to_text() {
        let config = json!({"schema": [field("lebar", "integer"), field("tinggi", "decimal")]});
        let Some(f) =
            Fixture::new(config, &[(None, json!({"lebar": 3, "tinggi": 1.5})), (None, json!({"lebar": "tiga", "tinggi": 2}))]).await
        else {
            return;
        };
        let (schema, lines) = f.export(&all(), Format::Gpkg).await;
        assert_eq!(schema.fields[0].ty, "text");
        assert_eq!(schema.fields[1].ty, "decimal");
        assert_eq!(schema.warnings.len(), 1, "{:?}", schema.warnings);
        assert!(schema.warnings[0].contains("lebar"));
        assert_eq!(lines[1]["p"]["lebar"], "3");
        f.drop_org().await;
    }

    #[tokio::test]
    async fn display_values_use_labels_and_aliases() {
        let kelas = json!({"name": "kelas", "dataType": "integer", "alias": "Kelas Jalan",
            "domain": {"type": "coded", "values": [{"code": 1, "label": "Arteri Primer"}, {"code": 2, "label": "Lokal"}]}});
        let Some(f) = Fixture::new(json!({"schema": [kelas]}), &[(None, json!({"kelas": 1})), (None, json!({"kelas": 9}))]).await else {
            return;
        };
        let (schema, lines) = f.export(&all(), Format::Csv).await;
        assert!(schema.display);
        assert_eq!(schema.fields[0], ExportField { name: "kelas".into(), ty: "text".into(), alias: Some("Kelas Jalan".into()) });
        assert_eq!(schema.profile["fields"]["kelas"]["max_bytes"], "Arteri Primer".len());
        assert_eq!(lines[0]["schema"]["fields"][0]["alias"], "Kelas Jalan");
        assert_eq!(lines[1]["p"]["kelas"], "Arteri Primer");
        assert_eq!(lines[2]["p"]["kelas"], "9", "a value outside the domain stays raw");

        let (schema, lines) = f.export(&all(), Format::Gpkg).await;
        assert!(!schema.display);
        assert_eq!(schema.fields[0].ty, "integer");
        assert_eq!(lines[1]["p"]["kelas"], 1);
        f.drop_org().await;
    }

    #[tokio::test]
    async fn stream_applies_row_and_column_policy() {
        let config = json!({"schema": [field("nama", "text"), field("kelas", "text"), field("rahasia", "text")]});
        let Some(f) = Fixture::new(
            config,
            &[
                (Some("POINT(106.8 -6.2)"), json!({"nama": "a", "kelas": "x", "rahasia": "s1"})),
                (Some("POINT(106.9 -6.3)"), json!({"nama": "b", "kelas": "y", "rahasia": "s2"})),
            ],
        )
        .await
        else {
            return;
        };
        let access = DataAccess {
            read_rows: RowScope::Filter(Filter::Eq { field: "kelas".into(), value: Operand::Scalar(json!("x")) }),
            fields: FieldScope::Only(["nama".to_string(), "kelas".to_string()].into()),
            ..all()
        };
        let (schema, lines) = f.export(&access, Format::Shp).await;
        assert_eq!(names(&schema), ["nama", "kelas"]);
        assert_eq!(schema.profile["count"], 1);
        assert!(schema.profile["fields"].get("rahasia").is_none());
        assert_eq!(lines.len(), 2);
        assert_eq!(lines[1]["p"], json!({"nama": "a", "kelas": "x"}));
        assert_eq!(lines[1]["g"]["type"], "Point");
        f.drop_org().await;
    }

    #[tokio::test]
    async fn stream_uses_one_snapshot() {
        let Some(f) = Fixture::new(json!({"schema": [field("nama", "text")]}), &[(Some("POINT(106.8 -6.2)"), json!({"nama": "a"}))]).await
        else {
            return;
        };
        let p = f.principal();
        let mut tx = f.snapshot().await;
        let schema = profile(&mut tx, &f.asset, &all(), &p, Format::Gpkg).await.unwrap();
        // Committed on another connection after the profile: invisible to this transaction.
        f.insert(Some("POINT(107 -6)"), json!({"nama": "terlambat"})).await;
        let mut out = Vec::new();
        let n = stream(&mut tx, f.asset.id, &all(), &p, &schema, &mut out, |_| {}).await.unwrap();
        assert_eq!(n, 1);
        assert_eq!(schema.profile["count"], 1);
        drop(tx);
        f.drop_org().await;
    }
}
