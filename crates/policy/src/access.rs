use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use uuid::Uuid;

use crate::{Privilege, Role, UnknownValue};

/// Baseline visibility of an asset.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Visibility {
    Private,
    Org,
    Public,
}

impl Visibility {
    pub fn as_str(self) -> &'static str {
        match self {
            Visibility::Private => "private",
            Visibility::Org => "org",
            Visibility::Public => "public",
        }
    }
}

impl std::str::FromStr for Visibility {
    type Err = UnknownValue;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s {
            "private" => Ok(Visibility::Private),
            "org" => Ok(Visibility::Org),
            "public" => Ok(Visibility::Public),
            o => Err(UnknownValue(o.into())),
        }
    }
}

/// Asset permission level. Ordered: `None < View < Edit < Manage`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Permission {
    None,
    View,
    Edit,
    Manage,
}

impl Permission {
    pub fn as_str(self) -> &'static str {
        match self {
            Permission::None => "none",
            Permission::View => "view",
            Permission::Edit => "edit",
            Permission::Manage => "manage",
        }
    }
}

impl std::str::FromStr for Permission {
    type Err = UnknownValue;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s {
            "view" => Ok(Permission::View),
            "edit" => Ok(Permission::Edit),
            "manage" => Ok(Permission::Manage),
            o => Err(UnknownValue(o.into())),
        }
    }
}

/// How the caller authenticated. API keys may be restricted to read-only.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Credential {
    Session,
    ApiKey { id: Uuid, read_only: bool },
}

/// An authenticated caller, fully resolved for the current request.
#[derive(Debug, Clone)]
pub struct Principal {
    pub user_id: Uuid,
    pub username: String,
    pub org_id: Uuid,
    pub role: Role,
    pub teams: Vec<Uuid>,
    pub privileges: BTreeSet<Privilege>,
    pub credential: Credential,
}

impl Principal {
    pub fn has(&self, p: Privilege) -> bool {
        if self.is_read_only() && is_write_privilege(p) {
            return false;
        }
        self.privileges.contains(&p)
    }

    pub fn is_read_only(&self) -> bool {
        matches!(self.credential, Credential::ApiKey { read_only: true, .. })
    }

    pub fn is_api_key(&self) -> bool {
        matches!(self.credential, Credential::ApiKey { .. })
    }

    /// Org admin with content administration rights over `org_id`.
    pub fn is_content_admin_of(&self, org_id: Uuid) -> bool {
        self.org_id == org_id && self.privileges.contains(&Privilege::ContentAdmin)
    }
}

