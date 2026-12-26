//! Compile-time-gated, debug-only H1 diagnostic handshake probe.
//! Reuses trust, ExclusiveHome, Ledger, Server, and policy validators.
//! Never compiled into default or release builds; never enables chat/auth/models.
use super::*;
use sha2::{Digest, Sha256};
#[cfg(h1_handshake_probe)]
use std::{
    fs::{self, OpenOptions},
    io::Write,
    os::unix::fs::OpenOptionsExt,
};

pub(crate) const H1_ARGV: &[&str] = &["app-server", "--stdio", "--strict-config"];

fn is_secret_key(key: &str) -> bool {
    if matches!(
        key,
        "cli_auth_credentials_store" | "cliAuthCredentialsStore"
    ) {
        return false;
    }
    let lower = key.to_ascii_lowercase();
    [
        "token",
        "secret",
        "password",
        "api_key",
        "apikey",
        "authorization",
        "cookie",
        "private_key",
        "bearer",
        "jwt",
        "refresh_token",
        "access_key",
        "credential",
    ]
    .iter()
    .any(|needle| lower.contains(needle))
}

fn looks_like_secret_string(s: &str) -> bool {
    let trimmed = s.trim();
    if trimmed.starts_with("sk-") && trimmed.len() >= 12 {
        return true;
    }
    if trimmed
        .get(..7)
        .is_some_and(|p| p.eq_ignore_ascii_case("bearer "))
    {
        return true;
    }
    let parts: Vec<&str> = trimmed.split('.').collect();
    if parts.len() == 3
        && parts.iter().all(|p| {
            p.len() >= 12
                && p.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        })
    {
        return true;
    }
    false
}

pub(crate) fn sanitize_string(s: &str) -> String {
    if looks_like_secret_string(s) {
        return "[REDACTED]".to_owned();
    }
    let out = s.to_owned();
    for prefix in ["Bearer ", "bearer ", "sk-"] {
        if out.contains(prefix) {
            return "[REDACTED]".to_owned();
        }
    }
    out.chars().take(512).collect()
}

pub(crate) fn sanitize_json(v: &Value) -> Value {
    match v {
        Value::Object(map) => {
            let mut out = serde_json::Map::with_capacity(map.len());
            for (k, val) in map {
                if is_secret_key(k) {
                    out.insert(k.clone(), Value::String("[REDACTED]".to_owned()));
                } else {
                    out.insert(k.clone(), sanitize_json(val));
                }
            }
            Value::Object(out)
        }
        Value::Array(items) => Value::Array(items.iter().map(sanitize_json).collect()),
        Value::String(s) => Value::String(sanitize_string(s)),
        other => other.clone(),
    }
}

pub(super) fn build_scope(base: &Path, home: &home::ExclusiveHome) -> Result<String> {
    crate::dsh_live::check_workspace(base)?;
    trust::private_dir(base)?;
    home.recheck()?;
    Ok(json!({
        "home": base,
        "codexHome": home.codex_home,
        "configSha256": home.config_sha256,
        "credentialsStore": "keyring",
        "provider": "openai",
        "authMethod": "chatgpt",
        "isolation": "isolatedDynamicTools+ephemeral",
        "permission": "chat-only",
        "billing": "chatgpt",
        "policy": 2
    })
    .to_string())
}

pub(super) fn recheck_runtime(
    base: &Path,
    install_root: &Path,
    home: &home::ExclusiveHome,
    expected_epoch: &str,
    expected_pin: &str,
    current_epoch: Result<String>,
) -> bool {
    build_scope(base, home).is_ok()
        && current_epoch.is_ok_and(|e| e == expected_epoch)
        && trust::inspect(install_root).is_ok_and(|(_, p, _audit)| p == expected_pin)
}

