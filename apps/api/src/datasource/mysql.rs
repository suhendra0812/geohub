//! MySQL / MariaDB connector.
//!
//! The driver connects by host name (TLS verifies it), so the address is
//! re-checked by the network guard right before each connect; a small
//! DNS-rebinding window remains (documented in SECURITY.md).

use std::time::Duration;

use async_trait::async_trait;
use serde_json::{Map, Value};
use sqlx::mysql::{MySqlConnectOptions, MySqlConnection, MySqlSslMode};
use sqlx::{Connection, Row as _};

use super::postgres::{parse_table_id, settings_port, settings_str, table_id};
use super::{geom, ConnectorCtx, ConnectorError, FetchOpts, FieldInfo, GeomInfo, Page, Resource, ResourceInfo, Row};

const GEOMETRY_TYPES: &[&str] = &[
    "geometry",
    "point",
    "linestring",
    "polygon",
    "multipoint",
    "multilinestring",
    "multipolygon",
    "geometrycollection",
    "geomcollection",
];

pub fn is_geometry(data_type: &str) -> bool {
    GEOMETRY_TYPES.contains(&data_type.to_ascii_lowercase().as_str())
}

pub fn quote_ident(s: &str) -> String {
    format!("`{}`", s.replace('`', "``"))
}

fn literal(s: &str) -> String {
    format!("'{}'", s.replace('\\', "\\\\").replace('\'', "''"))
}

/// Maps a MySQL `COLUMN_TYPE` to a schema data type.
pub fn data_type(column_type: &str) -> &'static str {
    let t = column_type.to_ascii_lowercase();
    if t == "tinyint(1)" || t == "bit(1)" || t == "boolean" || t == "bool" {
        "boolean"
    } else if t.contains("int") {
        "integer"
    } else if ["decimal", "numeric", "float", "double", "real"].iter().any(|k| t.starts_with(k)) {
        "decimal"
    } else if t.starts_with("date") || t.starts_with("timestamp") {
        "date"
    } else {
        "text"
    }
}

/// One page of rows: properties as a JSON object, geometry as GeoJSON text.
pub fn select_sql(db: &str, table: &str, key: &str, props: &[String], geom: Option<&str>, has_cursor: bool) -> String {
    let obj = props.iter().map(|p| format!("{}, {}", literal(p), quote_ident(p))).collect::<Vec<_>>().join(", ");
    let g = geom.map(|g| format!("ST_AsGeoJSON({})", quote_ident(g))).unwrap_or_else(|| "NULL".into());
    let k = quote_ident(key);
    let filter = if has_cursor { format!(" WHERE {k} > ?") } else { String::new() };
    format!(
        "SELECT JSON_OBJECT({obj}) AS p, {g} AS g, CAST({k} AS CHAR) AS c, JSON_OBJECT('k', {k}) AS k FROM {}.{}{filter} ORDER BY {k} LIMIT ?",
        quote_ident(db),
        quote_ident(table)
    )
}

pub struct MySql {
    host: String,
    port: u16,
    database: String,
    tls_off: bool,
    ca_pem: Option<String>,
    username: String,
    password: String,
    ctx: ConnectorCtx,
}

impl MySql {
    pub fn new(settings: &Value, secrets: &Map<String, Value>, ctx: &ConnectorCtx) -> Result<Self, ConnectorError> {
        let s = |k: &str| secrets.get(k).and_then(Value::as_str).unwrap_or_default().to_string();
        Ok(Self {
            host: settings_str(settings, "host").ok_or_else(|| ConnectorError::Config("host is required".into()))?,
            port: settings_port(settings, 3306)?,
            database: settings_str(settings, "database").ok_or_else(|| ConnectorError::Config("database is required".into()))?,
            tls_off: settings_str(settings, "tls").as_deref() == Some("off"),
            ca_pem: settings_str(settings, "ca_pem"),
            username: s("username"),
            password: s("password"),
            ctx: ctx.clone(),
        })
    }

    async fn connect(&self) -> Result<MySqlConnection, ConnectorError> {
        crate::net::resolve_checked(&self.ctx.net, &self.host, self.port).await?;
        if self.tls_off && !self.ctx.net.is_listed_private(&self.host) {
            return Err(ConnectorError::Config("TLS can only be off for a private host (in production, one on the allowlist)".into()));
        }
        let mut o = MySqlConnectOptions::new()
            .host(&self.host)
            .port(self.port)
            .database(&self.database)
            .username(&self.username)
            .password(&self.password)
            .ssl_mode(if self.tls_off { MySqlSslMode::Disabled } else { MySqlSslMode::VerifyIdentity });
        if let Some(pem) = &self.ca_pem {
            o = o.ssl_ca_from_pem(pem.as_bytes().to_vec());
        }
        let mut c = match tokio::time::timeout(Duration::from_secs(15), MySqlConnection::connect_with(&o)).await {
            Err(_) => return Err(ConnectorError::Network("connection timed out".into())),
            Ok(r) => r.map_err(map_err)?,
        };
        sqlx::query("SET SESSION TRANSACTION READ ONLY").execute(&mut c).await.map_err(map_err)?;
        Ok(c)
    }
}

