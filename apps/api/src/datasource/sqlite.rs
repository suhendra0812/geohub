//! SQLite connector (read-only files inside `GEOHUB_DATASOURCE_SQLITE_DIR`).
//!
//! SpatiaLite is not required: a text column whose values are GeoJSON or WKT
//! is offered as the geometry.

use std::path::{Component, Path, PathBuf};

use async_trait::async_trait;
use serde_json::{Map, Value};
use sqlx::sqlite::{SqliteConnectOptions, SqliteConnection};
use sqlx::{Connection, Row as _};

use super::postgres::{quote_ident, settings_str, sql_literal};
use super::{geom, ConnectorCtx, ConnectorError, FetchOpts, FieldInfo, GeomInfo, Page, Resource, ResourceInfo, Row};

/// Resolves `file` inside `dir`; refuses absolute paths, `..` and anything
/// (symlinks included) that ends up outside the directory.
pub fn resolve_file(dir: &Path, file: &str) -> Result<PathBuf, ConnectorError> {
    let bad = || ConnectorError::Config("file must be a path inside the SQLite directory".into());
    let rel = Path::new(file.trim());
    if file.trim().is_empty() || file.contains(':') || rel.is_absolute() || rel.components().any(|c| !matches!(c, Component::Normal(_))) {
        return Err(bad());
    }
    let root = dir.canonicalize().map_err(|_| ConnectorError::Config("the SQLite directory does not exist".into()))?;
    let full = root.join(rel).canonicalize().map_err(|_| ConnectorError::Config("file not found".into()))?;
    if !full.starts_with(&root) || !full.is_file() {
        return Err(bad());
    }
    Ok(full)
}

pub fn data_type(decl: &str) -> &'static str {
    let t = decl.to_ascii_uppercase();
    if t.contains("BOOL") {
        "boolean"
    } else if t.contains("INT") {
        "integer"
    } else if ["REAL", "FLOA", "DOUB", "NUMERIC", "DECIMAL"].iter().any(|k| t.contains(k)) {
        "decimal"
    } else if t.contains("DATE") || t.contains("TIME") {
        "date"
    } else {
        "text"
    }
}

pub struct Sqlite {
    path: PathBuf,
}

struct Col {
    name: String,
    decl: String,
    notnull: bool,
    pk: bool,
}

impl Sqlite {
    pub fn new(settings: &Value, ctx: &ConnectorCtx) -> Result<Self, ConnectorError> {
        let dir = ctx.sqlite_dir.as_ref().ok_or_else(|| ConnectorError::Config("SQLite sources are not enabled".into()))?;
        let file = settings_str(settings, "file").ok_or_else(|| ConnectorError::Config("file is required".into()))?;
        Ok(Self { path: resolve_file(dir, &file)? })
    }

    async fn connect(&self) -> Result<SqliteConnection, ConnectorError> {
        let o = SqliteConnectOptions::new().filename(&self.path).read_only(true).immutable(true);
        SqliteConnection::connect_with(&o).await.map_err(map_err)
    }
}

fn map_err(e: sqlx::Error) -> ConnectorError {
    match &e {
        sqlx::Error::Database(d) => ConnectorError::Source(d.message().to_string()),
        _ => {
            tracing::warn!(error = %e, "sqlite source error");
            ConnectorError::Source("query failed".into())
        }
    }
}

async fn table_exists(c: &mut SqliteConnection, table: &str) -> Result<(), ConnectorError> {
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM sqlite_master WHERE type IN ('table','view') AND name = ?")
        .bind(table)
        .fetch_one(&mut *c)
        .await
        .map_err(map_err)?;
    if n == 0 {
        Err(ConnectorError::Config("table not found".into()))
    } else {
        Ok(())
    }
}

