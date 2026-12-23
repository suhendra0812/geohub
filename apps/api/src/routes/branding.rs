//! Organization branding: app name, accent color, logo and home-page hero.
//!
//! Reading is public, because the sign-in page shows the brand before anyone
//! is authenticated. An anonymous caller gets the instance's first
//! organization (GeoHub is deployed with one); a signed-in caller gets their
//! own. Only organization admins may change it.

use axum::{
    body::Bytes,
    extract::{Path, State},
    http::{header, HeaderValue},
    response::{IntoResponse, Response},
    Json,
};
use chrono::{DateTime, Utc};
use geohub_policy::Privilege;
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use crate::audit::{self, Event};
use crate::auth::{self, Auth, MaybeAuth, ReqMeta};
use crate::error::{AppError, Result};
use crate::state::AppState;

pub const LOGO_MAX: usize = 512 * 1024;
pub const HERO_MAX: usize = 1536 * 1024;
pub const FAVICON_MAX: usize = 128 * 1024;

const NAME_MAX: usize = 40;
const TITLE_MAX: usize = 120;
const SUBTITLE_MAX: usize = 300;

/// Accent colors an organization can choose. The colors are in `apps/web/src/styles/accents.css`,
/// where each one is readable in the light and the dark theme; so a free color is not accepted.
pub const ACCENTS: [&str; 7] = ["emerald", "teal", "blue", "violet", "magenta", "orange", "slate"];

/// Empty means "use the default".
pub fn check_accent(accent: &str) -> Result<()> {
    if accent.is_empty() || ACCENTS.contains(&accent) {
        return Ok(());
    }
    Err(AppError::bad(format!("accent must be one of: {}", ACCENTS.join(", "))))
}

/// Which image a request is about.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Slot {
    Logo,
    Hero,
    Favicon,
}

impl Slot {
    pub fn parse(s: &str) -> Result<Self> {
        match s {
            "logo" => Ok(Slot::Logo),
            "hero" => Ok(Slot::Hero),
            "favicon" => Ok(Slot::Favicon),
            _ => Err(AppError::NotFound),
        }
    }
    fn max(self) -> usize {
        match self {
            Slot::Logo => LOGO_MAX,
            Slot::Hero => HERO_MAX,
            Slot::Favicon => FAVICON_MAX,
        }
    }
    /// Formats this slot accepts, by sniffed content type.
    fn accepts(self, content_type: &str) -> bool {
        match self {
            Slot::Favicon => matches!(content_type, "image/png" | "image/svg+xml" | "image/x-icon"),
            Slot::Logo | Slot::Hero => matches!(content_type, "image/png" | "image/jpeg" | "image/webp" | "image/svg+xml"),
        }
    }
    fn formats_message(self) -> &'static str {
        match self {
            Slot::Favicon => "favicon must be PNG, SVG or ICO",
            Slot::Logo | Slot::Hero => "image must be PNG, JPEG, WebP or SVG",
        }
    }
    fn columns(self) -> (&'static str, &'static str) {
        match self {
            Slot::Logo => ("logo", "logo_type"),
            Slot::Hero => ("hero_image", "hero_image_type"),
            Slot::Favicon => ("favicon", "favicon_type"),
        }
    }
}

/// Content type from the file's own bytes; the client's header is not trusted.
/// SVG is accepted: it is only ever shown through `<img>` (scripts never run
/// there), and direct navigation is covered by the API's `default-src 'none'`
/// CSP and `nosniff`.
pub fn sniff_image(b: &[u8]) -> Option<&'static str> {
    if b.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Some("image/png");
    }
    if b.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return Some("image/jpeg");
    }
    if b.len() >= 12 && &b[0..4] == b"RIFF" && &b[8..12] == b"WEBP" {
        return Some("image/webp");
    }
    // ICO: reserved 0, type 1 (icon), then a non-zero image count.
    if b.len() >= 6 && b.starts_with(&[0, 0, 1, 0]) && b[4] != 0 {
        return Some("image/x-icon");
    }
    let head = &b[..b.len().min(2048)];
    let text = match std::str::from_utf8(head) {
        Ok(t) => t,
        // The cut may split a multi-byte character; keep the valid prefix.
        Err(e) if e.error_len().is_none() => std::str::from_utf8(&head[..e.valid_up_to()]).ok()?,
        Err(_) => return None,
    };
    let t = text.trim_start_matches('\u{feff}').trim_start();
    if (t.starts_with("<?xml") || t.starts_with("<svg") || t.starts_with("<!--") || t.starts_with("<!DOCTYPE svg")) && t.contains("<svg") {
        return Some("image/svg+xml");
    }
    None
}

