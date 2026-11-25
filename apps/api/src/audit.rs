use geohub_policy::{Credential, Principal};
use serde_json::Value;
use uuid::Uuid;

use crate::auth::ReqMeta;
use crate::state::AppState;

/// One audit event. Written to the append-only `audit_log` table; failures are
/// logged but never fail the user request.
pub struct Event<'a> {
    pub action: &'a str,
    pub target_type: Option<&'a str>,
    pub target_id: Option<Uuid>,
    pub target_name: Option<&'a str>,
    pub details: Value,
}

impl<'a> Event<'a> {
    pub fn new(action: &'a str) -> Self {
        Self { action, target_type: None, target_id: None, target_name: None, details: Value::Object(Default::default()) }
    }
    pub fn target(mut self, kind: &'a str, id: Uuid, name: Option<&'a str>) -> Self {
        self.target_type = Some(kind);
        self.target_id = Some(id);
        self.target_name = name;
        self
    }
    pub fn details(mut self, v: Value) -> Self {
        self.details = v;
        self
    }
}

pub async fn record(state: &AppState, actor: Option<&Principal>, meta: Option<&ReqMeta>, ev: Event<'_>) {
    let credential = match actor.map(|a| &a.credential) {
        Some(Credential::ApiKey { .. }) => "api_key",
        Some(Credential::Session) => "session",
        None => "anonymous",
    };
    let res = sqlx::query(
        "INSERT INTO audit_log (org_id, actor_id, actor_name, credential, action, target_type, target_id, target_name, ip, details)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
    )
    .bind(actor.map(|a| a.org_id))
    .bind(actor.map(|a| a.user_id))
    .bind(actor.map(|a| a.username.as_str()).unwrap_or(""))
    .bind(credential)
    .bind(ev.action)
    .bind(ev.target_type)
    .bind(ev.target_id)
    .bind(ev.target_name)
    .bind(meta.map(|m| m.ip.as_str()))
    .bind(&ev.details)
    .execute(&state.db)
    .await;
    if let Err(e) = res {
        tracing::error!(error = %e, action = ev.action, "failed to write audit log");
    }
}
