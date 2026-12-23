//! Debug-only H2 authentication diagnostic probe.
//!
//! Reuses the H1 compile-time gate (`h1_handshake_probe`), trust checks,
//! exclusive home, ledger, and stdio transport. It permits only the four
//! pre-login metadata reads plus `account/login/start` (ChatGPT browser flow)
//! and `account/login/cancel`. It never calls account/read, thread/model RPCs,
//! and never prints or persists the returned authorization URL.
use super::*;
use crate::native::chat::h1_probe::{
    build_scope, recheck_runtime, sanitize_json, sanitize_string,
};
use sha2::{Digest, Sha256};
use std::{
    fs::OpenOptions,
    io::Write,
    os::unix::fs::OpenOptionsExt,
    time::{Duration, Instant},
};
use url::Url;

#[cfg(h1_handshake_probe)]
const H2_LOGIN_TIMEOUT: Duration = Duration::from_secs(11 * 60);
const CANCEL_GRACE: Duration = Duration::from_secs(2);

#[derive(Clone, Copy)]
pub(super) struct H2AuthOptions<'a> {
    pub custom_boot: Option<&'a str>,
    pub wait_timeout: Duration,
    pub open_browser: bool,
    pub cancel_file: Option<&'a Path>,
    pub ready_file: Option<&'a Path>,
}

#[derive(Clone, Debug)]
struct AuthEvidence {
    login_id: Option<String>,
    outcome: &'static str,
    start_request_id: Option<u64>,
    cancel_request_id: Option<u64>,
    cancel_status: Option<String>,
    login_start_count: u32,
    login_cancel_count: u32,
    auth_url_valid: bool,
    browser_open_attempted: bool,
    browser_open_ok: bool,
    completion_success: Option<bool>,
    completion_error_present: bool,
    protocol_error: Option<&'static str>,
}

impl Default for AuthEvidence {
    fn default() -> Self {
        Self {
            login_id: None,
            outcome: "not_started",
            start_request_id: None,
            cancel_request_id: None,
            cancel_status: None,
            login_start_count: 0,
            login_cancel_count: 0,
            auth_url_valid: false,
            browser_open_attempted: false,
            browser_open_ok: false,
            completion_success: None,
            completion_error_present: false,
            protocol_error: None,
        }
    }
}

pub(super) fn validate_auth_url(raw: &str) -> bool {
    if raw.is_empty() || raw.len() > 16_384 {
        return false;
    }
    let Ok(url) = Url::parse(raw) else {
        return false;
    };
    if url.scheme() != "https"
        || url.host_str() != Some("auth.openai.com")
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
        || url.path() != "/oauth/authorize"
    {
        return false;
    }
    let mut redirects = url.query_pairs().filter(|(key, _)| key == "redirect_uri");
    let Some((_, value)) = redirects.next() else {
        return false;
    };
    if redirects.next().is_some() {
        return false;
    }
    let Ok(callback) = Url::parse(&value) else {
        return false;
    };
    callback.scheme() == "http"
        && matches!(callback.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"))
        && callback.port().is_some()
        && callback.path() == "/auth/callback"
        && callback.username().is_empty()
        && callback.password().is_none()
}

#[cfg(target_os = "macos")]
fn open_system_browser(url: &str) -> bool {
    std::process::Command::new("/usr/bin/open")
        .arg("--")
        .arg(url)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .is_ok_and(|status| status.success())
}

#[cfg(not(target_os = "macos"))]
fn open_system_browser(_url: &str) -> bool {
    false
}

fn write_ready_file(path: &Path, login_id: &str) -> Result<()> {
    if !path.is_absolute() {
        return Err("H2 --ready-file 必须为绝对路径".into());
    }
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .custom_flags(0x20000000 | 4)
        .open(path)?;
    let value = json!({"stage": "browser_open_requested", "loginId": login_id});
    file.write_all(&serde_json::to_vec(&value)?)?;
    file.write_all(b"\n")?;
    file.sync_all()?;
    Ok(())
}

fn completion_fields(v: &Value) -> (bool, bool) {
    let success = v["params"]["success"].as_bool().unwrap_or(false);
    let error_present = v["params"]["error"]
        .as_str()
        .is_some_and(|error| !error.is_empty());
    (success, error_present)
}

fn observed_completion(server: &Server, login_id: &str) -> Option<(bool, bool)> {
    let evidence = server.chat.as_ref()?;
    evidence
        .observed_notifications
        .iter()
        .find(|v| {
            v["method"] == "account/login/completed"
                && v["params"]["loginId"].as_str() == Some(login_id)
        })
        .map(completion_fields)
}

fn notification_counts(server: &Server, login_id: Option<&str>) -> (usize, usize, usize) {
    let Some(evidence) = server.chat.as_ref() else {
        return (0, 0, 0);
    };
    let mut matched = 0;
    let mut unmatched = 0;
    let mut account_updated = 0;
    for v in &evidence.observed_notifications {
        match v["method"].as_str() {
            Some("account/login/completed") => {
                if login_id.is_some() && v["params"]["loginId"].as_str() == login_id {
                    matched += 1;
                } else {
                    unmatched += 1;
                }
            }
            Some("account/updated") => account_updated += 1,
            _ => {}
        }
    }
    (matched, unmatched, account_updated)
}

enum WaitOutcome {
    Matched(bool, bool),
    Cancelled,
    TimedOut,
}

fn wait_for_login_completion(
    server: &mut Server,
    login_id: &str,
    deadline: Instant,
    cancel_file: Option<&Path>,
) -> std::result::Result<WaitOutcome, &'static str> {
    loop {
        if let Some((success, error_present)) = observed_completion(server, login_id) {
            return Ok(WaitOutcome::Matched(success, error_present));
        }
        if cancel_file.is_some_and(Path::is_file) {
            return Ok(WaitOutcome::Cancelled);
        }
        let now = Instant::now();
        if now >= deadline {
            return Ok(WaitOutcome::TimedOut);
        }
        let slice = (deadline - now).min(Duration::from_millis(100));
        match server.next(now + slice, false) {
            Ok(_) => {}
            Err(err) if err.to_string().contains("等待响应超时") => {}
            Err(_) => return Err("login_wait_failed"),
        }
    }
}