/// Validates the text fields; returns them trimmed.
pub fn clean_text(app_name: &str, hero_title: &str, hero_subtitle: &str) -> Result<(String, String, String)> {
    let fields = [(app_name, NAME_MAX, "app_name"), (hero_title, TITLE_MAX, "hero_title"), (hero_subtitle, SUBTITLE_MAX, "hero_subtitle")];
    let mut out = Vec::with_capacity(3);
    for (v, max, name) in fields {
        let v = v.trim();
        if v.chars().count() > max {
            return Err(AppError::bad(format!("{name} is longer than {max} characters")));
        }
        if v.chars().any(|c| c.is_control() && c != '\n') {
            return Err(AppError::bad(format!("{name} contains control characters")));
        }
        out.push(v.to_string());
    }
    let mut it = out.into_iter();
    Ok((it.next().unwrap_or_default(), it.next().unwrap_or_default(), it.next().unwrap_or_default()))
}

#[derive(sqlx::FromRow)]
struct Row {
    app_name: String,
    hero_title: String,
    hero_subtitle: String,
    show_app_name: bool,
    accent: String,
    has_logo: bool,
    has_hero: bool,
    has_favicon: bool,
    updated_at: DateTime<Utc>,
}

async fn org_for(state: &AppState, who: Option<&geohub_policy::Principal>) -> Result<Option<Uuid>> {
    if let Some(p) = who {
        return Ok(Some(p.org_id));
    }
    let row: Option<(Uuid,)> =
        sqlx::query_as("SELECT id FROM organizations ORDER BY created_at, id LIMIT 1").fetch_optional(&state.db).await?;
    Ok(row.map(|r| r.0))
}

async fn branding_json(state: &AppState, org: Option<Uuid>) -> Result<Value> {
    let Some(org) = org else {
        return Ok(
            json!({ "org_id": null, "app_name": "", "hero_title": "", "hero_subtitle": "", "show_app_name": true, "accent": "", "logo_url": null, "hero_image_url": null, "favicon_url": null }),
        );
    };
    let row: Option<Row> = sqlx::query_as(
        "SELECT app_name, hero_title, hero_subtitle, show_app_name, accent, logo IS NOT NULL AS has_logo, hero_image IS NOT NULL AS has_hero, favicon IS NOT NULL AS has_favicon, updated_at
           FROM org_branding WHERE org_id = $1",
    )
    .bind(org)
    .fetch_optional(&state.db)
    .await?;
    let Some(r) = row else {
        return Ok(
            json!({ "org_id": org, "app_name": "", "hero_title": "", "hero_subtitle": "", "show_app_name": true, "accent": "", "logo_url": null, "hero_image_url": null, "favicon_url": null }),
        );
    };
    let v = r.updated_at.timestamp_millis();
    let url = |slot: &str| format!("/api/branding/{org}/{slot}?v={v}");
    Ok(json!({
        "org_id": org,
        "app_name": r.app_name,
        "hero_title": r.hero_title,
        "hero_subtitle": r.hero_subtitle,
        "show_app_name": r.show_app_name,
        "accent": r.accent,
        "logo_url": r.has_logo.then(|| url("logo")),
        "hero_image_url": r.has_hero.then(|| url("hero")),
        "favicon_url": r.has_favicon.then(|| url("favicon")),
    }))
}

/// The branding, with what identifies this deployment: the web app shows both on every page.
fn respond(state: &AppState, mut body: Value) -> Response {
    body["environment"] = json!(state.config.env_label);
    body["api_version"] = json!(state.config.app_version);

    let mut res = Json(body).into_response();
    res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    res
}

/// `GET /api/branding`
pub async fn get(State(state): State<AppState>, MaybeAuth(p): MaybeAuth) -> Result<Response> {
    let org = org_for(&state, p.as_ref()).await?;
    Ok(respond(&state, branding_json(&state, org).await?))
}

