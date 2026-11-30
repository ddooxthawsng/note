//! The Rust port of `src/tools/notes/utils/noteCorePure.ts`.
//!
//! Verified against recorded TypeScript behavior via `rust-anything diff` and `rust-anything gate`.

#![forbid(unsafe_code)]

use serde::Deserialize;
use serde_json::{Map, Value};
use std::cmp::Ordering;
use std::collections::HashSet;

fn is_js_whitespace(ch: char) -> bool {
    ch != '\u{0085}' && (ch.is_whitespace() || ch == '\u{FEFF}')
}

fn js_trim(s: &str) -> &str {
    s.trim_matches(is_js_whitespace)
}

fn parse_json_array<T: for<'de> Deserialize<'de>>(raw: &str) -> Vec<T> {
    if js_trim(raw).is_empty() {
        return Vec::new();
    }
    serde_json::from_str::<Vec<T>>(raw).unwrap_or_default()
}

fn parse_json_map(raw: &str) -> Map<String, Value> {
    if js_trim(raw).is_empty() {
        return Map::new();
    }
    match serde_json::from_str::<Value>(raw) {
        Ok(Value::Object(map)) => map,
        _ => Map::new(),
    }
}

fn lookup_permission(perms: &Map<String, Value>, target_email: &str) -> &'static str {
    if let Some(val) = perms.get(target_email).and_then(Value::as_str) {
        if val == "edit" {
            return "edit";
        }
        if val == "view" {
            return "view";
        }
    }
    for (k, v) in perms {
        if js_trim(k).to_lowercase() == target_email {
            return if v.as_str() == Some("edit") {
                "edit"
            } else {
                "view"
            };
        }
    }
    "view"
}

fn compare_utf16(a: &str, b: &str) -> Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}

fn compare_text(a: &str, b: &str) -> Ordering {
    let al = a.to_lowercase();
    let bl = b.to_lowercase();
    match compare_utf16(&al, &bl) {
        Ordering::Equal => compare_utf16(a, b),
        ord => ord,
    }
}

/// Port of `normalizeEmail` (`src/tools/notes/utils/noteCorePure.ts:6`).
pub fn normalize_email(email: String) -> Result<String, String> {
    Ok(js_trim(&email).to_lowercase())
}

/// Port of `canEditRole` (`src/tools/notes/utils/noteCorePure.ts:10`).
pub fn can_edit_role(role: String) -> Result<bool, String> {
    Ok(role == "owner" || role == "edit")
}

/// Port of `canDeleteRole` (`src/tools/notes/utils/noteCorePure.ts:14`).
pub fn can_delete_role(role: String) -> Result<bool, String> {
    Ok(role == "owner")
}

/// Port of `canManageShareRole` (`src/tools/notes/utils/noteCorePure.ts:18`).
pub fn can_manage_share_role(role: String) -> Result<bool, String> {
    Ok(role == "owner")
}

/// Port of `resolveAccessRoleJson` (`src/tools/notes/utils/noteCorePure.ts:56`).
pub fn resolve_access_role_json(
    owner_id: String,
    shared_with_json: String,
    shared_permissions_json: String,
    user_id: String,
    user_email: String,
) -> Result<String, String> {
    if !user_id.is_empty() && !owner_id.is_empty() && user_id == owner_id {
        return Ok("owner".to_string());
    }
    let normalized_user = js_trim(&user_email).to_lowercase();
    if normalized_user.is_empty() {
        return Ok("none".to_string());
    }
    let raw_shared: Vec<Value> = parse_json_array(&shared_with_json);
    let is_shared = raw_shared.iter().any(|item| {
        item.as_str()
            .map(|s| js_trim(s).to_lowercase())
            .filter(|s| !s.is_empty())
            .is_some_and(|s| s == normalized_user)
    });
    if !is_shared {
        return Ok("none".to_string());
    }
    let perms = parse_json_map(&shared_permissions_json);
    Ok(lookup_permission(&perms, &normalized_user).to_string())
}

/// Port of `normalizeSharePayloadJson` (`src/tools/notes/utils/noteCorePure.ts:82`).
pub fn normalize_share_payload_json(
    shared_with_json: String,
    shared_permissions_json: String,
    owner_email: String,
) -> Result<String, String> {
    let owner = js_trim(&owner_email).to_lowercase();
    let raw_list: Vec<Value> = parse_json_array(&shared_with_json);
    let perms_in = parse_json_map(&shared_permissions_json);

    let mut seen = HashSet::new();
    let mut shared_with = Vec::new();
    let mut shared_permissions = Map::new();

    for item in raw_list {
        let Some(raw_email) = item.as_str() else {
            continue;
        };
        let clean = js_trim(raw_email).to_lowercase();
        if clean.is_empty() || clean == owner || !seen.insert(clean.clone()) {
            continue;
        }
        let perm = lookup_permission(&perms_in, &clean);
        shared_with.push(Value::String(clean.clone()));
        shared_permissions.insert(clean, Value::String(perm.to_string()));
    }

    let mut out = Map::new();
    out.insert("sharedWith".to_string(), Value::Array(shared_with));
    out.insert(
        "sharedPermissions".to_string(),
        Value::Object(shared_permissions),
    );
    Ok(Value::Object(out).to_string())
}

