//! Compile-time-gated, debug-only H3 account / billing / model probe.
//!
//! Reuses the frozen trust, home, ledger and transport contracts. It adds
//! exactly two capabilities that the frozen contract intentionally left
//! unimplemented in the release build:
//!
//!   1. a human-authorised policy-3 approval write path (E-2), and
//!   2. a bounded account / model / billing read session (E-1).
//!
//! It never starts a thread or a turn, never sends a model request, never
//! logs in, never buys or redeems credits, never enables the reserve, never
//! falls back to an API key and never switches a billing channel. The
//! legacy device-renumbering compatibility is never used as an admission
//! credential: the approval is bound to the freshly verified policy-3 pin.
use super::*;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::os::unix::fs::MetadataExt;
use std::{
    fs::{self, OpenOptions},
    io::Write,
    os::unix::fs::OpenOptionsExt,
};

pub(crate) const H3_ARGV: &[&str] = &["app-server", "--stdio", "--strict-config"];

/// The RPC scope of the H3 read session. No thread, no turn, no login.
pub(crate) fn allow_h3_rpc(method: &str) -> Result<()> {
    match method {
        "initialize"
        | "config/read"
        | "configRequirements/read"
        | "account/read"
        | "model/list"
        | "account/rateLimits/read" => Ok(()),
        _ => Err("H3 诊断阶段仅允许 initialize、config/read、configRequirements/read、account/read、model/list 与 account/rateLimits/read".into()),
    }
}

/// Maximum lifetime of one human authorisation, in seconds.
pub(super) const AUTHORIZATION_MAX_WINDOW_SECS: i64 = 24 * 60 * 60;

/// The human authorisation record. It binds the approval to the exact
/// runtime identity, to the exact ledger state and to a time window.
#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Authorization {
    pub authorization_id: String,
    pub granted_by: String,
    pub granted_at: i64,
    pub expires_at: i64,
    pub expected_pin_sha256: String,
    pub expected_scope_sha256: String,
    pub expected_ledger_sha256: String,
    pub expected_generation: i64,
    pub app_server_start_budget: i64,
    pub oauth_budget: i64,
    pub model_request_budget: i64,
    pub new_generation_budget: i64,
}

/// The verified facts the authorisation is checked against.
#[derive(Clone, Debug)]
pub(super) struct ApprovalContext {
    pub pin_sha256: String,
    pub scope_sha256: String,
    pub ledger_sha256: String,
    pub generation: i64,
}

fn is_sha256(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit())
}

fn same_digest(expected: &str, actual: &str) -> bool {
    expected.len() == actual.len()
        && expected
            .bytes()
            .zip(actual.bytes())
            .all(|(a, b)| a.to_ascii_lowercase() == b.to_ascii_lowercase())
}

/// Pure, side-effect free authorisation gate without the ledger digest
/// binding. The start step uses it because the approval write itself changes
/// the ledger digest; the start step binds the ledger through the approval
/// receipt instead.
pub(super) fn verify_authorization_core(
    auth: &Authorization,
    ctx: &ApprovalContext,
    now: i64,
) -> Result<()> {
    if auth.authorization_id.trim().is_empty() || auth.authorization_id.len() > 128 {
        return Err("人工授权缺少有效的 authorization_id".into());
    }
    if auth.granted_by.trim().is_empty() || auth.granted_by.len() > 128 {
        return Err("人工授权缺少有效的 granted_by".into());
    }
    if auth.granted_at > now {
        return Err("人工授权尚未生效".into());
    }
    if now >= auth.expires_at {
        return Err("人工授权已过期".into());
    }
    if auth.expires_at - auth.granted_at > AUTHORIZATION_MAX_WINDOW_SECS {
        return Err("人工授权有效期超过上限".into());
    }
    if !is_sha256(&auth.expected_pin_sha256) {
        return Err("人工授权的 Pin 摘要格式无效".into());
    }
    if !same_digest(&auth.expected_pin_sha256, &ctx.pin_sha256) {
        return Err("人工授权与当前运行时 Pin 摘要不匹配".into());
    }
    if !same_digest(&auth.expected_scope_sha256, &ctx.scope_sha256) {
        return Err("人工授权与当前 scope 摘要不匹配".into());
    }
    if auth.expected_generation != ctx.generation {
        return Err("人工授权与当前 generation 不匹配".into());
    }
    if auth.app_server_start_budget != 1 {
        return Err("人工授权的 Provider 启动预算必须恰为 1".into());
    }
    if auth.oauth_budget != 0 {
        return Err("人工授权的 OAuth 预算必须为 0".into());
    }
    if auth.model_request_budget != 0 {
        return Err("人工授权的模型请求预算必须为 0".into());
    }
    if auth.new_generation_budget != 1 {
        return Err("人工授权的新 generation 预算必须恰为 1".into());
    }
    Ok(())
}

/// The full authorisation gate: the core checks plus the exact ledger digest
/// the human reviewed. Used by the approval step.
pub(super) fn verify_authorization(
    auth: &Authorization,
    ctx: &ApprovalContext,
    now: i64,
) -> Result<()> {
    verify_authorization_core(auth, ctx, now)?;
    if !same_digest(&auth.expected_ledger_sha256, &ctx.ledger_sha256) {
        return Err("人工授权与当前账本摘要不匹配".into());
    }
    Ok(())
}

