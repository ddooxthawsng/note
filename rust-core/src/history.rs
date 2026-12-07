use serde_json::{Map, Value};

pub const DEFAULT_MAX_HISTORY_ENTRIES: usize = 30;

fn field_changed(current: &Map<String, Value>, patch: &Map<String, Value>, key: &str) -> bool {
    match patch.get(key) {
        Some(patch_val) => {
            let cur_val = current.get(key).unwrap_or(&Value::Null);
            patch_val != cur_val
        }
        None => false,
    }
}

/// Checks if `title`, `content`, or `type` changed vs current note; if changed, prepends a
/// history snapshot of the current note and caps at `max_entries` (default 30).
pub fn append_note_history(
    current_json: &str,
    patch_json: &str,
    max_entries: usize,
    now_ms: i64,
) -> String {
    let limit = if max_entries == 0 {
        DEFAULT_MAX_HISTORY_ENTRIES
    } else {
        max_entries
    };

    let Ok(Value::Object(cur_map)) = serde_json::from_str::<Value>(current_json) else {
        return "[]".to_string();
    };

    let existing_history: Vec<Value> = cur_map
        .get("history")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();

    let Ok(Value::Object(patch_map)) = serde_json::from_str::<Value>(patch_json) else {
        return serde_json::to_string(&existing_history).unwrap_or_else(|_| "[]".to_string());
    };

    let changed = field_changed(&cur_map, &patch_map, "title")
        || field_changed(&cur_map, &patch_map, "content")
        || field_changed(&cur_map, &patch_map, "type");

    if !changed {
        return serde_json::to_string(&existing_history).unwrap_or_else(|_| "[]".to_string());
    }

    let mut entry = Map::new();
    entry.insert(
        "title".to_string(),
        cur_map
            .get("title")
            .cloned()
            .unwrap_or_else(|| Value::String(String::new())),
    );
    entry.insert(
        "content".to_string(),
        cur_map
            .get("content")
            .cloned()
            .unwrap_or_else(|| Value::String(String::new())),
    );
    entry.insert(
        "folderId".to_string(),
        cur_map.get("folderId").cloned().unwrap_or(Value::Null),
    );
    entry.insert(
        "tags".to_string(),
        cur_map
            .get("tags")
            .cloned()
            .unwrap_or_else(|| Value::Array(Vec::new())),
    );
    entry.insert(
        "type".to_string(),
        cur_map
            .get("type")
            .cloned()
            .unwrap_or_else(|| Value::String("note".to_string())),
    );
    entry.insert(
        "wordCount".to_string(),
        cur_map
            .get("wordCount")
            .cloned()
            .unwrap_or_else(|| Value::Number(0.into())),
    );
    entry.insert(
        "color".to_string(),
        cur_map.get("color").cloned().unwrap_or(Value::Null),
    );
    entry.insert(
        "isShared".to_string(),
        Value::Bool(
            cur_map
                .get("isShared")
                .and_then(Value::as_bool)
                .unwrap_or(false),
        ),
    );
    entry.insert(
        "updatedAt".to_string(),
        cur_map.get("updatedAt").cloned().unwrap_or(Value::Null),
    );
    entry.insert("savedAt".to_string(), Value::Number(now_ms.into()));

    let mut next_history = Vec::with_capacity((existing_history.len() + 1).min(limit));
    next_history.push(Value::Object(entry));
    next_history.extend(existing_history);
    next_history.truncate(limit);

    serde_json::to_string(&next_history).unwrap_or_else(|_| "[]".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn skips_history_when_only_non_content_fields_change() {
        let current = r#"{
            "title": "My Note",
            "content": "<p>Body</p>",
            "folderId": "f1",
            "tags": ["work"],
            "type": "note",
            "wordCount": 1,
            "color": null,
            "isShared": false,
            "updatedAt": 1000,
            "history": [{"title":"Old","savedAt":500}]
        }"#;
        let patch = r#"{"tags":["work","urgent"],"title":"My Note"}"#;
        let out: Vec<Value> =
            serde_json::from_str(&append_note_history(current, patch, 30, 2000)).unwrap();
        assert_eq!(out.len(), 1);
        assert_eq!(out[0]["title"], "Old");
    }

    #[test]
    fn prepends_snapshot_and_caps_at_max_entries() {
        let mut history = Vec::new();
        for i in 0..30 {
            history.push(serde_json::json!({"title": format!("v{i}"), "savedAt": i}));
        }
        let current = serde_json::json!({
            "title": "Current Title",
            "content": "<p>Hello world</p>",
            "folderId": "folder-1",
            "tags": ["a", "b"],
            "type": "note",
            "wordCount": 2,
            "color": "#fff",
            "isShared": true,
            "updatedAt": 12345,
            "history": history
        })
        .to_string();

        let patch = r#"{"content":"<p>Updated</p>"}"#;
        let out: Vec<Value> =
            serde_json::from_str(&append_note_history(&current, patch, 30, 99999)).unwrap();

        assert_eq!(out.len(), 30);
        assert_eq!(out[0]["title"], "Current Title");
        assert_eq!(out[0]["content"], "<p>Hello world</p>");
        assert_eq!(out[0]["folderId"], "folder-1");
        assert_eq!(out[0]["tags"], serde_json::json!(["a", "b"]));
        assert_eq!(out[0]["type"], "note");
        assert_eq!(out[0]["wordCount"], 2);
        assert_eq!(out[0]["color"], "#fff");
        assert_eq!(out[0]["isShared"], true);
        assert_eq!(out[0]["updatedAt"], 12345);
        assert_eq!(out[0]["savedAt"], 99999);
        assert_eq!(out[29]["title"], "v28");
    }

    #[test]
    fn handles_type_change_and_invalid_json() {
        let current = r#"{"title":"T","content":"C","type":"note"}"#;
        let patch = r#"{"type":"list"}"#;
        let out: Vec<Value> =
            serde_json::from_str(&append_note_history(current, patch, 0, 555)).unwrap();
        assert_eq!(out.len(), 1);
        assert_eq!(out[0]["type"], "note");
        assert_eq!(out[0]["savedAt"], 555);

        assert_eq!(append_note_history("invalid", patch, 30, 1), "[]");
    }
}