/// `GET /api/branding/{org}/{slot}` — the image bytes. URLs carry `?v=` so
/// they can be cached for a long time.
pub async fn image(State(state): State<AppState>, Path((org, slot)): Path<(Uuid, String)>) -> Result<Response> {
    let (col, ty) = Slot::parse(&slot)?.columns();
    let sql = format!("SELECT {col}, {ty} FROM org_branding WHERE org_id = $1 AND {col} IS NOT NULL");
    let row: Option<(Vec<u8>, String)> = sqlx::query_as(sqlx::AssertSqlSafe(sql)).bind(org).fetch_optional(&state.db).await?;
    let (bytes, content_type) = row.ok_or(AppError::NotFound)?;
    let mut res = bytes.into_response();
    let h = res.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_str(&content_type).map_err(|e| AppError::Internal(e.to_string()))?);
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("public, max-age=86400"));
    Ok(res)
}

#[derive(Deserialize)]
pub struct TextIn {
    #[serde(default)]
    app_name: String,
    #[serde(default)]
    hero_title: String,
    #[serde(default)]
    hero_subtitle: String,
    #[serde(default = "yes")]
    show_app_name: bool,
    /// Left out by a client that does not know it: then it stays as it is.
    accent: Option<String>,
}

fn yes() -> bool {
    true
}

/// `PUT /api/organization/branding` — the text fields and the accent color. Empty means "use the default".
pub async fn put_text(State(state): State<AppState>, Auth(p): Auth, meta: ReqMeta, Json(b): Json<TextIn>) -> Result<Response> {
    auth::require(&p, Privilege::OrgAdmin)?;
    let (name, title, subtitle) = clean_text(&b.app_name, &b.hero_title, &b.hero_subtitle)?;
    check_accent(b.accent.as_deref().unwrap_or_default())?;
    sqlx::query(
        "INSERT INTO org_branding (org_id, app_name, hero_title, hero_subtitle, show_app_name, accent) VALUES ($1, $2, $3, $4, $5, COALESCE($6, ''))
         ON CONFLICT (org_id) DO UPDATE SET app_name = EXCLUDED.app_name, hero_title = EXCLUDED.hero_title,
             hero_subtitle = EXCLUDED.hero_subtitle, show_app_name = EXCLUDED.show_app_name,
             accent = COALESCE($6, org_branding.accent)",
    )
    .bind(p.org_id)
    .bind(&name)
    .bind(&title)
    .bind(&subtitle)
    .bind(b.show_app_name)
    .bind(&b.accent)
    .execute(&state.db)
    .await?;
    audit::record(
        &state,
        Some(&p),
        Some(&meta),
        Event::new("org.branding.updated").target("org", p.org_id, None).details(json!({ "fields": "text" })),
    )
    .await;
    Ok(respond(&state, branding_json(&state, Some(p.org_id)).await?))
}

/// `PUT /api/organization/branding/{slot}` — raw image bytes as the body.
pub async fn put_image(
    State(state): State<AppState>,
    Auth(p): Auth,
    meta: ReqMeta,
    Path(slot): Path<String>,
    body: Bytes,
) -> Result<Response> {
    auth::require(&p, Privilege::OrgAdmin)?;
    let slot = Slot::parse(&slot)?;
    if body.is_empty() {
        return Err(AppError::bad("image is empty"));
    }
    if body.len() > slot.max() {
        return Err(AppError::PayloadTooLarge(format!("image is larger than {} KB", slot.max() / 1024)));
    }
    let content_type = sniff_image(&body).filter(|ct| slot.accepts(ct)).ok_or_else(|| AppError::bad(slot.formats_message()))?;
    let (col, ty) = slot.columns();
    let sql = format!(
        "INSERT INTO org_branding (org_id, {col}, {ty}) VALUES ($1, $2, $3)
         ON CONFLICT (org_id) DO UPDATE SET {col} = EXCLUDED.{col}, {ty} = EXCLUDED.{ty}"
    );
    sqlx::query(sqlx::AssertSqlSafe(sql)).bind(p.org_id).bind(body.as_ref()).bind(content_type).execute(&state.db).await?;
    audit::record(
        &state,
        Some(&p),
        Some(&meta),
        Event::new("org.branding.updated").target("org", p.org_id, None).details(json!({ "fields": col })),
    )
    .await;
    Ok(respond(&state, branding_json(&state, Some(p.org_id)).await?))
}

