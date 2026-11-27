//! Row- and field-level policy rules for dataset assets.
//!
//! Semantics (deny by default once rules exist):
//! * `manage` permission (owner, org content admin, manage share) bypasses rules.
//! * No rules on the asset → the asset-level permission applies to all rows/fields.
//! * Otherwise only rules whose [`PrincipalMatch`] matches the caller apply:
//!   row filters are OR-ed, visible fields are unioned, edits are allowed only
//!   by `editable` rules (and still require `edit` permission + `data:edit`).
//! * Rules never *raise* the asset-level permission; they only narrow it.

use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use uuid::Uuid;

use crate::{Filter, Permission, Principal, Privilege, Role};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PrincipalMatch {
    /// Everyone with asset access, including anonymous viewers of public assets.
    Any,
    /// Any signed-in user.
    Authenticated,
    User {
        id: Uuid,
    },
    Team {
        id: Uuid,
    },
    /// Users whose org role is at least `role`.
    Role {
        role: Role,
    },
}

impl PrincipalMatch {
    pub fn matches(&self, p: Option<&Principal>) -> bool {
        match (self, p) {
            (PrincipalMatch::Any, _) => true,
            (_, None) => false,
            (PrincipalMatch::Authenticated, Some(_)) => true,
            (PrincipalMatch::User { id }, Some(p)) => p.user_id == *id,
            (PrincipalMatch::Team { id }, Some(p)) => p.teams.contains(id),
            (PrincipalMatch::Role { role }, Some(p)) => p.role >= *role,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PolicyRule {
    pub principal: PrincipalMatch,
    /// `None` → all rows.
    #[serde(default)]
    pub row_filter: Option<Filter>,
    /// `None` → all fields. Geometry and feature id are always visible.
    #[serde(default)]
    pub fields: Option<Vec<String>>,
    #[serde(default)]
    pub editable: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub enum RowScope {
    All,
    None,
    Filter(Filter),
}

#[derive(Debug, Clone, PartialEq)]
pub enum FieldScope {
    All,
    Only(BTreeSet<String>),
}

impl FieldScope {
    pub fn allows(&self, field: &str) -> bool {
        match self {
            FieldScope::All => true,
            FieldScope::Only(s) => s.contains(field),
        }
    }

    pub fn as_list(&self) -> Option<Vec<String>> {
        match self {
            FieldScope::All => None,
            FieldScope::Only(s) => Some(s.iter().cloned().collect()),
        }
    }
}

/// Effective data access for one caller on one dataset asset.
#[derive(Debug, Clone, PartialEq)]
pub struct DataAccess {
    pub permission: Permission,
    pub read_rows: RowScope,
    pub fields: FieldScope,
    /// Rows the caller may create/update/delete. `RowScope::None` → read only.
    pub write_rows: RowScope,
    /// True when field restrictions also apply to writes (cannot write hidden fields).
    pub restricted: bool,
}

impl DataAccess {
    pub fn can_read(&self) -> bool {
        self.read_rows != RowScope::None
    }
    pub fn can_write(&self) -> bool {
        self.write_rows != RowScope::None
    }
}

fn union_rows(filters: Vec<Option<&Filter>>) -> RowScope {
    if filters.is_empty() {
        return RowScope::None;
    }
    if filters.iter().any(|f| f.is_none()) {
        return RowScope::All;
    }
    let mut fs: Vec<Filter> = filters.into_iter().flatten().cloned().collect();
    if fs.len() == 1 {
        RowScope::Filter(fs.remove(0))
    } else {
        RowScope::Filter(Filter::Or { args: fs })
    }
}

pub fn data_access(principal: Option<&Principal>, permission: Permission, rules: &[PolicyRule]) -> DataAccess {
    let may_edit_data = principal.is_some_and(|p| p.has(Privilege::DataEdit) || p.has(Privilege::FieldCollect));
    let denied = DataAccess {
        permission,
        read_rows: RowScope::None,
        fields: FieldScope::Only(BTreeSet::new()),
        write_rows: RowScope::None,
        restricted: true,
    };
    if permission == Permission::None {
        return denied;
    }
    let write_allowed = permission >= Permission::Edit && may_edit_data;
    if permission == Permission::Manage || rules.is_empty() {
        return DataAccess {
            permission,
            read_rows: RowScope::All,
            fields: FieldScope::All,
            write_rows: if write_allowed || permission == Permission::Manage && principal.is_some_and(|p| !p.is_read_only()) {
                RowScope::All
            } else {
                RowScope::None
            },
            restricted: false,
        };
    }

    let matched: Vec<&PolicyRule> = rules.iter().filter(|r| r.principal.matches(principal)).collect();
    if matched.is_empty() {
        return denied;
    }
    let read_rows = union_rows(matched.iter().map(|r| r.row_filter.as_ref()).collect());
    let fields = if matched.iter().any(|r| r.fields.is_none()) {
        FieldScope::All
    } else {
        FieldScope::Only(matched.iter().flat_map(|r| r.fields.iter().flatten().cloned()).collect())
    };
    let write_rows = if write_allowed {
        union_rows(matched.iter().filter(|r| r.editable).map(|r| r.row_filter.as_ref()).collect())
    } else {
        RowScope::None
    };
    DataAccess { permission, read_rows, fields, write_rows, restricted: true }
}

/// Schema maintenance: keep rules consistent when dataset fields are renamed or dropped.
impl PolicyRule {
    /// Rename `from` → `to` in the row filter and the visible-field list.
    pub fn rename_field(&mut self, from: &str, to: &str) -> bool {
        let mut changed = self.row_filter.as_mut().is_some_and(|f| f.rename_field(from, to));
        if let Some(fields) = self.fields.as_mut() {
            for f in fields.iter_mut().filter(|f| f.as_str() == from) {
                *f = to.to_string();
                changed = true;
            }
        }
        changed
    }

    /// Does the row filter depend on `field`? (Dropping it would widen access.)
    pub fn filters_on(&self, field: &str) -> bool {
        self.row_filter.as_ref().is_some_and(|f| f.references(field))
    }

    /// Remove `field` from the visible-field list; returns whether anything changed.
    pub fn drop_field(&mut self, field: &str) -> bool {
        match self.fields.as_mut() {
            Some(fields) => {
                let n = fields.len();
                fields.retain(|f| f != field);
                fields.len() != n
            }
            None => false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Credential, Operand};
    use serde_json::json;

    fn p(role: Role) -> Principal {
        Principal {
            user_id: Uuid::from_u128(1),
            username: "u".into(),
            org_id: Uuid::from_u128(100),
            role,
            teams: vec![Uuid::from_u128(7)],
            privileges: role.default_privileges(),
            credential: Credential::Session,
        }
    }

    fn eq(f: &str, v: &str) -> Filter {
        Filter::Eq { field: f.into(), value: Operand::Scalar(json!(v)) }
    }

    #[test]
    fn no_rules_means_permission_applies() {
        let a = data_access(Some(&p(Role::Member)), Permission::View, &[]);
        assert_eq!(a.read_rows, RowScope::All);
        assert!(!a.can_write());
        let a = data_access(Some(&p(Role::Member)), Permission::Edit, &[]);
        assert!(a.can_write());
        let a = data_access(Some(&p(Role::Viewer)), Permission::Edit, &[]);
        assert!(!a.can_write(), "viewer role lacks data:edit");
    }

    #[test]
    fn rules_deny_by_default() {
        let rules = vec![PolicyRule {
            principal: PrincipalMatch::Team { id: Uuid::from_u128(99) },
            row_filter: None,
            fields: None,
            editable: false,
        }];
        let a = data_access(Some(&p(Role::Member)), Permission::View, &rules);
        assert!(!a.can_read());
    }

    #[test]
    fn manage_bypasses_rules() {
        let rules =
            vec![PolicyRule { principal: PrincipalMatch::Any, row_filter: Some(eq("a", "b")), fields: Some(vec![]), editable: false }];
        let a = data_access(Some(&p(Role::Member)), Permission::Manage, &rules);
        assert_eq!(a.read_rows, RowScope::All);
        assert!(a.can_write());
    }

    #[test]
    fn rules_union() {
        let rules = vec![
            PolicyRule {
                principal: PrincipalMatch::Authenticated,
                row_filter: Some(eq("d", "x")),
                fields: Some(vec!["name".into()]),
                editable: false,
            },
            PolicyRule {
                principal: PrincipalMatch::Team { id: Uuid::from_u128(7) },
                row_filter: Some(eq("d", "y")),
                fields: Some(vec!["pop".into()]),
                editable: true,
            },
            PolicyRule { principal: PrincipalMatch::Role { role: Role::Admin }, row_filter: None, fields: None, editable: true },
        ];
        let a = data_access(Some(&p(Role::Member)), Permission::Edit, &rules);
        assert!(matches!(a.read_rows, RowScope::Filter(Filter::Or { ref args }) if args.len() == 2));
        assert_eq!(a.fields, FieldScope::Only(["name".to_string(), "pop".to_string()].into()));
        assert_eq!(a.write_rows, RowScope::Filter(eq("d", "y")));
        // Same rules but only view permission → no writes even with editable rule.
        let a = data_access(Some(&p(Role::Member)), Permission::View, &rules);
        assert!(!a.can_write());
    }

    #[test]
    fn anonymous_only_matches_any() {
        let rules = vec![
            PolicyRule { principal: PrincipalMatch::Authenticated, row_filter: None, fields: None, editable: false },
            PolicyRule {
                principal: PrincipalMatch::Any,
                row_filter: Some(eq("public", "yes")),
                fields: Some(vec!["name".into()]),
                editable: true,
            },
        ];
        let a = data_access(None, Permission::View, &rules);
        assert_eq!(a.read_rows, RowScope::Filter(eq("public", "yes")));
        assert!(!a.can_write());
    }

    #[test]
    fn rule_json_shape() {
        let r: PolicyRule = serde_json::from_value(json!({
            "principal": {"kind": "team", "id": Uuid::from_u128(7)},
            "row_filter": {"op": "eq", "field": "kecamatan", "value": "Cikarang"},
            "fields": ["nama", "status"],
            "editable": true
        }))
        .unwrap();
        assert!(r.editable);
    }
}
