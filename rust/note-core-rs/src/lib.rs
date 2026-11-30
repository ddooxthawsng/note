//! JS bindings for `src/tools/notes/utils/noteCorePure.ts`: generated from the signatures in `port.rs` by rust-anything.
//! Regenerate with `rust-anything refresh` after changing them.

use wasm_bindgen::prelude::*;

pub mod port;

/// `normalizeEmail`.
fn normalize_email_inner(email: String) -> Result<String, String> {
    let out = port::normalize_email(email)?;
    Ok(out)
}

#[wasm_bindgen(js_name = "normalizeEmail")]
pub fn normalize_email(email: String) -> Result<String, JsError> {
    normalize_email_inner(email).map_err(|e| JsError::new(&e))
}

/// `canEditRole`.
fn can_edit_role_inner(role: String) -> Result<bool, String> {
    let out = port::can_edit_role(role)?;
    Ok(out)
}

#[wasm_bindgen(js_name = "canEditRole")]
pub fn can_edit_role(role: String) -> Result<bool, JsError> {
    can_edit_role_inner(role).map_err(|e| JsError::new(&e))
}

/// `canDeleteRole`.
fn can_delete_role_inner(role: String) -> Result<bool, String> {
    let out = port::can_delete_role(role)?;
    Ok(out)
}

#[wasm_bindgen(js_name = "canDeleteRole")]
pub fn can_delete_role(role: String) -> Result<bool, JsError> {
    can_delete_role_inner(role).map_err(|e| JsError::new(&e))
}

/// `canManageShareRole`.
fn can_manage_share_role_inner(role: String) -> Result<bool, String> {
    let out = port::can_manage_share_role(role)?;
    Ok(out)
}

#[wasm_bindgen(js_name = "canManageShareRole")]
pub fn can_manage_share_role(role: String) -> Result<bool, JsError> {
    can_manage_share_role_inner(role).map_err(|e| JsError::new(&e))
}

/// `resolveAccessRoleJson`.
fn resolve_access_role_json_inner(
    owner_id: String,
    shared_with_json: String,
    shared_permissions_json: String,
    user_id: String,
    user_email: String,
) -> Result<String, String> {
    let out = port::resolve_access_role_json(
        owner_id,
        shared_with_json,
        shared_permissions_json,
        user_id,
        user_email,
    )?;
    Ok(out)
}

#[wasm_bindgen(js_name = "resolveAccessRoleJson")]
pub fn resolve_access_role_json(
    owner_id: String,
    shared_with_json: String,
    shared_permissions_json: String,
    user_id: String,
    user_email: String,
) -> Result<String, JsError> {
    resolve_access_role_json_inner(
        owner_id,
        shared_with_json,
        shared_permissions_json,
        user_id,
        user_email,
    )
    .map_err(|e| JsError::new(&e))
}

/// `normalizeSharePayloadJson`.
fn normalize_share_payload_json_inner(
    shared_with_json: String,
    shared_permissions_json: String,
    owner_email: String,
) -> Result<String, String> {
    let out =
        port::normalize_share_payload_json(shared_with_json, shared_permissions_json, owner_email)?;
    Ok(out)
}

#[wasm_bindgen(js_name = "normalizeSharePayloadJson")]
pub fn normalize_share_payload_json(
    shared_with_json: String,
    shared_permissions_json: String,
    owner_email: String,
) -> Result<String, JsError> {
    normalize_share_payload_json_inner(shared_with_json, shared_permissions_json, owner_email)
        .map_err(|e| JsError::new(&e))
}

/// `buildInheritedFolderShareJson`.
fn build_inherited_folder_share_json_inner(
    folder_owner_email: String,
    folder_shared_with_json: String,
    folder_shared_permissions_json: String,
    creator_email: String,
) -> Result<String, String> {
    let out = port::build_inherited_folder_share_json(
        folder_owner_email,
        folder_shared_with_json,
        folder_shared_permissions_json,
        creator_email,
    )?;
    Ok(out)
}

#[wasm_bindgen(js_name = "buildInheritedFolderShareJson")]
pub fn build_inherited_folder_share_json(
    folder_owner_email: String,
    folder_shared_with_json: String,
    folder_shared_permissions_json: String,
    creator_email: String,
) -> Result<String, JsError> {
    build_inherited_folder_share_json_inner(
        folder_owner_email,
        folder_shared_with_json,
        folder_shared_permissions_json,
        creator_email,
    )
    .map_err(|e| JsError::new(&e))
}

/// `extractHtmlPreview`.
fn extract_html_preview_inner(html: String) -> Result<String, String> {
    let out = port::extract_html_preview(html)?;
    Ok(out)
}

#[wasm_bindgen(js_name = "extractHtmlPreview")]
pub fn extract_html_preview(html: String) -> Result<String, JsError> {
    extract_html_preview_inner(html).map_err(|e| JsError::new(&e))
}

/// `countWordsPure`.
fn count_words_pure_inner(html: String) -> Result<f64, String> {
    let out = port::count_words_pure(html)?;
    Ok(out)
}

#[wasm_bindgen(js_name = "countWordsPure")]
pub fn count_words_pure(html: String) -> Result<f64, JsError> {
    count_words_pure_inner(html).map_err(|e| JsError::new(&e))
}

/// `filterAndSortNoteIdsJson`.
fn filter_and_sort_note_ids_json_inner(
    notes_json: String,
    search: String,
    sort_by: String,
    now_ms: f64,
) -> Result<String, String> {
    let out = port::filter_and_sort_note_ids_json(notes_json, search, sort_by, now_ms)?;
    Ok(out)
}

#[wasm_bindgen(js_name = "filterAndSortNoteIdsJson")]
pub fn filter_and_sort_note_ids_json(
    notes_json: String,
    search: String,
    sort_by: String,
    now_ms: f64,
) -> Result<String, JsError> {
    filter_and_sort_note_ids_json_inner(notes_json, search, sort_by, now_ms)
        .map_err(|e| JsError::new(&e))
}

/// `sortFolderIdsJson`.
fn sort_folder_ids_json_inner(folders_json: String) -> Result<String, String> {
    let out = port::sort_folder_ids_json(folders_json)?;
    Ok(out)
}

#[wasm_bindgen(js_name = "sortFolderIdsJson")]
pub fn sort_folder_ids_json(folders_json: String) -> Result<String, JsError> {
    sort_folder_ids_json_inner(folders_json).map_err(|e| JsError::new(&e))
}

/// `computeFolderInsertOrder`.
fn compute_folder_insert_order_inner(
    sibling_orders_json: String,
    target_index: f64,
    after: bool,
    fallback_now: f64,
) -> Result<f64, String> {
    let out =
        port::compute_folder_insert_order(sibling_orders_json, target_index, after, fallback_now)?;
    Ok(out)
}

#[wasm_bindgen(js_name = "computeFolderInsertOrder")]
pub fn compute_folder_insert_order(
    sibling_orders_json: String,
    target_index: f64,
    after: bool,
    fallback_now: f64,
) -> Result<f64, JsError> {
    compute_folder_insert_order_inner(sibling_orders_json, target_index, after, fallback_now)
        .map_err(|e| JsError::new(&e))
}
