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

/// Nested coordinate lists parsed from WKT parentheses.
enum Node {
    Coord(Vec<f64>),
    List(Vec<Node>),
}

fn parse_list(s: &str, i: &mut usize) -> Option<Node> {
    let b = s.as_bytes();
    // at '('
    *i += 1;
    let mut items = Vec::new();
    loop {
        while *i < b.len() && b[*i].is_ascii_whitespace() {
            *i += 1;
        }
        if *i >= b.len() {
            return None;
        }
        if b[*i] == b'(' {
            items.push(parse_list(s, i)?);
        } else {
            let start = *i;
            while *i < b.len() && b[*i] != b',' && b[*i] != b')' {
                *i += 1;
            }
            let nums: Vec<f64> = s[start..*i].split_whitespace().map(|n| n.parse().ok()).collect::<Option<_>>()?;
            if nums.len() < 2 {
                return None;
            }
            items.push(Node::Coord(nums[..2].to_vec()));
        }
        while *i < b.len() && b[*i].is_ascii_whitespace() {
            *i += 1;
        }
        match b.get(*i) {
            Some(b',') => *i += 1,
            Some(b')') => {
                *i += 1;
                return Some(Node::List(items));
            }
            _ => return None,
        }
    }
}

fn coord(n: &Node) -> Option<Value> {
    match n {
        Node::Coord(c) => Some(serde_json::json!(c)),
        // MULTIPOINT((1 2),(3 4)) wraps each point in parentheses.
        Node::List(v) if v.len() == 1 => coord(&v[0]),
        _ => None,
    }
}

fn coords(n: &Node, depth: usize) -> Option<Value> {
    if depth == 0 {
        return coord(n);
    }
    match n {
        Node::List(v) => Some(Value::Array(v.iter().map(|x| coords(x, depth - 1)).collect::<Option<_>>()?)),
        Node::Coord(_) => None,
    }
}

/// WKT / EWKT (`SRID=n;` prefix, Z/M ignored) → GeoJSON geometry.
pub fn wkt_to_geojson(wkt: &str) -> Option<Value> {
    let s = wkt.trim();
    let s = match s.split_once(';') {
        Some((pre, rest)) if pre.trim().to_ascii_uppercase().starts_with("SRID=") => rest.trim(),
        _ => s,
    };
    let open = s.find('(')?;
    let head = s[..open].trim().to_ascii_uppercase();
    let name = head.split_whitespace().next()?;
    let (gtype, depth) = match name {
        "POINT" => ("Point", 0),
        "LINESTRING" => ("LineString", 1),
        "POLYGON" => ("Polygon", 2),
        "MULTIPOINT" => ("MultiPoint", 1),
        "MULTILINESTRING" => ("MultiLineString", 2),
        "MULTIPOLYGON" => ("MultiPolygon", 3),
        _ => return None,
    };
    let mut i = open;
    let tree = parse_list(s, &mut i)?;
    if !s[i..].trim().is_empty() {
        return None;
    }
    let c = match (&tree, depth) {
        // POINT(x y) parses as a list holding one coordinate.
        (Node::List(v), 0) if v.len() == 1 => coord(&v[0])?,
        _ => coords(&tree, depth)?,
    };
    Some(serde_json::json!({ "type": gtype, "coordinates": c }))
}

/// A text column value holding a geometry: GeoJSON geometry JSON or WKT.
pub fn geometry_from_text(s: &str) -> Option<Value> {
    let t = s.trim();
    if t.starts_with('{') {
        let v: Value = serde_json::from_str(t).ok()?;
        return v.get("type").and_then(Value::as_str).is_some_and(|ty| ty != "Feature" && ty != "FeatureCollection").then_some(v);
    }
    wkt_to_geojson(t)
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

    #[test]
    fn wkt_point_polygon_multipolygon() {
        assert_eq!(wkt_to_geojson("POINT (107.1 -6.3)"), Some(json!({ "type": "Point", "coordinates": [107.1, -6.3] })));
        assert_eq!(wkt_to_geojson("SRID=4326;point z(1 2 3)"), Some(json!({ "type": "Point", "coordinates": [1.0, 2.0] })));
        assert_eq!(wkt_to_geojson("LINESTRING(0 0, 1 1)"), Some(json!({ "type": "LineString", "coordinates": [[0.0, 0.0], [1.0, 1.0]] })));
        assert_eq!(
            wkt_to_geojson("POLYGON((0 0,4 0,4 4,0 0),(1 1,2 1,2 2,1 1))"),
            Some(
                json!({ "type": "Polygon", "coordinates": [[[0.0,0.0],[4.0,0.0],[4.0,4.0],[0.0,0.0]], [[1.0,1.0],[2.0,1.0],[2.0,2.0],[1.0,1.0]]] })
            )
        );
        assert_eq!(
            wkt_to_geojson("MULTIPOINT((1 2),(3 4))"),
            Some(json!({ "type": "MultiPoint", "coordinates": [[1.0, 2.0], [3.0, 4.0]] }))
        );
        assert_eq!(wkt_to_geojson("MULTIPOINT(1 2, 3 4)").unwrap()["coordinates"], json!([[1.0, 2.0], [3.0, 4.0]]));
        assert_eq!(
            wkt_to_geojson("MULTIPOLYGON(((0 0,1 0,1 1,0 0)),((5 5,6 5,6 6,5 5)))").unwrap()["coordinates"][1][0][2],
            json!([6.0, 6.0])
        );
        assert_eq!(wkt_to_geojson("POINT EMPTY"), None);
        assert_eq!(wkt_to_geojson("CIRCLE(1 2)"), None);
        assert_eq!(wkt_to_geojson("POINT(1 x)"), None);
    }

    #[test]
    fn geometry_text_accepts_geojson_or_wkt() {
        assert_eq!(geometry_from_text(r#"{"type":"Point","coordinates":[1,2]}"#).unwrap()["type"], "Point");
        assert_eq!(geometry_from_text("POINT(1 2)").unwrap()["type"], "Point");
        assert!(geometry_from_text("Jl. Merdeka 1").is_none());
    }
}
