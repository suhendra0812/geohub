//! PostgreSQL / PostGIS connector.
//!
//! Connects with `hostaddr` set to the address vetted by the network guard,
//! so the connection is pinned (no DNS-rebinding window) while TLS still
//! verifies the host name. Sessions are read-only with a statement timeout.

use std::time::Duration;

use async_trait::async_trait;
use serde_json::{json, Map, Value};
use sqlx::postgres::{PgConnectOptions, PgConnection, PgSslMode};
use sqlx::{Connection, Row as _};

use super::{geom, ConnectorCtx, ConnectorError, FetchOpts, FieldInfo, GeomInfo, Page, Resource, ResourceInfo, Row};

pub fn quote_ident(s: &str) -> String {
    format!("\"{}\"", s.replace('"', "\"\""))
}

pub(crate) fn sql_literal(s: &str) -> String {
    format!("'{}'", s.replace('\'', "''"))
}

/// A table resource id: `["schema","table"]` (JSON), so names may contain dots.
pub fn table_id(schema: &str, table: &str) -> String {
    json!([schema, table]).to_string()
}

pub fn parse_table_id(id: &str) -> Result<(String, String), ConnectorError> {
    match serde_json::from_str::<Vec<String>>(id) {
        Ok(v) if v.len() == 2 => Ok((v[0].clone(), v[1].clone())),
        _ => Err(ConnectorError::Config("invalid resource".into())),
    }
}

/// Maps a PostgreSQL `udt_name` to a schema data type.
pub fn data_type(udt: &str) -> &'static str {
    match udt {
        "int2" | "int4" | "int8" | "oid" => "integer",
        "numeric" | "float4" | "float8" | "money" => "decimal",
        "bool" => "boolean",
        "date" | "timestamp" | "timestamptz" => "date",
        _ => "text",
    }
}

/// `POINT` / `MULTIPOLYGON` / `GEOMETRY` → GeoJSON type names.
pub fn geojson_type(t: &str) -> String {
    let up = t.to_ascii_uppercase();
    let base = up.trim_end_matches(['Z', 'M']).trim();
    match base {
        "POINT" => "Point",
        "LINESTRING" => "LineString",
        "POLYGON" => "Polygon",
        "MULTIPOINT" => "MultiPoint",
        "MULTILINESTRING" => "MultiLineString",
        "MULTIPOLYGON" => "MultiPolygon",
        _ => "Geometry",
    }
    .to_string()
}

pub(crate) fn settings_str(settings: &Value, k: &str) -> Option<String> {
    settings.get(k).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(String::from)
}

pub(crate) fn settings_port(settings: &Value, default: u16) -> Result<u16, ConnectorError> {
    match settings.get("port") {
        None | Some(Value::Null) => Ok(default),
        Some(v) => v
            .as_u64()
            .or_else(|| v.as_str().and_then(|s| s.trim().parse().ok()))
            .and_then(|p| u16::try_from(p).ok())
            .filter(|p| *p > 0)
            .ok_or_else(|| ConnectorError::Config("invalid port".into())),
    }
}

pub struct Postgres {
    host: String,
    port: u16,
    database: String,
    tls_off: bool,
    ca_pem: Option<String>,
    username: String,
    password: String,
    ctx: ConnectorCtx,
}

impl Postgres {
    pub fn new(settings: &Value, secrets: &Map<String, Value>, ctx: &ConnectorCtx) -> Result<Self, ConnectorError> {
        let s = |k: &str| secrets.get(k).and_then(Value::as_str).unwrap_or_default().to_string();
        Ok(Self {
            host: settings_str(settings, "host").ok_or_else(|| ConnectorError::Config("host is required".into()))?,
            port: settings_port(settings, 5432)?,
            database: settings_str(settings, "database").ok_or_else(|| ConnectorError::Config("database is required".into()))?,
            tls_off: settings_str(settings, "tls").as_deref() == Some("off"),
            ca_pem: settings_str(settings, "ca_pem"),
            username: s("username"),
            password: s("password"),
            ctx: ctx.clone(),
        })
    }

