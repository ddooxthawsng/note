use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};

use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::Value;

use crate::crypto::PRIMARY_ADMIN_EMAIL;
use crate::error::AppError;

pub const D1_LIMIT_BYTES: i64 = 5 * 1024 * 1024 * 1024; // 5 GiB
pub const R2_LIMIT_BYTES: i64 = 10 * 1024 * 1024 * 1024; // 10 GiB
pub const MAX_R2_UPLOAD_BYTES: i64 = 26_214_400; // 25 MB
pub const MAX_D1_FALLBACK_BYTES: i64 = 10_485_760; // 10 MB when R2 is not bound yet
pub const DEFAULT_TELEGRAM_THRESHOLD_BYTES: i64 = 5 * 1024 * 1024; // 5 MB default (configurable 1..=25 MB)
pub const TELEGRAM_CHUNK_BYTES: i64 = 15 * 1024 * 1024; // 15 MB per Telegram chunk (< 20 MB getFile cap)
pub const QUOTA_WARN_PERCENT: f64 = 80.0;
pub const QUOTA_BLOCK_PERCENT: f64 = 95.0;
pub const AI_DAILY_NEURONS_LIMIT: i64 = 10_000;
pub const D1_CHUNK_BYTES: usize = 393_216; // 384 KB raw (~512 KB base64)
pub const NOTE_HISTORY_MERGE_WINDOW_MS: i64 = 5 * 60 * 1000; // 5 minutes

pub fn compute_quota_status(used_percent: f64) -> &'static str {
    if used_percent >= QUOTA_BLOCK_PERCENT {
        "blocked"
    } else if used_percent >= QUOTA_WARN_PERCENT {
        "warn"
    } else {
        "ok"
    }
}

/// Collect `root_ids` and all descendant folder IDs via cycle-safe BFS.
pub fn collect_descendant_folder_ids(
    root_ids: &[String],
    all_folders: &[(String, Option<String>)],
) -> Vec<String> {
    let mut existing: HashSet<&str> = HashSet::with_capacity(all_folders.len());
    let mut children_by_parent: HashMap<&str, Vec<&str>> = HashMap::new();
    for (id, parent_id) in all_folders {
        existing.insert(id.as_str());
        if let Some(pid) = parent_id.as_deref() {
            children_by_parent
                .entry(pid)
                .or_default()
                .push(id.as_str());
        }
    }

    let mut visited: HashSet<String> = HashSet::new();
    let mut queue: VecDeque<String> = VecDeque::new();
    let mut out: Vec<String> = Vec::new();

    for root in root_ids {
        let trimmed = root.trim();
        if !trimmed.is_empty() && existing.contains(trimmed) && visited.insert(trimmed.to_string()) {
            queue.push_back(trimmed.to_string());
        }
    }

    while let Some(cur) = queue.pop_front() {
        if let Some(children) = children_by_parent.get(cur.as_str()) {
            for &child in children {
                if visited.insert(child.to_string()) {
                    queue.push_back(child.to_string());
                }
            }
        }
        out.push(cur);
    }

    out
}

pub fn generate_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

pub fn normalize_email(email: Option<&str>) -> String {
    email.unwrap_or("").trim().to_lowercase()
}

pub fn escape_sql_like(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for ch in value.chars() {
        if ch == '\\' || ch == '%' || ch == '_' {
            out.push('\\');
        }
        out.push(ch);
    }
    out
}

pub fn is_valid_signup_email(email: &str) -> bool {
    let e = email.trim();
    if e.len() < 5 || e.len() > 160 {
        return false;
    }
    if e.chars().any(|c| c.is_whitespace() || matches!(c, '%' | '"' | '\'' | '\\' | '<' | '>' | ';' | ',')) {
        return false;
    }
    let Some((local, domain)) = e.split_once('@') else {
        return false;
    };
    if local.is_empty() || domain.is_empty() || domain.contains('@') || !domain.contains('.') {
        return false;
    }
    if domain.starts_with('.') || domain.ends_with('.') {
        return false;
    }
    true
}

pub fn safe_json_parse<T: DeserializeOwned>(raw: Option<&str>, fallback: T) -> T {
    let Some(s) = raw else {
        return fallback;
    };
    if s.is_empty() {
        return fallback;
    }
    serde_json::from_str::<T>(s).unwrap_or(fallback)
}