async fn columns(c: &mut SqliteConnection, table: &str) -> Result<Vec<Col>, ConnectorError> {
    table_exists(c, table).await?;
    let rows =
        sqlx::query(sqlx::AssertSqlSafe(format!("SELECT name, type, \"notnull\", pk FROM pragma_table_info({})", sql_literal(table))))
            .fetch_all(&mut *c)
            .await
            .map_err(map_err)?;
    Ok(rows
        .into_iter()
        .map(|r| Col { name: r.get(0), decl: r.get(1), notnull: r.get::<i64, _>(2) != 0, pk: r.get::<i64, _>(3) != 0 })
        .collect())
}

/// The first text column whose first non-null value is a geometry.
async fn geometry_column(c: &mut SqliteConnection, table: &str, cols: &[Col]) -> Result<Option<(String, String)>, ConnectorError> {
    for col in cols.iter().filter(|c| data_type(&c.decl) == "text") {
        let sql = format!(
            "SELECT {q} FROM {t} WHERE {q} IS NOT NULL AND typeof({q}) = 'text' LIMIT 1",
            q = quote_ident(&col.name),
            t = quote_ident(table)
        );
        let v: Option<String> = sqlx::query_scalar(sqlx::AssertSqlSafe(sql)).fetch_optional(&mut *c).await.map_err(map_err)?;
        if let Some(g) = v.as_deref().and_then(geom::geometry_from_text) {
            let t = g.get("type").and_then(Value::as_str).unwrap_or("Geometry").to_string();
            return Ok(Some((col.name.clone(), t)));
        }
    }
    Ok(None)
}

#[async_trait]
impl super::Connector for Sqlite {
    async fn test(&self) -> Result<String, ConnectorError> {
        let mut c = self.connect().await?;
        let v: String = sqlx::query_scalar("SELECT sqlite_version()").fetch_one(&mut c).await.map_err(map_err)?;
        Ok(format!("SQLite {v}"))
    }

    async fn list_resources(&self, _parent: Option<&str>) -> Result<Vec<Resource>, ConnectorError> {
        let mut c = self.connect().await?;
        let rows = sqlx::query(
            "SELECT name, type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name",
        )
        .fetch_all(&mut c)
        .await
        .map_err(map_err)?;
        let mut out = Vec::new();
        for r in rows {
            let name: String = r.get(0);
            let kind: String = r.get(1);
            let cols = columns(&mut c, &name).await?;
            let g = geometry_column(&mut c, &name, &cols).await?;
            out.push(Resource { id: name.clone(), name, kind, selectable: true, has_children: false, geometry_type: g.map(|(_, t)| t) });
        }
        Ok(out)
    }

    async fn describe(&self, resource: &str) -> Result<ResourceInfo, ConnectorError> {
        let mut c = self.connect().await?;
        let cols = columns(&mut c, resource).await?;
        let g = geometry_column(&mut c, resource, &cols).await?;
        let fields: Vec<FieldInfo> = cols
            .iter()
            .filter(|c| g.as_ref().is_none_or(|(n, _)| *n != c.name))
            .map(|c| FieldInfo {
                name: c.name.clone(),
                source_type: c.decl.clone(),
                data_type: data_type(&c.decl).into(),
                nullable: !c.notnull && !c.pk,
            })
            .collect();
        let pks: Vec<&Col> = cols.iter().filter(|c| c.pk).collect();
        let mut keys: Vec<String> = if pks.len() == 1 { vec![pks[0].name.clone()] } else { Vec::new() };
        for f in &fields {
            if ["id", "fid", "gid", "objectid"].contains(&f.name.to_ascii_lowercase().as_str()) && !keys.contains(&f.name) {
                keys.push(f.name.clone());
            }
        }
        Ok(ResourceInfo {
            fields,
            geometry: g.map(|(field, geometry_type)| GeomInfo { field, geometry_type, srid: 4326 }),
            key_candidates: keys,
        })
    }

