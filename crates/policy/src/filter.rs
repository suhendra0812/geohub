//! Row filter AST used by row-level policies (and safe user-supplied `where`
//! clauses). Compiles to parameterised SQL over a `jsonb` properties column and
//! a PostGIS geometry column. Field names and values are *always* bound as
//! parameters, never interpolated.

use serde::{Deserialize, Serialize};
use uuid::Uuid;

const MAX_DEPTH: usize = 8;
const MAX_NODES: usize = 64;
/// Longest attribute (field) name accepted anywhere in policies and schemas.
pub const MAX_FIELD_LEN: usize = 64;
const MAX_IN_VALUES: usize = 500;

/// A value in a filter: a JSON scalar or a reference to the current viewer.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Operand {
    Viewer {
        #[serde(rename = "$viewer")]
        viewer: ViewerRef,
    },
    Scalar(serde_json::Value),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ViewerRef {
    Id,
    Username,
    OrgId,
    /// Only valid inside `in`: expands to the viewer's team ids.
    Teams,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Filter {
    Eq { field: String, value: Operand },
    Ne { field: String, value: Operand },
    Gt { field: String, value: Operand },
    Gte { field: String, value: Operand },
    Lt { field: String, value: Operand },
    Lte { field: String, value: Operand },
    In { field: String, values: Vec<Operand> },
    Contains { field: String, value: String },
    IsNull { field: String },
    Bbox { bbox: [f64; 4] },
    And { args: Vec<Filter> },
    Or { args: Vec<Filter> },
    Not { arg: Box<Filter> },
}

#[derive(Debug, thiserror::Error, PartialEq)]
pub enum FilterError {
    #[error("filter too deep (max {MAX_DEPTH})")]
    TooDeep,
    #[error("filter too large (max {MAX_NODES} nodes)")]
    TooLarge,
    #[error("invalid field name: {0:?}")]
    BadField(String),
    #[error("invalid value for {0}: {1}")]
    BadValue(&'static str, String),
}

/// A positional SQL parameter produced by compilation.
#[derive(Debug, Clone, PartialEq)]
pub enum Bind {
    Text(Option<String>),
    TextArray(Vec<String>),
    Float(f64),
}

/// The viewer facts referenced by `$viewer` operands. Anonymous → all `None`.
#[derive(Debug, Clone, Default)]
pub struct ViewerCtx {
    pub id: Option<Uuid>,
    pub username: Option<String>,
    pub org_id: Option<Uuid>,
    pub teams: Vec<Uuid>,
}

/// SQL compilation context: column expressions and the parameter counter.
pub struct SqlCtx<'a> {
    pub props: &'a str,
    pub geom: &'a str,
    pub viewer: &'a ViewerCtx,
    next: usize,
    pub binds: Vec<Bind>,
}

impl<'a> SqlCtx<'a> {
    /// `first_param` is the `$n` index the first bind will receive.
    pub fn new(props: &'a str, geom: &'a str, viewer: &'a ViewerCtx, first_param: usize) -> Self {
        Self { props, geom, viewer, next: first_param, binds: Vec::new() }
    }

    fn bind(&mut self, b: Bind) -> String {
        let n = self.next;
        self.next += 1;
        self.binds.push(b);
        format!("${n}")
    }

    pub fn next_param(&self) -> usize {
        self.next
    }
}

impl Filter {
    pub fn validate(&self) -> Result<(), FilterError> {
        let mut nodes = 0;
        self.validate_inner(0, &mut nodes)
    }

    fn validate_inner(&self, depth: usize, nodes: &mut usize) -> Result<(), FilterError> {
        if depth > MAX_DEPTH {
            return Err(FilterError::TooDeep);
        }
        *nodes += 1;
        if *nodes > MAX_NODES {
            return Err(FilterError::TooLarge);
        }
        let check_field = |f: &str| {
            if f.is_empty() || f.len() > MAX_FIELD_LEN || f.chars().any(|c| c.is_control()) {
                Err(FilterError::BadField(f.to_string()))
            } else {
                Ok(())
            }
        };
        let check_scalar = |op: &'static str, v: &Operand| match v {
            Operand::Viewer { viewer: ViewerRef::Teams } => Err(FilterError::BadValue(op, "$viewer.teams only allowed in `in`".into())),
            Operand::Scalar(s) if s.is_object() || s.is_array() => Err(FilterError::BadValue(op, "must be a scalar".into())),
            _ => Ok(()),
        };
        match self {
            Filter::Eq { field, value } | Filter::Ne { field, value } => {
                check_field(field)?;
                check_scalar("eq/ne", value)
            }
            Filter::Gt { field, value } | Filter::Gte { field, value } | Filter::Lt { field, value } | Filter::Lte { field, value } => {
                check_field(field)?;
                match value {
                    Operand::Scalar(serde_json::Value::Number(_)) => Ok(()),
                    _ => Err(FilterError::BadValue("comparison", "must be a number".into())),
                }
            }
            Filter::In { field, values } => {
                check_field(field)?;
                if values.len() > MAX_IN_VALUES {
                    return Err(FilterError::BadValue("in", "too many values".into()));
                }
                for v in values {
                    if let Operand::Scalar(s) = v {
                        if s.is_object() || s.is_array() {
                            return Err(FilterError::BadValue("in", "must be scalars".into()));
                        }
                    }
                }
                Ok(())
            }
            Filter::Contains { field, value } => {
                check_field(field)?;
                if value.len() > 200 {
                    return Err(FilterError::BadValue("contains", "too long".into()));
                }
                Ok(())
            }
            Filter::IsNull { field } => check_field(field),
            Filter::Bbox { bbox } => {
                let [x0, y0, x1, y1] = *bbox;
                let ok = bbox.iter().all(|v| v.is_finite())
                    && x0 <= x1
                    && y0 <= y1
                    && (-180.0..=180.0).contains(&x0)
                    && (-180.0..=180.0).contains(&x1)
                    && (-90.0..=90.0).contains(&y0)
                    && (-90.0..=90.0).contains(&y1);
                if ok {
                    Ok(())
                } else {
                    Err(FilterError::BadValue("bbox", format!("{bbox:?}")))
                }
            }
            Filter::And { args } | Filter::Or { args } => args.iter().try_for_each(|a| a.validate_inner(depth + 1, nodes)),
            Filter::Not { arg } => arg.validate_inner(depth + 1, nodes),
        }
    }

    /// Compile to a boolean SQL expression. Call [`Filter::validate`] first.
    pub fn to_sql(&self, ctx: &mut SqlCtx<'_>) -> String {
        match self {
            Filter::Eq { field, value } => cmp_eq(ctx, field, value, "="),
            Filter::Ne { field, value } => {
                let eq = cmp_eq(ctx, field, value, "=");
                format!("(NOT COALESCE({eq}, FALSE))")
            }
            Filter::Gt { field, value } => cmp_num(ctx, field, value, ">"),
            Filter::Gte { field, value } => cmp_num(ctx, field, value, ">="),
            Filter::Lt { field, value } => cmp_num(ctx, field, value, "<"),
            Filter::Lte { field, value } => cmp_num(ctx, field, value, "<="),
            Filter::In { field, values } => {
                let mut list = Vec::new();
                for v in values {
                    match v {
                        Operand::Viewer { viewer: ViewerRef::Teams } => list.extend(ctx.viewer.teams.iter().map(|t| t.to_string())),
                        other => {
                            if let Some(s) = operand_text(ctx.viewer, other) {
                                list.push(s)
                            }
                        }
                    }
                }
                let f = ctx.bind(Bind::Text(Some(field.clone())));
                let arr = ctx.bind(Bind::TextArray(list));
                format!("(({p} ->> {f}) = ANY({arr}::text[]))", p = ctx.props)
            }
            Filter::Contains { field, value } => {
                let f = ctx.bind(Bind::Text(Some(field.clone())));
                let escaped = value.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_");
                let v = ctx.bind(Bind::Text(Some(format!("%{escaped}%"))));
                format!("(({p} ->> {f}) ILIKE {v})", p = ctx.props)
            }
            Filter::IsNull { field } => {
                let f = ctx.bind(Bind::Text(Some(field.clone())));
                format!("(COALESCE(jsonb_typeof({p} -> {f}), 'null') = 'null')", p = ctx.props)
            }
            Filter::Bbox { bbox } => {
                let b: Vec<String> = bbox.iter().map(|v| ctx.bind(Bind::Float(*v))).collect();
                format!(
                    "ST_Intersects({g}, ST_MakeEnvelope({}::float8, {}::float8, {}::float8, {}::float8, 4326))",
                    b[0],
                    b[1],
                    b[2],
                    b[3],
                    g = ctx.geom
                )
            }
            Filter::And { args } => join(ctx, args, " AND ", "TRUE"),
            Filter::Or { args } => join(ctx, args, " OR ", "FALSE"),
            Filter::Not { arg } => format!("(NOT COALESCE({}, FALSE))", arg.to_sql(ctx)),
        }
    }
}