    async fn connect(&self) -> Result<PgConnection, ConnectorError> {
        let addrs = crate::net::resolve_checked(&self.ctx.net, &self.host, self.port).await?;
        if self.tls_off && !self.ctx.net.is_listed_private(&self.host) {
            return Err(ConnectorError::Config("TLS can only be off for a private host (in production, one on the allowlist)".into()));
        }
        let mut o = PgConnectOptions::new_without_pgpass()
            .host(&self.host)
            .hostaddr(addrs[0].ip())
            .port(self.port)
            .database(&self.database)
            .username(&self.username)
            .password(&self.password)
            .application_name("geohub-import")
            .ssl_mode(if self.tls_off { PgSslMode::Disable } else { PgSslMode::VerifyFull })
            .options([("default_transaction_read_only", "on"), ("statement_timeout", "60s")]);
        if let Some(pem) = &self.ca_pem {
            o = o.ssl_root_cert_from_pem(pem.as_bytes().to_vec());
        }
        match tokio::time::timeout(Duration::from_secs(15), PgConnection::connect_with(&o)).await {
            Err(_) => Err(ConnectorError::Network("connection timed out".into())),
            Ok(Err(e)) => Err(map_err(e)),
            Ok(Ok(c)) => Ok(c),
        }
    }
}

/// Maps driver errors to safe messages (never the connection string).
fn map_err(e: sqlx::Error) -> ConnectorError {
    match &e {
        sqlx::Error::Database(d) if matches!(d.code().as_deref(), Some("28P01") | Some("28000")) => ConnectorError::Auth,
        sqlx::Error::Database(d) => ConnectorError::Source(d.message().to_string()),
        sqlx::Error::Io(e) => super::io_reason(e.kind()),
        sqlx::Error::Tls(_) => ConnectorError::Network("TLS handshake failed".into()),
        _ => {
            tracing::warn!(error = %e, "postgres source error");
            ConnectorError::Source("query failed".into())
        }
    }
}

struct Col {
    name: String,
    udt: String,
    nullable: bool,
}

async fn columns(c: &mut PgConnection, schema: &str, table: &str) -> Result<Vec<Col>, ConnectorError> {
    let rows = sqlx::query(
        "SELECT column_name::text, udt_name::text, is_nullable = 'YES' FROM information_schema.columns
          WHERE table_schema = $1 AND table_name = $2 ORDER BY ordinal_position",
    )
    .bind(schema)
    .bind(table)
    .fetch_all(&mut *c)
    .await
    .map_err(map_err)?;
    if rows.is_empty() {
        return Err(ConnectorError::Config("table not found".into()));
    }
    Ok(rows.into_iter().map(|r| Col { name: r.get(0), udt: r.get(1), nullable: r.get(2) }).collect())
}

/// `(column, type, srid)` of geometry/geography columns.
async fn geometry_columns(c: &mut PgConnection, schema: &str, table: &str) -> Result<Vec<(String, String, i32)>, ConnectorError> {
    let has: bool = sqlx::query_scalar("SELECT to_regclass('geometry_columns') IS NOT NULL").fetch_one(&mut *c).await.map_err(map_err)?;
    if !has {
        return Ok(Vec::new());
    }
    let rows = sqlx::query(
        "SELECT f_geometry_column::text, type::text, srid FROM geometry_columns WHERE f_table_schema = $1 AND f_table_name = $2
         UNION ALL
         SELECT f_geography_column::text, type::text, srid FROM geography_columns WHERE f_table_schema = $1 AND f_table_name = $2",
    )
    .bind(schema)
    .bind(table)
    .fetch_all(&mut *c)
    .await
    .map_err(map_err)?;
    Ok(rows.into_iter().map(|r| (r.get(0), r.get(1), r.get(2))).collect())
}