/// The approval receipt produced by the approval step. The start step
/// binds the ledger through it, so nothing may change between the human
/// approval and the runtime start.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ApprovalReceipt {
    pub authorization_id: String,
    pub pin_sha256: String,
    pub ledger_sha256_after: String,
    pub approver: String,
    pub approved_at: i64,
}

/// Binds the start step to the approval receipt: the authorisation id, the
/// reviewed pin and the exact ledger digest the approval left behind.
pub(super) fn verify_approval_receipt(
    receipt: &ApprovalReceipt,
    auth: &Authorization,
    pin_sha256: &str,
    ledger_sha256: &str,
) -> Result<()> {
    if receipt.authorization_id != auth.authorization_id {
        return Err("审批收据不属于本次人工授权".into());
    }
    if !same_digest(&receipt.pin_sha256, pin_sha256) {
        return Err("审批收据的 Pin 摘要与当前运行时不一致".into());
    }
    if !same_digest(&receipt.ledger_sha256_after, ledger_sha256) {
        return Err("审批之后账本已变化，拒绝启动".into());
    }
    if receipt.approver != approver_of(auth) {
        return Err("审批收据的审批人不匹配".into());
    }
    Ok(())
}

fn approver_of(auth: &Authorization) -> String {
    format!("h3-human:{}", auth.authorization_id)
}

/// Reads the single approval row of the ledger.
pub(super) fn read_approval(ledger: &Ledger) -> Result<(String, i64, String)> {
    ledger
        .db
        .query_row("SELECT pin,approved_at,approver FROM approval WHERE id=1", [], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?))
        })
        .map_err(|_| "目标 ledger 缺少 approval".into())
}

/// Archives the historical approval verbatim outside the state directory and
/// then writes the human approved pin into the single approval slot.
///
/// The archive keeps the historical decision object recoverable without
/// changing the ledger schema and without adding a file to the state root.
pub(super) fn archive_and_replace_approval(
    ledger: &Ledger,
    audit_out: &Path,
    pin: &str,
    approver: &str,
    approved_at: i64,
) -> Result<Value> {
    let (historical_pin, historical_at, historical_approver) = read_approval(ledger)?;
    let audit = json!({
        "schema": "h3-approval-archive-v1",
        "historicalApproval": {
            "pin": historical_pin,
            "pinSha256": trust::hex(&Sha256::digest(historical_pin.as_bytes())),
            "approvedAt": historical_at,
            "approver": historical_approver,
        },
        "replacedBy": {
            "pinSha256": trust::hex(&Sha256::digest(pin.as_bytes())),
            "approvedAt": approved_at,
            "approver": approver,
        },
        "note": "single-slot approval table (CHECK(id=1)); the historical row is archived here before replacement",
    });
    let bytes = serde_json::to_vec_pretty(&audit)?;
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .custom_flags(0x20000000 | 4)
        .open(audit_out)?;
    file.write_all(&bytes)?;
    file.write_all(b"\n")?;
    file.sync_all()?;
    ledger.db.execute(
        "INSERT OR REPLACE INTO approval(id,pin,approved_at,approver) VALUES(1,?,?,?)",
        params![pin, approved_at, approver],
    )?;
    let (now_pin, now_at, now_approver) = read_approval(ledger)?;
    if now_pin != pin {
        return Err("审批写入后 Pin 不一致".into());
    }
    Ok(json!({
        "historicalPinSha256": trust::hex(&Sha256::digest(historical_pin.as_bytes())),
        "historicalApprovedAt": historical_at,
        "historicalApprover": historical_approver,
        "newPinSha256": trust::hex(&Sha256::digest(now_pin.as_bytes())),
        "newApprovedAt": now_at,
        "newApprover": now_approver,
        "auditArchivePath": audit_out,
    }))
}

/// Masks an opaque identifier: only a short digest is ever recorded.
fn masked(value: Option<&str>) -> Value {
    match value {
        Some(text) if !text.is_empty() => json!(format!(
            "sha256:{}",
            &trust::hex(&Sha256::digest(text.as_bytes()))[..16]
        )),
        _ => Value::Null,
    }
}

fn masks_email(email: Option<&str>) -> Value {
    match email {
        Some(text) => {
            let trimmed = text.trim();
            match trimmed.rsplit_once('@') {
                Some((local, domain)) if !local.is_empty() && !domain.is_empty() => {
                    let hint: String = local.chars().next().map(|c| c.to_string()).unwrap_or_default();
                    json!(format!("{hint}***@{domain}"))
                }
                _ => Value::Null,
            }
        }
        None => Value::Null,
    }
}