fn join(ctx: &mut SqlCtx<'_>, args: &[Filter], sep: &str, empty: &str) -> String {
    if args.is_empty() {
        return empty.to_string();
    }
    let parts: Vec<String> = args.iter().map(|a| format!("COALESCE({}, FALSE)", a.to_sql(ctx))).collect();
    format!("({})", parts.join(sep))
}

fn operand_text(viewer: &ViewerCtx, v: &Operand) -> Option<String> {
    match v {
        Operand::Viewer { viewer: r } => match r {
            ViewerRef::Id => viewer.id.map(|u| u.to_string()),
            ViewerRef::Username => viewer.username.clone(),
            ViewerRef::OrgId => viewer.org_id.map(|u| u.to_string()),
            ViewerRef::Teams => None,
        },
        Operand::Scalar(serde_json::Value::String(s)) => Some(s.clone()),
        Operand::Scalar(serde_json::Value::Null) => None,
        Operand::Scalar(other) => Some(other.to_string()),
    }
}

fn cmp_eq(ctx: &mut SqlCtx<'_>, field: &str, value: &Operand, op: &str) -> String {
    // Numbers compare numerically (5 == 5.0); everything else as text.
    if let Operand::Scalar(serde_json::Value::Number(n)) = value {
        return cmp_num_inner(ctx, field, n.as_f64().unwrap_or(f64::NAN), op);
    }
    let text = operand_text(ctx.viewer, value);
    let f = ctx.bind(Bind::Text(Some(field.to_string())));
    let v = ctx.bind(Bind::Text(text));
    format!("(({p} ->> {f}) {op} {v}::text)", p = ctx.props)
}