#[async_trait]
impl super::Connector for Postgres {
    async fn test(&self) -> Result<String, ConnectorError> {
        let mut c = self.connect().await?;
        let v: String = sqlx::query_scalar("SELECT version()").fetch_one(&mut c).await.map_err(map_err)?;
        Ok(v.split_whitespace().take(2).collect::<Vec<_>>().join(" "))
    }

    async fn list_resources(&self, parent: Option<&str>) -> Result<Vec<Resource>, ConnectorError> {
        let mut c = self.connect().await?;
        match parent {
            None => {
                let rows: Vec<String> = sqlx::query_scalar(
                    r"SELECT schema_name::text FROM information_schema.schemata
                      WHERE schema_name <> 'information_schema' AND schema_name NOT LIKE 'pg\_%' ORDER BY 1",
                )
                .fetch_all(&mut c)
                .await
                .map_err(map_err)?;
                Ok(rows
                    .into_iter()
                    .map(|s| Resource {
                        id: s.clone(),
                        name: s,
                        kind: "schema".into(),
                        selectable: false,
                        has_children: true,
                        geometry_type: None,
                    })
                    .collect())
            }
            Some(schema) => {
                let rows = sqlx::query(
                    "SELECT table_name::text, table_type::text FROM information_schema.tables WHERE table_schema = $1 ORDER BY 1",
                )
                .bind(schema)
                .fetch_all(&mut c)
                .await
                .map_err(map_err)?;
                let mut out = Vec::new();
                for r in rows {
                    let name: String = r.get(0);
                    let ttype: String = r.get(1);
                    let g = geometry_columns(&mut c, schema, &name).await?;
                    out.push(Resource {
                        id: table_id(schema, &name),
                        kind: if ttype == "VIEW" { "view".into() } else { "table".into() },
                        name,
                        selectable: true,
                        has_children: false,
                        geometry_type: g.first().map(|(_, t, _)| geojson_type(t)),
                    });
                }
                Ok(out)
            }
        }
    }

    async fn describe(&self, resource: &str) -> Result<ResourceInfo, ConnectorError> {
        let (schema, table) = parse_table_id(resource)?;
        let mut c = self.connect().await?;
        let cols = columns(&mut c, &schema, &table).await?;
        let geoms = geometry_columns(&mut c, &schema, &table).await?;
        let pk: Vec<String> = sqlx::query_scalar(
            "SELECT a.attname::text FROM pg_index i
               JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
              WHERE i.indrelid = (quote_ident($1) || '.' || quote_ident($2))::regclass AND i.indisprimary",
        )
        .bind(&schema)
        .bind(&table)
        .fetch_all(&mut c)
        .await
        .map_err(map_err)?;
        let fields: Vec<FieldInfo> = cols
            .iter()
            .filter(|c| c.udt != "geometry" && c.udt != "geography")
            .map(|c| FieldInfo {
                name: c.name.clone(),
                source_type: c.udt.clone(),
                data_type: data_type(&c.udt).into(),
                nullable: c.nullable,
            })
            .collect();
        let mut keys: Vec<String> = if pk.len() == 1 { pk } else { Vec::new() };
        for f in &fields {
            if ["id", "gid", "objectid", "fid", "uuid"].contains(&f.name.to_ascii_lowercase().as_str()) && !keys.contains(&f.name) {
                keys.push(f.name.clone());
            }
        }
        Ok(ResourceInfo {
            fields,
            geometry: geoms.first().map(|(f, t, srid)| GeomInfo { field: f.clone(), geometry_type: geojson_type(t), srid: *srid }),
            key_candidates: keys,
        })
    }