/// Projects the account response without keeping raw identity, opaque ids or
/// backend authored text.
fn project_account(response: &Value, generation: i64) -> Value {
    let account = response.get("account");
    let routing = response.get("workspaceRouting").filter(|r| !r.is_null());
    json!({
        "generation": generation,
        "hasAccount": account.is_some(),
        "accountIsNull": account.map(|a| a.is_null()).unwrap_or(true),
        "type": account.and_then(|a| a.get("type")).cloned().unwrap_or(Value::Null),
        "planType": account.and_then(|a| a.get("planType")).cloned().unwrap_or(Value::Null),
        "emailMasked": masks_email(account.and_then(|a| a.get("email")).and_then(Value::as_str)),
        "workspaceNamePresent": account
            .and_then(|a| a.get("workspaceName"))
            .map(|v| !v.is_null())
            .unwrap_or(false),
        "requiresOpenaiAuth": response.get("requiresOpenaiAuth").cloned().unwrap_or(Value::Null),
        "userIdMasked": masked(response.get("userId").and_then(Value::as_str)),
        "accountIdMasked": masked(
            routing
                .and_then(|r| r.get("chatgptAccountId"))
                .and_then(Value::as_str)
        ),
        "backendOrigin": routing
            .and_then(|r| r.get("backendOrigin"))
            .cloned()
            .unwrap_or(Value::Null),
    })
}

/// Projects the rate limit response: ordinary usage, spend control, windows,
/// reset time and the credits distinction. Never redeems anything.
fn project_limits(response: &Value) -> Value {
    let mut buckets: Vec<Value> = Vec::new();
    if let Some(by_id) = response.get("rateLimitsByLimitId").and_then(Value::as_object) {
        for (_id, snapshot) in by_id {
            let window = |key: &str| -> Value {
                let w = snapshot.get(key);
                match w {
                    Some(w) if !w.is_null() => json!({
                        "usedPercent": w.get("usedPercent").cloned().unwrap_or(Value::Null),
                        "windowDurationMins": w.get("windowDurationMins").cloned().unwrap_or(Value::Null),
                        "resetsAt": w.get("resetsAt").cloned().unwrap_or(Value::Null),
                    }),
                    _ => Value::Null,
                }
            };
            let credits = snapshot.get("credits");
            buckets.push(json!({
                "limitId": snapshot.get("limitId").cloned().unwrap_or(Value::Null),
                "limitName": snapshot.get("limitName").cloned().unwrap_or(Value::Null),
                "planType": snapshot.get("planType").cloned().unwrap_or(Value::Null),
                "primary": window("primary"),
                "secondary": window("secondary"),
                "credits": match credits {
                    Some(c) if c.is_object() => json!({
                        "hasCredits": c.get("hasCredits").cloned().unwrap_or(Value::Null),
                        "unlimited": c.get("unlimited").cloned().unwrap_or(Value::Null),
                        "balance": c.get("balance").cloned().unwrap_or(Value::Null),
                    }),
                    _ => Value::Null,
                },
                "limitReached": snapshot.get("rateLimitReachedType").cloned().unwrap_or(Value::Null),
                "spendControlReached": snapshot.get("spendControlReached").cloned().unwrap_or(Value::Null),
            }));
        }
    }
    if buckets.is_empty() {
        let snapshot = response.get("rateLimits");
        if let Some(snapshot) = snapshot {
            buckets.push(json!({
                "limitId": Value::Null,
                "limitName": Value::Null,
                "planType": Value::Null,
                "primary": snapshot.get("primary").cloned().unwrap_or(Value::Null),
                "secondary": snapshot.get("secondary").cloned().unwrap_or(Value::Null),
                "credits": Value::Null,
                "limitReached": snapshot.get("rateLimitReachedType").cloned().unwrap_or(Value::Null),
                "spendControlReached": snapshot.get("spendControlReached").cloned().unwrap_or(Value::Null),
            }));
        }
    }
    json!({
        "ordinaryUsageAllowed": response.get("ordinaryUsageAllowed").cloned().unwrap_or(Value::Null),
        "ordinaryUsageAllowedIsBooleanTrue": response.get("ordinaryUsageAllowed") == Some(&Value::Bool(true)),
        "topLevelSpendControlReached": response.get("spendControlReached").cloned().unwrap_or(Value::Null),
        "accountIdMasked": masked(response.get("accountId").and_then(Value::as_str)),
        "resetCreditsAvailable": response
            .get("rateLimitResetCredits")
            .and_then(|r| r.get("availableCount"))
            .cloned()
            .unwrap_or(Value::Null),
        "buckets": buckets,
        "creditsRedeemed": false,
        "reserveEnabled": false,
    })
}

/// Records the model catalogue exactly as the server returned it.
fn project_models(entries: &[Value], include_hidden: bool) -> Value {
    let mut keys: Vec<String> = Vec::new();
    for entry in entries {
        if let Some(map) = entry.as_object() {
            for key in map.keys() {
                if !keys.contains(key) {
                    keys.push(key.clone());
                }
            }
        }
    }
    keys.sort();
    json!({
        "requestIncludeHidden": include_hidden,
        "entryCount": entries.len(),
        "keysPresent": keys,
        "entries": entries,
    })
}

fn now_unix() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or_default()
}

fn read_authorization_file(path: &Path) -> Result<Authorization> {
    let meta = fs::symlink_metadata(path)?;
    if !meta.is_file() || meta.file_type().is_symlink() {
        return Err("人工授权文件必须是普通文件".into());
    }
    if meta.mode() & 0o077 != 0 {
        return Err("人工授权文件权限过宽".into());
    }
    let bytes = fs::read(path)?;
    let auth: Authorization = serde_json::from_slice(&bytes)
        .map_err(|e| format!("人工授权文件解析失败：{e}"))?;
    Ok(auth)
}