/// Port of `buildInheritedFolderShareJson` (`src/tools/notes/utils/noteCorePure.ts:107`).
pub fn build_inherited_folder_share_json(
    folder_owner_email: String,
    folder_shared_with_json: String,
    folder_shared_permissions_json: String,
    creator_email: String,
) -> Result<String, String> {
    let owner = js_trim(&folder_owner_email).to_lowercase();
    let creator = js_trim(&creator_email).to_lowercase();
    let raw_list: Vec<Value> = parse_json_array(&folder_shared_with_json);
    let perms_in = parse_json_map(&folder_shared_permissions_json);

    let mut seen = HashSet::new();
    let mut shared_with = Vec::new();
    let mut shared_permissions = Map::new();

    let mut add_entry = |raw_email: &str, force_edit: bool| {
        let clean = js_trim(raw_email).to_lowercase();
        if clean.is_empty() || clean == creator || !seen.insert(clean.clone()) {
            return;
        }
        let perm = if force_edit {
            "edit"
        } else {
            lookup_permission(&perms_in, &clean)
        };
        shared_with.push(Value::String(clean.clone()));
        shared_permissions.insert(clean, Value::String(perm.to_string()));
    };

    if !owner.is_empty() {
        add_entry(&owner, true);
    }
    for item in raw_list {
        if let Some(raw_email) = item.as_str() {
            add_entry(raw_email, false);
        }
    }

    let mut out = Map::new();
    out.insert("sharedWith".to_string(), Value::Array(shared_with));
    out.insert(
        "sharedPermissions".to_string(),
        Value::Object(shared_permissions),
    );
    Ok(Value::Object(out).to_string())
}

/// Port of `extractHtmlPreview` (`src/tools/notes/utils/noteCorePure.ts:142`).
pub fn extract_html_preview(html: String) -> Result<String, String> {
    let bytes = html.as_bytes();
    let mut stripped = String::with_capacity(html.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'<'
            && let Some(rel_end) = bytes[i + 1..].iter().position(|&b| b == b'>')
        {
            stripped.push(' ');
            i += rel_end + 2;
            continue;
        }
        let ch = html[i..].chars().next().ok_or("invalid utf8")?;
        stripped.push(ch);
        i += ch.len_utf8();
    }

    let cleaned = stripped.replace("&nbsp;", " ");
    let collapsed = cleaned
        .split(is_js_whitespace)
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    Ok(collapsed)
}

/// Port of `countWordsPure` (`src/tools/notes/utils/noteCorePure.ts:150`).
pub fn count_words_pure(html: String) -> Result<f64, String> {
    let text = extract_html_preview(html)?;
    if text.is_empty() {
        return Ok(0.0);
    }
    Ok(text.split(' ').count() as f64)
}

#[derive(Deserialize)]
struct FilterableNote {
    id: Option<Value>,
    title: Option<Value>,
    content: Option<Value>,
    tags: Option<Value>,
    #[serde(rename = "isPinned")]
    is_pinned: Option<Value>,
    order: Option<f64>,
    #[serde(rename = "updatedAt")]
    updated_at: Option<f64>,
    #[serde(rename = "createdAt")]
    created_at: Option<f64>,
}

