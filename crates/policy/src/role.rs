use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::fmt;
use std::str::FromStr;

/// Organisation-wide role of a user. Nomenclature follows GeoHub (not ArcGIS):
/// `viewer` (read only), `member` (creates content), `publisher` (may also make
/// content public and host data for others) and `admin`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Viewer,
    Member,
    Publisher,
    Admin,
}

impl Role {
    pub const ALL: [Role; 4] = [Role::Viewer, Role::Member, Role::Publisher, Role::Admin];

    pub fn as_str(self) -> &'static str {
        match self {
            Role::Viewer => "viewer",
            Role::Member => "member",
            Role::Publisher => "publisher",
            Role::Admin => "admin",
        }
    }

    /// Default privileges granted by the role.
    pub fn default_privileges(self) -> BTreeSet<Privilege> {
        use Privilege::*;
        let mut p: BTreeSet<Privilege> = [ApiKeysManage].into_iter().collect();
        if self >= Role::Member {
            p.extend([ContentCreate, ShareTeam, ShareOrg, DataEdit, TeamCreate, FieldCollect]);
        }
        if self >= Role::Publisher {
            p.extend([SharePublic, ContentPublish]);
        }
        if self >= Role::Admin {
            p.extend([UsersAdmin, OrgAdmin, AuditRead, ContentAdmin]);
        }
        p
    }
}

impl fmt::Display for Role {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

impl FromStr for Role {
    type Err = UnknownValue;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s {
            "viewer" => Ok(Role::Viewer),
            "member" => Ok(Role::Member),
            "publisher" => Ok(Role::Publisher),
            "admin" => Ok(Role::Admin),
            other => Err(UnknownValue(other.to_string())),
        }
    }
}

#[derive(Debug, thiserror::Error)]
#[error("unknown value: {0}")]
pub struct UnknownValue(pub String);

/// Fine-grained capability. Roles grant defaults; admins can grant or revoke
/// individual privileges per user.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub enum Privilege {
    #[serde(rename = "content:create")]
    ContentCreate,
    /// Publish hosted datasets / tile packages consumed by others.
    #[serde(rename = "content:publish")]
    ContentPublish,
    /// See and manage every asset of the organisation.
    #[serde(rename = "content:admin")]
    ContentAdmin,
    #[serde(rename = "share:team")]
    ShareTeam,
    #[serde(rename = "share:org")]
    ShareOrg,
    #[serde(rename = "share:public")]
    SharePublic,
    #[serde(rename = "data:edit")]
    DataEdit,
    #[serde(rename = "field:collect")]
    FieldCollect,
    #[serde(rename = "team:create")]
    TeamCreate,
    #[serde(rename = "apikeys:manage")]
    ApiKeysManage,
    #[serde(rename = "users:admin")]
    UsersAdmin,
    #[serde(rename = "org:admin")]
    OrgAdmin,
    #[serde(rename = "audit:read")]
    AuditRead,
}

impl Privilege {
    pub const ALL: [Privilege; 13] = [
        Privilege::ContentCreate,
        Privilege::ContentPublish,
        Privilege::ContentAdmin,
        Privilege::ShareTeam,
        Privilege::ShareOrg,
        Privilege::SharePublic,
        Privilege::DataEdit,
        Privilege::FieldCollect,
        Privilege::TeamCreate,
        Privilege::ApiKeysManage,
        Privilege::UsersAdmin,
        Privilege::OrgAdmin,
        Privilege::AuditRead,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            Privilege::ContentCreate => "content:create",
            Privilege::ContentPublish => "content:publish",
            Privilege::ContentAdmin => "content:admin",
            Privilege::ShareTeam => "share:team",
            Privilege::ShareOrg => "share:org",
            Privilege::SharePublic => "share:public",
            Privilege::DataEdit => "data:edit",
            Privilege::FieldCollect => "field:collect",
            Privilege::TeamCreate => "team:create",
            Privilege::ApiKeysManage => "apikeys:manage",
            Privilege::UsersAdmin => "users:admin",
            Privilege::OrgAdmin => "org:admin",
            Privilege::AuditRead => "audit:read",
        }
    }
}

impl FromStr for Privilege {
    type Err = UnknownValue;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        Privilege::ALL
            .into_iter()
            .find(|p| p.as_str() == s)
            .ok_or_else(|| UnknownValue(s.to_string()))
    }
}

/// Resolve effective privileges: role defaults ∪ granted − revoked.
/// Unknown strings are ignored (forward compatible with stored data).
pub fn effective_privileges<S: AsRef<str>>(role: Role, granted: &[S], revoked: &[S]) -> BTreeSet<Privilege> {
    let mut set = role.default_privileges();
    set.extend(granted.iter().filter_map(|s| s.as_ref().parse::<Privilege>().ok()));
    for r in revoked.iter().filter_map(|s| s.as_ref().parse::<Privilege>().ok()) {
        set.remove(&r);
    }
    set
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roles_are_monotonic() {
        for w in Role::ALL.windows(2) {
            assert!(w[0].default_privileges().is_subset(&w[1].default_privileges()));
        }
    }

    #[test]
    fn overrides_apply() {
        let p = effective_privileges(Role::Member, &["share:public"], &["data:edit", "bogus"]);
        assert!(p.contains(&Privilege::SharePublic));
        assert!(!p.contains(&Privilege::DataEdit));
    }

    #[test]
    fn privilege_roundtrip() {
        for p in Privilege::ALL {
            assert_eq!(p.as_str().parse::<Privilege>().unwrap(), p);
            let json = serde_json::to_string(&p).unwrap();
            assert_eq!(json, format!("\"{}\"", p.as_str()));
        }
    }
}
