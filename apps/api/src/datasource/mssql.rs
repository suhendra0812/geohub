//! SQL Server connector (tiberius).
//!
//! The TCP connection is opened to the address vetted by the network guard
//! (fully pinned) and TLS verifies the host name against the system roots or
//! a supplied CA. Certificate checks are never disabled.

use std::time::Duration;

use async_trait::async_trait;
use serde_json::{Map, Value};
use tiberius::{AuthMethod, Client, Config, EncryptionLevel};
use tokio::net::TcpStream;
use tokio_util::compat::{Compat, TokioAsyncWriteCompatExt};

use super::postgres::{parse_table_id, settings_port, settings_str, table_id};
use super::{geom, ConnectorCtx, ConnectorError, FetchOpts, FieldInfo, GeomInfo, Page, Resource, ResourceInfo, Row};

type Conn = Client<Compat<TcpStream>>;

pub fn quote_ident(s: &str) -> String {
    format!("[{}]", s.replace(']', "]]"))
}

pub fn data_type(t: &str) -> &'static str {
    match t.to_ascii_lowercase().as_str() {
        "bit" => "boolean",
        "tinyint" | "smallint" | "int" | "bigint" => "integer",
        "decimal" | "numeric" | "float" | "real" | "money" | "smallmoney" => "decimal",
        "date" | "datetime" | "datetime2" | "smalldatetime" | "datetimeoffset" => "date",
        _ => "text",
    }
}

/// One page (OFFSET/FETCH ordered by the key): key and properties as JSON,
/// geometry as WKT plus its SRID.
pub fn page_sql(schema: &str, table: &str, key: &str, props: &[String], geom: Option<&str>, offset: u64, size: usize) -> String {
    let k = quote_ident(key);
    let cols = props.iter().map(|p| format!("t.{q} AS {q}", q = quote_ident(p))).collect::<Vec<_>>().join(", ");
    let g = match geom {
        Some(g) => format!("t.{q}.STAsText() AS g, t.{q}.STSrid AS s", q = quote_ident(g)),
        None => "CAST(NULL AS nvarchar(max)) AS g, CAST(NULL AS int) AS s".into(),
    };
    format!(
        "SELECT (SELECT t.{k} AS [k] FOR JSON PATH, WITHOUT_ARRAY_WRAPPER) AS k, {g}, \
         (SELECT {cols} FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES) AS p \
         FROM {}.{} t ORDER BY t.{k} OFFSET {offset} ROWS FETCH NEXT {size} ROWS ONLY",
        quote_ident(schema),
        quote_ident(table)
    )
}

pub struct Mssql {
    host: String,
    port: u16,
    database: String,
    tls_off: bool,
    ca_pem: Option<String>,
    username: String,
    password: String,
    ctx: ConnectorCtx,
}

fn map_err(e: tiberius::error::Error) -> ConnectorError {
    match &e {
        tiberius::error::Error::Server(t) if t.code() == 18456 => ConnectorError::Auth,
        tiberius::error::Error::Server(t) => ConnectorError::Source(t.message().to_string()),
        tiberius::error::Error::Io { kind, message } => {
            // The driver text names the failing step (prelogin, TLS, login) and holds no credentials.
            tracing::warn!(?kind, %message, "sql server connection failed");
            // SQL Server usually presents a self-signed or internal-CA certificate; rustls reports it as an I/O error.
            if message.contains("UnknownIssuer") {
                ConnectorError::Network(
                    "the server's TLS certificate is not trusted: paste its CA certificate (ca_pem), or turn TLS off for a private host"
                        .into(),
                )
            } else if message.contains("NotValidForName") {
                ConnectorError::Network(
                    "the server's TLS certificate does not match the host name: connect by the name on the certificate".into(),
                )
            } else if message.contains("Expired") || message.contains("NotValidYet") {
                ConnectorError::Network("the server's TLS certificate has expired or is not valid yet".into())
            } else {
                super::io_reason(*kind)
            }
        }
        tiberius::error::Error::Tls(_) => ConnectorError::Network("TLS handshake failed".into()),
        _ => {
            tracing::warn!(error = %e, "sql server source error");
            ConnectorError::Source("query failed".into())
        }
    }
}