fn apply_completion(evidence: &mut AuthEvidence, success: bool, error_present: bool) {
    evidence.completion_success = Some(success);
    evidence.completion_error_present = error_present;
    evidence.outcome = if success { "success" } else { "rejected" };
}

fn run_login(server: &mut Server, opts: &H2AuthOptions<'_>) -> AuthEvidence {
    let mut evidence = AuthEvidence::default();
    let response = match server.call("account/login/start", json!({"type": "chatgpt"})) {
        Ok(response) => response,
        Err(_) => {
            evidence.login_start_count = 1;
            evidence.outcome = "protocol_error";
            evidence.protocol_error = Some("login_start_failed");
            return evidence;
        }
    };
    evidence.login_start_count = 1;
    evidence.start_request_id = Some(server.seq);
    let login_id = response["loginId"].as_str().unwrap_or("");
    if response["type"].as_str() != Some("chatgpt")
        || login_id.is_empty()
        || login_id.len() > 256
    {
        evidence.outcome = "protocol_error";
        evidence.protocol_error = Some("login_start_invalid");
        return evidence;
    }
    let login_id = login_id.to_owned();
    evidence.login_id = Some(login_id.clone());
    let Some(auth_url) = response["authUrl"].as_str() else {
        evidence.outcome = "protocol_error";
        evidence.protocol_error = Some("login_url_invalid");
        return evidence;
    };
    evidence.auth_url_valid = validate_auth_url(auth_url);
    if !evidence.auth_url_valid {
        evidence.outcome = "protocol_error";
        evidence.protocol_error = Some("login_url_invalid");
    }

    let mut must_cancel = evidence.protocol_error.is_some();
    if !must_cancel && opts.open_browser {
        evidence.browser_open_attempted = true;
        evidence.browser_open_ok = open_system_browser(auth_url);
        if !evidence.browser_open_ok {
            evidence.outcome = "browser_failed";
            evidence.protocol_error = Some("browser_open_failed");
            must_cancel = true;
        }
    }
    if !must_cancel {
        if let Some(path) = opts.ready_file {
            if write_ready_file(path, &login_id).is_err() {
                evidence.outcome = "protocol_error";
                evidence.protocol_error = Some("ready_file_failed");
                must_cancel = true;
            }
        }
    }

    if !must_cancel {
        if let Some((success, error_present)) = observed_completion(server, &login_id) {
            apply_completion(&mut evidence, success, error_present);
            return evidence;
        }
        let deadline = Instant::now() + opts.wait_timeout;
        match wait_for_login_completion(server, &login_id, deadline, opts.cancel_file) {
            Ok(WaitOutcome::Matched(success, error_present)) => {
                apply_completion(&mut evidence, success, error_present);
                return evidence;
            }
            Ok(WaitOutcome::Cancelled) => {
                evidence.outcome = "cancelled";
                must_cancel = true;
            }
            Ok(WaitOutcome::TimedOut) => {
                evidence.outcome = "timed_out";
                must_cancel = true;
            }
            Err(code) => {
                evidence.outcome = "protocol_error";
                evidence.protocol_error = Some(code);
                must_cancel = true;
            }
        }
    }

    if must_cancel {
        evidence.login_cancel_count = 1;
        match server.call("account/login/cancel", json!({"loginId": login_id})) {
            Ok(response) => {
                evidence.cancel_request_id = Some(server.seq);
                let status = response["status"].as_str().unwrap_or("");
                evidence.cancel_status = Some(match status {
                    "canceled" => "canceled".to_owned(),
                    "notFound" => "notFound".to_owned(),
                    _ => "unknown".to_owned(),
                });
                if status != "canceled" && status != "notFound" && evidence.protocol_error.is_none()
                {
                    evidence.outcome = "protocol_error";
                    evidence.protocol_error = Some("login_cancel_invalid");
                }
            }
            Err(_) => {
                if evidence.protocol_error.is_none() {
                    evidence.outcome = "protocol_error";
                    evidence.protocol_error = Some("login_cancel_failed");
                }
            }
        }
        let grace_deadline = Instant::now() + opts.wait_timeout.min(CANCEL_GRACE);
        if evidence.completion_success.is_none() {
            if let Ok(WaitOutcome::Matched(success, error_present)) =
                wait_for_login_completion(server, &login_id, grace_deadline, None)
            {
                evidence.completion_success = Some(success);
                evidence.completion_error_present = error_present;
            }
        }
    }
    evidence
}