/// The E-2 approval step: verify the human authorisation, archive the
/// historical approval and write the freshly verified policy-3 pin.
pub(super) fn run_h3_approve(
    install_root: &Path,
    auth_path: &Path,
    audit_out: &Path,
) -> Result<Value> {
    let auth = read_authorization_file(auth_path)?;
    let state = super::provider_storage::prepare_current_user_codex_state()?;
    let base = state.paths.state_base.clone();
    let ledger = Ledger::open(&base)?;
    ledger.idle()?;
    let home = home::ExclusiveHome::prepare(&base, None)?;
    let scope = super::h1_probe::build_scope(&base, &home)?;
    let scope_sha256 = trust::hex(&Sha256::digest(scope.as_bytes()));
    let (exe, pin, _audit) = trust::inspect(install_root)?;
    let pin_sha256 = trust::hex(&Sha256::digest(pin.as_bytes()));
    let generation: i64 = ledger
        .db
        .query_row("SELECT COALESCE(MAX(generation),0) FROM runtime", [], |r| r.get(0))?;
    let ctx = ApprovalContext {
        pin_sha256: pin_sha256.clone(),
        scope_sha256: scope_sha256.clone(),
        ledger_sha256: state.ledger_sha256.clone(),
        generation,
    };
    let now = now_unix();
    verify_authorization(&auth, &ctx, now)?;
    let approver = approver_of(&auth);
    let replaced = archive_and_replace_approval(&ledger, audit_out, &pin, &approver, now)?;
    let (stored_pin, stored_at, stored_approver) = read_approval(&ledger)?;
    let ledger_sha256_after = super::provider_storage::sha256_file(&state.ledger_path)?;
    Ok(json!({
        "runMode": "h3-approve",
        "authorization": {
            "authorizationId": auth.authorization_id,
            "grantedBy": auth.granted_by,
            "grantedAt": auth.granted_at,
            "expiresAt": auth.expires_at,
            "verifiedAt": now,
            "budgets": {
                "appServerStart": auth.app_server_start_budget,
                "oauth": auth.oauth_budget,
                "modelRequest": auth.model_request_budget,
                "newGeneration": auth.new_generation_budget,
            },
        },
        "target": {
            "stateBase": base,
            "installRoot": install_root,
            "binaryPath": exe,
            "pinSha256": pin_sha256,
            "scopeSha256": scope_sha256,
            "ledgerSha256Before": state.ledger_sha256,
            "generation": generation,
        },
        "approval": {
            "storedPinSha256": trust::hex(&Sha256::digest(stored_pin.as_bytes())),
            "storedApprovedAt": stored_at,
            "storedApprover": stored_approver,
            "matchesCurrentPin": stored_pin == pin,
        },
        "ledgerSha256After": ledger_sha256_after,
        "approvalReceipt": {
            "authorizationId": auth.authorization_id,
            "pinSha256": pin_sha256,
            "ledgerSha256After": ledger_sha256_after,
            "approver": stored_approver,
            "approvedAt": stored_at,
        },
        "replaced": replaced,
    }))
}