impl Mssql {
    pub fn new(settings: &Value, secrets: &Map<String, Value>, ctx: &ConnectorCtx) -> Result<Self, ConnectorError> {
        if settings.get("trust_server_certificate").is_some() {
            return Err(ConnectorError::Config("trust_server_certificate is not supported; supply ca_pem instead".into()));
        }
        let s = |k: &str| secrets.get(k).and_then(Value::as_str).unwrap_or_default().to_string();
        Ok(Self {
            host: settings_str(settings, "host").ok_or_else(|| ConnectorError::Config("host is required".into()))?,
            port: settings_port(settings, 1433)?,
            database: settings_str(settings, "database").ok_or_else(|| ConnectorError::Config("database is required".into()))?,
            tls_off: settings_str(settings, "tls").as_deref() == Some("off"),
            ca_pem: settings_str(settings, "ca_pem"),
            username: s("username"),
            password: s("password"),
            ctx: ctx.clone(),
        })
    }

    async fn connect(&self) -> Result<Conn, ConnectorError> {
        let addrs = crate::net::resolve_checked(&self.ctx.net, &self.host, self.port).await?;
        if self.tls_off && !self.ctx.net.is_listed_private(&self.host) {
            return Err(ConnectorError::Config("TLS can only be off for a private host (in production, one on the allowlist)".into()));
        }
        let mut cfg = Config::new();
        cfg.host(&self.host);
        cfg.port(self.port);
        cfg.database(&self.database);
        cfg.application_name("geohub-import");
        cfg.authentication(AuthMethod::sql_server(&self.username, &self.password));
        cfg.encryption(if self.tls_off { EncryptionLevel::NotSupported } else { EncryptionLevel::Required });
        // tiberius reads an extra CA from a file; keep it for the connection's lifetime only.
        let _ca_file = match &self.ca_pem {
            Some(pem) => {
                let path = std::env::temp_dir().join(format!("geohub-mssql-ca-{}.pem", uuid::Uuid::new_v4().simple()));
                std::fs::write(&path, pem).map_err(|_| ConnectorError::Config("cannot use ca_pem".into()))?;
                cfg.trust_cert_ca(path.to_string_lossy());
                Some(TempFile(path))
            }
            None => None,
        };
        let fut = async {
            // Try every address the name resolved to: IPv6 can come first while the server listens on IPv4 only.
            let mut last = std::io::ErrorKind::Other;
            let mut stream = None;
            for a in &addrs {
                match TcpStream::connect(a).await {
                    Ok(s) => {
                        stream = Some(s);
                        break;
                    }
                    Err(e) => last = e.kind(),
                }
            }
            let tcp = stream.ok_or_else(|| super::io_reason(last))?;
            tcp.set_nodelay(true).ok();
            Client::connect(cfg, tcp.compat_write()).await.map_err(map_err)
        };
        tokio::time::timeout(Duration::from_secs(15), fut).await.map_err(|_| ConnectorError::Network("connection timed out".into()))?
    }
}

struct TempFile(std::path::PathBuf);
impl Drop for TempFile {
    fn drop(&mut self) {
        std::fs::remove_file(&self.0).ok();
    }
}

async fn rows(c: &mut Conn, sql: &str, params: &[&dyn tiberius::ToSql]) -> Result<Vec<tiberius::Row>, ConnectorError> {
    c.query(sql, params).await.map_err(map_err)?.into_first_result().await.map_err(map_err)
}

fn text(r: &tiberius::Row, i: usize) -> Option<String> {
    // `try_get`: a column of another type (or an untyped NULL) is "no text", not a panic that takes the API down.
    r.try_get::<&str, _>(i).ok().flatten().map(String::from)
}

struct Col {
    name: String,
    data_type: String,
    nullable: bool,
}

async fn columns(c: &mut Conn, schema: &str, table: &str) -> Result<Vec<Col>, ConnectorError> {
    let rs = rows(
        c,
        "SELECT COLUMN_NAME, DATA_TYPE, IS_NULLABLE FROM INFORMATION_SCHEMA.COLUMNS
          WHERE TABLE_SCHEMA = @P1 AND TABLE_NAME = @P2 ORDER BY ORDINAL_POSITION",
        &[&schema, &table],
    )
    .await?;
    if rs.is_empty() {
        return Err(ConnectorError::Config("table not found".into()));
    }
    Ok(rs
        .iter()
        .map(|r| Col {
            name: text(r, 0).unwrap_or_default(),
            data_type: text(r, 1).unwrap_or_default(),
            nullable: text(r, 2).as_deref() == Some("YES"),
        })
        .collect())
}

fn is_geometry(t: &str) -> bool {
    matches!(t.to_ascii_lowercase().as_str(), "geometry" | "geography")
}