fn map_err(e: sqlx::Error) -> ConnectorError {
    match &e {
        sqlx::Error::Database(d) if d.code().as_deref() == Some("28000") => ConnectorError::Auth,
        sqlx::Error::Database(d) => ConnectorError::Source(d.message().to_string()),
        sqlx::Error::Io(e) => super::io_reason(e.kind()),
        sqlx::Error::Tls(_) => ConnectorError::Network("TLS handshake failed".into()),
        _ => {
            tracing::warn!(error = %e, "mysql source error");
            ConnectorError::Source("query failed".into())
        }
    }
}

struct Col {
    name: String,
    data_type: String,
    column_type: String,
    nullable: bool,
    pk: bool,
}

async fn columns(c: &mut MySqlConnection, db: &str, table: &str) -> Result<Vec<Col>, ConnectorError> {
    let rows = sqlx::query(
        "SELECT CAST(COLUMN_NAME AS CHAR), CAST(DATA_TYPE AS CHAR), CAST(COLUMN_TYPE AS CHAR), IS_NULLABLE = 'YES', COLUMN_KEY = 'PRI'
           FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION",
    )
    .bind(db)
    .bind(table)
    .fetch_all(&mut *c)
    .await
    .map_err(map_err)?;
    if rows.is_empty() {
        return Err(ConnectorError::Config("table not found".into()));
    }
    Ok(rows
        .into_iter()
        .map(|r| Col {
            name: r.get(0),
            data_type: r.get(1),
            column_type: r.get(2),
            nullable: r.get::<i64, _>(3) != 0,
            pk: r.get::<i64, _>(4) != 0,
        })
        .collect())
}

async fn srid_of(c: &mut MySqlConnection, db: &str, table: &str, col: &str) -> i32 {
    // MySQL 8 only; MariaDB and older servers fall back to 0 (treated as 4326).
    sqlx::query_scalar::<_, u32>(
        "SELECT SRS_ID FROM information_schema.ST_GEOMETRY_COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?",
    )
    .bind(db)
    .bind(table)
    .bind(col)
    .fetch_optional(&mut *c)
    .await
    .ok()
    .flatten()
    .map(|s| s as i32)
    .unwrap_or(0)
}

fn geojson_type(t: &str) -> String {
    super::postgres::geojson_type(t)
}

#[async_trait]
impl super::Connector for MySql {
    async fn test(&self) -> Result<String, ConnectorError> {
        let mut c = self.connect().await?;
        let v: String = sqlx::query_scalar("SELECT VERSION()").fetch_one(&mut c).await.map_err(map_err)?;
        Ok(format!("MySQL {v}"))
    }

    async fn list_resources(&self, _parent: Option<&str>) -> Result<Vec<Resource>, ConnectorError> {
        let mut c = self.connect().await?;
        let rows = sqlx::query(
            "SELECT CAST(t.TABLE_NAME AS CHAR), CAST(t.TABLE_TYPE AS CHAR),
                    (SELECT CAST(MIN(c.DATA_TYPE) AS CHAR) FROM information_schema.COLUMNS c
                      WHERE c.TABLE_SCHEMA = t.TABLE_SCHEMA AND c.TABLE_NAME = t.TABLE_NAME
                        AND c.DATA_TYPE IN ('geometry','point','linestring','polygon','multipoint','multilinestring','multipolygon'))
               FROM information_schema.TABLES t WHERE t.TABLE_SCHEMA = ? ORDER BY 1",
        )
        .bind(&self.database)
        .fetch_all(&mut c)
        .await
        .map_err(map_err)?;
        Ok(rows
            .into_iter()
            .map(|r| {
                let name: String = r.get(0);
                let ttype: String = r.get(1);
                Resource {
                    id: table_id(&self.database, &name),
                    name,
                    kind: if ttype == "VIEW" { "view".into() } else { "table".into() },
                    selectable: true,
                    has_children: false,
                    geometry_type: r.get::<Option<String>, _>(2).map(|t| geojson_type(&t)),
                }
            })
            .collect())
    }

    async fn describe(&self, resource: &str) -> Result<ResourceInfo, ConnectorError> {
        let (db, table) = parse_table_id(resource)?;
        let mut c = self.connect().await?;
        let cols = columns(&mut c, &db, &table).await?;
        let gcol = cols.iter().find(|c| is_geometry(&c.data_type));
        let geometry = match gcol {
            Some(g) => Some(GeomInfo {
                field: g.name.clone(),
                geometry_type: geojson_type(&g.data_type),
                srid: srid_of(&mut c, &db, &table, &g.name).await,
            }),
            None => None,
        };
        let fields: Vec<FieldInfo> = cols
            .iter()
            .filter(|c| !is_geometry(&c.data_type))
            .map(|c| FieldInfo {
                name: c.name.clone(),
                source_type: c.column_type.clone(),
                data_type: data_type(&c.column_type).into(),
                nullable: c.nullable,
            })
            .collect();
        let pks: Vec<&Col> = cols.iter().filter(|c| c.pk).collect();
        let mut keys: Vec<String> = if pks.len() == 1 { vec![pks[0].name.clone()] } else { Vec::new() };
        for f in &fields {
            if ["id", "fid", "gid", "objectid"].contains(&f.name.to_ascii_lowercase().as_str()) && !keys.contains(&f.name) {
                keys.push(f.name.clone());
            }
        }
        Ok(ResourceInfo { fields, geometry, key_candidates: keys })
    }