/// The E-1 read session: one bounded Codex App Server start, the frozen read
/// RPCs only, then the existing bounded close.
#[allow(clippy::too_many_lines)]
pub(super) fn run_h3_account(
    install_root: &Path,
    auth_path: &Path,
    receipt_path: &Path,
) -> Result<Value> {
    let auth = read_authorization_file(auth_path)?;
    let receipt_doc: Value = serde_json::from_slice(&fs::read(receipt_path)?)
        .map_err(|e| format!("审批收据解析失败：{e}"))?;
    let receipt: ApprovalReceipt = serde_json::from_value(
        receipt_doc
            .get("approvalReceipt")
            .cloned()
            .ok_or("审批收据缺少 approvalReceipt")?,
    )
    .map_err(|e| format!("审批收据结构无效：{e}"))?;
    let state = super::provider_storage::prepare_current_user_codex_state()?;
    let base = state.paths.state_base.clone();
    let ledger = Ledger::open(&base)?;
    ledger.idle()?;
    let home = home::ExclusiveHome::prepare(&base, None)?;
    let scope = super::h1_probe::build_scope(&base, &home)?;
    let scope_sha256 = trust::hex(&Sha256::digest(scope.as_bytes()));
    let (exe, pin, _audit) = trust::inspect(install_root)?;
    let pin_sha256 = trust::hex(&Sha256::digest(pin.as_bytes()));
    let generation_before: i64 = ledger
        .db
        .query_row("SELECT COALESCE(MAX(generation),0) FROM runtime", [], |r| r.get(0))?;
    let ctx = ApprovalContext {
        pin_sha256: pin_sha256.clone(),
        scope_sha256: scope_sha256.clone(),
        ledger_sha256: state.ledger_sha256.clone(),
        generation: generation_before,
    };
    let now = now_unix();
    verify_authorization_core(&auth, &ctx, now)?;
    verify_approval_receipt(&receipt, &auth, &pin_sha256, &state.ledger_sha256)?;
    let (approval_pin, approval_at, approval_approver) = read_approval(&ledger)?;
    if approval_pin != pin {
        return Err("缺少可信准入：审批记录与当前 Pin 不一致".into());
    }
    if approval_approver != approver_of(&auth) || approval_at != receipt.approved_at {
        return Err("审批记录不属于本次人工授权".into());
    }
    let epoch = boot()?;
    if !valid_boot(&epoch) {
        return Err("缺少有效系统启动代次".into());
    }
    let gen = ledger.begin(&epoch, &pin, &scope)?;
    let cwd = home.prepare_empty_cwd(&base, gen)?;
    let env = home.build_spawn_env(&cwd)?;
    let env_sanitized: Vec<Value> = env
        .iter()
        .map(|(k, v)| json!({ "key": k, "value": super::h1_probe::sanitize_string(v) }))
        .collect();

    let mut cmd = Command::new(&exe);
    cmd.env_clear()
        .current_dir(&cwd)
        .process_group(0)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .args(H3_ARGV)
        .envs(env.iter().map(|(k, v)| (k.as_str(), v.as_str())));

    if !super::h1_probe::recheck_runtime(&base, install_root, &home, &epoch, &pin, boot()) {
        ledger.quarantine(gen, "START_FAILED")?;
        return Err("启动前身份核验失败".into());
    }
    let child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            ledger.quarantine(gen, "START_FAILED")?;
            return Err(e.into());
        }
    };
    let pid = child.id() as i32;
    let mut server = match Server::attach(child) {
        Ok(s) => s,
        Err(e) => {
            ledger.quarantine(gen, "START_FAILED")?;
            return Err(e);
        }
    };
    server.chat = Some(Evidence {
        codex_home: Some(home.codex_home.clone()),
        cwd: Some(cwd.clone()),
        generation: gen,
        h3_account_only: true,
        ..Default::default()
    });
    server.events.runtime = format!("{epoch}:{gen}");

    let pgid = unsafe { getpgid(pid) };
    let mut init_step = Value::Null;
    let mut initialized_sent = false;
    let mut config_read_step = Value::Null;
    let mut requirements_step = Value::Null;
    let mut account_step = Value::Null;
    let mut account_again_step = Value::Null;
    let mut limits_step = Value::Null;
    let mut models_visible = Value::Null;
    let mut models_all = Value::Null;
    let mut probe_error: Option<String> = None;

    if pid <= 1 || pgid != pid {
        probe_error = Some("进程组归属未确认".to_owned());
    } else if ledger.db.execute(
        "UPDATE runtime SET pid=?1,pgid=?1,root='OWNED_LIVE',grp='ANCHORED',lease='HELD' WHERE generation=?2 AND lease='STARTING'",
        params![pid, gen],
    )? != 1 {
        probe_error = Some("租约失效".to_owned());
    } else {
        match server.handshake_with_response() {
            Ok((init_id, init_resp)) => {
                initialized_sent = true;
                init_step = json!({
                    "requestId": init_id,
                    "responseId": init_id,
                    "result": super::h1_probe::sanitize_json(&init_resp),
                });
                match server.audit_chat_config_with_responses(&cwd, &home.codex_home) {
                    Ok(((cfg_id, cfg_resp), (req_id, req_resp))) => {
                        config_read_step = json!({
                            "requestId": cfg_id,
                            "responseId": cfg_id,
                            "result": super::h1_probe::sanitize_json(&cfg_resp),
                        });
                        requirements_step = json!({
                            "requestId": req_id,
                            "responseId": req_id,
                            "result": super::h1_probe::sanitize_json(&req_resp),
                        });
                        match read_account_and_limits(&mut server, gen) {
                            Ok(steps) => {
                                account_step = steps.account;
                                limits_step = steps.limits;
                                account_again_step = steps.account_again;
                                models_visible = steps.models_visible;
                                models_all = steps.models_all;
                                if let Some(err) = steps.error {
                                    probe_error = Some(err);
                                }
                            }
                            Err(e) => probe_error = Some(e.to_string()),
                        }
                    }
                    Err(e) => probe_error = Some(e.to_string()),
                }
            }
            Err(e) => probe_error = Some(e.to_string()),
        }
    }

    let identity_ok =
        super::h1_probe::recheck_runtime(&base, install_root, &home, &epoch, &pin, boot());
    let live_before_close = matches!(server.child.try_wait(), Ok(None));
    let close_ok = server.close_chat().is_ok();
    let recheck_after_close =
        super::h1_probe::recheck_runtime(&base, install_root, &home, &epoch, &pin, boot());

    let stderr_line_count = server
        .stderr_lines
        .lock()
        .map(|lines| lines.len())
        .unwrap_or(0);
    let (root_status, grp_state, drained, forced, anomaly) = {
        let ev = server.chat.as_ref().unwrap();
        let status = ev
            .waited
            .map(|s| {
                format!(
                    "WAIT:{}",
                    s.code().map_or_else(|| s.to_string(), |c| c.to_string())
                )
            })
            .unwrap_or_else(|| "UNKNOWN".to_owned());
        (status, ev.group, ev.drained, ev.forced, ev.anomaly)
    };
    let descendants = if grp_state == "KNOWN_RESIDUAL" {
        "KNOWN_RESIDUAL"
    } else {
        "UNKNOWN"
    };
    ledger.db.execute(
        "UPDATE runtime SET root=?,grp=?,descendants=?,pipes=? WHERE generation=?",
        params![root_status, grp_state, descendants, drained, gen],
    )?;
    let reason = if probe_error.is_some() {
        if anomaly {
            "UNEXPECTED_ACTIVITY"
        } else if !identity_ok || !recheck_after_close {
            "IDENTITY"
        } else if !close_ok || forced || root_status != "WAIT:0" || grp_state != "EMPTY_OBSERVED" {
            "EXIT_UNCERTAIN"
        } else if !drained {
            "PIPES_UNKNOWN"
        } else {
            "HANDSHAKE_FAILED"
        }
    } else if !identity_ok || !recheck_after_close {
        "IDENTITY"
    } else if anomaly {
        "UNEXPECTED_ACTIVITY"
    } else if !close_ok || !live_before_close || forced || root_status != "WAIT:0" || grp_state != "EMPTY_OBSERVED" {
        "EXIT_UNCERTAIN"
    } else if !drained {
        "PIPES_UNKNOWN"
    } else {
        "HELPER_SCOPE_UNCONFIRMED"
    };
    ledger.quarantine(gen, reason)?;

    let (ledger_lease, ledger_reason): (String, Option<String>) = ledger.db.query_row(
        "SELECT lease, reason FROM runtime WHERE generation=?",
        [gen],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let integrity: String = ledger
        .db
        .query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
    let request_count: i64 = ledger
        .db
        .query_row("SELECT COUNT(*) FROM request WHERE generation=?", [gen], |r| {
            r.get(0)
        })?;
    let observed_methods: Vec<Value> = server
        .chat
        .as_ref()
        .map(|ev| {
            ev.observed_notifications
                .iter()
                .filter_map(|v| v["method"].as_str().map(|m| json!(m)))
                .collect()
        })
        .unwrap_or_default();
    let pin_val: Value = serde_json::from_str(&pin).unwrap_or(Value::Null);
    let session_ok = probe_error.is_none()
        && identity_ok
        && recheck_after_close
        && !anomaly
        && close_ok
        && !forced
        && drained
        && root_status == "WAIT:0"
        && grp_state == "EMPTY_OBSERVED";
    let ledger_sha256_after = super::provider_storage::sha256_file(&state.ledger_path)?;

    Ok(json!({
        "runMode": "h3-account",
        "authorization": {
            "authorizationId": auth.authorization_id,
            "grantedBy": auth.granted_by,
            "grantedAt": auth.granted_at,
            "expiresAt": auth.expires_at,
            "verifiedAt": now,
            "approvalReceiptLedgerSha256": receipt.ledger_sha256_after,
            "approvalReceiptApprovedAt": receipt.approved_at,
        },
        "binaryPath": exe,
        "installRoot": install_root,
        "argv": H3_ARGV,
        "pinSha256": pin_sha256,
        "pinSummary": {
            "policy": pin_val["policy"],
            "provider": pin_val["provider"],
            "arch": pin_val["arch"],
            "source": pin_val["source"],
            "version": pin_val["version"],
            "fileCount": pin_val["files"].as_array().map(|a| a.len()),
        },
        "scopeSha256": scope_sha256,
        "ledgerSha256Before": state.ledger_sha256,
        "ledgerSha256After": ledger_sha256_after,
        "codexHome": home.codex_home,
        "cwd": cwd,
        "configSha256": home.config_sha256,
        "sanitizedEnv": env_sanitized,
        "allowedRpcScope": [
            "initialize",
            "initialized",
            "config/read",
            "configRequirements/read",
            "account/read",
            "model/list",
            "account/rateLimits/read"
        ],
        "forbiddenRpcScope": [
            "thread/start",
            "thread/resume",
            "turn/start",
            "command/exec",
            "account/login/start",
            "account/login/cancel"
        ],
        "protocolSteps": {
            "initialize": init_step,
            "initialized": { "sent": initialized_sent },
            "configRead": config_read_step,
            "configRequirementsRead": requirements_step,
            "accountRead": account_step,
            "accountReadAgain": account_again_step,
            "rateLimitsRead": limits_step,
            "modelListVisible": models_visible,
            "modelListIncludingHidden": models_all,
        },
        "observedNotificationMethods": observed_methods,
        "stderrLineCount": stderr_line_count,
        "sessionOk": session_ok,
        "error": probe_error.map(|e| super::h1_probe::sanitize_string(&e)),
        "shutdown": {
            "generation": gen,
            "generationBefore": generation_before,
            "pid": pid,
            "pgid": pgid,
            "liveBeforeClose": live_before_close,
            "closeOk": close_ok,
            "root": root_status,
            "grp": grp_state,
            "descendants": descendants,
            "pipesDrained": drained,
            "forcedKill": forced,
            "anomaly": anomaly,
            "recheckBeforeClose": identity_ok,
            "recheckAfterClose": recheck_after_close,
            "ledgerLease": ledger_lease,
            "ledgerReason": ledger_reason,
            "ledgerIntegrity": integrity,
            "requestCount": request_count,
        },
    }))
}