pub(super) fn run_h2_auth_handshake(
    base: &Path,
    install_root: &Path,
    argv: &[&str],
    opts: &H2AuthOptions<'_>,
) -> Result<Value> {
    let ledger = Ledger::open(base)?;
    ledger.idle()?;
    let home = home::ExclusiveHome::prepare(base, None)?;
    let epoch = match opts.custom_boot {
        Some(e) => e.to_owned(),
        None => boot()?,
    };
    if !valid_boot(&epoch) {
        return Err("缺少有效系统启动代次".into());
    }
    let (exe, pin) = trust::inspect(install_root)?;
    let scope = build_scope(base, &home)?;

    ledger.db.execute(
        "INSERT OR REPLACE INTO approval(id,pin,approved_at,approver) VALUES(1,?,unixepoch(),'h2-auth-diagnostic')",
        [&pin],
    )?;
    let gen = ledger.begin(&epoch, &pin, &scope)?;
    let cwd = home.prepare_empty_cwd(base, gen)?;
    let env = home.build_spawn_env(&cwd)?;
    let env_sanitized: Vec<Value> = env
        .iter()
        .map(|(k, v)| json!({ "key": k, "value": sanitize_string(v) }))
        .collect();

    let mut cmd = Command::new(&exe);
    cmd.env_clear()
        .current_dir(&cwd)
        .process_group(0)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .args(argv)
        .envs(env.iter().map(|(k, v)| (k.as_str(), v.as_str())));

    let epoch_fn = || -> Result<String> {
        match opts.custom_boot {
            Some(e) => Ok(e.to_owned()),
            None => boot(),
        }
    };
    if !recheck_runtime(base, install_root, &home, &epoch, &pin, epoch_fn()) {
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
        h2_auth_only: true,
        ..Default::default()
    });
    server.events.runtime = format!("{epoch}:{gen}");

    let pgid = unsafe { getpgid(pid) };
    let mut init_step = Value::Null;
    let mut initialized_sent = false;
    let mut config_read_step = Value::Null;
    let mut requirements_step = Value::Null;
    let mut probe_error: Option<String> = None;
    let mut auth = AuthEvidence::default();

    if pid <= 1 || pgid != pid {
        probe_error = Some("进程组归属未确认".to_owned());
    } else if !recheck_runtime(base, install_root, &home, &epoch, &pin, epoch_fn()) {
        probe_error = Some("NEEDS_READMISSION".to_owned());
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
                    "result": sanitize_json(&init_resp),
                });
                match server.audit_chat_config_with_responses(&cwd, &home.codex_home) {
                    Ok(((cfg_id, cfg_resp), (req_id, req_resp))) => {
                        config_read_step = json!({
                            "requestId": cfg_id,
                            "responseId": cfg_id,
                            "result": sanitize_json(&cfg_resp),
                        });
                        requirements_step = json!({
                            "requestId": req_id,
                            "responseId": req_id,
                            "result": sanitize_json(&req_resp),
                        });
                        auth = run_login(&mut server, opts);
                        if let Some(code) = auth.protocol_error {
                            probe_error = Some(code.to_owned());
                        }
                    }
                    Err(e) => probe_error = Some(e.to_string()),
                }
            }
            Err(e) => probe_error = Some(e.to_string()),
        }
    }

    let identity_ok = recheck_runtime(base, install_root, &home, &epoch, &pin, epoch_fn());
    let live_before_close = matches!(server.child.try_wait(), Ok(None));
    let close_ok = server.close_chat().is_ok();
    let recheck_after_close = recheck_runtime(base, install_root, &home, &epoch, &pin, epoch_fn());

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
    let (matched_count, unmatched_count, updated_count) =
        notification_counts(&server, auth.login_id.as_deref());
    let auth_ok = auth.outcome == "success"
        && auth.completion_success == Some(true)
        && matched_count > 0
        && probe_error.is_none();

    let pin_val: Value = serde_json::from_str(&pin).unwrap_or(Value::Null);
    let pin_sha256 = trust::hex(&Sha256::digest(pin.as_bytes()));
    let handshake_ok = probe_error.is_none()
        && identity_ok
        && recheck_after_close
        && !anomaly
        && close_ok
        && !forced
        && drained
        && root_status == "WAIT:0"
        && grp_state == "EMPTY_OBSERVED";

    let start_step = if auth.start_request_id.is_some() {
        json!({
            "requestId": auth.start_request_id,
            "responseId": auth.start_request_id,
            "type": "chatgpt",
            "loginId": auth.login_id,
            "authUrlValidated": auth.auth_url_valid,
            "browserOpenAttempted": auth.browser_open_attempted,
            "browserOpenOk": auth.browser_open_ok,
        })
    } else {
        Value::Null
    };
    let cancel_step = if auth.cancel_request_id.is_some() {
        json!({
            "requestId": auth.cancel_request_id,
            "responseId": auth.cancel_request_id,
            "status": auth.cancel_status,
        })
    } else {
        Value::Null
    };

    Ok(json!({
        "runMode": "h2-auth",
        "binaryPath": exe,
        "installRoot": install_root,
        "argv": argv,
        "pinSha256": pin_sha256,
        "pinSummary": {
            "policy": pin_val["policy"],
            "provider": pin_val["provider"],
            "arch": pin_val["arch"],
            "source": pin_val["source"],
            "version": pin_val["version"],
            "fileCount": pin_val["files"].as_array().map(|a| a.len()),
        },
        "codexHome": home.codex_home,
        "sqliteHome": home.sqlite_home,
        "logDir": home.log_dir,
        "tmpDir": home.tmp_dir,
        "cwd": cwd,
        "configSha256": home.config_sha256,
        "sanitizedEnv": env_sanitized,
        "allowedRpcScope": [
            "initialize",
            "initialized",
            "config/read",
            "configRequirements/read",
            "account/login/start",
            "account/login/cancel"
        ],
        "protocolSteps": {
            "initialize": init_step,
            "initialized": { "sent": initialized_sent },
            "configRead": config_read_step,
            "configRequirementsRead": requirements_step,
            "accountLoginStart": start_step,
            "accountLoginCancel": cancel_step,
        },
        "auth": {
            "requestedType": "chatgpt",
            "loginId": auth.login_id,
            "outcome": auth.outcome,
            "completionSuccess": auth.completion_success,
            "completionErrorPresent": auth.completion_error_present,
            "matchedCompletionCount": matched_count,
            "unmatchedCompletionCount": unmatched_count,
            "accountUpdatedCount": updated_count,
            "loginStartCount": auth.login_start_count,
            "loginCancelCount": auth.login_cancel_count,
            "loginStartRequestId": auth.start_request_id,
            "loginCancelRequestId": auth.cancel_request_id,
            "cancelStatus": auth.cancel_status,
            "authUrlValidated": auth.auth_url_valid,
            "browserOpenAttempted": auth.browser_open_attempted,
            "browserOpenOk": auth.browser_open_ok,
            "loginWaitTimeoutMs": opts.wait_timeout.as_millis(),
            "autoRetry": false,
            "protocolError": auth.protocol_error,
        },
        "observedNotificationMethods": observed_methods,
        "stderrLineCount": stderr_line_count,
        "handshakeOk": handshake_ok,
        "authOk": auth_ok,
        "error": probe_error.map(|e| sanitize_string(&e)),
        "shutdown": {
            "generation": gen,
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

#[cfg(h1_handshake_probe)]
pub(crate) fn run_cli() -> Result<()> {
    let args: Vec<String> = std::env::args().collect();
    if args.get(1).map(String::as_str) != Some("--h2-auth") {
        return Err("H2 认证诊断入口必须以 --h2-auth 开始".into());
    }
    let mut base: Option<PathBuf> = None;
    let mut out: Option<PathBuf> = None;
    let mut timeout_ms: u64 = H2_LOGIN_TIMEOUT.as_millis() as u64;
    let mut cancel_file: Option<PathBuf> = None;
    let mut ready_file: Option<PathBuf> = None;
    let mut i = 2;
    while i < args.len() {
        match args[i].as_str() {
            "--base" => {
                i += 1;
                base = Some(PathBuf::from(args.get(i).ok_or("缺少 --base 参数值")?));
            }
            "--out" => {
                i += 1;
                out = Some(PathBuf::from(args.get(i).ok_or("缺少 --out 参数值")?));
            }
            "--login-timeout-ms" => {
                i += 1;
                timeout_ms = args
                    .get(i)
                    .ok_or("缺少 --login-timeout-ms 参数值")?
                    .parse()
                    .map_err(|_| "无效的 --login-timeout-ms")?;
            }
            "--cancel-file" => {
                i += 1;
                cancel_file = Some(PathBuf::from(args.get(i).ok_or("缺少 --cancel-file 参数值")?));
            }
            "--ready-file" => {
                i += 1;
                ready_file = Some(PathBuf::from(args.get(i).ok_or("缺少 --ready-file 参数值")?));
            }
            other => return Err(format!("未知或未授权参数：{other}").into()),
        }
        i += 1;
    }
    let base = base.ok_or("必须提供 --base <abs-path>")?;
    let out = out.ok_or("必须提供 --out <abs-path>")?;
    let base_canon = home::validate_path(&base, None)?;
    if std::fs::read_dir(&base_canon)?.next().is_some() {
        return Err("H2 --base 目录必须为空".into());
    }
    if !out.is_absolute() {
        return Err("H2 --out 必须为绝对路径".into());
    }
    if std::fs::symlink_metadata(&out).is_ok() {
        return Err("H2 --out 已存在，拒绝覆盖".into());
    }
    if cancel_file.as_ref().is_some_and(|p| !p.is_absolute())
        || ready_file.as_ref().is_some_and(|p| !p.is_absolute())
    {
        return Err("H2 控制文件必须为绝对路径".into());
    }
    let opts = H2AuthOptions {
        custom_boot: None,
        wait_timeout: Duration::from_millis(timeout_ms),
        open_browser: true,
        cancel_file: cancel_file.as_deref(),
        ready_file: ready_file.as_deref(),
    };
    let receipt = run_h2_auth_handshake(
        &base_canon,
        Path::new(trust::INSTALL),
        crate::native::chat::h1_probe::H1_ARGV,
        &opts,
    )?;
    let bytes = serde_json::to_vec_pretty(&receipt)?;
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .custom_flags(0x20000000 | 4)
        .open(&out)?;
    file.write_all(&bytes)?;
    file.write_all(b"\n")?;
    file.sync_all()?;

    let auth_ok = receipt["authOk"].as_bool().unwrap_or(false);
    println!(
        "H2_AUTH_DONE authOk={auth_ok} outcome={} handshakeOk={} lease={} reason={} root={} grp={} descendants={} pipesDrained={}",
        receipt["auth"]["outcome"].as_str().unwrap_or("?"),
        receipt["handshakeOk"].as_bool().unwrap_or(false),
        receipt["shutdown"]["ledgerLease"].as_str().unwrap_or("?"),
        receipt["shutdown"]["ledgerReason"].as_str().unwrap_or("?"),
        receipt["shutdown"]["root"].as_str().unwrap_or("?"),
        receipt["shutdown"]["grp"].as_str().unwrap_or("?"),
        receipt["shutdown"]["descendants"].as_str().unwrap_or("?"),
        receipt["shutdown"]["pipesDrained"].as_bool().unwrap_or(false),
    );
    if !auth_ok {
        return Err("H2 认证未成功或未完成".into());
    }
    Ok(())
}