fn cmp_num(ctx: &mut SqlCtx<'_>, field: &str, value: &Operand, op: &str) -> String {
    let n = match value {
        Operand::Scalar(serde_json::Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        _ => f64::NAN,
    };
    cmp_num_inner(ctx, field, n, op)
}

fn cmp_num_inner(ctx: &mut SqlCtx<'_>, field: &str, n: f64, op: &str) -> String {
    let f = ctx.bind(Bind::Text(Some(field.to_string())));
    let v = ctx.bind(Bind::Float(n));
    // Guard the cast so non-numeric values evaluate to NULL instead of erroring.
    format!("((CASE WHEN jsonb_typeof({p} -> {f}) = 'number' THEN ({p} ->> {f})::float8 END) {op} {v}::float8)", p = ctx.props)
}

/// Field-name helpers used when a dataset schema changes.
impl Filter {
    /// Does this filter (or any nested filter) compare `field`?
    pub fn references(&self, field: &str) -> bool {
        match self {
            Filter::Eq { field: f, .. }
            | Filter::Ne { field: f, .. }
            | Filter::Gt { field: f, .. }
            | Filter::Gte { field: f, .. }
            | Filter::Lt { field: f, .. }
            | Filter::Lte { field: f, .. }
            | Filter::In { field: f, .. }
            | Filter::Contains { field: f, .. }
            | Filter::IsNull { field: f } => f == field,
            Filter::Bbox { .. } => false,
            Filter::And { args } | Filter::Or { args } => args.iter().any(|a| a.references(field)),
            Filter::Not { arg } => arg.references(field),
        }
    }

    /// Rename every comparison on `from` to `to`; returns whether anything changed.
    pub fn rename_field(&mut self, from: &str, to: &str) -> bool {
        match self {
            Filter::Eq { field, .. }
            | Filter::Ne { field, .. }
            | Filter::Gt { field, .. }
            | Filter::Gte { field, .. }
            | Filter::Lt { field, .. }
            | Filter::Lte { field, .. }
            | Filter::In { field, .. }
            | Filter::Contains { field, .. }
            | Filter::IsNull { field } => {
                if field == from {
                    *field = to.to_string();
                    true
                } else {
                    false
                }
            }
            Filter::Bbox { .. } => false,
            Filter::And { args } | Filter::Or { args } => {
                // every branch must be renamed, so no short-circuiting `any`
                let mut changed = false;
                for a in args.iter_mut() {
                    changed |= a.rename_field(from, to);
                }
                changed
            }
            Filter::Not { arg } => arg.rename_field(from, to),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn compile(f: &Filter, viewer: &ViewerCtx) -> (String, Vec<Bind>) {
        f.validate().unwrap();
        let mut ctx = SqlCtx::new("f.props", "f.geom", viewer, 3);
        let sql = f.to_sql(&mut ctx);
        (sql, ctx.binds)
    }

    #[test]
    fn parses_json_ast() {
        let f: Filter = serde_json::from_value(json!({
            "op": "and",
            "args": [
                {"op": "eq", "field": "district", "value": "Bekasi"},
                {"op": "in", "field": "team", "values": [{"$viewer": "teams"}]},
                {"op": "gte", "field": "pop", "value": 10}
            ]
        }))
        .unwrap();
        assert!(matches!(f, Filter::And { ref args } if args.len() == 3));
    }

    #[test]
    fn binds_fields_and_values_never_inlines() {
        let evil = "x'); DROP TABLE users; --";
        let f = Filter::Eq { field: evil.into(), value: Operand::Scalar(json!(evil)) };
        let (sql, binds) = compile(&f, &ViewerCtx::default());
        assert!(!sql.contains("DROP"));
        assert_eq!(sql, "((f.props ->> $3) = $4::text)");
        assert_eq!(binds.len(), 2);
    }

    #[test]
    fn viewer_teams_expand() {
        let t = Uuid::from_u128(9);
        let viewer = ViewerCtx { teams: vec![t], ..Default::default() };
        let f =
            Filter::In { field: "team".into(), values: vec![Operand::Viewer { viewer: ViewerRef::Teams }, Operand::Scalar(json!("x"))] };
        let (_, binds) = compile(&f, &viewer);
        assert_eq!(binds[1], Bind::TextArray(vec![t.to_string(), "x".into()]));
    }

    #[test]
    fn anonymous_viewer_ref_binds_null() {
        let f = Filter::Eq { field: "owner".into(), value: Operand::Viewer { viewer: ViewerRef::Id } };
        let (_, binds) = compile(&f, &ViewerCtx::default());
        assert_eq!(binds[1], Bind::Text(None));
    }

    #[test]
    fn numeric_comparison_is_guarded() {
        let f = Filter::Gt { field: "pop".into(), value: Operand::Scalar(json!(5)) };
        let (sql, binds) = compile(&f, &ViewerCtx::default());
        assert!(sql.contains("jsonb_typeof"));
        assert_eq!(binds[1], Bind::Float(5.0));
    }

    #[test]
    fn empty_and_or() {
        let (sql, _) = compile(&Filter::And { args: vec![] }, &ViewerCtx::default());
        assert_eq!(sql, "TRUE");
        let (sql, _) = compile(&Filter::Or { args: vec![] }, &ViewerCtx::default());
        assert_eq!(sql, "FALSE");
    }

    #[test]
    fn contains_escapes_like() {
        let f = Filter::Contains { field: "n".into(), value: "50%_".into() };
        let (_, binds) = compile(&f, &ViewerCtx::default());
        assert_eq!(binds[1], Bind::Text(Some("%50\\%\\_%".into())));
    }

    #[test]
    fn rejects_bad_input() {
        let deep = (0..12).fold(Filter::IsNull { field: "a".into() }, |acc, _| Filter::Not { arg: Box::new(acc) });
        assert_eq!(deep.validate(), Err(FilterError::TooDeep));
        assert!(Filter::Eq { field: "".into(), value: Operand::Scalar(json!(1)) }.validate().is_err());
        assert!(Filter::Gt { field: "a".into(), value: Operand::Scalar(json!("x")) }.validate().is_err());
        assert!(Filter::Bbox { bbox: [10.0, 0.0, 5.0, 1.0] }.validate().is_err());
        assert!(Filter::Eq { field: "a".into(), value: Operand::Viewer { viewer: ViewerRef::Teams } }.validate().is_err());
    }

    #[test]
    fn rename_and_reference_nested_fields() {
        let mut f: Filter = serde_json::from_value(serde_json::json!({
            "op": "and", "args": [
                { "op": "eq", "field": "district", "value": "Cikarang" },
                { "op": "not", "arg": { "op": "is_null", "field": "pop" } }
            ]
        }))
        .unwrap();
        assert!(f.references("pop") && f.references("district") && !f.references("name"));
        assert!(f.rename_field("pop", "population"));
        assert!(!f.references("pop") && f.references("population"));
        assert!(!f.rename_field("missing", "x"));
    }
}