/// Port of `filterAndSortNoteIdsJson` (`src/tools/notes/utils/noteCorePure.ts:177`).
pub fn filter_and_sort_note_ids_json(
    notes_json: String,
    search: String,
    sort_by: String,
    now_ms: f64,
) -> Result<String, String> {
    let raw_notes: Vec<FilterableNote> = parse_json_array(&notes_json);
    let q = js_trim(&search).to_lowercase();

    let mut indexed: Vec<(usize, String, FilterableNote)> = Vec::new();
    for note in raw_notes {
        let Some(Value::String(id)) = note.id.clone() else {
            continue;
        };
        if !q.is_empty() {
            let title = note
                .title
                .as_ref()
                .and_then(Value::as_str)
                .map(str::to_lowercase)
                .unwrap_or_default();
            let content = note
                .content
                .as_ref()
                .and_then(Value::as_str)
                .map(str::to_lowercase)
                .unwrap_or_default();
            let tag_match = note
                .tags
                .as_ref()
                .and_then(Value::as_array)
                .is_some_and(|arr| {
                    arr.iter()
                        .any(|t| t.as_str().is_some_and(|s| s.to_lowercase().contains(&q)))
                });
            if !title.contains(&q) && !content.contains(&q) && !tag_match {
                continue;
            }
        }
        let idx = indexed.len();
        indexed.push((idx, id, note));
    }

    indexed.sort_by(|ea, eb| {
        let a = &ea.2;
        let b = &eb.2;
        let pin_a = if a
            .is_pinned
            .as_ref()
            .and_then(Value::as_bool)
            .unwrap_or(false)
        {
            1
        } else {
            0
        };
        let pin_b = if b
            .is_pinned
            .as_ref()
            .and_then(Value::as_bool)
            .unwrap_or(false)
        {
            1
        } else {
            0
        };
        let pin_cmp = pin_b.cmp(&pin_a);
        if pin_cmp != Ordering::Equal {
            return pin_cmp;
        }

        let cmp = if sort_by == "title" {
            let ta = a.title.as_ref().and_then(Value::as_str).unwrap_or("");
            let tb = b.title.as_ref().and_then(Value::as_str).unwrap_or("");
            compare_text(ta, tb)
        } else if sort_by == "custom" {
            let va = a.order.or(a.updated_at).or(a.created_at).unwrap_or(0.0);
            let vb = b.order.or(b.updated_at).or(b.created_at).unwrap_or(0.0);
            vb.partial_cmp(&va).unwrap_or(Ordering::Equal)
        } else if sort_by == "createdAt" {
            let va = a.created_at.unwrap_or(now_ms);
            let vb = b.created_at.unwrap_or(now_ms);
            vb.partial_cmp(&va).unwrap_or(Ordering::Equal)
        } else {
            let va = a.updated_at.unwrap_or(now_ms);
            let vb = b.updated_at.unwrap_or(now_ms);
            vb.partial_cmp(&va).unwrap_or(Ordering::Equal)
        };

        if cmp != Ordering::Equal {
            cmp
        } else {
            ea.0.cmp(&eb.0)
        }
    });

    let ids: Vec<String> = indexed.into_iter().map(|(_, id, _)| id).collect();
    serde_json::to_string(&ids).map_err(|e| e.to_string())
}

#[derive(Deserialize)]
struct SortableFolder {
    id: Option<Value>,
    name: Option<Value>,
    order: Option<f64>,
    #[serde(rename = "createdAt")]
    created_at: Option<f64>,
}

/// Port of `sortFolderIdsJson` (`src/tools/notes/utils/noteCorePure.ts:236`).
pub fn sort_folder_ids_json(folders_json: String) -> Result<String, String> {
    let raw_folders: Vec<SortableFolder> = parse_json_array(&folders_json);
    let mut indexed: Vec<(usize, String, SortableFolder)> = Vec::new();
    for folder in raw_folders {
        let Some(Value::String(id)) = folder.id.clone() else {
            continue;
        };
        let idx = indexed.len();
        indexed.push((idx, id, folder));
    }

    indexed.sort_by(|ea, eb| {
        let a = &ea.2;
        let b = &eb.2;
        let oa = a.order.or(a.created_at).unwrap_or(0.0);
        let ob = b.order.or(b.created_at).unwrap_or(0.0);
        let ord_cmp = oa.partial_cmp(&ob).unwrap_or(Ordering::Equal);
        if ord_cmp != Ordering::Equal {
            return ord_cmp;
        }
        let na = a.name.as_ref().and_then(Value::as_str).unwrap_or("");
        let nb = b.name.as_ref().and_then(Value::as_str).unwrap_or("");
        let name_cmp = compare_text(na, nb);
        if name_cmp != Ordering::Equal {
            name_cmp
        } else {
            ea.0.cmp(&eb.0)
        }
    });

    let ids: Vec<String> = indexed.into_iter().map(|(_, id, _)| id).collect();
    serde_json::to_string(&ids).map_err(|e| e.to_string())
}

/// Port of `computeFolderInsertOrder` (`src/tools/notes/utils/noteCorePure.ts:252`).
pub fn compute_folder_insert_order(
    sibling_orders_json: String,
    target_index: f64,
    after: bool,
    fallback_now: f64,
) -> Result<f64, String> {
    let orders: Vec<f64> = parse_json_array::<Value>(&sibling_orders_json)
        .into_iter()
        .filter_map(|v| v.as_f64())
        .filter(|n| n.is_finite())
        .collect();

    if !target_index.is_finite()
        || target_index.fract() != 0.0
        || target_index < 0.0
        || (target_index as usize) >= orders.len()
    {
        return Ok(fallback_now);
    }

    let idx = target_index as usize;
    let insert_at = idx + usize::from(after);
    let prev = insert_at.checked_sub(1).and_then(|i| orders.get(i));
    let next = orders.get(insert_at);

    Ok(match (prev, next) {
        (Some(&p), Some(&n)) => (p + n) / 2.0,
        (Some(&p), None) => p + 1.0,
        (None, Some(&n)) => n - 1.0,
        (None, None) => fallback_now,
    })
}
