mod helpers;
pub use helpers::*;

use serde_json::{Map, Value};
use worker::{Env, Headers, Method, Request, RequestInit, Response};

use crate::auth::{authenticate, authenticate_staff, try_authenticate};
use crate::crypto::{encrypt_secret_with_aad, get_app_enc_keys, is_encrypted_secret, sha256_hex};
use crate::domain::{
    generate_id, require_feature_permission, safe_json_parse, FeaturePermission,
};
use crate::error::AppError;
use crate::http::{
    d1_bool, d1_i64, d1_opt_str, d1_str, decode_uri_component, etag_json_response,
    is_etag_match, json_response, json_response_with_headers, make_weak_etag, now_ms,
    read_json_body,
};
use crate::notes::broadcast_build_template_event;

pub async fn handle_build_routes(
    req: &mut Request,
    env: &Env,
    pathname: &str,
) -> Result<Option<Response>, AppError> {
    if !pathname.starts_with("/api/build") {
        return Ok(None);
    }

    let method = req.method();
    let db = env.d1("DB")?;

    // ------------------------------------------------------------------------
    // 1. WebSocket Endpoints
    // ------------------------------------------------------------------------
    if pathname == "/api/build/ws" && method == Method::Get {
        let user = crate::auth::authenticate_ws(req, env, pathname, true).await?;
        require_feature_permission(&user, FeaturePermission::BuildTool)?;
        let is_ws = req
            .headers()
            .get("Upgrade")?
            .map(|v| v.eq_ignore_ascii_case("websocket"))
            .unwrap_or(false);
        if !is_ws {
            return Err(AppError::UpgradeRequired(
                "Expected WebSocket Upgrade header".to_string(),
            ));
        }
        let ns = env.durable_object("CHAT_ROOM")?;
        let stub = ns.get_by_name(&format!("build-hub:{}", user.uid))?;
        let headers = crate::http::build_internal_ws_headers(
            req,
            &[
                ("X-Room-Kind", "build-hub"),
                ("X-Client-Kind", "web"),
                ("X-User-Id", &user.uid),
                ("X-User-Name", &user_display_name(&user)),
                ("X-User-Email", &user.email),
                ("X-User-Role", &user.role),
            ],
        )?;
        let mut init = RequestInit::new();
        init.with_method(Method::Get);
        init.with_headers(headers);
        let do_req = Request::new_with_init("https://do/ws", &init)?;
        return Ok(Some(stub.fetch_with_request(do_req).await?));
    }

    if pathname == "/api/build/agent/ws" && method == Method::Get {
        // Strictly header-only machine token (rejects query-string tokens!)
        let (user, profile) = authenticate_machine_token(req, env, &db).await?;
        let is_ws = req
            .headers()
            .get("Upgrade")?
            .map(|v| v.eq_ignore_ascii_case("websocket"))
            .unwrap_or(false);
        if !is_ws {
            return Err(AppError::UpgradeRequired(
                "Expected WebSocket Upgrade header".to_string(),
            ));
        }
        let now = now_ms();
        if should_update_profile_last_seen(profile.last_seen_at, now) {
            let _ = db
                .prepare("UPDATE build_profiles SET last_seen_at = ? WHERE id = ?")
                .bind(&[d1_i64(now), d1_str(&profile.id)])?
                .run()
                .await;
        }

        let ns = env.durable_object("CHAT_ROOM")?;
        let stub = ns.get_by_name(&format!("build-hub:{}", user.uid))?;
        let headers = crate::http::build_internal_ws_headers(
            req,
            &[
                ("X-Room-Kind", "build-hub"),
                ("X-Client-Kind", "agent"),
                ("X-User-Id", &user.uid),
                ("X-User-Name", &user_display_name(&user)),
                ("X-Profile-Id", &profile.id),
                ("X-Machine-Name", &profile.name),
                ("X-Hostname", profile.hostname.as_deref().unwrap_or("")),
                ("X-Platform", profile.platform.as_deref().unwrap_or("")),
            ],
        )?;
        let mut init = RequestInit::new();
        init.with_method(Method::Get);
        init.with_headers(headers);
        let do_req = Request::new_with_init("https://do/ws", &init)?;
        return Ok(Some(stub.fetch_with_request(do_req).await?));
    }

    if let Some(rest) = pathname.strip_prefix("/api/build/template/") {
        if let Some(raw_note_id) = rest.strip_suffix("/ws") {
            if !raw_note_id.is_empty() && !raw_note_id.contains('/') && method == Method::Get {
                let user = crate::auth::authenticate_ws(req, env, pathname, true).await?;
                require_feature_permission(&user, FeaturePermission::BuildTool)?;
                let is_ws = req
                    .headers()
                    .get("Upgrade")?
                    .map(|v| v.eq_ignore_ascii_case("websocket"))
                    .unwrap_or(false);
                if !is_ws {
                    return Err(AppError::UpgradeRequired(
                        "Expected WebSocket Upgrade header".to_string(),
                    ));
                }
                let note_id = decode_uri_component(raw_note_id);
                let access_role_str = get_config_access_role_str(&db, &user, &note_id).await?;
                let ns = env.durable_object("CHAT_ROOM")?;
                let stub = ns.get_by_name(&format!("build-template:{note_id}"))?;
                let headers = crate::http::build_internal_ws_headers(
                    req,
                    &[
                        ("X-Room-Kind", "build-template"),
                        ("X-Client-Kind", "web"),
                        ("X-User-Id", &user.uid),
                        ("X-User-Name", &user_display_name(&user)),
                        ("X-User-Email", &user.email),
                        ("X-User-Role", &user.role),
                        ("X-Access-Role", access_role_str),
                    ],
                )?;
                let mut init = RequestInit::new();
                init.with_method(Method::Get);
                init.with_headers(headers);
                let do_req = Request::new_with_init("https://do/ws", &init)?;
                return Ok(Some(stub.fetch_with_request(do_req).await?));
            }
        }

        // Ultra-fast ETag/304 Pre-Build Version Check (~300B or 0B on 304)
        if let Some(raw_note_id) = rest.strip_suffix("/versions") {
            if !raw_note_id.is_empty() && !raw_note_id.contains('/') && method == Method::Get {
                let user = authenticate(req, env, false, true, false).await?;
                require_feature_permission(&user, FeaturePermission::BuildTool)?;
                let note_id = decode_uri_component(raw_note_id);
                let row = db
                    .prepare(
                        "SELECT id, user_id, type, is_shared, is_deleted, shared_with_json, shared_permissions_json, updated_at
                         FROM notes WHERE id = ?",
                    )
                    .bind(&[d1_str(&note_id)])?
                    .first::<NoteVersionsRow>(None)
                    .await?
                    .ok_or_else(|| AppError::NotFound("Template not found".to_string()))?;
                let acl_row = NoteAclRow {
                    id: row.id.clone(),
                    user_id: row.user_id,
                    r#type: row.r#type,
                    is_shared: row.is_shared,
                    is_deleted: row.is_deleted,
                    shared_with_json: row.shared_with_json,
                    shared_permissions_json: row.shared_permissions_json,
                };
                if !can_read_note_acl(&user, &acl_row) {
                    return Err(AppError::Forbidden("Forbidden".to_string()));
                }
                let updated_at = row.updated_at.unwrap_or(0);
                let seed = build_versions_etag_seed(&note_id, updated_at);
                let etag = make_weak_etag(&seed);
                let if_none_match = req.headers().get("If-None-Match")?;
                if is_etag_match(if_none_match.as_deref(), &etag) {
                    let headers = Headers::new();
                    crate::http::apply_cors(&headers)?;
                    headers.set("ETag", &etag)?;
                    return Ok(Some(
                        Response::builder()
                            .with_status(304)
                            .with_headers(headers)
                            .empty(),
                    ));
                }

                let content_row = db
                    .prepare("SELECT content FROM notes WHERE id = ?")
                    .bind(&[d1_str(&note_id)])?
                    .first::<NoteContentOnlyRow>(None)
                    .await?;
                let content = content_row.and_then(|r| r.content).unwrap_or_default();
                let mut vars_map = Map::new();
                let mut version_strategy: Option<String> = None;
                if let Ok(parsed) = serde_json::from_str::<Value>(&content) {
                    if let Some(strat) = parsed.get("versionStrategy").and_then(|v| v.as_str()) {
                        version_strategy = Some(strat.to_string());
                    }
                    if let Some(arr) = parsed.get("variables").and_then(|v| v.as_array()) {
                        for item in arr {
                            if let (Some(k), Some(v)) = (
                                item.get("key").and_then(|x| x.as_str()),
                                item.get("value").and_then(|x| x.as_str()),
                            ) {
                                vars_map.insert(k.to_string(), Value::String(v.to_string()));
                            }
                        }
                    }
                }
                return Ok(Some(etag_json_response(
                    req,
                    &serde_json::json!({
                        "noteId": note_id,
                        "updatedAt": updated_at,
                        "versionStrategy": version_strategy,
                        "variables": vars_map,
                    }),
                    &seed,
                    200,
                )?));
            }
        }
    }

    // ------------------------------------------------------------------------
    // 1b. Account Build Session Stop (supports navigator/fetch keepalive on pagehide)
    // ------------------------------------------------------------------------
    if pathname == "/api/build/session/stop" && method == Method::Post {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::BuildTool)?;
        let body: Value = read_json_body(req).await.unwrap_or(Value::Null);
        let payload = serde_json::json!({
            "runId": body.get("runId").cloned().unwrap_or(Value::Null),
            "runIds": body.get("runIds").cloned().unwrap_or(Value::Null),
            "profileId": body.get("profileId").cloned().unwrap_or(Value::Null),
            "originClientId": body.get("originClientId").cloned().unwrap_or(Value::Null),
            "forceClear": body.get("forceClear").cloned().unwrap_or(Value::Bool(false)),
        })
        .to_string();
        let ns = env.durable_object("CHAT_ROOM")?;
        let stub = ns.get_by_name(&format!("build-hub:{}", user.uid))?;
        let mut init = RequestInit::new();
        init.with_method(Method::Post);
        init.with_body(Some(wasm_bindgen::JsValue::from_str(&payload)));
        let do_req = Request::new_with_init("https://do/session-stop", &init)?;
        let mut resp = stub.fetch_with_request(do_req).await?;
        let data = resp
            .json::<Value>()
            .await
            .unwrap_or_else(|_| serde_json::json!({ "ok": true, "stopped": false }));
        return Ok(Some(json_response(&data, 200)?));
    }

    // ------------------------------------------------------------------------
    // 2. Agent Direct-Pull K8s Material (header-only machine token)
    // ------------------------------------------------------------------------
    if let Some(rest) = pathname.strip_prefix("/api/build/agent/k8s-material/") {
        if method == Method::Get {
            let mut parts = rest.split('/');
            let config_id = decode_uri_component(parts.next().unwrap_or(""));
            let env_id = decode_uri_component(parts.next().unwrap_or(""));
            if !config_id.is_empty() && !env_id.is_empty() && parts.next().is_none() {
                let (user, _profile) = authenticate_machine_token(req, env, &db).await?;
                check_config_material_access(&db, &user, &config_id).await?;
                let payload = load_k8s_material_payload(&db, env, &config_id, &env_id).await?;
                return Ok(Some(json_response_with_headers(
                    &payload,
                    200,
                    &[("Cache-Control", "no-store")],
                )?));
            }
        }
    }

    // ------------------------------------------------------------------------
    // 3. Single-Shot Bootstrap (1 D1 batch || DO /online-agents)
    // ------------------------------------------------------------------------
    if pathname == "/api/build/bootstrap" && method == Method::Get {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::BuildTool)?;
        let enc_keys = get_app_enc_keys(env)?;
        let now = now_ms();
        let cached_shared_env = get_cached_shared_env_at(now);
        let is_admin = user.is_staff();

        let mut stmts = vec![
            db.prepare("SELECT * FROM build_profiles WHERE user_id = ? ORDER BY is_default DESC, updated_at DESC")
                .bind(&[d1_str(&user.uid)])?,
            db.prepare(
                "SELECT config_id, env_id, source_type, file_name,
                        CASE WHEN file_content_enc IS NOT NULL AND file_content_enc != '' THEN 1 ELSE 0 END AS has_content,
                        file_path_hint, namespace, context, updated_by, updated_at
                 FROM build_k8s_configs ORDER BY config_id, env_id",
            ),
            db.prepare(
                "SELECT * FROM (
                    SELECT id, scope, user_id, owner_name, name, group_tag, kind, command,
                           cwd_override, is_pinned, last_status, last_duration_ms, last_run_at,
                           '[]' AS history_json, meta_json, created_at, updated_at
                    FROM build_shell_commands WHERE scope = 'shared'
                    UNION ALL
                    SELECT id, scope, user_id, owner_name, name, group_tag, kind, command,
                           cwd_override, is_pinned, last_status, last_duration_ms, last_run_at,
                           '[]' AS history_json, meta_json, created_at, updated_at
                    FROM build_shell_commands WHERE scope = 'personal' AND user_id = ?
                 ) ORDER BY is_pinned DESC, updated_at DESC",
            )
            .bind(&[d1_str(&user.uid)])?,
            db.prepare(
                "SELECT * FROM (
                    SELECT * FROM build_api_token_presets WHERE scope = 'shared'
                    UNION ALL
                    SELECT * FROM build_api_token_presets WHERE scope = 'personal' AND user_id = ?
                 ) ORDER BY updated_at DESC",
            )
            .bind(&[d1_str(&user.uid)])?,
        ];
        let idx_shared_env = if cached_shared_env.is_none() {
            let idx = stmts.len();
            stmts.push(db.prepare("SELECT * FROM build_shared_env ORDER BY env_key ASC"));
            Some(idx)
        } else {
            None
        };
        let idx_notes_acl = if !is_admin {
            let idx = stmts.len();
            stmts.push(db.prepare(
                "SELECT id, user_id, type, is_shared, is_deleted, shared_with_json, shared_permissions_json
                 FROM notes
                 WHERE is_deleted = 0 AND id IN (SELECT DISTINCT config_id FROM build_k8s_configs)",
            ));
            Some(idx)
        } else {
            None
        };

        let batch_fut = db.batch(stmts);
        let agents_fut = query_online_agents(env, &user.uid);
        let (batch_res, online_agents) = futures_util::join!(batch_fut, agents_fut);
        let results = batch_res?;

        let profiles: Vec<BuildProfileDto> = results
            .first()
            .and_then(|r| r.results::<BuildProfileRow>().ok())
            .unwrap_or_default()
            .into_iter()
            .map(map_profile_row)
            .collect();

        let raw_shared_env_rows = idx_shared_env
            .and_then(|idx| results.get(idx))
            .and_then(|r| r.results::<SharedEnvRow>().ok())
            .unwrap_or_default();
        let raw_token_preset_rows = results
            .get(3)
            .and_then(|r| r.results::<ApiTokenPresetRow>().ok())
            .unwrap_or_default();

        // Auto-seal any plaintext secret rows seeded directly into D1 (non-`v1:`/`v2:`) at rest
        if !enc_keys.current.is_empty() {
            let mut seal_stmts = Vec::new();
            for row in &raw_shared_env_rows {
                if seal_stmts.len() >= 64 {
                    break;
                }
                if row.is_secret.unwrap_or(0) != 0 {
                    if let Some(val) = row.env_value.as_deref() {
                        if !val.is_empty() && !is_encrypted_secret(val) {
                            let aad = format!("build_shared_env:{}", row.env_key);
                            if let Ok(sealed) = encrypt_secret_with_aad(val, &enc_keys.current, &enc_keys.kid, &aad) {
                                if let Ok(stmt) = db
                                    .prepare("UPDATE build_shared_env SET env_value = ? WHERE env_key = ?")
                                    .bind(&[d1_str(&sealed), d1_str(&row.env_key)])
                                {
                                    seal_stmts.push(stmt);
                                }
                            }
                        }
                    }
                }
            }
            for row in &raw_token_preset_rows {
                if seal_stmts.len() >= 64 {
                    break;
                }
                if let Some(sec) = row.secret_enc.as_deref() {
                    if !sec.is_empty() && !is_encrypted_secret(sec) {
                        let aad = format!("build_api_token_presets:{}", row.id);
                        if let Ok(sealed) = encrypt_secret_with_aad(sec, &enc_keys.current, &enc_keys.kid, &aad) {
                            if let Ok(stmt) = db
                                .prepare("UPDATE build_api_token_presets SET secret_enc = ? WHERE id = ?")
                                .bind(&[d1_str(&sealed), d1_str(&row.id)])
                            {
                                seal_stmts.push(stmt);
                            }
                        }
                    }
                }
            }
            if !seal_stmts.is_empty() {
                let _ = db.batch(seal_stmts).await;
            }
        }

        let all_shared_env: Vec<SharedEnvDto> = if let Some(cached) = cached_shared_env {
            cached
        } else {
            let mapped: Vec<SharedEnvDto> = raw_shared_env_rows
                .into_iter()
                .map(|r| map_shared_env_row(r, &enc_keys))
                .collect();
            set_cached_shared_env_at(mapped.clone(), now);
            mapped
        };
        let shared_env = redact_shared_env_for_user(&all_shared_env, is_admin);

        let accessible_notes: std::collections::HashSet<String> = idx_notes_acl
            .and_then(|idx| results.get(idx))
            .and_then(|r| r.results::<NoteAclRow>().ok())
            .unwrap_or_default()
            .into_iter()
            .filter(|n| can_read_note_acl(&user, n))
            .map(|n| n.id)
            .collect();

        let k8s_configs: Vec<K8sConfigMetaDto> = results
            .get(1)
            .and_then(|r| r.results::<K8sConfigMetaRow>().ok())
            .unwrap_or_default()
            .into_iter()
            .filter(|k| is_admin || accessible_notes.contains(&k.config_id))
            .map(|k| K8sConfigMetaDto {
                config_id: k.config_id,
                env_id: k.env_id,
                source_type: k.source_type.unwrap_or_else(|| "kubeconfig".to_string()),
                file_name: k.file_name,
                has_content: k.has_content.unwrap_or(0) != 0,
                file_path_hint: k.file_path_hint,
                namespace: k.namespace,
                context: k.context,
                updated_by: k.updated_by,
                updated_at: k.updated_at.unwrap_or(0),
            })
            .collect();

        let shell_commands: Vec<ShellCommandDto> = results
            .get(2)
            .and_then(|r| r.results::<ShellCommandRow>().ok())
            .unwrap_or_default()
            .into_iter()
            .map(map_shell_row)
            .collect();

        let token_presets: Vec<ApiTokenPresetDto> = raw_token_preset_rows
            .into_iter()
            .map(|r| map_token_preset_row(r, &enc_keys))
            .collect();

        return Ok(Some(json_response_with_headers(
            &serde_json::json!({
                "profiles": profiles,
                "sharedEnv": shared_env,
                "k8sConfigs": k8s_configs,
                "shellCommands": shell_commands,
                "tokenPresets": token_presets,
                "onlineAgents": online_agents,
            }),
            200,
            &[("Cache-Control", "no-store")],
        )?));
    }

    // ------------------------------------------------------------------------
    // 4. Profiles CRUD + Pair/Revoke Machine Token
    // ------------------------------------------------------------------------
    if pathname == "/api/build/profiles" && method == Method::Post {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::BuildTool)?;
        let body: Map<String, Value> = read_json_body(req).await?;
        let now = now_ms();
        let id = body
            .get("id")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty() && s.len() <= 64)
            .map(|s| s.to_string())
            .unwrap_or_else(|| format!("prof_{}", &generate_id()[..8]));
        let name = body
            .get("name")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("Mặc định")
            .to_string();
        let agent_url = body
            .get("agentUrl")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().trim_end_matches('/').to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "http://127.0.0.1:17420".to_string());
        let shell = body
            .get("shell")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("auto")
            .to_string();
        let buildkit_plain = body.get("buildkitPlain").and_then(|v| v.as_bool()).unwrap_or(true);
        let max_concurrent = clamp_max_concurrent_runs(body.get("maxConcurrentRuns").and_then(|v| v.as_i64()));
        let auto_deploy_k8s = body.get("autoDeployK8s").and_then(|v| v.as_bool()).unwrap_or(false);
        let default_template_id = body
            .get("defaultTemplateId")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string());
        let hostname = body
            .get("hostname")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string());
        let platform = body
            .get("platform")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string());
        let config_bindings_json = body
            .get("configBindings")
            .map(|v| serde_json::to_string(v).unwrap_or_else(|_| "{}".to_string()))
            .unwrap_or_else(|| "{}".to_string());
        let ui_prefs_json = body
            .get("uiPrefs")
            .map(|v| serde_json::to_string(v).unwrap_or_else(|_| "{}".to_string()))
            .unwrap_or_else(|| "{}".to_string());
        let is_default = body.get("isDefault").and_then(|v| v.as_bool()).unwrap_or(false);

        db.prepare(
            "INSERT INTO build_profiles (
                id, user_id, name, agent_url, shell, buildkit_plain, max_concurrent_runs,
                auto_deploy_k8s, default_template_id, hostname, platform, machine_token_hash,
                config_bindings_json, ui_prefs_json, is_default, last_seen_at, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, NULL, ?, ?)",
        )
        .bind(&[
            d1_str(&id),
            d1_str(&user.uid),
            d1_str(&name),
            d1_str(&agent_url),
            d1_str(&shell),
            d1_bool(buildkit_plain),
            d1_i64(max_concurrent),
            d1_bool(auto_deploy_k8s),
            d1_opt_str(default_template_id.as_deref()),
            d1_opt_str(hostname.as_deref()),
            d1_opt_str(platform.as_deref()),
            d1_str(&config_bindings_json),
            d1_str(&ui_prefs_json),
            d1_bool(is_default),
            d1_i64(now),
            d1_i64(now),
        ])?
        .run()
        .await?;

        let row = db
            .prepare("SELECT * FROM build_profiles WHERE id = ? AND user_id = ?")
            .bind(&[d1_str(&id), d1_str(&user.uid)])?
            .first::<BuildProfileRow>(None)
            .await?
            .ok_or_else(|| AppError::Internal("Failed to load created profile".to_string()))?;
        notify_user_build_hub(
            env,
            &user.uid,
            &serde_json::json!({
                "type": "profiles_changed",
                "profileId": &id,
                "action": "created",
            }),
        )
        .await;
        return Ok(Some(json_response(
            &serde_json::json!({ "profile": map_profile_row(row) }),
            201,
        )?));
    }

    if let Some(rest) = pathname.strip_prefix("/api/build/profiles/") {
        if let Some(raw_id) = rest.strip_suffix("/pair-token") {
            if !raw_id.is_empty() && !raw_id.contains('/') && method == Method::Post {
                let user = authenticate(req, env, false, true, false).await?;
                require_feature_permission(&user, FeaturePermission::BuildTool)?;
                let profile_id = decode_uri_component(raw_id);
                let existing = db
                    .prepare("SELECT * FROM build_profiles WHERE id = ? AND user_id = ?")
                    .bind(&[d1_str(&profile_id), d1_str(&user.uid)])?
                    .first::<BuildProfileRow>(None)
                    .await?
                    .ok_or_else(|| AppError::NotFound("Profile not found".to_string()))?;
                let raw_token = generate_machine_token()?;
                let token_hash = sha256_hex(&raw_token);
                let now = now_ms();
                db.prepare("UPDATE build_profiles SET machine_token_hash = ?, updated_at = ? WHERE id = ? AND user_id = ?")
                    .bind(&[d1_str(&token_hash), d1_i64(now), d1_str(&profile_id), d1_str(&user.uid)])?
                    .run()
                    .await?;
                kick_online_agent(env, &user.uid, &existing.id).await;
                notify_user_build_hub(
                    env,
                    &user.uid,
                    &serde_json::json!({
                        "type": "profiles_changed",
                        "profileId": &existing.id,
                        "action": "paired",
                    }),
                )
                .await;
                return Ok(Some(json_response_with_headers(
                    &serde_json::json!({
                        "profileId": existing.id,
                        "profileName": existing.name,
                        "machineToken": raw_token,
                    }),
                    200,
                    &[("Cache-Control", "no-store")],
                )?));
            }
        }

        if let Some(raw_id) = rest.strip_suffix("/revoke-token") {
            if !raw_id.is_empty() && !raw_id.contains('/') && method == Method::Post {
                let user = authenticate(req, env, false, true, false).await?;
                require_feature_permission(&user, FeaturePermission::BuildTool)?;
                let profile_id = decode_uri_component(raw_id);
                let exists = db
                    .prepare("SELECT * FROM build_profiles WHERE id = ? AND user_id = ?")
                    .bind(&[d1_str(&profile_id), d1_str(&user.uid)])?
                    .first::<BuildProfileRow>(None)
                    .await?;
                if exists.is_none() {
                    return Err(AppError::NotFound("Profile not found".to_string()));
                }
                let now = now_ms();
                db.prepare("UPDATE build_profiles SET machine_token_hash = NULL, updated_at = ? WHERE id = ? AND user_id = ?")
                    .bind(&[d1_i64(now), d1_str(&profile_id), d1_str(&user.uid)])?
                    .run()
                    .await?;
                kick_online_agent(env, &user.uid, &profile_id).await;
                notify_user_build_hub(
                    env,
                    &user.uid,
                    &serde_json::json!({
                        "type": "profiles_changed",
                        "profileId": &profile_id,
                        "action": "revoked",
                    }),
                )
                .await;
                return Ok(Some(json_response(
                    &serde_json::json!({ "ok": true, "profileId": profile_id }),
                    200,
                )?));
            }
        }

        if !rest.is_empty() && !rest.contains('/') {
            let profile_id = decode_uri_component(rest);
            let user = authenticate(req, env, false, true, false).await?;
            require_feature_permission(&user, FeaturePermission::BuildTool)?;

            if method == Method::Patch {
                let existing = db
                    .prepare("SELECT * FROM build_profiles WHERE id = ? AND user_id = ?")
                    .bind(&[d1_str(&profile_id), d1_str(&user.uid)])?
                    .first::<BuildProfileRow>(None)
                    .await?
                    .ok_or_else(|| AppError::NotFound("Profile not found".to_string()))?;
                let body: Map<String, Value> = read_json_body(req).await?;
                let name = body
                    .get("name")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(|s| s.to_string())
                    .unwrap_or(existing.name);
                let agent_url = body
                    .get("agentUrl")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim().trim_end_matches('/').to_string())
                    .filter(|s| !s.is_empty())
                    .or(existing.agent_url)
                    .unwrap_or_else(|| "http://127.0.0.1:17420".to_string());
                let shell = body
                    .get("shell")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(|s| s.to_string())
                    .or(existing.shell)
                    .unwrap_or_else(|| "auto".to_string());
                let buildkit_plain = body
                    .get("buildkitPlain")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(existing.buildkit_plain.unwrap_or(1) != 0);
                let max_concurrent = if body.contains_key("maxConcurrentRuns") {
                    clamp_max_concurrent_runs(body.get("maxConcurrentRuns").and_then(|v| v.as_i64()))
                } else {
                    clamp_max_concurrent_runs(existing.max_concurrent_runs)
                };
                let auto_deploy_k8s = body
                    .get("autoDeployK8s")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(existing.auto_deploy_k8s.unwrap_or(0) != 0);
                let default_template_id = if body.contains_key("defaultTemplateId") {
                    body.get("defaultTemplateId")
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(|s| s.to_string())
                } else {
                    existing.default_template_id
                };
                let hostname = if body.contains_key("hostname") {
                    body.get("hostname")
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(|s| s.to_string())
                } else {
                    existing.hostname
                };
                let platform = if body.contains_key("platform") {
                    body.get("platform")
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(|s| s.to_string())
                } else {
                    existing.platform
                };
                let config_bindings_json = if let Some(v) = body.get("configBindings") {
                    serde_json::to_string(v)?
                } else {
                    existing.config_bindings_json.unwrap_or_else(|| "{}".to_string())
                };
                let ui_prefs_json = if let Some(v) = body.get("uiPrefs") {
                    serde_json::to_string(v)?
                } else {
                    existing.ui_prefs_json.unwrap_or_else(|| "{}".to_string())
                };
                let is_default = body
                    .get("isDefault")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(existing.is_default.unwrap_or(0) != 0);
                let now = now_ms();

                db.prepare(
                    "UPDATE build_profiles SET
                        name = ?, agent_url = ?, shell = ?, buildkit_plain = ?, max_concurrent_runs = ?,
                        auto_deploy_k8s = ?, default_template_id = ?, hostname = ?, platform = ?,
                        config_bindings_json = ?, ui_prefs_json = ?, is_default = ?, updated_at = ?
                     WHERE id = ? AND user_id = ?",
                )
                .bind(&[
                    d1_str(&name),
                    d1_str(&agent_url),
                    d1_str(&shell),
                    d1_bool(buildkit_plain),
                    d1_i64(max_concurrent),
                    d1_bool(auto_deploy_k8s),
                    d1_opt_str(default_template_id.as_deref()),
                    d1_opt_str(hostname.as_deref()),
                    d1_opt_str(platform.as_deref()),
                    d1_str(&config_bindings_json),
                    d1_str(&ui_prefs_json),
                    d1_bool(is_default),
                    d1_i64(now),
                    d1_str(&profile_id),
                    d1_str(&user.uid),
                ])?
                .run()
                .await?;

                let updated = db
                    .prepare("SELECT * FROM build_profiles WHERE id = ? AND user_id = ?")
                    .bind(&[d1_str(&profile_id), d1_str(&user.uid)])?
                    .first::<BuildProfileRow>(None)
                    .await?
                    .map(map_profile_row);
                notify_user_build_hub(
                    env,
                    &user.uid,
                    &serde_json::json!({
                        "type": "profiles_changed",
                        "profileId": &profile_id,
                        "action": "updated",
                    }),
                )
                .await;
                return Ok(Some(json_response(
                    &serde_json::json!({ "profile": updated }),
                    200,
                )?));
            }

            if method == Method::Delete {
                let existing = db
                    .prepare("SELECT * FROM build_profiles WHERE id = ? AND user_id = ?")
                    .bind(&[d1_str(&profile_id), d1_str(&user.uid)])?
                    .first::<BuildProfileRow>(None)
                    .await?;
                if existing.is_none() {
                    return Err(AppError::NotFound("Profile not found".to_string()));
                }
                db.prepare("DELETE FROM build_profiles WHERE id = ? AND user_id = ?")
                    .bind(&[d1_str(&profile_id), d1_str(&user.uid)])?
                    .run()
                    .await?;
                kick_online_agent(env, &user.uid, &profile_id).await;
                notify_user_build_hub(
                    env,
                    &user.uid,
                    &serde_json::json!({
                        "type": "profiles_changed",
                        "profileId": &profile_id,
                        "action": "deleted",
                    }),
                )
                .await;
                return Ok(Some(json_response(
                    &serde_json::json!({ "ok": true, "id": profile_id }),
                    200,
                )?));
            }
        }
    }

    // ------------------------------------------------------------------------
    // 5. Shared Global Env (GET all w/ ETag, Admin writes/deletes w/ cross-account fan-out)
    // ------------------------------------------------------------------------
    if pathname == "/api/build/env" && method == Method::Get {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::BuildTool)?;
        let all_shared_env = load_shared_env_cached(&db, env).await?;
        let is_admin = user.is_staff();
        let shared_env = redact_shared_env_for_user(&all_shared_env, is_admin);

        let seed = format!(
            "{}|{}",
            if is_admin { "admin" } else { "user" },
            build_shared_env_etag_seed(&shared_env)
        );
        let etag = make_weak_etag(&seed);
        let if_none_match = req.headers().get("If-None-Match")?;
        if is_etag_match(if_none_match.as_deref(), &etag) {
            let headers = Headers::new();
            crate::http::apply_cors(&headers)?;
            headers.set("ETag", &etag)?;
            headers.set("Cache-Control", "no-store")?;
            return Ok(Some(
                Response::builder()
                    .with_status(304)
                    .with_headers(headers)
                    .empty(),
            ));
        }
        return Ok(Some(json_response_with_headers(
            &serde_json::json!({ "sharedEnv": shared_env }),
            200,
            &[("ETag", &etag), ("Cache-Control", "no-store")],
        )?));
    }

    if let Some(raw_key) = pathname.strip_prefix("/api/build/env/") {
        if !raw_key.is_empty() && !raw_key.contains('/') {
            let env_key = decode_uri_component(raw_key).trim().to_ascii_uppercase();
            if !is_valid_env_key(&env_key) || is_forbidden_env_key(&env_key) {
                return Err(AppError::BadRequest(
                    "Tên biến Env không hợp lệ hoặc bị cấm (chỉ A-Z, 0-9, _, không thuộc danh sách biến hệ thống nhạy cảm)."
                        .to_string(),
                ));
            }

            if method == Method::Put {
                let user = authenticate_staff(req, env, false, true).await?;
                require_feature_permission(&user, FeaturePermission::BuildTool)?;
                let body: Map<String, Value> = read_json_body(req).await?;
                let existing = db
                    .prepare("SELECT * FROM build_shared_env WHERE env_key = ?")
                    .bind(&[d1_str(&env_key)])?
                    .first::<SharedEnvRow>(None)
                    .await?;
                let existing_is_secret = existing
                    .as_ref()
                    .map(|r| r.is_secret.unwrap_or(0) != 0)
                    .unwrap_or(false);
                let requested_is_secret = body
                    .get("isSecret")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(existing_is_secret);
                validate_shared_env_update(
                    existing_is_secret,
                    requested_is_secret,
                    user.is_staff(),
                )?;

                let raw_value = body
                    .get("value")
                    .or_else(|| body.get("envValue"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let description = body
                    .get("description")
                    .and_then(|v| v.as_str())
                    .unwrap_or(
                        existing
                            .as_ref()
                            .and_then(|r| r.description.as_deref())
                            .unwrap_or(""),
                    )
                    .to_string();
                let enc_keys = get_app_enc_keys(env)?;
                let stored_value = if requested_is_secret {
                    let aad = format!("build_shared_env:{env_key}");
                    encrypt_secret_with_aad(&raw_value, &enc_keys.current, &enc_keys.kid, &aad)?
                } else {
                    raw_value.clone()
                };
                let now = now_ms();
                let created_at = existing.as_ref().and_then(|r| r.created_at).unwrap_or(now);
                let updated_by = if !user.email.is_empty() {
                    user.email.clone()
                } else {
                    user.uid.clone()
                };

                db.prepare(
                    "INSERT INTO build_shared_env (env_key, env_value, is_secret, description, updated_by, created_at, updated_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?)
                     ON CONFLICT(env_key) DO UPDATE SET
                       env_value = excluded.env_value,
                       is_secret = excluded.is_secret,
                       description = excluded.description,
                       updated_by = excluded.updated_by,
                       updated_at = excluded.updated_at",
                )
                .bind(&[
                    d1_str(&env_key),
                    d1_str(&stored_value),
                    d1_bool(requested_is_secret),
                    d1_str(&description),
                    d1_str(&updated_by),
                    d1_i64(created_at),
                    d1_i64(now),
                ])?
                .run()
                .await?;
                invalidate_shared_env_cache();
                let header_client_id = req
                    .headers()
                    .get("X-Sync-Client")
                    .ok()
                    .flatten()
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty());
                let body_client_id = body
                    .get("clientId")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(|s| s.to_string());
                let mut evt = serde_json::json!({
                    "type": "shared_env_changed",
                    "envKey": &env_key,
                    "updatedBy": &updated_by,
                    "updatedAt": now,
                });
                if let Some(cid) = header_client_id.or(body_client_id) {
                    if let Some(obj) = evt.as_object_mut() {
                        obj.insert("actorClientId".to_string(), Value::String(cid));
                    }
                }
                notify_all_build_users_hub(env, &db, &user.uid, &evt).await;

                return Ok(Some(json_response(
                    &serde_json::json!({
                        "env": SharedEnvDto {
                            env_key,
                            has_value: !raw_value.is_empty(),
                            env_value: raw_value,
                            is_secret: requested_is_secret,
                            has_decrypt_error: false,
                            description,
                            updated_by: Some(updated_by),
                            created_at,
                            updated_at: now,
                        }
                    }),
                    200,
                )?));
            }

            if method == Method::Delete {
                let admin = authenticate_staff(req, env, false, true).await?;
                db.prepare("DELETE FROM build_shared_env WHERE env_key = ?")
                    .bind(&[d1_str(&env_key)])?
                    .run()
                    .await?;
                invalidate_shared_env_cache();
                let header_client_id = req
                    .headers()
                    .get("X-Sync-Client")
                    .ok()
                    .flatten()
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty());
                let mut evt = serde_json::json!({
                    "type": "shared_env_changed",
                    "envKey": &env_key,
                    "deleted": true,
                    "updatedBy": &admin.email,
                    "updatedAt": now_ms(),
                });
                if let Some(cid) = header_client_id {
                    if let Some(obj) = evt.as_object_mut() {
                        obj.insert("actorClientId".to_string(), Value::String(cid));
                    }
                }
                notify_all_build_users_hub(env, &db, &admin.uid, &evt).await;
                return Ok(Some(json_response(
                    &serde_json::json!({ "ok": true, "envKey": env_key }),
                    200,
                )?));
            }
        }
    }

    // ------------------------------------------------------------------------
    // 6. Cloud K8s Configs (Admin write; buildTool + note read ACL for material fallback)
    // ------------------------------------------------------------------------
    if let Some(rest) = pathname.strip_prefix("/api/build/k8s-configs/") {
        let parts: Vec<&str> = rest.split('/').collect();
        if parts.len() == 3 && parts[2] == "material" && method == Method::Post {
            let user = authenticate(req, env, false, true, false).await?;
            require_feature_permission(&user, FeaturePermission::BuildTool)?;
            let config_id = decode_uri_component(parts[0]);
            let env_id = decode_uri_component(parts[1]);
            check_config_material_access(&db, &user, &config_id).await?;
            let payload = load_k8s_material_payload(&db, env, &config_id, &env_id).await?;
            return Ok(Some(json_response_with_headers(
                &payload,
                200,
                &[("Cache-Control", "no-store")],
            )?));
        }

        if parts.len() == 2 {
            let config_id = decode_uri_component(parts[0]);
            let env_id = decode_uri_component(parts[1]);
            if !config_id.is_empty() && !env_id.is_empty() {
                if method == Method::Put {
                    let admin = authenticate_staff(req, env, false, true).await?;
                    let body: Map<String, Value> = read_json_body(req).await?;
                    let source_type = body
                        .get("sourceType")
                        .and_then(|v| v.as_str())
                        .filter(|s| matches!(*s, "kubeconfig" | "manifest" | "web-api"))
                        .unwrap_or("kubeconfig")
                        .to_string();
                    let file_name = body
                        .get("fileName")
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(|s| s.to_string());
                    let file_path_hint = body
                        .get("filePathHint")
                        .or_else(|| body.get("path"))
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(|s| s.to_string());
                    let namespace = body
                        .get("namespace")
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(|s| s.to_string());
                    let context = body
                        .get("context")
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(|s| s.to_string());
                    let raw_content = body
                        .get("fileContent")
                        .or_else(|| body.get("token"))
                        .and_then(|v| v.as_str());
                    if let Some(c) = raw_content {
                        if c.len() > MAX_K8S_UPLOAD_BYTES {
                            return Err(AppError::BadRequest(
                                "File Kubeconfig/YAML vượt quá giới hạn 512 KB.".to_string(),
                            ));
                        }
                    }

                    let existing = db
                        .prepare("SELECT file_content_enc FROM build_k8s_configs WHERE config_id = ? AND env_id = ?")
                        .bind(&[d1_str(&config_id), d1_str(&env_id)])?
                        .first::<K8sConfigFullRow>(None)
                        .await?;
                    let enc_keys = get_app_enc_keys(env)?;
                    let file_content_enc = match raw_content {
                        Some(c) if !c.trim().is_empty() => {
                            let aad = format!("build_k8s_configs:{config_id}:{env_id}");
                            Some(encrypt_secret_with_aad(c, &enc_keys.current, &enc_keys.kid, &aad)?)
                        }
                        Some(_) => None,
                        None => existing.and_then(|r| r.file_content_enc),
                    };
                    let has_content = file_content_enc
                        .as_deref()
                        .map(|s| !s.trim().is_empty())
                        .unwrap_or(false);
                    let now = now_ms();
                    let updated_by = if !admin.email.is_empty() {
                        admin.email.clone()
                    } else {
                        admin.uid.clone()
                    };

                    db.prepare(
                        "INSERT INTO build_k8s_configs (config_id, env_id, source_type, file_name, file_content_enc, file_path_hint, namespace, context, updated_by, updated_at)
                         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                         ON CONFLICT(config_id, env_id) DO UPDATE SET
                           source_type = excluded.source_type,
                           file_name = excluded.file_name,
                           file_content_enc = excluded.file_content_enc,
                           file_path_hint = excluded.file_path_hint,
                           namespace = excluded.namespace,
                           context = excluded.context,
                           updated_by = excluded.updated_by,
                           updated_at = excluded.updated_at",
                    )
                    .bind(&[
                        d1_str(&config_id),
                        d1_str(&env_id),
                        d1_str(&source_type),
                        d1_opt_str(file_name.as_deref()),
                        d1_opt_str(file_content_enc.as_deref()),
                        d1_opt_str(file_path_hint.as_deref()),
                        d1_opt_str(namespace.as_deref()),
                        d1_opt_str(context.as_deref()),
                        d1_str(&updated_by),
                        d1_i64(now),
                    ])?
                    .run()
                    .await?;

                    broadcast_build_template_event(
                        env,
                        &config_id,
                        &serde_json::json!({
                            "type": "template_version_updated",
                            "noteId": &config_id,
                            "reason": "k8s-config-updated",
                            "envId": &env_id,
                            "updatedAt": now,
                        }),
                    )
                    .await;

                    return Ok(Some(json_response(
                        &serde_json::json!({
                            "config": K8sConfigMetaDto {
                                config_id,
                                env_id,
                                source_type,
                                file_name,
                                has_content,
                                file_path_hint,
                                namespace,
                                context,
                                updated_by: Some(updated_by),
                                updated_at: now,
                            }
                        }),
                        200,
                    )?));
                }

                if method == Method::Delete {
                    let _admin = authenticate_staff(req, env, false, true).await?;
                    db.prepare("DELETE FROM build_k8s_configs WHERE config_id = ? AND env_id = ?")
                        .bind(&[d1_str(&config_id), d1_str(&env_id)])?
                        .run()
                        .await?;
                    broadcast_build_template_event(
                        env,
                        &config_id,
                        &serde_json::json!({
                            "type": "template_version_updated",
                            "noteId": &config_id,
                            "reason": "k8s-config-deleted",
                            "envId": &env_id,
                            "updatedAt": now_ms(),
                        }),
                    )
                    .await;
                    return Ok(Some(json_response(
                        &serde_json::json!({ "ok": true, "configId": config_id, "envId": env_id }),
                        200,
                    )?));
                }
            }
        }
    }

    // ------------------------------------------------------------------------
    // 7. Saved Shell / API (curl) Library
    // ------------------------------------------------------------------------
    if pathname == "/api/build/shell-commands" && method == Method::Get {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::BuildTool)?;
        let include_history = req
            .url()?
            .query_pairs()
            .any(|(k, v)| k == "includeHistory" && (v == "1" || v == "true"));
        let sql = if include_history {
            "SELECT * FROM (
                SELECT * FROM build_shell_commands WHERE scope = 'shared'
                UNION ALL
                SELECT * FROM build_shell_commands WHERE scope = 'personal' AND user_id = ?
             ) ORDER BY is_pinned DESC, updated_at DESC"
        } else {
            "SELECT * FROM (
                SELECT id, scope, user_id, owner_name, name, group_tag, kind, command,
                       cwd_override, is_pinned, last_status, last_duration_ms, last_run_at,
                       '[]' AS history_json, meta_json, created_at, updated_at
                FROM build_shell_commands WHERE scope = 'shared'
                UNION ALL
                SELECT id, scope, user_id, owner_name, name, group_tag, kind, command,
                       cwd_override, is_pinned, last_status, last_duration_ms, last_run_at,
                       '[]' AS history_json, meta_json, created_at, updated_at
                FROM build_shell_commands WHERE scope = 'personal' AND user_id = ?
             ) ORDER BY is_pinned DESC, updated_at DESC"
        };
        let res = db
            .prepare(sql)
            .bind(&[d1_str(&user.uid)])?
            .all()
            .await?;
        let commands: Vec<ShellCommandDto> = res
            .results::<ShellCommandRow>()?
            .into_iter()
            .map(map_shell_row)
            .collect();
        return Ok(Some(json_response(
            &serde_json::json!({ "commands": commands }),
            200,
        )?));
    }

    if pathname == "/api/build/shell-commands" && method == Method::Post {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::BuildTool)?;
        let body: Map<String, Value> = read_json_body(req).await?;
        let command = body
            .get("command")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if command.is_empty() {
            return Err(AppError::BadRequest("Nội dung lệnh trống.".to_string()));
        }
        if command.len() > MAX_SHELL_COMMAND_BYTES {
            return Err(AppError::BadRequest(
                "Nội dung lệnh vượt quá giới hạn 16 KB.".to_string(),
            ));
        }
        let scope = match body.get("scope").and_then(|v| v.as_str()) {
            Some("shared") => "shared",
            _ => "personal",
        };
        if scope == "shared" && !user.is_staff() {
            return Err(AppError::Forbidden(
                "Chỉ Admin mới có quyền thêm lệnh vào ngăn Dùng chung.".to_string(),
            ));
        }
        let kind = match body.get("kind").and_then(|v| v.as_str()) {
            Some("curl") => "curl",
            _ => "shell",
        };
        let name = body
            .get("name")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("Lệnh mới")
            .to_string();
        let group_tag = body
            .get("groupTag")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_ascii_uppercase())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "GENERAL".to_string());
        let cwd_override = body
            .get("cwdOverride")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string());
        let is_pinned = body.get("isPinned").and_then(|v| v.as_bool()).unwrap_or(false);
        let meta_json = sanitize_json_object_string(
            body.get("meta"),
            MAX_SHELL_META_BYTES,
            "Metadata lệnh không hợp lệ hoặc vượt quá 8 KB.",
        )?;
        let id = generate_id();
        let owner_name = user_display_name(&user);
        let now = now_ms();

        db.prepare(
            "INSERT INTO build_shell_commands (
                id, scope, user_id, owner_name, name, group_tag, kind, command, cwd_override,
                is_pinned, last_status, last_duration_ms, last_run_at, history_json, meta_json, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, '[]', ?, ?, ?)",
        )
        .bind(&[
            d1_str(&id),
            d1_str(scope),
            d1_str(&user.uid),
            d1_str(&owner_name),
            d1_str(&name),
            d1_str(&group_tag),
            d1_str(kind),
            d1_str(&command),
            d1_opt_str(cwd_override.as_deref()),
            d1_bool(is_pinned),
            d1_str(&meta_json),
            d1_i64(now),
            d1_i64(now),
        ])?
        .run()
        .await?;

        let row = db
            .prepare("SELECT * FROM build_shell_commands WHERE id = ?")
            .bind(&[d1_str(&id)])?
            .first::<ShellCommandRow>(None)
            .await?
            .ok_or_else(|| AppError::Internal("Failed to load created command".to_string()))?;
        let shell_evt = serde_json::json!({
            "type": "shell_commands_changed",
            "commandId": &id,
            "scope": scope,
            "action": "created",
        });
        if scope == "shared" {
            notify_all_build_users_hub(env, &db, &user.uid, &shell_evt).await;
        } else {
            notify_user_build_hub(env, &user.uid, &shell_evt).await;
        }
        return Ok(Some(json_response(
            &serde_json::json!({ "command": map_shell_row(row) }),
            201,
        )?));
    }

    if let Some(rest) = pathname.strip_prefix("/api/build/shell-commands/") {
        if let Some(raw_id) = rest.strip_suffix("/record-run") {
            if !raw_id.is_empty() && !raw_id.contains('/') && method == Method::Post {
                let user = authenticate(req, env, false, true, false).await?;
                require_feature_permission(&user, FeaturePermission::BuildTool)?;
                let cmd_id = decode_uri_component(raw_id);
                let existing = db
                    .prepare("SELECT * FROM build_shell_commands WHERE id = ?")
                    .bind(&[d1_str(&cmd_id)])?
                    .first::<ShellCommandRow>(None)
                    .await?
                    .ok_or_else(|| AppError::NotFound("Command not found".to_string()))?;
                if existing.scope == "personal" && existing.user_id != user.uid {
                    return Err(AppError::Forbidden("Forbidden".to_string()));
                }
                let body: Map<String, Value> = read_json_body(req).await?;
                let status_str = body
                    .get("status")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("done")
                    .to_string();
                let duration_ms = body.get("durationMs").and_then(|v| v.as_i64()).unwrap_or(0);
                let machine_name = body
                    .get("machineName")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let raw_snippet = body.get("snippet").and_then(|v| v.as_str()).unwrap_or("");
                let shared_envs = load_shared_env_cached(&db, env).await?;
                let mut secret_values: Vec<String> = shared_envs
                    .into_iter()
                    .filter(|e| e.is_secret && !e.env_value.is_empty())
                    .map(|e| e.env_value)
                    .collect();
                if let Ok(enc_keys) = get_app_enc_keys(env) {
                    if let Ok(stmt) = db
                        .prepare(
                            "SELECT * FROM build_api_token_presets
                             WHERE scope = 'shared' OR (scope = 'personal' AND user_id = ?)",
                        )
                        .bind(&[d1_str(&user.uid)])
                    {
                        if let Ok(preset_res) = stmt.all().await {
                            if let Ok(preset_rows) = preset_res.results::<ApiTokenPresetRow>() {
                                for pr in preset_rows {
                                    let dto = map_token_preset_row(pr, &enc_keys);
                                    if dto.secret.len() >= 3 {
                                        secret_values.push(dto.secret);
                                    }
                                }
                            }
                        }
                    }
                }
                let snippet = mask_and_trim_history_snippet(raw_snippet, &secret_values);
                let now = now_ms();

                let mut history: Vec<Value> =
                    safe_json_parse(existing.history_json.as_deref(), Vec::new());
                history.insert(
                    0,
                    serde_json::json!({
                        "ranAt": now,
                        "status": &status_str,
                        "durationMs": duration_ms,
                        "machineName": machine_name,
                        "ranBy": user_display_name(&user),
                        "snippet": snippet,
                    }),
                );
                history.truncate(MAX_HISTORY_ENTRIES);
                let history_json = serde_json::to_string(&history)?;

                db.prepare(
                    "UPDATE build_shell_commands
                     SET last_status = ?, last_duration_ms = ?, last_run_at = ?, history_json = ?
                     WHERE id = ?",
                )
                .bind(&[
                    d1_str(&status_str),
                    d1_i64(duration_ms),
                    d1_i64(now),
                    d1_str(&history_json),
                    d1_str(&cmd_id),
                ])?
                .run()
                .await?;
                let shell_evt = serde_json::json!({
                    "type": "shell_commands_changed",
                    "commandId": &cmd_id,
                    "scope": &existing.scope,
                    "action": "recorded",
                });
                if existing.scope == "shared" {
                    notify_all_build_users_hub(env, &db, &user.uid, &shell_evt).await;
                } else {
                    notify_user_build_hub(env, &user.uid, &shell_evt).await;
                }

                return Ok(Some(json_response(
                    &serde_json::json!({
                        "ok": true,
                        "lastStatus": status_str,
                        "lastDurationMs": duration_ms,
                        "lastRunAt": now,
                        "history": history,
                    }),
                    200,
                )?));
            }
        }

        if !rest.is_empty() && !rest.contains('/') {
            let cmd_id = decode_uri_component(rest);
            let user = authenticate(req, env, false, true, false).await?;
            require_feature_permission(&user, FeaturePermission::BuildTool)?;
            let existing = db
                .prepare("SELECT * FROM build_shell_commands WHERE id = ?")
                .bind(&[d1_str(&cmd_id)])?
                .first::<ShellCommandRow>(None)
                .await?
                .ok_or_else(|| AppError::NotFound("Command not found".to_string()))?;

            let can_modify = if existing.scope == "personal" {
                existing.user_id == user.uid
            } else {
                user.is_staff()
            };
            if !can_modify {
                return Err(AppError::Forbidden(
                    "Bạn không có quyền sửa/xoá lệnh này.".to_string(),
                ));
            }

            if method == Method::Patch {
                let body: Map<String, Value> = read_json_body(req).await?;
                let next_scope = match body.get("scope").and_then(|v| v.as_str()) {
                    Some("shared") => "shared".to_string(),
                    Some("personal") => "personal".to_string(),
                    _ => existing.scope.clone(),
                };
                if next_scope == "shared" && !user.is_staff() {
                    return Err(AppError::Forbidden(
                        "Chỉ Admin mới có quyền chuyển lệnh sang ngăn Dùng chung.".to_string(),
                    ));
                }
                let next_kind = match body.get("kind").and_then(|v| v.as_str()) {
                    Some("curl") => "curl".to_string(),
                    Some("shell") => "shell".to_string(),
                    _ => existing.kind.clone(),
                };
                let next_command = body
                    .get("command")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim().to_string())
                    .unwrap_or(existing.command);
                if next_command.is_empty() || next_command.len() > MAX_SHELL_COMMAND_BYTES {
                    return Err(AppError::BadRequest(
                        "Nội dung lệnh phải từ 1 byte đến 16 KB.".to_string(),
                    ));
                }
                let next_name = body
                    .get("name")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(|s| s.to_string())
                    .unwrap_or(existing.name);
                let next_group = body
                    .get("groupTag")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim().to_ascii_uppercase())
                    .filter(|s| !s.is_empty())
                    .or(existing.group_tag)
                    .unwrap_or_else(|| "GENERAL".to_string());
                let next_cwd = if body.contains_key("cwdOverride") {
                    body.get("cwdOverride")
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(|s| s.to_string())
                } else {
                    existing.cwd_override
                };
                let next_pinned = body
                    .get("isPinned")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(existing.is_pinned.unwrap_or(0) != 0);
                let next_meta_json = if body.contains_key("meta") {
                    sanitize_json_object_string(
                        body.get("meta"),
                        MAX_SHELL_META_BYTES,
                        "Metadata lệnh không hợp lệ hoặc vượt quá 8 KB.",
                    )?
                } else {
                    existing.meta_json.unwrap_or_else(|| "{}".to_string())
                };
                let now = now_ms();

                db.prepare(
                    "UPDATE build_shell_commands SET
                        scope = ?, name = ?, group_tag = ?, kind = ?, command = ?,
                        cwd_override = ?, is_pinned = ?, meta_json = ?, updated_at = ?
                     WHERE id = ?",
                )
                .bind(&[
                    d1_str(&next_scope),
                    d1_str(&next_name),
                    d1_str(&next_group),
                    d1_str(&next_kind),
                    d1_str(&next_command),
                    d1_opt_str(next_cwd.as_deref()),
                    d1_bool(next_pinned),
                    d1_str(&next_meta_json),
                    d1_i64(now),
                    d1_str(&cmd_id),
                ])?
                .run()
                .await?;

                let updated = db
                    .prepare("SELECT * FROM build_shell_commands WHERE id = ?")
                    .bind(&[d1_str(&cmd_id)])?
                    .first::<ShellCommandRow>(None)
                    .await?
                    .map(map_shell_row);
                let shell_evt = serde_json::json!({
                    "type": "shell_commands_changed",
                    "commandId": &cmd_id,
                    "scope": &next_scope,
                    "action": "updated",
                });
                if existing.scope == "shared" || next_scope == "shared" {
                    notify_all_build_users_hub(env, &db, &user.uid, &shell_evt).await;
                } else {
                    notify_user_build_hub(env, &user.uid, &shell_evt).await;
                }
                return Ok(Some(json_response(
                    &serde_json::json!({ "command": updated }),
                    200,
                )?));
            }

            if method == Method::Delete {
                db.prepare("DELETE FROM build_shell_commands WHERE id = ?")
                    .bind(&[d1_str(&cmd_id)])?
                    .run()
                    .await?;
                let shell_evt = serde_json::json!({
                    "type": "shell_commands_changed",
                    "commandId": &cmd_id,
                    "scope": &existing.scope,
                    "action": "deleted",
                });
                if existing.scope == "shared" {
                    notify_all_build_users_hub(env, &db, &user.uid, &shell_evt).await;
                } else {
                    notify_user_build_hub(env, &user.uid, &shell_evt).await;
                }
                return Ok(Some(json_response(
                    &serde_json::json!({ "ok": true, "id": cmd_id }),
                    200,
                )?));
            }
        }
    }

    // ------------------------------------------------------------------------
    // 8. API Get Token Presets (App gửi + App nhận + Encrypted Secret)
    // ------------------------------------------------------------------------
    if pathname == "/api/build/token-presets" && method == Method::Get {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::BuildTool)?;
        let enc_keys = get_app_enc_keys(env)?;
        let res = db
            .prepare(
                "SELECT * FROM (
                    SELECT * FROM build_api_token_presets WHERE scope = 'shared'
                    UNION ALL
                    SELECT * FROM build_api_token_presets WHERE scope = 'personal' AND user_id = ?
                 ) ORDER BY updated_at DESC",
            )
            .bind(&[d1_str(&user.uid)])?
            .all()
            .await?;
        let presets: Vec<ApiTokenPresetDto> = res
            .results::<ApiTokenPresetRow>()?
            .into_iter()
            .map(|r| map_token_preset_row(r, &enc_keys))
            .collect();
        return Ok(Some(json_response_with_headers(
            &serde_json::json!({ "tokenPresets": presets }),
            200,
            &[("Cache-Control", "no-store")],
        )?));
    }

    if pathname == "/api/build/token-presets" && method == Method::Post {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::BuildTool)?;
        let enc_keys = get_app_enc_keys(env)?;
        let body: Map<String, Value> = read_json_body(req).await?;
        let name = body
            .get("name")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty() && s.len() <= 120)
            .ok_or_else(|| AppError::BadRequest("Tên preset phải từ 1 đến 120 ký tự.".to_string()))?
            .to_string();
        let scope = match body.get("scope").and_then(|v| v.as_str()) {
            Some("shared") => "shared",
            _ => "personal",
        };
        if scope == "shared" && !user.is_staff() {
            return Err(AppError::Forbidden(
                "Chỉ Admin mới có quyền tạo Token Preset Dùng chung.".to_string(),
            ));
        }
        let sender_app = body
            .get("senderApp")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("")
            .to_string();
        let receiver_app = body
            .get("receiverApp")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("")
            .to_string();
        if sender_app.len() > 200 || receiver_app.len() > 200 {
            return Err(AppError::BadRequest(
                "App gửi / App nhận tối đa 200 ký tự.".to_string(),
            ));
        }
        let raw_secret = body
            .get("secret")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        if raw_secret.len() > MAX_TOKEN_PRESET_SECRET_BYTES {
            return Err(AppError::BadRequest(
                "Secret vượt quá giới hạn 4 KB.".to_string(),
            ));
        }
        let id = generate_id();
        let secret_enc = if raw_secret.is_empty() {
            String::new()
        } else {
            let aad = format!("build_api_token_presets:{id}");
            encrypt_secret_with_aad(raw_secret, &enc_keys.current, &enc_keys.kid, &aad)?
        };
        let config_json = sanitize_json_object_string(
            body.get("config"),
            MAX_TOKEN_PRESET_CONFIG_BYTES,
            "Cấu hình endpoint token không hợp lệ hoặc vượt quá 8 KB.",
        )?;
        let owner_name = user_display_name(&user);
        let now = now_ms();

        db.prepare(
            "INSERT INTO build_api_token_presets (
                id, scope, user_id, owner_name, name, sender_app, receiver_app,
                secret_enc, config_json, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&[
            d1_str(&id),
            d1_str(scope),
            d1_str(&user.uid),
            d1_str(&owner_name),
            d1_str(&name),
            d1_str(&sender_app),
            d1_str(&receiver_app),
            d1_str(&secret_enc),
            d1_str(&config_json),
            d1_i64(now),
            d1_i64(now),
        ])?
        .run()
        .await?;

        let row = db
            .prepare("SELECT * FROM build_api_token_presets WHERE id = ?")
            .bind(&[d1_str(&id)])?
            .first::<ApiTokenPresetRow>(None)
            .await?
            .ok_or_else(|| AppError::Internal("Failed to load created token preset".to_string()))?;
        let preset_evt = serde_json::json!({
            "type": "token_presets_changed",
            "presetId": &id,
            "scope": scope,
            "action": "created",
        });
        if scope == "shared" {
            notify_all_build_users_hub(env, &db, &user.uid, &preset_evt).await;
        } else {
            notify_user_build_hub(env, &user.uid, &preset_evt).await;
        }
        return Ok(Some(json_response_with_headers(
            &serde_json::json!({ "preset": map_token_preset_row(row, &enc_keys) }),
            201,
            &[("Cache-Control", "no-store")],
        )?));
    }

    if let Some(raw_id) = pathname.strip_prefix("/api/build/token-presets/") {
        if !raw_id.is_empty() && !raw_id.contains('/') {
            let preset_id = decode_uri_component(raw_id);
            let user = authenticate(req, env, false, true, false).await?;
            require_feature_permission(&user, FeaturePermission::BuildTool)?;
            let enc_keys = get_app_enc_keys(env)?;
            let existing = db
                .prepare("SELECT * FROM build_api_token_presets WHERE id = ?")
                .bind(&[d1_str(&preset_id)])?
                .first::<ApiTokenPresetRow>(None)
                .await?
                .ok_or_else(|| AppError::NotFound("Không tìm thấy token preset.".to_string()))?;

            let can_modify = if existing.scope == "personal" {
                existing.user_id == user.uid
            } else {
                user.is_staff()
            };
            if !can_modify {
                return Err(AppError::Forbidden(
                    "Bạn không có quyền sửa/xoá token preset này.".to_string(),
                ));
            }

            if method == Method::Patch {
                let body: Map<String, Value> = read_json_body(req).await?;
                let next_scope = match body.get("scope").and_then(|v| v.as_str()) {
                    Some("shared") => "shared".to_string(),
                    Some("personal") => "personal".to_string(),
                    _ => existing.scope.clone(),
                };
                if next_scope == "shared" && !user.is_staff() {
                    return Err(AppError::Forbidden(
                        "Chỉ Admin mới có quyền chuyển Token Preset sang ngăn Dùng chung.".to_string(),
                    ));
                }
                let next_name = if body.contains_key("name") {
                    body.get("name")
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .filter(|s| !s.is_empty() && s.len() <= 120)
                        .ok_or_else(|| {
                            AppError::BadRequest("Tên preset phải từ 1 đến 120 ký tự.".to_string())
                        })?
                        .to_string()
                } else {
                    existing.name
                };
                let next_sender = if body.contains_key("senderApp") {
                    body.get("senderApp")
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .unwrap_or("")
                        .to_string()
                } else {
                    existing.sender_app.unwrap_or_default()
                };
                let next_receiver = if body.contains_key("receiverApp") {
                    body.get("receiverApp")
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .unwrap_or("")
                        .to_string()
                } else {
                    existing.receiver_app.unwrap_or_default()
                };
                if next_sender.len() > 200 || next_receiver.len() > 200 {
                    return Err(AppError::BadRequest(
                        "App gửi / App nhận tối đa 200 ký tự.".to_string(),
                    ));
                }
                let keep_existing_secret = body
                    .get("keepExistingSecret")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                let next_secret_enc = if body.contains_key("secret") {
                    let raw_secret = body.get("secret").and_then(|v| v.as_str()).unwrap_or("");
                    if raw_secret.len() > MAX_TOKEN_PRESET_SECRET_BYTES {
                        return Err(AppError::BadRequest(
                            "Secret vượt quá giới hạn 4 KB.".to_string(),
                        ));
                    }
                    if raw_secret.is_empty() {
                        if keep_existing_secret {
                            existing.secret_enc.unwrap_or_default()
                        } else {
                            String::new()
                        }
                    } else {
                        let aad = format!("build_api_token_presets:{preset_id}");
                        encrypt_secret_with_aad(raw_secret, &enc_keys.current, &enc_keys.kid, &aad)?
                    }
                } else {
                    existing.secret_enc.unwrap_or_default()
                };
                let next_config_json = if body.contains_key("config") {
                    sanitize_json_object_string(
                        body.get("config"),
                        MAX_TOKEN_PRESET_CONFIG_BYTES,
                        "Cấu hình endpoint token không hợp lệ hoặc vượt quá 8 KB.",
                    )?
                } else {
                    existing.config_json.unwrap_or_else(|| "{}".to_string())
                };
                let now = now_ms();

                db.prepare(
                    "UPDATE build_api_token_presets SET
                        scope = ?, name = ?, sender_app = ?, receiver_app = ?,
                        secret_enc = ?, config_json = ?, updated_at = ?
                     WHERE id = ?",
                )
                .bind(&[
                    d1_str(&next_scope),
                    d1_str(&next_name),
                    d1_str(&next_sender),
                    d1_str(&next_receiver),
                    d1_str(&next_secret_enc),
                    d1_str(&next_config_json),
                    d1_i64(now),
                    d1_str(&preset_id),
                ])?
                .run()
                .await?;

                let updated = db
                    .prepare("SELECT * FROM build_api_token_presets WHERE id = ?")
                    .bind(&[d1_str(&preset_id)])?
                    .first::<ApiTokenPresetRow>(None)
                    .await?
                    .map(|r| map_token_preset_row(r, &enc_keys));
                let preset_evt = serde_json::json!({
                    "type": "token_presets_changed",
                    "presetId": &preset_id,
                    "scope": &next_scope,
                    "action": "updated",
                });
                if existing.scope == "shared" || next_scope == "shared" {
                    notify_all_build_users_hub(env, &db, &user.uid, &preset_evt).await;
                } else {
                    notify_user_build_hub(env, &user.uid, &preset_evt).await;
                }
                return Ok(Some(json_response_with_headers(
                    &serde_json::json!({ "preset": updated }),
                    200,
                    &[("Cache-Control", "no-store")],
                )?));
            }

            if method == Method::Delete {
                db.prepare("DELETE FROM build_api_token_presets WHERE id = ?")
                    .bind(&[d1_str(&preset_id)])?
                    .run()
                    .await?;
                let preset_evt = serde_json::json!({
                    "type": "token_presets_changed",
                    "presetId": &preset_id,
                    "scope": &existing.scope,
                    "action": "deleted",
                });
                if existing.scope == "shared" {
                    notify_all_build_users_hub(env, &db, &user.uid, &preset_evt).await;
                } else {
                    notify_user_build_hub(env, &user.uid, &preset_evt).await;
                }
                return Ok(Some(json_response(
                    &serde_json::json!({ "ok": true, "id": preset_id }),
                    200,
                )?));
            }
        }
    }

    // Keep try_authenticate lint clean if needed
    let _ = try_authenticate;
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_validate_shared_env_update_blocks_non_admin_secret_downgrade() {
        assert!(validate_shared_env_update(true, false, false).is_err());
        assert!(validate_shared_env_update(true, true, false).is_ok());
        assert!(validate_shared_env_update(false, true, false).is_ok());
        assert!(validate_shared_env_update(true, false, true).is_ok());
    }

    #[test]
    fn test_env_key_validation_and_concurrency_clamp() {
        assert!(is_valid_env_key("REGISTRY"));
        assert!(is_valid_env_key("_PRIVATE_TOKEN_2"));
        assert!(!is_valid_env_key(""));
        assert!(!is_valid_env_key("1ABC"));
        assert!(!is_valid_env_key("lower_case"));
        assert!(!is_valid_env_key("BAD-KEY"));
        assert_eq!(clamp_max_concurrent_runs(None), 2);
        assert_eq!(clamp_max_concurrent_runs(Some(0)), 1);
        assert_eq!(clamp_max_concurrent_runs(Some(99)), 8);
        assert_eq!(clamp_max_concurrent_runs(Some(4)), 4);
    }

    #[test]
    fn test_mask_and_trim_history_snippet_redacts_secrets_and_caps_4kb() {
        let long_body = format!("Authorization: Bearer super_secret_999 {}", "x".repeat(5000));
        let masked = mask_and_trim_history_snippet(&long_body, &["super_secret_999".to_string()]);
        assert!(!masked.contains("super_secret_999"));
        assert!(masked.contains("••••••"));
        assert!(masked.len() <= MAX_HISTORY_SNIPPET_BYTES + 4);
    }

    #[test]
    fn test_versions_etag_matches_updated_at() {
        let e1 = make_weak_etag(&build_versions_etag_seed("note-1", 1000));
        let e2 = make_weak_etag(&build_versions_etag_seed("note-1", 1000));
        let e3 = make_weak_etag(&build_versions_etag_seed("note-1", 1001));
        assert_eq!(e1, e2);
        assert_ne!(e1, e3);
        assert!(is_etag_match(Some(&e1), &e2));
        assert!(!is_etag_match(Some(&e1), &e3));
    }

    #[test]
    fn test_shared_env_cache_ttl_and_invalidation() {
        invalidate_shared_env_cache();
        let sample = vec![SharedEnvDto {
            env_key: "API_URL".to_string(),
            env_value: "https://example.com".to_string(),
            has_value: true,
            is_secret: false,
            has_decrypt_error: false,
            description: String::new(),
            updated_by: None,
            created_at: 1,
            updated_at: 1,
        }];
        set_cached_shared_env_at(sample, 1000);
        assert!(get_cached_shared_env_at(1000 + SHARED_ENV_CACHE_TTL_MS - 1).is_some());
        assert!(get_cached_shared_env_at(1000 + SHARED_ENV_CACHE_TTL_MS + 1).is_none());
        set_cached_shared_env_at(vec![], 2000);
        invalidate_shared_env_cache();
        assert!(get_cached_shared_env_at(2001).is_none());
    }

    #[test]
    fn test_collect_build_user_uids_filters_dedupes_prioritizes_and_caps() {
        let rows = vec![
            BuildUserUidRow {
                uid: "u-build-ok".to_string(),
                role: Some("user".to_string()),
                status: Some("approved".to_string()),
                can_upload: Some(0),
                permissions_json: Some(r#"{"buildTool":true}"#.to_string()),
            },
            BuildUserUidRow {
                uid: "u-build-ok".to_string(),
                role: Some("user".to_string()),
                status: Some("approved".to_string()),
                can_upload: Some(0),
                permissions_json: Some(r#"{"buildTool":true}"#.to_string()),
            },
            BuildUserUidRow {
                uid: "u-no-perm".to_string(),
                role: Some("user".to_string()),
                status: Some("approved".to_string()),
                can_upload: Some(1),
                permissions_json: Some(r#"{"buildTool":false}"#.to_string()),
            },
            BuildUserUidRow {
                uid: "u-pending-build".to_string(),
                role: Some("user".to_string()),
                status: Some("pending".to_string()),
                can_upload: Some(0),
                permissions_json: Some(r#"{"buildTool":true}"#.to_string()),
            },
            BuildUserUidRow {
                uid: "u-admin".to_string(),
                role: Some("admin".to_string()),
                status: Some("approved".to_string()),
                can_upload: Some(0),
                permissions_json: None,
            },
            BuildUserUidRow {
                uid: "u-extra".to_string(),
                role: Some("user".to_string()),
                status: Some("approved".to_string()),
                can_upload: Some(0),
                permissions_json: Some(r#"{"buildTool":true}"#.to_string()),
            },
        ];

        let collected = collect_build_user_uids(&rows, &["u-actor"], 3);
        assert_eq!(collected, vec!["u-actor", "u-build-ok", "u-admin"]);

        let uncapped = collect_build_user_uids(&rows, &["u-actor"], 40);
        assert_eq!(uncapped, vec!["u-actor", "u-build-ok", "u-admin", "u-extra"]);
    }

    #[test]
    fn test_shared_env_etag_seed_changes_on_any_mutation() {
        let base = vec![SharedEnvDto {
            env_key: "REGISTRY".to_string(),
            env_value: "reg-a.local".to_string(),
            has_value: true,
            is_secret: false,
            has_decrypt_error: false,
            description: "primary".to_string(),
            updated_by: None,
            created_at: 100,
            updated_at: 200,
        }];
        let s_base = build_shared_env_etag_seed(&base);

        // Same length value change must still change ETag seed
        let mut same_len_val = base.clone();
        same_len_val[0].env_value = "reg-b.local".to_string();
        assert_ne!(s_base, build_shared_env_etag_seed(&same_len_val));

        let mut desc_changed = base.clone();
        desc_changed[0].description = "backup!".to_string();
        assert_ne!(s_base, build_shared_env_etag_seed(&desc_changed));

        let mut secret_changed = base.clone();
        secret_changed[0].is_secret = true;
        assert_ne!(s_base, build_shared_env_etag_seed(&secret_changed));

        let mut ts_changed = base.clone();
        ts_changed[0].updated_at = 201;
        assert_ne!(s_base, build_shared_env_etag_seed(&ts_changed));

        let empty_seed = build_shared_env_etag_seed(&[]);
        assert_ne!(s_base, empty_seed);
    }

    #[test]
    fn test_map_token_preset_row_roundtrip_and_shell_meta_json() {
        let key = "test-enc-key-2026-build-pod";
        let enc_keys = crate::crypto::AppEncKeys::from_single(key);
        let secret_plain = "s3cr3t_app_value_#99";
        let secret_enc =
            encrypt_secret_with_aad(secret_plain, key, &enc_keys.kid, "build_api_token_presets:tp-1")
                .expect("encrypt");
        let row = ApiTokenPresetRow {
            id: "tp-1".to_string(),
            scope: "personal".to_string(),
            user_id: "u-1".to_string(),
            owner_name: Some("Tester".to_string()),
            name: "KHSK -> KSG".to_string(),
            sender_app: Some("khsk".to_string()),
            receiver_app: Some("ksg".to_string()),
            secret_enc: Some(secret_enc),
            config_json: Some(r#"{"method":"POST","url":"http://auth:8080/token"}"#.to_string()),
            created_at: Some(10),
            updated_at: Some(20),
        };
        let dto = map_token_preset_row(row, &enc_keys);
        assert!(dto.has_secret);
        assert!(!dto.has_decrypt_error);
        assert_eq!(dto.secret, secret_plain);
        assert_eq!(dto.config.get("method").and_then(|v| v.as_str()), Some("POST"));

        let wrong_key_dto = map_token_preset_row(
            ApiTokenPresetRow {
                id: "tp-2".to_string(),
                scope: "shared".to_string(),
                user_id: "u-1".to_string(),
                owner_name: None,
                name: "Bad key".to_string(),
                sender_app: None,
                receiver_app: None,
                secret_enc: Some(
                    encrypt_secret_with_aad("secret", key, &enc_keys.kid, "build_api_token_presets:tp-2")
                        .expect("enc"),
                ),
                config_json: None,
                created_at: None,
                updated_at: None,
            },
            &crate::crypto::AppEncKeys::from_single("wrong-key"),
        );
        assert!(wrong_key_dto.has_decrypt_error);
        assert_eq!(wrong_key_dto.secret, "");

        let shell_dto = map_shell_row(ShellCommandRow {
            id: "sc-1".to_string(),
            scope: "personal".to_string(),
            user_id: "u-1".to_string(),
            owner_name: None,
            name: "Call Pod API".to_string(),
            group_tag: Some("API".to_string()),
            kind: "curl".to_string(),
            command: "curl http://127.0.0.1:8080/health".to_string(),
            cwd_override: None,
            is_pinned: Some(0),
            last_status: None,
            last_duration_ms: None,
            last_run_at: None,
            history_json: None,
            meta_json: Some(r#"{"targetMode":"pod","tokenPresetId":"tp-1"}"#.to_string()),
            created_at: Some(1),
            updated_at: Some(2),
        });
        assert_eq!(shell_dto.meta.get("targetMode").and_then(|v| v.as_str()), Some("pod"));
        assert!(sanitize_json_object_string(Some(&serde_json::json!([1, 2])), 100, "err").is_err());
        assert_eq!(
            sanitize_json_object_string(Some(&serde_json::json!({"a":1})), 100, "err").unwrap(),
            r#"{"a":1}"#
        );
    }
}