pub(crate) fn run_h1_handshake(
    base: &Path,
    install_root: &Path,
    argv: &[&str],
    custom_boot: Option<&str>,
) -> Result<Value> {
    let ledger = Ledger::open(base)?;
    ledger.idle()?;
    let home = home::ExclusiveHome::prepare(base, None)?;
    let epoch = match custom_boot {
        Some(e) => e.to_owned(),
        None => boot()?,
    };
    if !valid_boot(&epoch) {
        return Err("缺少有效系统启动代次".into());
    }
    let (exe, pin, _audit) = trust::inspect(install_root)?;
    let scope = build_scope(base, &home)?;

    ledger.db.execute(
        "INSERT OR REPLACE INTO approval(id,pin,approved_at,approver) VALUES(1,?,unixepoch(),'h1-diagnostic')",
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
        match custom_boot {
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
        h1_only_rpc: true,
        ..Default::default()
    });
    server.events.runtime = format!("{epoch}:{gen}");

    let pgid = unsafe { getpgid(pid) };
    let mut init_step = Value::Null;
    let mut initialized_sent = false;
    let mut config_read_step = Value::Null;
    let mut requirements_step = Value::Null;
    let mut handshake_err: Option<String> = None;

    if pid <= 1 || pgid != pid {
        handshake_err = Some("进程组归属未确认".to_owned());
    } else if !recheck_runtime(base, install_root, &home, &epoch, &pin, epoch_fn()) {
        handshake_err = Some("NEEDS_READMISSION".to_owned());
    } else if ledger.db.execute(
        "UPDATE runtime SET pid=?1,pgid=?1,root='OWNED_LIVE',grp='ANCHORED',lease='HELD' WHERE generation=?2 AND lease='STARTING'",
        params![pid, gen],
    )? != 1 {
        handshake_err = Some("租约失效".to_owned());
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
                    }
                    Err(e) => handshake_err = Some(e.to_string()),
                }
            }
            Err(e) => handshake_err = Some(e.to_string()),
        }
    }

    // H1-D: Always close immediately after handshake, never equating root exit
    // with full process-tree exit.
    let identity_ok = recheck_runtime(base, install_root, &home, &epoch, &pin, epoch_fn());
    let live_before_close = matches!(server.child.try_wait(), Ok(None));
    let close_ok = server.close_chat().is_ok();
    let recheck_after_close = recheck_runtime(base, install_root, &home, &epoch, &pin, epoch_fn());

    let stderr_lines: Vec<String> = server
        .stderr_lines
        .lock()
        .map(|buf| buf.iter().map(|s| sanitize_string(s)).collect())
        .unwrap_or_default();

    let (root_status, grp_state, drained, forced, anomaly, observed_notifications) = {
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
        let notifs: Vec<Value> = ev.observed_notifications.iter().map(sanitize_json).collect();
        (status, ev.group, ev.drained, ev.forced, ev.anomaly, notifs)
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

    let reason = if handshake_err.is_some() {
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

    let pin_val: Value = serde_json::from_str(&pin).unwrap_or(Value::Null);
    let pin_sha256 = trust::hex(&Sha256::digest(pin.as_bytes()));
    let handshake_ok = handshake_err.is_none()
        && identity_ok
        && recheck_after_close
        && !anomaly
        && close_ok
        && !forced
        && drained
        && root_status == "WAIT:0"
        && grp_state == "EMPTY_OBSERVED";

    Ok(json!({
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
        "allowedRpcScope": ["initialize", "initialized", "config/read", "configRequirements/read"],
        "protocolSteps": {
            "initialize": init_step,
            "initialized": { "sent": initialized_sent },
            "configRead": config_read_step,
            "configRequirementsRead": requirements_step,
        },
        "observedNotifications": observed_notifications,
        "stderrLines": stderr_lines,
        "handshakeOk": handshake_ok,
        "error": handshake_err.map(|e| sanitize_string(&e)),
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
    if std::env::args().nth(1).as_deref() == Some("--h2-auth") {
        return super::h2_auth_probe::run_cli();
    }
    if std::env::args().nth(1).as_deref() == Some("--recover") {
        return super::recovery::run_cli();
    }
    if std::env::args().nth(1).as_deref() == Some("--h3-approve") {
        return super::h3_probe::run_cli_approve();
    }
    if std::env::args().nth(1).as_deref() == Some("--h3-account") {
        return super::h3_probe::run_cli_account();
    }
    if std::env::args().nth(1).as_deref() == Some("--codex-state") {
        return super::provider_storage::run_cli();
    }
    let args: Vec<String> = std::env::args().collect();
    let mut base: Option<PathBuf> = None;
    let mut out: Option<PathBuf> = None;
    let mut i = 1;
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
            other => return Err(format!("未知或未授权参数：{other}").into()),
        }
        i += 1;
    }
    let base = base.ok_or("必须提供 --base <abs-path>")?;
    let out = out.ok_or("必须提供 --out <abs-path>")?;
    let base_canon = home::validate_path(&base, None)?;
    if fs::read_dir(&base_canon)?.next().is_some() {
        return Err("H1 --base 目录必须为空".into());
    }
    if !out.is_absolute() {
        return Err("H1 --out 必须为绝对路径".into());
    }

    let receipt = run_h1_handshake(&base_canon, Path::new(trust::INSTALL), H1_ARGV, None)?;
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

    let ok = receipt["handshakeOk"].as_bool().unwrap_or(false);
    println!(
        "H1_PROBE_DONE handshakeOk={ok} lease={} reason={} root={} grp={} descendants={} pipesDrained={}",
        receipt["shutdown"]["ledgerLease"].as_str().unwrap_or("?"),
        receipt["shutdown"]["ledgerReason"].as_str().unwrap_or("?"),
        receipt["shutdown"]["root"].as_str().unwrap_or("?"),
        receipt["shutdown"]["grp"].as_str().unwrap_or("?"),
        receipt["shutdown"]["descendants"].as_str().unwrap_or("?"),
        receipt["shutdown"]["pipesDrained"].as_bool().unwrap_or(false),
    );
    if !ok {
        return Err(receipt["error"]
            .as_str()
            .unwrap_or("H1 握手或关闭核验未通过")
            .into());
    }
    Ok(())
}