fn is_write_privilege(p: Privilege) -> bool {
    !matches!(p, Privilege::AuditRead)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", content = "id", rename_all = "lowercase")]
pub enum SharePrincipal {
    User(Uuid),
    Team(Uuid),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Share {
    pub principal: SharePrincipal,
    pub permission: Permission,
    /// Already evaluated against "now" by the caller (`expires_at <= now`).
    pub expired: bool,
}

/// Minimal facts about an asset needed to decide access.
#[derive(Debug, Clone)]
pub struct AssetFacts {
    pub owner_id: Option<Uuid>,
    pub org_id: Uuid,
    pub visibility: Visibility,
    pub shares: Vec<Share>,
}

/// Resolve the permission of `principal` (or an anonymous caller) on an asset.
pub fn asset_permission(principal: Option<&Principal>, asset: &AssetFacts) -> Permission {
    let Some(p) = principal else {
        return if asset.visibility == Visibility::Public { Permission::View } else { Permission::None };
    };

    let mut perm = match asset.visibility {
        Visibility::Public => Permission::View,
        Visibility::Org if p.org_id == asset.org_id => Permission::View,
        _ => Permission::None,
    };

    if asset.owner_id == Some(p.user_id) || p.is_content_admin_of(asset.org_id) {
        perm = Permission::Manage;
    } else {
        for s in asset.shares.iter().filter(|s| !s.expired) {
            let matches = match s.principal {
                SharePrincipal::User(u) => u == p.user_id,
                SharePrincipal::Team(t) => p.teams.contains(&t),
            };
            if matches && s.permission > perm {
                perm = s.permission;
            }
        }
    }

    if p.is_read_only() && perm > Permission::View {
        perm = Permission::View;
    }
    perm
}

/// Can `principal` set this visibility on content it manages?
pub fn may_set_visibility(principal: &Principal, v: Visibility) -> bool {
    match v {
        Visibility::Private => true,
        Visibility::Org => principal.has(Privilege::ShareOrg),
        Visibility::Public => principal.has(Privilege::SharePublic),
    }
}

/// Can `principal` grant a share to the given target?
pub fn may_share_to(principal: &Principal, target: SharePrincipal) -> bool {
    match target {
        SharePrincipal::Team(t) => {
            principal.has(Privilege::ShareTeam) && (principal.teams.contains(&t) || principal.has(Privilege::OrgAdmin))
        }
        SharePrincipal::User(_) => principal.has(Privilege::ShareTeam),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn principal(role: Role) -> Principal {
        Principal {
            user_id: Uuid::from_u128(1),
            username: "u".into(),
            org_id: Uuid::from_u128(100),
            role,
            teams: vec![Uuid::from_u128(50)],
            privileges: role.default_privileges(),
            credential: Credential::Session,
        }
    }

    fn asset(v: Visibility) -> AssetFacts {
        AssetFacts { owner_id: Some(Uuid::from_u128(2)), org_id: Uuid::from_u128(100), visibility: v, shares: vec![] }
    }

    #[test]
    fn anonymous_only_sees_public() {
        assert_eq!(asset_permission(None, &asset(Visibility::Public)), Permission::View);
        assert_eq!(asset_permission(None, &asset(Visibility::Org)), Permission::None);
        assert_eq!(asset_permission(None, &asset(Visibility::Private)), Permission::None);
    }

    #[test]
    fn org_visibility_is_scoped_to_org() {
        let mut p = principal(Role::Viewer);
        assert_eq!(asset_permission(Some(&p), &asset(Visibility::Org)), Permission::View);
        p.org_id = Uuid::from_u128(999);
        assert_eq!(asset_permission(Some(&p), &asset(Visibility::Org)), Permission::None);
    }

    #[test]
    fn owner_and_admin_manage() {
        let mut p = principal(Role::Member);
        p.user_id = Uuid::from_u128(2);
        assert_eq!(asset_permission(Some(&p), &asset(Visibility::Private)), Permission::Manage);
        let a = principal(Role::Admin);
        assert_eq!(asset_permission(Some(&a), &asset(Visibility::Private)), Permission::Manage);
    }

    #[test]
    fn shares_and_expiry() {
        let p = principal(Role::Member);
        let mut a = asset(Visibility::Private);
        a.shares.push(Share { principal: SharePrincipal::Team(Uuid::from_u128(50)), permission: Permission::Edit, expired: false });
        assert_eq!(asset_permission(Some(&p), &a), Permission::Edit);
        a.shares[0].expired = true;
        assert_eq!(asset_permission(Some(&p), &a), Permission::None);
        a.shares.push(Share { principal: SharePrincipal::User(Uuid::from_u128(3)), permission: Permission::Manage, expired: false });
        assert_eq!(asset_permission(Some(&p), &a), Permission::None);
    }

    #[test]
    fn read_only_key_is_capped() {
        let mut p = principal(Role::Admin);
        p.credential = Credential::ApiKey { id: Uuid::nil(), read_only: true };
        assert_eq!(asset_permission(Some(&p), &asset(Visibility::Private)), Permission::View);
        assert!(!p.has(Privilege::ContentCreate));
        assert!(p.has(Privilege::AuditRead));
    }

    #[test]
    fn visibility_requires_privilege() {
        let m = principal(Role::Member);
        assert!(may_set_visibility(&m, Visibility::Org));
        assert!(!may_set_visibility(&m, Visibility::Public));
        assert!(may_set_visibility(&principal(Role::Publisher), Visibility::Public));
        assert!(!may_share_to(&m, SharePrincipal::Team(Uuid::from_u128(77))));
        assert!(may_share_to(&m, SharePrincipal::Team(Uuid::from_u128(50))));
    }
}