/// `DELETE /api/organization/branding/{slot}` — back to the default image.
pub async fn delete_image(State(state): State<AppState>, Auth(p): Auth, meta: ReqMeta, Path(slot): Path<String>) -> Result<Response> {
    auth::require(&p, Privilege::OrgAdmin)?;
    let (col, ty) = Slot::parse(&slot)?.columns();
    let sql = format!("UPDATE org_branding SET {col} = NULL, {ty} = NULL WHERE org_id = $1");
    sqlx::query(sqlx::AssertSqlSafe(sql)).bind(p.org_id).execute(&state.db).await?;
    audit::record(
        &state,
        Some(&p),
        Some(&meta),
        Event::new("org.branding.updated").target("org", p.org_id, None).details(json!({ "fields": col, "removed": true })),
    )
    .await;
    Ok(respond(&state, branding_json(&state, Some(p.org_id)).await?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sniffs_raster_formats() {
        assert_eq!(sniff_image(b"\x89PNG\r\n\x1a\n...."), Some("image/png"));
        assert_eq!(sniff_image(&[0xFF, 0xD8, 0xFF, 0xE0, 0, 0]), Some("image/jpeg"));
        assert_eq!(sniff_image(b"RIFF\x10\0\0\0WEBPVP8 "), Some("image/webp"));
    }

    #[test]
    fn sniffs_ico() {
        assert_eq!(sniff_image(&[0, 0, 1, 0, 1, 0, 16, 16]), Some("image/x-icon"));
        assert!(!Slot::Logo.accepts("image/x-icon"));
        assert!(Slot::Favicon.accepts("image/x-icon"));
        assert!(!Slot::Favicon.accepts("image/jpeg"));
        assert!(Slot::Hero.accepts("image/jpeg"));
    }

    #[test]
    fn sniffs_svg_with_prolog() {
        assert_eq!(sniff_image(b"<svg xmlns='http://www.w3.org/2000/svg'/>"), Some("image/svg+xml"));
        assert_eq!(sniff_image("\u{feff}  <?xml version=\"1.0\"?>\n<!-- logo -->\n<svg/>".as_bytes()), Some("image/svg+xml"));
    }

    #[test]
    fn rejects_other_content() {
        assert_eq!(sniff_image(b"GIF89a"), None);
        assert_eq!(sniff_image(b"<html><body>hi</body></html>"), None);
        assert_eq!(sniff_image(b"<?xml version='1.0'?><note/>"), None);
        assert_eq!(sniff_image(&[0, 1, 2, 3]), None);
        assert_eq!(sniff_image(b""), None);
    }

    #[test]
    fn svg_with_multibyte_char_at_cut_is_still_read() {
        let mut s = String::from("<svg>");
        while s.len() < 2047 {
            s.push('a');
        }
        s.push('é'); // straddles the 2048-byte cut
        assert_eq!(sniff_image(s.as_bytes()), Some("image/svg+xml"));
    }

    #[test]
    fn text_is_trimmed_and_limited() {
        let (n, t, s) = clean_text("  Peta Kawasan ", "", "Baris satu\nbaris dua").unwrap();
        assert_eq!((n.as_str(), t.as_str(), s.as_str()), ("Peta Kawasan", "", "Baris satu\nbaris dua"));
        assert!(clean_text(&"x".repeat(41), "", "").is_err());
        assert!(clean_text("", &"x".repeat(121), "").is_err());
        assert!(clean_text("", "", &"x".repeat(301)).is_err());
        assert!(clean_text("a\u{7}b", "", "").is_err());
        assert!(clean_text(&"é".repeat(40), "", "").is_ok(), "limit counts characters, not bytes");
    }

    #[test]
    fn accent_is_one_of_the_choices() {
        assert!(check_accent("").is_ok());
        assert!(check_accent("blue").is_ok());
        assert!(check_accent("#ff0000").is_err());
        assert!(check_accent("Blue").is_err());
    }

    #[test]
    fn unknown_slot_is_not_found() {
        assert!(matches!(Slot::parse("banner"), Err(AppError::NotFound)));
        assert_eq!(Slot::parse("favicon").unwrap(), Slot::Favicon);
        assert_eq!(Slot::parse("hero").unwrap(), Slot::Hero);
    }
}