    async fn fetch_page(&self, resource: &str, opts: &FetchOpts, cursor: Option<&str>) -> Result<Page, ConnectorError> {
        let mut c = self.connect().await?;
        let cols = columns(&mut c, resource).await?;
        if !cols.iter().any(|c| c.name == opts.key_field) {
            return Err(ConnectorError::Config("key field not found".into()));
        }
        let wanted: Vec<&Col> = cols
            .iter()
            .filter(|c| Some(&c.name) != opts.geometry_field.as_ref())
            .filter(|c| opts.fields.as_ref().is_none_or(|f| f.contains(&c.name)))
            .collect();
        let obj = wanted.iter().map(|c| format!("{}, {}", sql_literal(&c.name), quote_ident(&c.name))).collect::<Vec<_>>().join(", ");
        let k = quote_ident(&opts.key_field);
        if opts.check_keys && cursor.is_none() {
            let sql = format!("SELECT count(*) - count({k}), count({k}) - count(DISTINCT {k}) FROM {}", quote_ident(resource));
            let (empty, repeated): (i64, i64) = sqlx::query_as(sqlx::AssertSqlSafe(sql)).fetch_one(&mut c).await.map_err(map_err)?;
            super::key_check(&opts.key_field, empty, repeated)?;
        }
        let g = opts.geometry_field.as_deref().map(quote_ident).unwrap_or_else(|| "NULL".into());
        // The cursor is the last key as JSON, so integer keys compare as integers.
        let sql = format!(
            "SELECT json_object({obj}) AS p, {g} AS g, json_quote({k}) AS c, json_object('k', {k}) AS k
               FROM {t} WHERE ?1 IS NULL OR {k} > json_extract(?1, '$') ORDER BY {k} LIMIT ?2",
            t = quote_ident(resource)
        );
        let rows =
            sqlx::query(sqlx::AssertSqlSafe(sql)).bind(cursor).bind(opts.page_size as i64).fetch_all(&mut c).await.map_err(map_err)?;
        let mut out = Vec::with_capacity(rows.len());
        let mut last = None;
        for r in rows {
            let props: Map<String, Value> =
                serde_json::from_str(&r.get::<String, _>(0)).map_err(|_| ConnectorError::Source("bad row".into()))?;
            let kv: Value =
                serde_json::from_str::<Value>(&r.get::<String, _>(3)).ok().and_then(|v| v.get("k").cloned()).unwrap_or(Value::Null);
            let key = match geom::canonical_key(&kv) {
                Some(k) => k,
                // A preview only shows rows, so a row without a key is still shown (a view has no unique column).
                None if !opts.check_keys => out.len().to_string(),
                None => return Err(ConnectorError::Source(format!("a row has an empty {}", opts.key_field))),
            };
            let geometry = r.get::<Option<String>, _>(1).as_deref().and_then(geom::geometry_from_text);
            out.push(Row { key, geometry, properties: props });
            last = Some(r.get::<String, _>(2));
        }
        let next = if out.len() == opts.page_size { last } else { None };
        Ok(Page { rows: out, next, srid: None })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::datasource::{Connector, FetchOpts};
    use serde_json::json;
    use sqlx::Connection;

    fn temp_dir() -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("geohub-sqlite-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn ctx(dir: &std::path::Path) -> crate::datasource::ConnectorCtx {
        crate::datasource::ConnectorCtx {
            net: crate::net::NetPolicy::default(),
            sqlite_dir: Some(dir.to_path_buf()),
            max_page_bytes: 1 << 20,
        }
    }

    #[test]
    fn sqlite_refuses_path_escape() {
        let dir = temp_dir();
        std::fs::write(dir.join("ok.db"), b"").unwrap();
        assert!(resolve_file(&dir, "ok.db").is_ok());
        assert!(resolve_file(&dir, "../ok.db").is_err());
        assert!(resolve_file(&dir, "sub/../../ok.db").is_err());
        assert!(resolve_file(&dir, "/etc/passwd").is_err());
        assert!(resolve_file(&dir, "C:\\Windows\\win.ini").is_err());
        assert!(resolve_file(&dir, "missing.db").is_err());
    }

    #[tokio::test]
    async fn sqlite_reads_table_and_wkt_geometry() {
        let dir = temp_dir();
        let path = dir.join("titik.db");
        let opts = sqlx::sqlite::SqliteConnectOptions::new().filename(&path).create_if_missing(true);
        let mut c = sqlx::SqliteConnection::connect_with(&opts).await.unwrap();
        for sql in [
            "CREATE TABLE titik (id INTEGER PRIMARY KEY, nama TEXT NOT NULL, tinggi REAL, wkt TEXT)",
            "INSERT INTO titik VALUES (1, 'A', 10.5, 'POINT(107.1 -6.3)'), (2, 'B', NULL, NULL), (3, 'C', 3, 'POINT(107.3 -6.1)')",
        ] {
            sqlx::query(sql).execute(&mut c).await.unwrap();
        }
        c.close().await.unwrap();

        let conn = Sqlite::new(&json!({ "file": "titik.db" }), &ctx(&dir)).unwrap();
        assert_eq!(conn.test().await.unwrap().split_whitespace().next(), Some("SQLite"));
        let res = conn.list_resources(None).await.unwrap();
        assert_eq!(res.iter().map(|r| r.name.as_str()).collect::<Vec<_>>(), ["titik"]);
        assert_eq!(res[0].geometry_type.as_deref(), Some("Point"));
        let info = conn.describe("titik").await.unwrap();
        assert_eq!(info.key_candidates[0], "id");
        assert_eq!(info.geometry.as_ref().unwrap().field, "wkt");
        let types: Vec<(&str, &str)> = info.fields.iter().map(|f| (f.name.as_str(), f.data_type.as_str())).collect();
        assert_eq!(types, [("id", "integer"), ("nama", "text"), ("tinggi", "decimal")]);

        let opts = FetchOpts { key_field: "id".into(), geometry_field: Some("wkt".into()), fields: None, page_size: 2, check_keys: false };
        let p1 = conn.fetch_page("titik", &opts, None).await.unwrap();
        assert_eq!(p1.rows.len(), 2);
        assert_eq!(p1.rows[0].key, "1");
        assert_eq!(p1.rows[0].geometry.as_ref().unwrap()["coordinates"], json!([107.1, -6.3]));
        assert_eq!(p1.rows[0].properties["nama"], "A");
        assert!(!p1.rows[0].properties.contains_key("wkt"));
        assert!(p1.rows[1].geometry.is_none());
        let p2 = conn.fetch_page("titik", &opts, p1.next.as_deref()).await.unwrap();
        assert_eq!(p2.rows.iter().map(|r| r.key.as_str()).collect::<Vec<_>>(), ["3"]);
        assert!(p2.next.is_none());
        // the file is opened read-only
        assert!(Sqlite::new(&json!({ "file": "../titik.db" }), &ctx(&dir)).is_err());
    }

    #[tokio::test]
    async fn sqlite_repeated_keys_fail_instead_of_skipping_rows() {
        let dir = temp_dir();
        let path = dir.join("dup.db");
        let opts = sqlx::sqlite::SqliteConnectOptions::new().filename(&path).create_if_missing(true);
        let mut c = sqlx::SqliteConnection::connect_with(&opts).await.unwrap();
        for sql in ["CREATE TABLE t (kode INTEGER, nama TEXT)", "INSERT INTO t VALUES (1, 'a'), (1, 'b'), (1, 'c'), (2, 'd')"] {
            sqlx::query(sql).execute(&mut c).await.unwrap();
        }
        c.close().await.unwrap();
        let conn = Sqlite::new(&json!({ "file": "dup.db" }), &ctx(&dir)).unwrap();
        let o = FetchOpts { key_field: "kode".into(), geometry_field: None, fields: None, page_size: 2, check_keys: true };
        let e = conn.fetch_page("t", &o, None).await.unwrap_err();
        assert!(e.to_string().contains("more than once"), "{e}");
    }
}