#[async_trait]
impl super::Connector for Mssql {
    async fn test(&self) -> Result<String, ConnectorError> {
        let mut c = self.connect().await?;
        let r = rows(&mut c, "SELECT CAST(SERVERPROPERTY('ProductVersion') AS nvarchar(64))", &[]).await?;
        Ok(format!("SQL Server {}", r.first().and_then(|r| text(r, 0)).unwrap_or_default()))
    }

    async fn list_resources(&self, parent: Option<&str>) -> Result<Vec<Resource>, ConnectorError> {
        let mut c = self.connect().await?;
        match parent {
            None => {
                let rs = rows(&mut c, "SELECT DISTINCT TABLE_SCHEMA FROM INFORMATION_SCHEMA.TABLES ORDER BY 1", &[]).await?;
                Ok(rs
                    .iter()
                    .filter_map(|r| text(r, 0))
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
                let rs = rows(
                    &mut c,
                    "SELECT t.TABLE_NAME, t.TABLE_TYPE,
                            (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS k WHERE k.TABLE_SCHEMA = t.TABLE_SCHEMA
                               AND k.TABLE_NAME = t.TABLE_NAME AND k.DATA_TYPE IN ('geometry', 'geography'))
                       FROM INFORMATION_SCHEMA.TABLES t WHERE t.TABLE_SCHEMA = @P1 ORDER BY 1",
                    &[&schema],
                )
                .await?;
                Ok(rs
                    .iter()
                    .map(|r| {
                        let name = text(r, 0).unwrap_or_default();
                        Resource {
                            id: table_id(schema, &name),
                            kind: if text(r, 1).as_deref() == Some("VIEW") { "view".into() } else { "table".into() },
                            name,
                            selectable: true,
                            has_children: false,
                            geometry_type: (r.try_get::<i32, _>(2).ok().flatten().unwrap_or(0) > 0).then(|| "Geometry".to_string()),
                        }
                    })
                    .collect())
            }
        }
    }

    async fn describe(&self, resource: &str) -> Result<ResourceInfo, ConnectorError> {
        let (schema, table) = parse_table_id(resource)?;
        let mut c = self.connect().await?;
        let cols = columns(&mut c, &schema, &table).await?;
        let geometry = match cols.iter().find(|c| is_geometry(&c.data_type)) {
            Some(g) => {
                let q = format!(
                    "SELECT TOP 1 t.{q}.STGeometryType(), t.{q}.STSrid FROM {}.{} t WHERE t.{q} IS NOT NULL",
                    quote_ident(&schema),
                    quote_ident(&table),
                    q = quote_ident(&g.name)
                );
                let r = rows(&mut c, &q, &[]).await?;
                let (gt, srid) = r
                    .first()
                    .map(|r| (text(r, 0).unwrap_or_default(), r.try_get::<i32, _>(1).ok().flatten().unwrap_or(0)))
                    .unwrap_or_default();
                Some(GeomInfo {
                    field: g.name.clone(),
                    geometry_type: if gt.is_empty() { "Geometry".into() } else { super::sync::dataset_type_for(&gt).to_string() },
                    srid: if srid == 0 { 4326 } else { srid },
                })
            }
            None => None,
        };
        let pk = rows(
            &mut c,
            "SELECT k.COLUMN_NAME FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
               JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE k ON k.CONSTRAINT_NAME = tc.CONSTRAINT_NAME AND k.TABLE_SCHEMA = tc.TABLE_SCHEMA
              WHERE tc.TABLE_SCHEMA = @P1 AND tc.TABLE_NAME = @P2 AND tc.CONSTRAINT_TYPE = 'PRIMARY KEY'",
            &[&schema.as_str(), &table.as_str()],
        )
        .await?;
        let fields: Vec<FieldInfo> = cols
            .iter()
            .filter(|c| !is_geometry(&c.data_type))
            .map(|c| FieldInfo {
                name: c.name.clone(),
                source_type: c.data_type.clone(),
                data_type: data_type(&c.data_type).into(),
                nullable: c.nullable,
            })
            .collect();
        let mut keys: Vec<String> = if pk.len() == 1 { pk.iter().filter_map(|r| text(r, 0)).collect() } else { Vec::new() };
        for f in &fields {
            if ["objectid", "id", "fid", "gid"].contains(&f.name.to_ascii_lowercase().as_str()) && !keys.contains(&f.name) {
                keys.push(f.name.clone());
            }
        }
        Ok(ResourceInfo { fields, geometry, key_candidates: keys })
    }

    async fn fetch_page(&self, resource: &str, opts: &FetchOpts, cursor: Option<&str>) -> Result<Page, ConnectorError> {
        let (schema, table) = parse_table_id(resource)?;
        let offset: u64 = match cursor {
            None => 0,
            Some(c) => c.parse().map_err(|_| ConnectorError::Config("invalid cursor".into()))?,
        };
        let mut c = self.connect().await?;
        let cols = columns(&mut c, &schema, &table).await?;
        if !cols.iter().any(|c| c.name == opts.key_field) {
            return Err(ConnectorError::Config("key field not found".into()));
        }
        let props: Vec<String> = cols
            .iter()
            .filter(|c| !is_geometry(&c.data_type))
            .filter(|c| opts.fields.as_ref().is_none_or(|f| f.contains(&c.name)))
            .map(|c| c.name.clone())
            .collect();
        let g = opts.geometry_field.as_deref().filter(|g| cols.iter().any(|c| c.name == *g && is_geometry(&c.data_type)));
        let rs = rows(&mut c, &page_sql(&schema, &table, &opts.key_field, &props, g, offset, opts.page_size), &[]).await?;
        let mut out = Vec::with_capacity(rs.len());
        let mut srid = None;
        for r in &rs {
            let kv =
                text(r, 0).and_then(|k| serde_json::from_str::<Value>(&k).ok()).and_then(|v| v.get("k").cloned()).unwrap_or(Value::Null);
            let key = match geom::canonical_key(&kv) {
                Some(k) => k,
                // A preview only shows rows, so a row without a key is still shown (a view has no unique column).
                None if !opts.check_keys => out.len().to_string(),
                None => return Err(ConnectorError::Source(format!("a row has an empty {}", opts.key_field))),
            };
            let geometry = text(r, 1).as_deref().and_then(geom::wkt_to_geojson);
            if let Some(s) = r.try_get::<i32, _>(2).ok().flatten().filter(|s| *s != 0 && *s != 4326) {
                srid = Some(s);
            }
            let properties: Map<String, Value> = text(r, 3).and_then(|p| serde_json::from_str(&p).ok()).unwrap_or_default();
            out.push(Row { key, geometry, properties });
        }
        let next = (out.len() == opts.page_size).then(|| (offset + out.len() as u64).to_string());
        Ok(Page { rows: out, next, srid })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn mssql_type_mapping() {
        for (t, want) in [
            ("bit", "boolean"),
            ("int", "integer"),
            ("bigint", "integer"),
            ("tinyint", "integer"),
            ("decimal", "decimal"),
            ("float", "decimal"),
            ("money", "decimal"),
            ("datetime2", "date"),
            ("date", "date"),
            ("datetimeoffset", "date"),
            ("nvarchar", "text"),
            ("uniqueidentifier", "text"),
        ] {
            assert_eq!(data_type(t), want, "{t}");
        }
    }

    #[test]
    fn mssql_paging_sql() {
        let sql = page_sql("dbo", "Hydrant", "OBJECTID", &["OBJECTID".into(), "NAMA".into()], Some("Shape"), 500, 500);
        assert_eq!(
            sql,
            "SELECT (SELECT t.[OBJECTID] AS [k] FOR JSON PATH, WITHOUT_ARRAY_WRAPPER) AS k, t.[Shape].STAsText() AS g, t.[Shape].STSrid AS s, \
             (SELECT t.[OBJECTID] AS [OBJECTID], t.[NAMA] AS [NAMA] FOR JSON PATH, WITHOUT_ARRAY_WRAPPER, INCLUDE_NULL_VALUES) AS p \
             FROM [dbo].[Hydrant] t ORDER BY t.[OBJECTID] OFFSET 500 ROWS FETCH NEXT 500 ROWS ONLY"
        );
        assert_eq!(quote_ident("a]b"), "[a]]b]");
        assert!(
            page_sql("dbo", "t", "id", &["id".into()], None, 0, 10).contains("CAST(NULL AS nvarchar(max)) AS g, CAST(NULL AS int) AS s")
        );
    }

    #[test]
    fn mssql_refuses_trust_server_certificate_setting() {
        let ctx = crate::datasource::ConnectorCtx { net: crate::net::NetPolicy::default(), sqlite_dir: None, max_page_bytes: 1 << 20 };
        let secrets = serde_json::Map::new();
        let ok = json!({ "host": "sql.example.org", "database": "gis" });
        assert!(Mssql::new(&ok, &secrets, &ctx).is_ok());
        let bad = json!({ "host": "sql.example.org", "database": "gis", "trust_server_certificate": true });
        assert!(Mssql::new(&bad, &secrets, &ctx).is_err());
    }
}