struct ReadSteps {
    account: Value,
    account_again: Value,
    limits: Value,
    models_visible: Value,
    models_all: Value,
    error: Option<String>,
}

/// The frozen read sequence. The billing gate is fail-closed: the rate limit
/// response is validated before anything else is claimed, and the account is
/// read a second time to prove it did not change in flight.
fn read_account_and_limits(server: &mut Server, generation: i64) -> Result<ReadSteps> {
    let mut steps = ReadSteps {
        account: Value::Null,
        account_again: Value::Null,
        limits: Value::Null,
        models_visible: Value::Null,
        models_all: Value::Null,
        error: None,
    };
    let account = match server.call("account/read", json!({ "refreshToken": false })) {
        Ok(value) => value,
        Err(e) => {
            steps.error = Some(format!("account/read 失败：{e}"));
            return Ok(steps);
        }
    };
    let identity = match super::policy::validate_account_response(&account, generation) {
        Ok(identity) => identity,
        Err(e) => {
            steps.account = project_account(&account, generation);
            steps.error = Some(e.to_string());
            return Ok(steps);
        }
    };
    steps.account = json!({
        "request": { "method": "account/read", "params": { "refreshToken": false } },
        "response": project_account(&account, generation),
        "identityBound": {
            "generation": identity.generation,
            "accountIdMasked": masked(identity.account_id.as_deref()),
            "userIdMasked": masked(identity.user_id.as_deref()),
            "planType": identity.plan_type,
        },
    });

    match collect_models(server, false) {
        Ok(models) => {
            steps.models_visible = models;
        }
        Err(e) => {
            steps.error = Some(format!("model/list 失败：{e}"));
            return Ok(steps);
        }
    }
    match collect_models(server, true) {
        Ok(all) => steps.models_all = all,
        Err(e) => {
            steps.error = Some(format!("model/list（含隐藏）失败：{e}"));
            return Ok(steps);
        }
    }

    let limits = match server.call(
        "account/rateLimits/read",
        json!({ "supportsLunaReserve": false, "excludeResetCreditDetails": true }),
    ) {
        Ok(value) => value,
        Err(e) => {
            steps.error = Some(format!("account/rateLimits/read 失败：{e}"));
            return Ok(steps);
        }
    };
    let receipt = match super::policy::validate_rate_limits_response(&limits, &identity, Instant::now())
    {
        Ok(receipt) => receipt,
        Err(e) => {
            steps.limits = json!({
                "request": {
                    "method": "account/rateLimits/read",
                    "params": { "supportsLunaReserve": false, "excludeResetCreditDetails": true }
                },
                "response": project_limits(&limits),
                "gate": { "passed": false, "reason": e.to_string() },
            });
            steps.error = Some(e.to_string());
            return Ok(steps);
        }
    };
    steps.limits = json!({
        "request": {
            "method": "account/rateLimits/read",
            "params": { "supportsLunaReserve": false, "excludeResetCreditDetails": true }
        },
        "response": project_limits(&limits),
        "gate": {
            "passed": true,
            "ordinaryUsageAllowed": receipt.ordinary_usage_allowed,
            "fresh": receipt.is_valid_for(
                &identity,
                Instant::now(),
                super::policy::BILLING_RECEIPT_MAX_AGE
            ),
        },
    });

    let account_again = match server.call("account/read", json!({ "refreshToken": false })) {
        Ok(value) => value,
        Err(e) => {
            steps.error = Some(format!("account/read 复核失败：{e}"));
            return Ok(steps);
        }
    };
    let identity_again = match super::policy::validate_account_response(&account_again, generation) {
        Ok(identity) => identity,
        Err(e) => {
            steps.error = Some(e.to_string());
            return Ok(steps);
        }
    };
    let stable = identity_again.user_id == identity.user_id
        && identity_again.account_id == identity.account_id;
    steps.account_again = json!({
        "response": project_account(&account_again, generation),
        "stable": stable,
    });
    if !stable {
        steps.error = Some("账户核验期间发生变更，已拒绝".to_owned());
    }
    Ok(steps)
}