pub fn js_truthy(val: &Value) -> bool {
    match val {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().map(|f| f != 0.0 && !f.is_nan()).unwrap_or(false),
        Value::String(s) => !s.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

pub fn count_words(html: &str) -> i64 {
    let mut stripped = String::with_capacity(html.len());
    let mut rest = html;
    while let Some(open) = rest.find('<') {
        stripped.push_str(&rest[..open]);
        let after_open = &rest[open + 1..];
        if let Some(close) = after_open.find('>') {
            stripped.push(' ');
            rest = &after_open[close + 1..];
        } else {
            stripped.push('<');
            rest = after_open;
        }
    }
    stripped.push_str(rest);
    let cleaned = stripped.replace("&nbsp;", " ");
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        return 0;
    }
    trimmed.split_whitespace().count() as i64
}

pub fn normalize_share_payload(
    shared_with: Option<&Value>,
    shared_permissions: Option<&Value>,
    owner_email: Option<&str>,
) -> (Vec<String>, BTreeMap<String, String>) {
    let owner = normalize_email(owner_email);
    let mut normalized_perms: BTreeMap<String, String> = BTreeMap::new();
    if let Some(Value::Object(map)) = shared_permissions {
        for (k, v) in map {
            let email = normalize_email(Some(k));
            if email.is_empty() || (!owner.is_empty() && email == owner) {
                continue;
            }
            let perm = if v.as_str() == Some("edit") {
                "edit"
            } else {
                "view"
            };
            normalized_perms.insert(email, perm.to_string());
        }
    }

    let mut seen = HashSet::new();
    let mut list = Vec::new();
    if let Some(Value::Array(arr)) = shared_with {
        for item in arr {
            let Some(s) = item.as_str() else {
                continue;
            };
            let email = normalize_email(Some(s));
            if email.is_empty() || (!owner.is_empty() && email == owner) || !seen.insert(email.clone()) {
                continue;
            }
            if !normalized_perms.contains_key(&email) {
                normalized_perms.insert(email.clone(), "view".to_string());
            }
            list.push(email);
        }
    }

    let mut clean_perms = BTreeMap::new();
    for email in &list {
        let perm = match normalized_perms.get(email).map(|s| s.as_str()) {
            Some("edit") => "edit",
            _ => "view",
        };
        clean_perms.insert(email.clone(), perm.to_string());
    }

    (list, clean_perms)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AccessRole {
    Owner,
    Edit,
    View,
    None,
}

pub fn resolve_access_role(
    owner_id: &str,
    shared_with: &[String],
    shared_permissions: &BTreeMap<String, String>,
    user_id: Option<&str>,
    user_email: Option<&str>,
) -> AccessRole {
    if let Some(uid) = user_id {
        if !uid.is_empty() && !owner_id.is_empty() && uid == owner_id {
            return AccessRole::Owner;
        }
    }
    let email = normalize_email(user_email);
    if email.is_empty() || shared_with.is_empty() {
        return AccessRole::None;
    }
    let is_member = shared_with
        .iter()
        .any(|item| normalize_email(Some(item)) == email);
    if !is_member {
        return AccessRole::None;
    }
    match shared_permissions.get(&email).map(|s| s.as_str()) {
        Some("edit") => AccessRole::Edit,
        _ => AccessRole::View,
    }
}

pub fn sanitize_filename(name: &str) -> String {
    let base = name
        .rsplit(['/', '\\'])
        .next()
        .filter(|s| !s.is_empty())
        .unwrap_or("file");

    let mut cleaned = String::with_capacity(base.len());
    let mut prev_underscore = false;
    for ch in base.chars() {
        if ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | '-') {
            cleaned.push(ch);
            prev_underscore = false;
        } else if !prev_underscore {
            cleaned.push('_');
            prev_underscore = true;
        }
    }
    let trimmed = cleaned.trim_start_matches('_');
    let truncated: String = trimmed.chars().take(120).collect();
    if truncated.is_empty() {
        "file".to_string()
    } else {
        truncated
    }
}

fn encode_key_for_url(key: &str) -> String {
    key.split('/')
        .map(encode_uri_component)
        .collect::<Vec<_>>()
        .join("/")
}

fn encode_uri_component(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct UserPermissions {
    pub notes: bool,
    pub chat: bool,
    pub skills: bool,
    pub storage: bool,
    pub storage_upload: bool,
    pub windows_sync: bool,
    pub ai: bool,
    pub ai_code_editor: bool,
    pub ai_ranking: bool,
    pub telegram_storage: bool,
    pub doc_to_markdown: bool,
    pub build_tool: bool,
    pub agent_workspace: bool,
}

impl Default for UserPermissions {
    fn default() -> Self {
        Self::from_legacy(false)
    }
}

impl UserPermissions {
    pub fn from_storage(can_upload: bool, raw: Option<&str>) -> Self {
        let mut permissions = Self::from_legacy(can_upload);
        if let Some(Value::Object(map)) = raw.and_then(|s| serde_json::from_str(s).ok()) {
            apply_permissions_map(&mut permissions, &map);
        }
        permissions
    }

    pub fn for_role(self, role: &str) -> Self {
        match role {
            "admin" => Self::all_true(),
            "sub_admin" => Self {
                agent_workspace: self.agent_workspace,
                ..Self::all_true()
            },
            _ => self,
        }
    }

    pub fn all_true() -> Self {
        Self {
            notes: true,
            chat: true,
            skills: true,
            storage: true,
            storage_upload: true,
            windows_sync: true,
            ai: true,
            ai_code_editor: true,
            ai_ranking: true,
            telegram_storage: true,
            doc_to_markdown: true,
            build_tool: true,
            agent_workspace: true,
        }
    }

    pub fn from_legacy(can_upload: bool) -> Self {
        Self {
            notes: true,
            chat: true,
            skills: true,
            storage: true,
            storage_upload: can_upload,
            windows_sync: can_upload,
            ai: true,
            ai_code_editor: can_upload,
            ai_ranking: true,
            telegram_storage: can_upload,
            doc_to_markdown: true,
            build_tool: false,
            agent_workspace: false,
        }
    }
}

pub fn apply_permissions_map(perms: &mut UserPermissions, map: &serde_json::Map<String, Value>) {
    if let Some(b) = map.get("notes").and_then(|v| v.as_bool()) {
        perms.notes = b;
    }
    if let Some(b) = map.get("chat").and_then(|v| v.as_bool()) {
        perms.chat = b;
    }
    if let Some(b) = map.get("skills").and_then(|v| v.as_bool()) {
        perms.skills = b;
    }
    if let Some(b) = map.get("storage").and_then(|v| v.as_bool()) {
        perms.storage = b;
    }
    if let Some(b) = map.get("storageUpload").and_then(|v| v.as_bool()) {
        perms.storage_upload = b;
    }
    if let Some(b) = map.get("windowsSync").and_then(|v| v.as_bool()) {
        perms.windows_sync = b;
    }
    if let Some(b) = map.get("ai").and_then(|v| v.as_bool()) {
        perms.ai = b;
    }
    if let Some(b) = map.get("aiCodeEditor").and_then(|v| v.as_bool()) {
        perms.ai_code_editor = b;
    }
    if let Some(b) = map.get("aiRanking").and_then(|v| v.as_bool()) {
        perms.ai_ranking = b;
    }
    if let Some(b) = map.get("telegramStorage").and_then(|v| v.as_bool()) {
        perms.telegram_storage = b;
    }
    if let Some(b) = map.get("docToMarkdown").and_then(|v| v.as_bool()) {
        perms.doc_to_markdown = b;
    }
    if let Some(b) = map.get("buildTool").and_then(|v| v.as_bool()) {
        perms.build_tool = b;
    }
    if let Some(b) = map.get("agentWorkspace").and_then(|v| v.as_bool()) {
        perms.agent_workspace = b;
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FeaturePermission {
    Notes,
    Chat,
    Skills,
    Storage,
    StorageUpload,
    WindowsSync,
    Ai,
    AiCodeEditor,
    AiRanking,
    TelegramStorage,
    DocToMarkdown,
    BuildTool,
    AgentWorkspace,
}

pub fn require_feature_permission(user: &AuthUser, perm: FeaturePermission) -> Result<(), AppError> {
    if user.is_admin() || (user.is_sub_admin() && perm != FeaturePermission::AgentWorkspace) {
        return Ok(());
    }
    let allowed = match perm {
        FeaturePermission::Notes => user.permissions.notes,
        FeaturePermission::Chat => user.permissions.chat,
        FeaturePermission::Skills => user.permissions.skills,
        FeaturePermission::Storage => user.permissions.storage,
        FeaturePermission::StorageUpload => user.permissions.storage_upload,
        FeaturePermission::WindowsSync => user.permissions.windows_sync,
        FeaturePermission::Ai => user.permissions.ai,
        FeaturePermission::AiCodeEditor => user.permissions.ai_code_editor,
        FeaturePermission::AiRanking => user.permissions.ai_ranking,
        FeaturePermission::TelegramStorage => user.permissions.telegram_storage,
        FeaturePermission::DocToMarkdown => user.permissions.doc_to_markdown,
        FeaturePermission::BuildTool => user.permissions.build_tool,
        FeaturePermission::AgentWorkspace => user.permissions.agent_workspace,
    };
    if allowed {
        Ok(())
    } else {
        let msg = match perm {
            FeaturePermission::Notes => "Bạn chưa được Admin cấp quyền sử dụng Notes/Tasks.",
            FeaturePermission::Chat => "Bạn chưa được Admin cấp quyền sử dụng Chat.",
            FeaturePermission::Skills => "Bạn chưa được Admin cấp quyền sử dụng Skills.",
            FeaturePermission::Storage => "Bạn chưa được Admin cấp quyền truy cập Kho lưu trữ.",
            FeaturePermission::StorageUpload => "Bạn chưa được Admin cấp quyền upload tài liệu.",
            FeaturePermission::WindowsSync => "Bạn chưa được Admin cấp quyền đồng bộ Windows Client.",
            FeaturePermission::Ai => "Bạn chưa được Admin cấp quyền sử dụng AI.",
            FeaturePermission::AiCodeEditor => "Bạn chưa được Admin cấp quyền dùng AI Code Editor sửa thư mục đồng bộ.",
            FeaturePermission::AiRanking => "Bạn chưa được Admin cấp quyền xem Bảng xếp hạng AI.",
            FeaturePermission::TelegramStorage => "Bạn chưa được Admin cấp quyền upload file lớn qua Telegram fallback.",
            FeaturePermission::DocToMarkdown => "Bạn chưa được Admin cấp quyền sử dụng Document to Markdown.",
            FeaturePermission::BuildTool => "Bạn chưa được Admin cấp quyền sử dụng Build Tool.",
            FeaturePermission::AgentWorkspace => "Bạn chưa được cấp quyền Agent Workspace.",
        };
        Err(AppError::Forbidden(msg.to_string()))
    }
}

pub fn require_upload_permission(user: &AuthUser) -> Result<(), AppError> {
    require_feature_permission(user, FeaturePermission::StorageUpload)
}

// ============================================================================
// D1 Row & API DTO structs
// ============================================================================

fn default_token_version() -> i64 {
    1
}

#[derive(Debug, Clone, Deserialize)]
pub struct UserRow {
    pub uid: String,
    pub email: String,
    #[serde(default)]
    pub password_hash: Option<String>,
    #[serde(default)]
    pub password_salt: Option<String>,
    #[serde(default)]
    pub must_change_password: Option<i64>,
    #[serde(default)]
    pub display_name: Option<String>,
    #[serde(default)]
    pub photo_url: Option<String>,
    #[serde(default)]
    pub role: Option<String>,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub can_upload: Option<i64>,
    #[serde(default)]
    pub permissions_json: Option<String>,
    #[serde(default)]
    pub gemini_api_key: Option<String>,
    #[serde(default)]
    pub preferences_json: Option<String>,
    #[serde(default)]
    pub preferences_updated_at: Option<i64>,
    #[serde(default)]
    pub token_version: Option<i64>,
    #[serde(default)]
    pub created_at: Option<i64>,
    #[serde(default)]
    pub updated_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthUser {
    pub uid: String,
    pub email: String,
    pub display_name: Option<String>,
    #[serde(rename = "photoURL")]
    pub photo_url: Option<String>,
    pub role: String,
    pub status: String,
    pub can_upload: bool,
    pub permissions: UserPermissions,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gemini_api_key: Option<String>,
    #[serde(default)]
    pub has_gemini_api_key: bool,
    #[serde(default)]
    pub preferences: serde_json::Map<String, Value>,
    #[serde(default)]
    pub preferences_updated_at: i64,
    pub must_change_password: bool,
    #[serde(default = "default_token_version", skip_serializing)]
    pub token_version: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

impl AuthUser {
    pub fn is_admin(&self) -> bool {
        self.role == "admin"
    }

    pub fn is_sub_admin(&self) -> bool {
        self.role == "sub_admin"
    }

    pub fn is_staff(&self) -> bool {
        matches!(self.role.as_str(), "admin" | "sub_admin")
    }
}

pub fn map_user_row(row: UserRow) -> AuthUser {
    let email = normalize_email(Some(&row.email));
    let is_primary_admin = email == PRIMARY_ADMIN_EMAIL;
    let role = if is_primary_admin {
        "admin".to_string()
    } else {
        match row.role.as_deref() {
            Some("admin") => "admin".to_string(),
            Some("sub_admin") => "sub_admin".to_string(),
            _ => "user".to_string(),
        }
    };
    let status = if is_primary_admin {
        "approved".to_string()
    } else {
        row.status.unwrap_or_else(|| "pending".to_string())
    };
    let legacy_can_upload = row.can_upload.unwrap_or(0) != 0;
    let permissions =
        UserPermissions::from_storage(legacy_can_upload, row.permissions_json.as_deref())
            .for_role(&role);
    let can_upload = permissions.storage_upload;
    let has_gemini_api_key = row
        .gemini_api_key
        .as_deref()
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false);
    let preferences: serde_json::Map<String, Value> =
        safe_json_parse(row.preferences_json.as_deref(), serde_json::Map::new());
    AuthUser {
        uid: row.uid,
        email,
        display_name: row.display_name,
        photo_url: row.photo_url,
        role,
        status,
        can_upload,
        permissions,
        gemini_api_key: None,
        has_gemini_api_key,
        preferences,
        preferences_updated_at: row.preferences_updated_at.unwrap_or(0),
        must_change_password: row.must_change_password.unwrap_or(0) != 0,
        token_version: row.token_version.unwrap_or(1).max(1),
        created_at: row.created_at.unwrap_or(0),
        updated_at: row.updated_at.unwrap_or(0),
    }
}

fn is_false(b: &bool) -> bool {
    !*b
}

#[derive(Debug, Clone, Deserialize)]
pub struct NoteRow {
    pub id: String,
    pub user_id: String,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub content: Option<String>,
    #[serde(default)]
    pub content_truncated: Option<i64>,
    #[serde(default)]
    pub folder_id: Option<String>,
    #[serde(default)]
    pub tags_json: Option<String>,
    #[serde(default)]
    pub is_pinned: Option<i64>,
    #[serde(default)]
    pub is_favorite: Option<i64>,
    #[serde(default)]
    pub r#type: Option<String>,
    #[serde(default)]
    pub word_count: Option<i64>,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub is_deleted: Option<i64>,
    #[serde(default)]
    pub is_shared: Option<i64>,
    #[serde(default)]
    pub shared_with_json: Option<String>,
    #[serde(default)]
    pub shared_permissions_json: Option<String>,
    #[serde(default)]
    pub last_edited_by: Option<String>,
    #[serde(default)]
    pub sort_order: Option<f64>,
    #[serde(default)]
    pub history_json: Option<String>,
    #[serde(default)]
    pub attachments_json: Option<String>,
    #[serde(default)]
    pub created_at: Option<i64>,
    #[serde(default)]
    pub updated_at: Option<i64>,
    #[serde(default)]
    pub deleted_at: Option<i64>,
    #[serde(default)]
    pub last_history_saved_at: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteHistoryEntry {
    pub title: String,
    pub content: String,
    pub folder_id: Option<String>,
    pub tags: Vec<String>,
    #[serde(rename = "type")]
    pub note_type: String,
    pub word_count: i64,
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub is_shared: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub edited_by: Option<String>,
    pub updated_at: Option<i64>,
    pub saved_at: i64,
}

pub fn should_push_note_history_from_latest(
    latest_saved_at: Option<i64>,
    previous_editor: Option<&str>,
    current_editor: Option<&str>,
    now_ms: i64,
    force_snapshot: bool,
) -> bool {
    if force_snapshot {
        return true;
    }
    let Some(saved_at) = latest_saved_at else {
        return true;
    };
    if now_ms.saturating_sub(saved_at) >= NOTE_HISTORY_MERGE_WINDOW_MS {
        return true;
    }
    let prev = normalize_email(previous_editor);
    let curr = normalize_email(current_editor);
    if !prev.is_empty() && !curr.is_empty() && prev != curr {
        return true;
    }
    false
}

pub fn should_push_note_history(
    existing_history: &[NoteHistoryEntry],
    previous_editor: Option<&str>,
    current_editor: Option<&str>,
    now_ms: i64,
    force_snapshot: bool,
) -> bool {
    should_push_note_history_from_latest(
        existing_history.first().map(|h| h.saved_at),
        previous_editor,
        current_editor,
        now_ms,
        force_snapshot,
    )
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteDto {
    pub id: String,
    pub user_id: String,
    pub title: String,
    pub content: String,
    #[serde(default, skip_serializing_if = "is_false")]
    pub content_truncated: bool,
    pub folder_id: Option<String>,
    pub tags: Vec<String>,
    pub is_pinned: bool,
    pub is_favorite: bool,
    #[serde(rename = "type")]
    pub note_type: String,
    pub word_count: i64,
    pub color: Option<String>,
    pub is_deleted: bool,
    pub is_shared: bool,
    pub shared_with: Vec<String>,
    pub shared_permissions: BTreeMap<String, String>,
    pub last_edited_by: Option<String>,
    pub created_at: Option<i64>,
    pub updated_at: Option<i64>,
    pub deleted_at: Option<i64>,
    pub order: Option<f64>,
    pub history: Vec<NoteHistoryEntry>,
    pub attachments: Vec<Value>,
}

pub fn map_note_row(row: NoteRow) -> NoteDto {
    NoteDto {
        id: row.id,
        user_id: row.user_id,
        title: row.title.unwrap_or_default(),
        content: row.content.unwrap_or_default(),
        content_truncated: row.content_truncated.unwrap_or(0) != 0,
        folder_id: row.folder_id,
        tags: safe_json_parse(row.tags_json.as_deref(), Vec::new()),
        is_pinned: row.is_pinned.unwrap_or(0) != 0,
        is_favorite: row.is_favorite.unwrap_or(0) != 0,
        note_type: row.r#type.unwrap_or_else(|| "note".to_string()),
        word_count: row.word_count.unwrap_or(0),
        color: row.color,
        is_deleted: row.is_deleted.unwrap_or(0) != 0,
        is_shared: row.is_shared.unwrap_or(0) != 0,
        shared_with: safe_json_parse(row.shared_with_json.as_deref(), Vec::new()),
        shared_permissions: safe_json_parse(row.shared_permissions_json.as_deref(), BTreeMap::new()),
        last_edited_by: row.last_edited_by,
        created_at: row.created_at,
        updated_at: row.updated_at,
        deleted_at: row.deleted_at,
        order: row.sort_order,
        history: safe_json_parse(row.history_json.as_deref(), Vec::new()),
        attachments: safe_json_parse(row.attachments_json.as_deref(), Vec::new()),
    }
}

pub fn has_note_version_conflict(
    existing_updated_at: Option<i64>,
    expected_updated_at: Option<i64>,
    force_overwrite: bool,
    edits_content: bool,
) -> bool {
    if force_overwrite || !edits_content {
        return false;
    }
    match (existing_updated_at, expected_updated_at) {
        (Some(actual), Some(expected)) => actual != expected,
        _ => false,
    }
}

pub fn is_untouched_owned_note(existing: &NoteDto, actor_uid: &str) -> bool {
    !actor_uid.is_empty()
        && existing.user_id == actor_uid
        && existing.last_edited_by.is_none()
        && existing.created_at.is_some()
        && existing.created_at == existing.updated_at
}

pub fn is_noop_content_patch(
    existing: &NoteDto,
    next_title: &str,
    next_content: &str,
    next_type: &str,
) -> bool {
    existing.title == next_title
        && existing.content == next_content
        && existing.note_type == next_type
}

pub fn validate_note_update_acl(
    existing: &NoteDto,
    patch: &serde_json::Map<String, Value>,
    actor_uid: &str,
    actor_email: &str,
) -> Result<AccessRole, String> {
    let role = resolve_access_role(
        &existing.user_id,
        &existing.shared_with,
        &existing.shared_permissions,
        Some(actor_uid),
        Some(actor_email),
    );
    if role != AccessRole::Owner && role != AccessRole::Edit {
        return Err("Forbidden: insufficient permissions to update note".to_string());
    }

    if let Some(uid_val) = patch.get("userId") {
        if uid_val.as_str() != Some(existing.user_id.as_str()) {
            return Err("Cannot change note owner userId".to_string());
        }
    }

    if role == AccessRole::Edit {
        if let Some(v) = patch.get("isDeleted") {
            if js_truthy(v) != existing.is_deleted {
                return Err("Collaborator cannot change isDeleted".to_string());
            }
        }
        if let Some(v) = patch.get("deletedAt") {
            let next = if v.is_null() { None } else { v.as_i64() };
            let matches = match (v, existing.deleted_at) {
                (Value::Null, None) => true,
                (_, Some(ex)) => next == Some(ex),
                _ => false,
            };
            if !matches {
                return Err("Collaborator cannot change deletedAt".to_string());
            }
        }
        if let Some(v) = patch.get("isShared") {
            if js_truthy(v) != existing.is_shared {
                return Err("Collaborator cannot change isShared".to_string());
            }
        }
        if let Some(v) = patch.get("folderId") {
            let matches = match (v, existing.folder_id.as_deref()) {
                (Value::Null, None) => true,
                (Value::String(s), Some(ex)) => s == ex,
                _ => false,
            };
            if !matches {
                return Err("Collaborator cannot change folderId".to_string());
            }
        }
        if let Some(v) = patch.get("sharedWith") {
            let existing_perms = serde_json::to_value(&existing.shared_permissions).ok();
            let (next_sw, _) = normalize_share_payload(Some(v), existing_perms.as_ref(), None);
            if next_sw != existing.shared_with {
                return Err("Collaborator cannot change sharedWith".to_string());
            }
        }
        if let Some(v) = patch.get("sharedPermissions") {
            let existing_sw = serde_json::to_value(&existing.shared_with).ok();
            let (_, next_sp) = normalize_share_payload(existing_sw.as_ref(), Some(v), None);
            if next_sp != existing.shared_permissions {
                return Err("Collaborator cannot change sharedPermissions".to_string());
            }
        }
    }

    Ok(role)
}

#[derive(Debug, Clone, Deserialize)]
pub struct FolderRow {
    pub id: String,
    pub user_id: String,
    #[serde(default)]
    pub owner_email: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub parent_id: Option<String>,
    #[serde(default)]
    pub sort_order: Option<f64>,
    #[serde(default)]
    pub shared_with_json: Option<String>,
    #[serde(default)]
    pub shared_permissions_json: Option<String>,
    #[serde(default)]
    pub created_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderDto {
    pub id: String,
    pub user_id: String,
    pub owner_email: Option<String>,
    pub name: String,
    pub parent_id: Option<String>,
    pub order: Option<f64>,
    pub shared_with: Vec<String>,
    pub shared_permissions: BTreeMap<String, String>,
    pub created_at: Option<i64>,
}

pub fn map_folder_row(row: FolderRow) -> FolderDto {
    FolderDto {
        id: row.id,
        user_id: row.user_id,
        owner_email: row.owner_email,
        name: row.name.unwrap_or_default(),
        parent_id: row.parent_id,
        order: row.sort_order,
        shared_with: safe_json_parse(row.shared_with_json.as_deref(), Vec::new()),
        shared_permissions: safe_json_parse(row.shared_permissions_json.as_deref(), BTreeMap::new()),
        created_at: row.created_at,
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TaskSubtask {
    pub id: String,
    pub title: String,
    pub done: bool,
}

#[derive(Debug, Clone, Deserialize)]
pub struct TaskRow {
    pub id: String,
    pub user_id: String,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub is_completed: Option<i64>,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub subtasks_json: Option<String>,
    #[serde(default)]
    pub tags_json: Option<String>,
    #[serde(default)]
    pub due_date: Option<String>,
    #[serde(default)]
    pub priority: Option<String>,
    #[serde(default)]
    pub recurrence: Option<String>,
    #[serde(default)]
    pub linked_note_id: Option<String>,
    #[serde(default)]
    pub sort_order: Option<f64>,
    #[serde(default)]
    pub completed_at: Option<i64>,
    #[serde(default)]
    pub created_at: Option<i64>,
    #[serde(default)]
    pub updated_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskDto {
    pub id: String,
    pub user_id: String,
    pub title: String,
    pub is_completed: bool,
    pub status: String,
    pub description: String,
    pub subtasks: Vec<TaskSubtask>,
    pub tags: Vec<String>,
    pub due_date: Option<String>,
    pub priority: String,
    pub recurrence: Option<String>,
    pub linked_note_id: Option<String>,
    pub sort_order: Option<f64>,
    pub completed_at: Option<i64>,
    pub created_at: Option<i64>,
    pub updated_at: Option<i64>,
}

pub fn map_task_row(row: TaskRow) -> TaskDto {
    let priority = match row.priority.as_deref() {
        Some("low") => "low",
        Some("high") => "high",
        _ => "medium",
    };
    let status = if row.is_completed.unwrap_or(0) != 0 {
        "done"
    } else if row.status.as_deref() == Some("in_progress") {
        "in_progress"
    } else {
        "todo"
    };
    let is_completed = status == "done";
    let recurrence = row
        .recurrence
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| matches!(s.as_str(), "daily" | "weekly" | "monthly"));
    let linked_note_id = row
        .linked_note_id
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    TaskDto {
        id: row.id,
        user_id: row.user_id,
        title: row.title.unwrap_or_default(),
        is_completed,
        status: status.to_string(),
        description: row.description.unwrap_or_default(),
        subtasks: safe_json_parse(row.subtasks_json.as_deref(), Vec::new()),
        tags: safe_json_parse(row.tags_json.as_deref(), Vec::new()),
        due_date: row.due_date,
        priority: priority.to_string(),
        recurrence,
        linked_note_id,
        sort_order: row.sort_order,
        completed_at: row.completed_at,
        created_at: row.created_at,
        updated_at: row.updated_at,
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct AppConfigRow {
    pub doc_id: String,
    #[serde(default)]
    pub data_json: Option<String>,
    #[serde(default)]
    pub updated_by: Option<String>,
    #[serde(default)]
    pub updated_at: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SkillRow {
    pub id: String,
    pub slug: String,
    pub name: String,
    pub repo_url: String,
    #[serde(default)]
    pub skill_md_url: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub category: Option<String>,
    #[serde(default)]
    pub tags_json: Option<String>,
    #[serde(default)]
    pub cached_skill_md: Option<String>,
    #[serde(default)]
    pub default_selected: Option<i64>,
    #[serde(default)]
    pub created_by: Option<String>,
    #[serde(default)]
    pub created_at: Option<i64>,
    #[serde(default)]
    pub updated_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillDto {
    pub id: String,
    pub slug: String,
    pub name: String,
    pub repo_url: String,
    pub skill_md_url: Option<String>,
    pub description: String,
    pub category: String,
    pub tags: Vec<String>,
    pub cached_skill_md: String,
    pub default_selected: bool,
    pub created_by: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

pub fn map_skill_row(row: SkillRow) -> SkillDto {
    SkillDto {
        id: row.id,
        slug: row.slug,
        name: row.name,
        repo_url: row.repo_url,
        skill_md_url: row.skill_md_url,
        description: row.description.unwrap_or_default(),
        category: row.category.unwrap_or_else(|| "general".to_string()),
        tags: safe_json_parse(row.tags_json.as_deref(), Vec::new()),
        cached_skill_md: row.cached_skill_md.unwrap_or_default(),
        default_selected: row.default_selected.unwrap_or(0) != 0,
        created_by: row.created_by,
        created_at: row.created_at.unwrap_or(0),
        updated_at: row.updated_at.unwrap_or(0),
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct StorageFolderRow {
    pub id: String,
    pub user_id: String,
    pub name: String,
    #[serde(default)]
    pub parent_id: Option<String>,
    #[serde(default)]
    pub machine_id: Option<String>,
    #[serde(default)]
    pub machine_name: Option<String>,
    #[serde(default)]
    pub scope: Option<String>,
    #[serde(default)]
    pub created_at: Option<i64>,
    #[serde(default)]
    pub updated_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageFolderDto {
    pub id: String,
    pub user_id: String,
    pub name: String,
    pub parent_id: Option<String>,
    pub machine_id: Option<String>,
    pub machine_name: Option<String>,
    pub scope: String,
    pub created_at: i64,
    pub updated_at: i64,
}

pub fn map_storage_folder_row(row: StorageFolderRow) -> StorageFolderDto {
    StorageFolderDto {
        id: row.id,
        user_id: row.user_id,
        name: row.name,
        parent_id: row.parent_id,
        machine_id: row.machine_id,
        machine_name: row.machine_name,
        scope: row.scope.unwrap_or_else(|| "manual".to_string()),
        created_at: row.created_at.unwrap_or(0),
        updated_at: row.updated_at.unwrap_or(0),
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct StorageFileRow {
    pub id: String,
    pub user_id: String,
    #[serde(default)]
    pub folder_id: Option<String>,
    pub file_key: String,
    pub file_name: String,
    pub mime_type: String,
    #[serde(default)]
    pub size_bytes: Option<i64>,
    #[serde(default)]
    pub source_type: Option<String>,
    #[serde(default)]
    pub storage_provider: Option<String>,
    #[serde(default)]
    pub machine_id: Option<String>,
    #[serde(default)]
    pub machine_name: Option<String>,
    #[serde(default)]
    pub upload_scope: Option<String>,
    #[serde(default)]
    pub note_id: Option<String>,
    #[serde(default)]
    pub is_starred: Option<i64>,
    #[serde(default)]
    pub is_deleted: Option<i64>,
    #[serde(default)]
    pub deleted_at: Option<i64>,
    #[serde(default)]
    pub compressed_from_bytes: Option<i64>,
    #[serde(default)]
    pub tags_json: Option<String>,
    #[serde(default)]
    pub created_at: Option<i64>,
    #[serde(default)]
    pub updated_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageFileDto {
    pub id: String,
    pub user_id: String,
    pub folder_id: Option<String>,
    pub file_key: String,
    pub key: String,
    pub file_name: String,
    pub mime_type: String,
    pub size_bytes: i64,
    pub source_type: String,
    pub storage_provider: String,
    pub machine_id: Option<String>,
    pub machine_name: Option<String>,
    pub upload_scope: String,
    pub note_id: Option<String>,
    pub is_starred: bool,
    pub is_deleted: bool,
    pub deleted_at: Option<i64>,
    pub compressed_from_bytes: Option<i64>,
    pub tags: Vec<String>,
    pub url: String,
    pub created_at: i64,
    pub updated_at: i64,
}

pub fn map_storage_file_row(row: StorageFileRow) -> StorageFileDto {
    let url = format!("/api/files/{}", encode_key_for_url(&row.file_key));
    let source_type = row.source_type.unwrap_or_else(|| "storage".to_string());
    let upload_scope = row.upload_scope.unwrap_or_else(|| {
        if source_type == "windows-sync" {
            "sync".to_string()
        } else {
            "manual".to_string()
        }
    });
    StorageFileDto {
        id: row.id,
        user_id: row.user_id,
        folder_id: row.folder_id,
        key: row.file_key.clone(),
        file_key: row.file_key,
        file_name: row.file_name,
        mime_type: row.mime_type,
        size_bytes: row.size_bytes.unwrap_or(0),
        source_type,
        storage_provider: row.storage_provider.unwrap_or_else(|| "d1".to_string()),
        machine_id: row.machine_id,
        machine_name: row.machine_name,
        upload_scope,
        note_id: row.note_id,
        is_starred: row.is_starred.unwrap_or(0) != 0,
        is_deleted: row.is_deleted.unwrap_or(0) != 0,
        deleted_at: row.deleted_at,
        compressed_from_bytes: row.compressed_from_bytes,
        tags: safe_json_parse(row.tags_json.as_deref(), Vec::new()),
        url,
        created_at: row.created_at.unwrap_or(0),
        updated_at: row.updated_at.unwrap_or(0),
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageQuotaDto {
    pub backend: String,
    pub used_bytes: i64,
    pub limit_bytes: i64,
    pub remaining_bytes: i64,
    pub used_percent: f64,
    pub warn_percent: f64,
    pub block_percent: f64,
    pub quota_status: String,
    pub file_count: i64,
    pub user_used_bytes: i64,
    pub user_file_count: i64,
    pub max_file_bytes: i64,
    pub telegram_threshold_bytes: i64,
    pub telegram_configured: bool,
    pub can_upload: bool,
    pub can_windows_sync: bool,
}

pub fn build_storage_quota_dto(
    used_bytes: i64,
    file_count: i64,
    user_used_bytes: i64,
    user_file_count: i64,
    has_r2: bool,
    telegram_threshold_bytes: i64,
    telegram_configured: bool,
    user: &AuthUser,
) -> StorageQuotaDto {
    let safe_used = used_bytes.max(0);
    let safe_count = file_count.max(0);
    let safe_user_used = user_used_bytes.max(0);
    let safe_user_count = user_file_count.max(0);
    let limit_bytes = if has_r2 {
        R2_LIMIT_BYTES
    } else {
        D1_LIMIT_BYTES
    };
    let remaining_bytes = (limit_bytes - safe_used).max(0);
    let used_percent = if limit_bytes > 0 {
        let pct = ((safe_used as f64 / limit_bytes as f64) * 10000.0).round() / 100.0;
        pct.min(100.0)
    } else {
        0.0
    };
    StorageQuotaDto {
        backend: if has_r2 { "r2" } else { "d1" }.to_string(),
        used_bytes: safe_used,
        limit_bytes,
        remaining_bytes,
        used_percent,
        warn_percent: QUOTA_WARN_PERCENT,
        block_percent: QUOTA_BLOCK_PERCENT,
        quota_status: compute_quota_status(used_percent).to_string(),
        file_count: safe_count,
        user_used_bytes: safe_user_used,
        user_file_count: safe_user_count,
        max_file_bytes: if has_r2 {
            MAX_R2_UPLOAD_BYTES
        } else {
            MAX_D1_FALLBACK_BYTES
        },
        telegram_threshold_bytes,
        telegram_configured,
        can_upload: user.is_staff() || user.permissions.storage_upload,
        can_windows_sync: user.is_staff() || user.permissions.windows_sync,
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct ChatRoomRow {
    pub id: String,
    #[serde(rename = "type")]
    pub room_type: String,
    pub name: String,
    pub owner_id: String,
    #[serde(default)]
    pub created_at: Option<i64>,
    #[serde(default)]
    pub updated_at: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ChatMessageRow {
    pub id: String,
    pub room_id: String,
    pub sender_id: String,
    pub sender_name: String,
    #[serde(default)]
    pub text: Option<String>,
    #[serde(default)]
    pub reply_to_id: Option<String>,
    #[serde(default)]
    pub created_at: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ChatAttachmentRow {
    pub id: String,
    pub message_id: String,
    pub room_id: String,
    pub storage_type: String,
    #[serde(default)]
    pub r2_key: Option<String>,
    #[serde(default)]
    pub telegram_manifest_json: Option<String>,
    pub file_name: String,
    pub mime_type: String,
    #[serde(default)]
    pub size_bytes: Option<i64>,
    #[serde(default)]
    pub created_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatAttachmentDto {
    pub id: String,
    pub message_id: String,
    pub room_id: String,
    pub storage_type: String,
    pub r2_key: Option<String>,
    pub telegram_manifest: Option<Value>,
    pub file_name: String,
    pub mime_type: String,
    pub size_bytes: i64,
    pub created_at: i64,
}

pub fn map_chat_attachment_row(row: ChatAttachmentRow) -> ChatAttachmentDto {
    let telegram_manifest = row
        .telegram_manifest_json
        .as_deref()
        .and_then(|raw| serde_json::from_str::<Value>(raw).ok());
    ChatAttachmentDto {
        id: row.id,
        message_id: row.message_id,
        room_id: row.room_id,
        storage_type: row.storage_type,
        r2_key: row.r2_key,
        telegram_manifest,
        file_name: row.file_name,
        mime_type: row.mime_type,
        size_bytes: row.size_bytes.unwrap_or(0),
        created_at: row.created_at.unwrap_or(0),
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct CountRow {
    #[serde(default)]
    pub c: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct QuotaStatsRow {
    #[serde(default)]
    pub used_bytes: Option<i64>,
    #[serde(default)]
    pub file_count: Option<i64>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn sample_user_row(role: &str, can_upload: i64) -> UserRow {
        UserRow {
            uid: "u-1".to_string(),
            email: "user@example.com".to_string(),
            password_hash: Some("h".to_string()),
            password_salt: Some("s".to_string()),
            must_change_password: Some(0),
            display_name: Some("User".to_string()),
            photo_url: None,
            role: Some(role.to_string()),
            status: Some("approved".to_string()),
            can_upload: Some(can_upload),
            permissions_json: None,
            gemini_api_key: None,
            preferences_json: None,
            preferences_updated_at: None,
            token_version: Some(1),
            created_at: Some(1),
            updated_at: Some(1),
        }
    }

    #[test]
    fn note_editor_acl_enforces_immutable_fields() {
        let mut perms = BTreeMap::new();
        perms.insert("editor@example.com".to_string(), "edit".to_string());
        perms.insert("viewer@example.com".to_string(), "view".to_string());

        let existing = NoteDto {
            id: "n-1".to_string(),
            user_id: "owner-1".to_string(),
            title: "Title".to_string(),
            content: "<p>Body</p>".to_string(),
            content_truncated: false,
            folder_id: Some("folder-1".to_string()),
            tags: vec![],
            is_pinned: false,
            is_favorite: false,
            note_type: "note".to_string(),
            word_count: 1,
            color: None,
            is_deleted: false,
            is_shared: false,
            shared_with: vec![
                "editor@example.com".to_string(),
                "viewer@example.com".to_string(),
            ],
            shared_permissions: perms,
            last_edited_by: None,
            created_at: Some(1),
            updated_at: Some(1),
            deleted_at: None,
            order: Some(1.0),
            history: vec![],
            attachments: vec![],
        };

        let ok_patch = json!({ "title": "Updated", "content": "<p>Hi</p>" });
        assert_eq!(
            validate_note_update_acl(
                &existing,
                ok_patch.as_object().unwrap(),
                "editor-uid",
                "editor@example.com"
            ),
            Ok(AccessRole::Edit)
        );

        for bad_patch in [
            json!({ "isDeleted": true }),
            json!({ "deletedAt": 1700000000000_i64 }),
            json!({ "isShared": true }),
            json!({ "folderId": "folder-2" }),
            json!({ "sharedWith": [] }),
            json!({ "sharedPermissions": { "viewer@example.com": "edit" } }),
            json!({ "userId": "editor-uid" }),
        ] {
            assert!(
                validate_note_update_acl(
                    &existing,
                    bad_patch.as_object().unwrap(),
                    "editor-uid",
                    "editor@example.com"
                )
                .is_err(),
                "expected Err for {bad_patch}"
            );
        }

        // Viewer cannot edit at all
        let viewer_patch = json!({ "title": "Hack" });
        assert!(validate_note_update_acl(
            &existing,
            viewer_patch.as_object().unwrap(),
            "viewer-uid",
            "viewer@example.com"
        )
        .is_err());

        // Owner can mutate share/delete/folder, but not userId
        let owner_ok = json!({ "isDeleted": true, "isShared": true, "folderId": null });
        assert_eq!(
            validate_note_update_acl(
                &existing,
                owner_ok.as_object().unwrap(),
                "owner-1",
                "owner@example.com"
            ),
            Ok(AccessRole::Owner)
        );
        let owner_bad = json!({ "userId": "other" });
        assert!(validate_note_update_acl(
            &existing,
            owner_bad.as_object().unwrap(),
            "owner-1",
            "owner@example.com"
        )
        .is_err());
    }

    #[test]
    fn upload_permission_enforces_admin_and_can_upload() {
        let denied = map_user_row(sample_user_row("user", 0));
        assert!(!denied.can_upload);
        let err = require_upload_permission(&denied).unwrap_err();
        assert_eq!(err.status(), 403);

        let allowed = map_user_row(sample_user_row("user", 1));
        assert!(allowed.can_upload);
        assert!(require_upload_permission(&allowed).is_ok());

        let admin = map_user_row(sample_user_row("admin", 0));
        assert!(admin.can_upload);
        assert!(require_upload_permission(&admin).is_ok());
    }

    #[test]
    fn sanitize_filename_and_count_words_behavior() {
        assert_eq!(sanitize_filename("../../evil/file name (1).pdf"), "file_name_1_.pdf");
        assert_eq!(sanitize_filename("___secret.txt"), "secret.txt");
        assert_eq!(sanitize_filename("///"), "file");
        assert_eq!(sanitize_filename(&"a".repeat(200)).len(), 120);

        assert_eq!(count_words("<p>Hello&nbsp;world</p>  <div>test</div>"), 3);
        assert_eq!(count_words("<p>   &nbsp; </p>"), 0);
    }

    #[test]
    fn auth_user_serializes_photo_url_camel_case_exact() {
        let user = map_user_row(sample_user_row("user", 1));
        let json = serde_json::to_value(&user).unwrap();
        assert!(json.get("photoURL").is_some());
        assert!(json.get("photoUrl").is_none());
        assert!(json.get("canUpload").is_some());
        assert!(json.get("mustChangePassword").is_some());
        assert!(json.get("permissions").is_some());
    }

    #[test]
    fn user_permissions_mapping_and_feature_guards() {
        // Legacy user without permissions_json inherits can_upload for storageUpload & windowsSync
        let legacy_denied = map_user_row(sample_user_row("user", 0));
        assert!(legacy_denied.permissions.notes);
        assert!(legacy_denied.permissions.chat);
        assert!(legacy_denied.permissions.skills);
        assert!(legacy_denied.permissions.storage);
        assert!(!legacy_denied.permissions.storage_upload);
        assert!(!legacy_denied.permissions.windows_sync);
        assert!(legacy_denied.permissions.ai);
        assert!(!legacy_denied.can_upload);

        assert!(require_feature_permission(&legacy_denied, FeaturePermission::Notes).is_ok());
        assert_eq!(
            require_feature_permission(&legacy_denied, FeaturePermission::StorageUpload)
                .unwrap_err()
                .status(),
            403
        );
        assert_eq!(
            require_feature_permission(&legacy_denied, FeaturePermission::WindowsSync)
                .unwrap_err()
                .status(),
            403
        );

        // Admin always gets all_true regardless of permissions_json or can_upload
        let mut admin_row = sample_user_row("admin", 0);
        admin_row.permissions_json = Some(r#"{"notes":false,"ai":false}"#.to_string());
        let admin = map_user_row(admin_row);
        assert_eq!(admin.permissions, UserPermissions::all_true());
        assert!(admin.can_upload);
        assert!(require_feature_permission(&admin, FeaturePermission::Notes).is_ok());
        assert!(require_feature_permission(&admin, FeaturePermission::Ai).is_ok());
        assert!(require_feature_permission(&admin, FeaturePermission::WindowsSync).is_ok());

        // Granular JSON overrides legacy defaults and syncs can_upload
        let mut custom_row = sample_user_row("user", 1);
        custom_row.permissions_json = Some(
            r#"{"notes":false,"chat":true,"skills":false,"storage":true,"storageUpload":false,"windowsSync":true,"githubTrending":false,"ai":false}"#
                .to_string(),
        );
        let custom = map_user_row(custom_row);
        assert!(!custom.can_upload);
        assert_eq!(
            require_feature_permission(&custom, FeaturePermission::Notes)
                .unwrap_err()
                .status(),
            403
        );
        assert!(require_feature_permission(&custom, FeaturePermission::Chat).is_ok());
        assert_eq!(
            require_feature_permission(&custom, FeaturePermission::Skills)
                .unwrap_err()
                .status(),
            403
        );
        assert!(require_feature_permission(&custom, FeaturePermission::Storage).is_ok());
        assert_eq!(
            require_feature_permission(&custom, FeaturePermission::StorageUpload)
                .unwrap_err()
                .status(),
            403
        );
        assert!(require_feature_permission(&custom, FeaturePermission::WindowsSync).is_ok());
        assert_eq!(
            require_feature_permission(&custom, FeaturePermission::Ai)
                .unwrap_err()
                .status(),
            403
        );
    }

    #[test]
    fn collect_descendant_folder_ids_handles_nesting_cycles_and_overlapping_roots() {
        let folders = vec![
            ("root-a".to_string(), None),
            ("child-1".to_string(), Some("root-a".to_string())),
            ("child-2".to_string(), Some("root-a".to_string())),
            ("grand-1".to_string(), Some("child-1".to_string())),
            ("sibling".to_string(), None),
            ("sibling-child".to_string(), Some("sibling".to_string())),
            // Cycle: cyc-a <-> cyc-b
            ("cyc-a".to_string(), Some("cyc-b".to_string())),
            ("cyc-b".to_string(), Some("cyc-a".to_string())),
        ];

        // 3-level nested tree, disjoint sibling excluded
        let collected = collect_descendant_folder_ids(&["root-a".to_string()], &folders);
        assert_eq!(collected, vec!["root-a", "child-1", "child-2", "grand-1"]);

        // Overlapping roots [root-a, child-1, missing] deduplicate cleanly
        let batch = collect_descendant_folder_ids(
            &[
                "root-a".to_string(),
                "child-1".to_string(),
                "missing".to_string(),
            ],
            &folders,
        );
        assert_eq!(batch, vec!["root-a", "child-1", "child-2", "grand-1"]);

        // Cycle safety
        let cyc = collect_descendant_folder_ids(&["cyc-a".to_string()], &folders);
        assert_eq!(cyc, vec!["cyc-a", "cyc-b"]);
    }

    #[test]
    fn has_note_version_conflict_protects_concurrent_edits() {
        assert!(!has_note_version_conflict(Some(1000), None, false, true));
        assert!(!has_note_version_conflict(None, Some(1000), false, true));
        assert!(!has_note_version_conflict(Some(1000), Some(1000), false, true));
        assert!(has_note_version_conflict(Some(2000), Some(1000), false, true));
        assert!(!has_note_version_conflict(Some(2000), Some(1000), true, true));
        assert!(!has_note_version_conflict(Some(2000), Some(1000), false, false));
    }

    #[test]
    fn untouched_owned_note_and_noop_patch_avoid_false_conflict() {
        let base_note = NoteDto {
            id: "n-1".to_string(),
            user_id: "owner-1".to_string(),
            title: "Hello".to_string(),
            content: "<p>Body</p>".to_string(),
            content_truncated: false,
            folder_id: None,
            tags: vec![],
            is_pinned: false,
            is_favorite: false,
            note_type: "note".to_string(),
            word_count: 1,
            color: None,
            is_deleted: false,
            is_shared: false,
            shared_with: vec![],
            shared_permissions: BTreeMap::new(),
            last_edited_by: None,
            created_at: Some(1000),
            updated_at: Some(1000),
            deleted_at: None,
            order: Some(1.0),
            history: vec![],
            attachments: vec![],
        };

        assert!(is_untouched_owned_note(&base_note, "owner-1"));
        assert!(!is_untouched_owned_note(&base_note, ""));
        assert!(!is_untouched_owned_note(&base_note, "other-user"));

        let mut edited_by_other = base_note.clone();
        edited_by_other.last_edited_by = Some("collab@example.com".to_string());
        assert!(!is_untouched_owned_note(&edited_by_other, "owner-1"));

        let mut updated_later = base_note.clone();
        updated_later.updated_at = Some(2000);
        assert!(!is_untouched_owned_note(&updated_later, "owner-1"));

        let mut missing_created = base_note.clone();
        missing_created.created_at = None;
        assert!(!is_untouched_owned_note(&missing_created, "owner-1"));

        assert!(is_noop_content_patch(
            &base_note,
            "Hello",
            "<p>Body</p>",
            "note"
        ));
        assert!(!is_noop_content_patch(
            &base_note,
            "Changed",
            "<p>Body</p>",
            "note"
        ));
        assert!(!is_noop_content_patch(
            &base_note,
            "Hello",
            "<p>Changed</p>",
            "note"
        ));
        assert!(!is_noop_content_patch(
            &base_note,
            "Hello",
            "<p>Body</p>",
            "task"
        ));
    }

    #[test]
    fn should_push_note_history_coalesces_within_five_minutes_per_editor() {
        let entry = NoteHistoryEntry {
            title: "v1".to_string(),
            content: "<p>v1</p>".to_string(),
            folder_id: None,
            tags: vec![],
            note_type: "note".to_string(),
            word_count: 1,
            color: None,
            is_shared: None,
            edited_by: Some("alice@example.com".to_string()),
            updated_at: Some(1_000_000),
            saved_at: 1_000_000,
        };
        assert!(should_push_note_history(
            &[],
            Some("alice@example.com"),
            Some("alice@example.com"),
            1_000_000,
            false
        ));
        assert!(!should_push_note_history(
            std::slice::from_ref(&entry),
            Some("Alice@Example.com"),
            Some("alice@example.com"),
            1_000_000 + NOTE_HISTORY_MERGE_WINDOW_MS - 1,
            false
        ));
        assert!(should_push_note_history(
            std::slice::from_ref(&entry),
            Some("alice@example.com"),
            Some("alice@example.com"),
            1_000_000 + NOTE_HISTORY_MERGE_WINDOW_MS,
            false
        ));
        assert!(should_push_note_history(
            std::slice::from_ref(&entry),
            Some("alice@example.com"),
            Some("bob@example.com"),
            1_000_000 + 30_000,
            false
        ));
        assert!(should_push_note_history(
            std::slice::from_ref(&entry),
            Some("alice@example.com"),
            Some("alice@example.com"),
            1_000_000 + 10_000,
            true
        ));
    }

    #[test]
    fn should_push_note_history_from_latest_matches_coalescing_rules() {
        assert!(should_push_note_history_from_latest(
            None,
            Some("alice@example.com"),
            Some("alice@example.com"),
            1_000_000,
            false
        ));
        assert!(!should_push_note_history_from_latest(
            Some(1_000_000),
            Some("Alice@Example.com"),
            Some("alice@example.com"),
            1_000_000 + NOTE_HISTORY_MERGE_WINDOW_MS - 1,
            false
        ));
        assert!(should_push_note_history_from_latest(
            Some(1_000_000),
            Some("alice@example.com"),
            Some("alice@example.com"),
            1_000_000 + NOTE_HISTORY_MERGE_WINDOW_MS,
            false
        ));
        assert!(should_push_note_history_from_latest(
            Some(1_000_000),
            Some("alice@example.com"),
            Some("bob@example.com"),
            1_000_000 + 15_000,
            false
        ));
        assert!(should_push_note_history_from_latest(
            Some(1_000_000),
            Some("alice@example.com"),
            Some("alice@example.com"),
            1_000_000 + 15_000,
            true
        ));
    }

    #[test]
    fn test_escape_sql_like() {
        assert_eq!(escape_sql_like(r"a%b_c\d"), r"a\%b\_c\\d");
        assert_eq!(escape_sql_like("plain"), "plain");
    }

    #[test]
    fn sub_admin_role_helpers_permissions_and_normalization() {
        let admin = map_user_row(sample_user_row("admin", 0));
        assert!(admin.is_admin());
        assert!(!admin.is_sub_admin());
        assert!(admin.is_staff());
        assert_eq!(admin.permissions, UserPermissions::all_true());

        let mut sub_row = sample_user_row("sub_admin", 0);
        sub_row.permissions_json = Some(r#"{"notes":false,"buildTool":false}"#.to_string());
        let sub = map_user_row(sub_row);
        assert_eq!(sub.role, "sub_admin");
        assert!(!sub.is_admin());
        assert!(sub.is_sub_admin());
        assert!(sub.is_staff());
        assert_eq!(sub.permissions, UserPermissions {
            agent_workspace: false,
            ..UserPermissions::all_true()
        });
        assert!(matches!(
            require_feature_permission(&sub, FeaturePermission::AgentWorkspace),
            Err(AppError::Forbidden(_))
        ));
        for role in ["sub_admin", "user"] {
            let mut row = sample_user_row(role, 0);
            row.permissions_json = Some(r#"{"agentWorkspace":true}"#.to_string());
            let granted = map_user_row(row);
            assert!(require_feature_permission(&granted, FeaturePermission::AgentWorkspace).is_ok());
        }
        assert!(sub.can_upload);
        assert!(require_feature_permission(&sub, FeaturePermission::Notes).is_ok());
        assert!(require_feature_permission(&sub, FeaturePermission::BuildTool).is_ok());
        assert!(require_feature_permission(&sub, FeaturePermission::StorageUpload).is_ok());

        let quota = build_storage_quota_dto(0, 0, 0, 0, true, 5 * 1024 * 1024, false, &sub);
        assert!(quota.can_upload);
        assert!(quota.can_windows_sync);

        let unknown = map_user_row(sample_user_row("superadmin", 0));
        assert_eq!(unknown.role, "user");
        assert!(!unknown.is_admin());
        assert!(!unknown.is_sub_admin());
        assert!(!unknown.is_staff());
        assert!(!unknown.can_upload);

        // Primary admin email always normalizes to admin even if DB says sub_admin
        let mut primary_row = sample_user_row("sub_admin", 0);
        primary_row.email = PRIMARY_ADMIN_EMAIL.to_string();
        let primary = map_user_row(primary_row);
        assert_eq!(primary.role, "admin");
        assert!(primary.is_admin());
        assert!(primary.is_staff());
    }
}
