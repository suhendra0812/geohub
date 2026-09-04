// Response models (serializable DTOs for the frontend)
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
pub struct AssetCreate {
    pub title: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default = "default_asset_type")]
    pub asset_type: String,
    #[serde(default = "default_access")]
    pub access: String,
    #[serde(default)]
    pub config: serde_json::Value,
}

fn default_asset_type() -> String {
    "dataset".to_string()
}

fn default_access() -> String {
    "private".to_string()
}

#[derive(Deserialize)]
pub struct AssetUpdate {
    pub title: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub config: serde_json::Value,
}

#[derive(Serialize)]
pub struct Me {
    pub id: String,
    pub name: String,
    pub username: String,
    pub email: String,
    pub access_level: String,
    pub organization: String,
    pub joined_at: String,
    pub last_login: String,
}

#[derive(Serialize)]
pub struct Asset {
    pub id: String,
    pub title: String,
    pub description: String,
    #[serde(rename = "type")]
    pub asset_type: String,
    pub owner: String,
    pub created: String,
    pub modified: String,
    pub access: String,
    pub tags: Vec<String>,
    pub view_count: i64,
    pub favorited: bool,
    pub shared: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub config: Option<serde_json::Value>,
}

#[derive(Serialize)]
pub struct Team {
    pub id: String,
    pub name: String,
    pub description: String,
    pub member_count: i64,
    pub asset_count: i64,
    pub access: String,
    pub owner: String,
    pub created: String,
    pub tags: Vec<String>,
    pub joined: bool,
}

#[derive(Serialize)]
pub struct Org {
    pub id: String,
    pub name: String,
    pub description: String,
    pub location: String,
    pub website: String,
    pub founded: String,
    pub logo_emoji: String,
    pub storage_limit: i64,
    pub storage_used: i64,
}

#[derive(Serialize)]
pub struct OrgMember {
    pub id: String,
    pub name: String,
    pub username: String,
    pub email: String,
    pub access_level: String,
    pub status: String,
    pub last_login: String,
    pub joined_at: String,
}

#[derive(Serialize)]
pub struct ActivityItem {
    pub id: String,
    pub user: String,
    pub action: String,
    pub target: String,
    pub target_type: String,
    pub timestamp: String,
}

#[derive(Serialize)]
pub struct Dashboard {
    pub id: String,
    pub title: String,
    pub description: String,
    pub owner: String,
    pub updated: String,
    pub widgets: i32,
}

#[derive(Serialize)]
pub struct Notification {
    pub id: String,
    pub message: String,
    pub read: bool,
}
