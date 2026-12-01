//! Geometry and key helpers shared by connectors.

use serde_json::Value;

/// Canonical text of a source row key, so `7`, `"7"` and `7.0` give the same
/// feature id on every refresh. `None` for null or empty keys.
pub fn canonical_key(v: &Value) -> Option<String> {
    match v {
        Value::Null => None,
        Value::String(s) => Some(s.trim().to_string()).filter(|s| !s.is_empty()),
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                Some(i.to_string())
            } else if let Some(u) = n.as_u64() {
                Some(u.to_string())
            } else {
                let f = n.as_f64()?;
                if f.is_finite() && f.fract() == 0.0 && f.abs() < 1e15 {
                    Some((f as i64).to_string())
                } else {
                    Some(f.to_string())
                }
            }
        }
        Value::Bool(b) => Some(b.to_string()),
        other => Some(other.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn canonical_key_spellings() {
        assert_eq!(canonical_key(&json!(7)).as_deref(), Some("7"));
        assert_eq!(canonical_key(&json!("7")).as_deref(), Some("7"));
        assert_eq!(canonical_key(&json!(7.0)).as_deref(), Some("7"));
        assert_eq!(canonical_key(&json!(" 7 ")).as_deref(), Some("7"));
        assert_eq!(canonical_key(&json!(7.5)).as_deref(), Some("7.5"));
        assert_eq!(canonical_key(&json!("HYD-001")).as_deref(), Some("HYD-001"));
        assert_eq!(canonical_key(&json!("")), None);
        assert_eq!(canonical_key(&json!(null)), None);
    }
}