    async fn fetch_page(&self, resource: &str, opts: &FetchOpts, cursor: Option<&str>) -> Result<Page, ConnectorError> {
        let (schema, table) = parse_table_id(resource)?;
        let mut c = self.connect().await?;
        let cols = columns(&mut c, &schema, &table).await?;
        let geoms = geometry_columns(&mut c, &schema, &table).await?;
        let key = cols.iter().find(|c| c.name == opts.key_field).ok_or_else(|| ConnectorError::Config("key field not found".into()))?;
        let geom_col = opts.geometry_field.as_ref().and_then(|g| geoms.iter().find(|(n, _, _)| n == g));
        let props = match &opts.fields {
            Some(fs) => {
                let parts: Vec<String> = fs
                    .iter()
                    .filter(|f| cols.iter().any(|c| &c.name == *f))
                    .map(|f| format!("{}, to_jsonb(t.{})", sql_literal(f), quote_ident(f)))
                    .collect();
                format!("jsonb_build_object({})", parts.join(", "))
            }
            None => {
                let drop: Vec<String> =
                    cols.iter().filter(|c| c.udt == "geometry" || c.udt == "geography").map(|c| sql_literal(&c.name)).collect();
                if drop.is_empty() {
                    "to_jsonb(t)".into()
                } else {
                    format!("to_jsonb(t) - ARRAY[{}]::text[]", drop.join(", "))
                }
            }
        };
        let geom_sql = match geom_col {
            Some((g, _, srid)) => {
                let col = format!("t.{}::geometry", quote_ident(g));
                let g4326 = if *srid == 4326 || *srid == 0 { col } else { format!("ST_Transform({col}, 4326)") };
                format!("CASE WHEN t.{} IS NULL THEN NULL ELSE ST_AsGeoJSON({g4326})::jsonb END", quote_ident(g))
            }
            None => "NULL::jsonb".into(),
        };
        let k = format!("t.{}", quote_ident(&key.name));
        if opts.check_keys && cursor.is_none() {
            let sql = format!(
                "SELECT count(*) - count({k}), count({k}) - count(DISTINCT {k}) FROM {}.{} t",
                quote_ident(&schema),
                quote_ident(&table)
            );
            let (empty, repeated): (i64, i64) = sqlx::query_as(sqlx::AssertSqlSafe(sql)).fetch_one(&mut c).await.map_err(map_err)?;
            super::key_check(&opts.key_field, empty, repeated)?;
        }
        let sql = format!(
            "SELECT to_jsonb({k}) AS k, {geom_sql} AS g, {props} AS p, {k}::text AS c
               FROM {}.{} t
              WHERE $1::text IS NULL OR {k} > CAST($1 AS {})
              ORDER BY {k} LIMIT $2",
            quote_ident(&schema),
            quote_ident(&table),
            quote_ident(&key.udt),
        );
        let rows =
            sqlx::query(sqlx::AssertSqlSafe(sql)).bind(cursor).bind(opts.page_size as i64).fetch_all(&mut c).await.map_err(map_err)?;
        let mut out = Vec::with_capacity(rows.len());
        let mut last = None;
        for r in rows {
            let kv: Value = r.get(0);
            let key = match geom::canonical_key(&kv) {
                Some(k) => k,
                // A preview only shows rows, so a row without a key is still shown (a view has no unique column).
                None if !opts.check_keys => out.len().to_string(),
                None => return Err(ConnectorError::Source(format!("a row has an empty {}", opts.key_field))),
            };
            let props: Value = r.get(2);
            out.push(Row { key, geometry: r.get::<Option<Value>, _>(1), properties: props.as_object().cloned().unwrap_or_default() });
            last = Some(r.get::<String, _>(3));
        }
        let next = if out.len() == opts.page_size { last } else { None };
        Ok(Page { rows: out, next, srid: None })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quote_ident_escapes_quotes() {
        assert_eq!(quote_ident("hidran"), "\"hidran\"");
        assert_eq!(quote_ident("a\"b"), "\"a\"\"b\"");
    }

    #[test]
    fn table_ids_roundtrip() {
        let id = table_id("public", "my.table");
        assert_eq!(parse_table_id(&id).unwrap(), ("public".to_string(), "my.table".to_string()));
        assert!(parse_table_id("public.x").is_err());
    }
}