    async fn fetch_page(&self, resource: &str, opts: &FetchOpts, cursor: Option<&str>) -> Result<Page, ConnectorError> {
        let (db, table) = parse_table_id(resource)?;
        let mut c = self.connect().await?;
        let cols = columns(&mut c, &db, &table).await?;
        if !cols.iter().any(|c| c.name == opts.key_field) {
            return Err(ConnectorError::Config("key field not found".into()));
        }
        let props: Vec<String> = cols
            .iter()
            .filter(|c| !is_geometry(&c.data_type))
            .filter(|c| opts.fields.as_ref().is_none_or(|f| f.contains(&c.name)))
            .map(|c| c.name.clone())
            .collect();
        let gcol = opts.geometry_field.as_deref().filter(|g| cols.iter().any(|c| c.name == *g && is_geometry(&c.data_type)));
        let srid = match gcol {
            Some(g) => srid_of(&mut c, &db, &table, g).await,
            None => 0,
        };
        if opts.check_keys && cursor.is_none() {
            let k = quote_ident(&opts.key_field);
            let sql = format!(
                "SELECT CAST(count(*) - count({k}) AS SIGNED), CAST(count({k}) - count(DISTINCT {k}) AS SIGNED) FROM {}.{}",
                quote_ident(&db),
                quote_ident(&table)
            );
            let (empty, repeated): (i64, i64) = sqlx::query_as(sqlx::AssertSqlSafe(sql)).fetch_one(&mut c).await.map_err(map_err)?;
            super::key_check(&opts.key_field, empty, repeated)?;
        }
        let sql = select_sql(&db, &table, &opts.key_field, &props, gcol, cursor.is_some());
        let mut q = sqlx::query(sqlx::AssertSqlSafe(sql));
        if let Some(cur) = cursor {
            q = q.bind(cur);
        }
        let rows = q.bind(opts.page_size as i64).fetch_all(&mut c).await.map_err(map_err)?;
        let mut out = Vec::with_capacity(rows.len());
        let mut last = None;
        for r in rows {
            let props: Map<String, Value> =
                serde_json::from_str(&r.get::<String, _>(0)).map_err(|_| ConnectorError::Source("bad row".into()))?;
            let kv = serde_json::from_str::<Value>(&r.get::<String, _>(3)).ok().and_then(|v| v.get("k").cloned()).unwrap_or(Value::Null);
            let key = match geom::canonical_key(&kv) {
                Some(k) => k,
                // A preview only shows rows, so a row without a key is still shown (a view has no unique column).
                None if !opts.check_keys => out.len().to_string(),
                None => return Err(ConnectorError::Source(format!("a row has an empty {}", opts.key_field))),
            };
            let geometry = r.get::<Option<String>, _>(1).and_then(|g| serde_json::from_str(&g).ok());
            out.push(Row { key, geometry, properties: props });
            last = Some(r.get::<String, _>(2));
        }
        let next = if out.len() == opts.page_size { last } else { None };
        Ok(Page { rows: out, next, srid: (srid != 0 && srid != 4326).then_some(srid) })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mysql_type_mapping() {
        for (t, want) in [
            ("tinyint(1)", "boolean"),
            ("bit(1)", "boolean"),
            ("tinyint(4)", "integer"),
            ("bigint unsigned", "integer"),
            ("int(11)", "integer"),
            ("decimal(10,2)", "decimal"),
            ("double", "decimal"),
            ("datetime", "date"),
            ("date", "date"),
            ("timestamp", "date"),
            ("json", "text"),
            ("varchar(50)", "text"),
        ] {
            assert_eq!(data_type(t), want, "{t}");
        }
    }

    #[test]
    fn mysql_query_quotes_identifiers() {
        assert_eq!(quote_ident("a`b"), "`a``b`");
        let sql = select_sql("db", "hi`dran", "id", &["id".into(), "na`ma".into()], Some("geom"), true);
        assert!(sql.contains("FROM `db`.`hi``dran`"), "{sql}");
        assert!(sql.contains("'na`ma', `na``ma`"), "{sql}");
        assert!(sql.contains("ST_AsGeoJSON(`geom`)"), "{sql}");
        assert!(sql.contains("WHERE `id` > ?"), "{sql}");
        assert!(sql.ends_with("ORDER BY `id` LIMIT ?"), "{sql}");
        let first = select_sql("db", "t", "id", &["id".into()], None, false);
        assert!(!first.contains("WHERE"), "{first}");
        assert!(first.contains("NULL AS g"), "{first}");
    }

    #[test]
    fn mysql_geometry_types() {
        assert!(is_geometry("point"));
        assert!(is_geometry("geomcollection"));
        assert!(!is_geometry("varchar"));
    }
}