/// Reads the model catalogue with the production request shape and records
/// the pagination and completeness evidence.
fn collect_models(server: &mut Server, include_hidden: bool) -> Result<Value> {
    let mut cursor = Value::Null;
    let mut pages = 0usize;
    let mut entries: Vec<Value> = Vec::new();
    let mut truncated = false;
    let mut next_cursor_present = false;
    for _ in 0..16 {
        let page = server.call(
            "model/list",
            json!({
                "cursor": cursor,
                "limit": 100,
                "includeHidden": include_hidden,
                "modelProvider": "openai"
            }),
        )?;
        pages += 1;
        let data = page
            .get("data")
            .and_then(Value::as_array)
            .ok_or("无效的模型目录")?;
        entries.extend(data.iter().cloned());
        let next = page
            .get("nextCursor")
            .or_else(|| page.get("next_cursor"))
            .filter(|v| !v.is_null());
        match next {
            Some(next) => {
                next_cursor_present = true;
                cursor = next.clone();
            }
            None => {
                next_cursor_present = false;
                break;
            }
        }
    }
    if pages >= 16 && next_cursor_present {
        truncated = true;
    }
    let mut out = project_models(&entries, include_hidden);
    out["pagesFetched"] = json!(pages);
    out["hasNextCursor"] = json!(next_cursor_present);
    out["truncatedAtPageLimit"] = json!(truncated);
    Ok(out)
}

#[cfg(h1_handshake_probe)]
fn write_private_json(path: &Path, value: &Value) -> Result<()> {
    let bytes = serde_json::to_vec_pretty(value)?;
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .custom_flags(0x20000000 | 4)
        .open(path)?;
    file.write_all(&bytes)?;
    file.write_all(b"\n")?;
    file.sync_all()?;
    Ok(())
}

#[cfg(h1_handshake_probe)]
fn absolute_new(path: &Path, label: &str) -> Result<()> {
    if !path.is_absolute() {
        return Err(format!("{label} 必须为绝对路径").into());
    }
    if fs::symlink_metadata(path).is_ok() {
        return Err(format!("{label} 已存在，拒绝覆盖").into());
    }
    Ok(())
}

#[cfg(h1_handshake_probe)]
pub(crate) fn run_cli_approve() -> Result<()> {
    let args: Vec<String> = std::env::args().collect();
    let mut auth: Option<PathBuf> = None;
    let mut audit_out: Option<PathBuf> = None;
    let mut out: Option<PathBuf> = None;
    let mut i = 2;
    while i < args.len() {
        match args[i].as_str() {
            "--auth" => {
                i += 1;
                auth = Some(PathBuf::from(args.get(i).ok_or("缺少 --auth 参数值")?));
            }
            "--audit-out" => {
                i += 1;
                audit_out = Some(PathBuf::from(args.get(i).ok_or("缺少 --audit-out 参数值")?));
            }
            "--out" => {
                i += 1;
                out = Some(PathBuf::from(args.get(i).ok_or("缺少 --out 参数值")?));
            }
            other => return Err(format!("未知或未授权参数：{other}").into()),
        }
        i += 1;
    }
    let auth = auth.ok_or("必须提供 --auth <abs-path>")?;
    let audit_out = audit_out.ok_or("必须提供 --audit-out <abs-path>")?;
    let out = out.ok_or("必须提供 --out <abs-path>")?;
    absolute_new(&audit_out, "H3 --audit-out")?;
    absolute_new(&out, "H3 --out")?;
    let receipt = run_h3_approve(Path::new(trust::INSTALL), &auth, &audit_out)?;
    write_private_json(&out, &receipt)?;
    println!(
        "H3_APPROVE_DONE authorization={} pinSha={} scopeSha={} ledgerSha={} approver={} archived={}",
        receipt["authorization"]["authorizationId"].as_str().unwrap_or("?"),
        receipt["target"]["pinSha256"].as_str().unwrap_or("?"),
        receipt["target"]["scopeSha256"].as_str().unwrap_or("?"),
        receipt["target"]["ledgerSha256Before"].as_str().unwrap_or("?"),
        receipt["approval"]["storedApprover"].as_str().unwrap_or("?"),
        receipt["replaced"]["auditArchivePath"].as_str().unwrap_or("?"),
    );
    Ok(())
}

#[cfg(h1_handshake_probe)]
pub(crate) fn run_cli_account() -> Result<()> {
    let args: Vec<String> = std::env::args().collect();
    let mut auth: Option<PathBuf> = None;
    let mut approval_receipt: Option<PathBuf> = None;
    let mut out: Option<PathBuf> = None;
    let mut i = 2;
    while i < args.len() {
        match args[i].as_str() {
            "--auth" => {
                i += 1;
                auth = Some(PathBuf::from(args.get(i).ok_or("缺少 --auth 参数值")?));
            }
            "--approval-receipt" => {
                i += 1;
                approval_receipt = Some(PathBuf::from(
                    args.get(i).ok_or("缺少 --approval-receipt 参数值")?,
                ));
            }
            "--out" => {
                i += 1;
                out = Some(PathBuf::from(args.get(i).ok_or("缺少 --out 参数值")?));
            }
            other => return Err(format!("未知或未授权参数：{other}").into()),
        }
        i += 1;
    }
    let auth = auth.ok_or("必须提供 --auth <abs-path>")?;
    let approval_receipt = approval_receipt.ok_or("必须提供 --approval-receipt <abs-path>")?;
    let out = out.ok_or("必须提供 --out <abs-path>")?;
    absolute_new(&out, "H3 --out")?;
    let receipt = run_h3_account(Path::new(trust::INSTALL), &auth, &approval_receipt)?;
    write_private_json(&out, &receipt)?;
    println!(
        "H3_ACCOUNT_DONE sessionOk={} generation={} lease={} reason={} root={} grp={} descendants={} pipesDrained={} requestCount={}",
        receipt["sessionOk"].as_bool().unwrap_or(false),
        receipt["shutdown"]["generation"].as_i64().unwrap_or(-1),
        receipt["shutdown"]["ledgerLease"].as_str().unwrap_or("?"),
        receipt["shutdown"]["ledgerReason"].as_str().unwrap_or("?"),
        receipt["shutdown"]["root"].as_str().unwrap_or("?"),
        receipt["shutdown"]["grp"].as_str().unwrap_or("?"),
        receipt["shutdown"]["descendants"].as_str().unwrap_or("?"),
        receipt["shutdown"]["pipesDrained"].as_bool().unwrap_or(false),
        receipt["shutdown"]["requestCount"].as_i64().unwrap_or(-1),
    );
    Ok(())
}
