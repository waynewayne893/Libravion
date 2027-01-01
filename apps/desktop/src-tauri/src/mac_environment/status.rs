//! User-initiated metadata checks, never a grant to start a paid turn.
//! Only fixed commands are accepted. Neither stdout nor stderr crosses IPC.
use super::{antigravity, LocalAgent};

#[path = "codex_connection.rs"]
pub(crate) mod codex_connection;
use crate::agent_adapter::dsh_acp::{AcpClient, StdioAcpTransport};
use crate::native::quota::evidence::{self as quota_evidence, RuntimeIdentity};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Read,
    os::unix::fs::MetadataExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::Manager;

const BAD: &str = "程序版本或签名已变化，请在官方客户端核对。";
const FAIL: &str = "未取得有效响应，请先在官方客户端核对登录和网络。";
const WAIT: Duration = Duration::from_secs(25);
static CHECK: Mutex<()> = Mutex::new(());
type Check<T> = Result<T, &'static str>;

fn digest(file: &Path) -> Check<[u8; 32]> {
    let m = file.symlink_metadata().map_err(|_| BAD)?;
    if !m.is_file() || m.mode() & 0o022 != 0 || m.len() > 600_000_000 {
        return Err(BAD);
    }
    let mut h = Sha256::new();
    let mut input = fs::File::open(file).map_err(|_| BAD)?;
    let mut buf = [0u8; 65536];
    loop {
        let n = input.read(&mut buf).map_err(|_| BAD)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(h.finalize().into())
}

// Node loads code split into chunks. Pin the complete installed release,
// not the shell shim. The three package-manager links are never invoked.
fn release(root: &Path, expected: &str) -> Check<()> {
    if root.canonicalize().map_err(|_| BAD)? != root {
        return Err(BAD);
    }
    let mut dirs = vec![root.to_owned()];
    let mut files = Vec::new();
    let mut n = 0;
    while let Some(dir) = dirs.pop() {
        if dir.metadata().map_err(|_| BAD)?.mode() & 0o022 != 0 {
            return Err(BAD);
        }
        for child in dir.read_dir().map_err(|_| BAD)? {
            n += 1;
            if n > 5000 {
                return Err(BAD);
            }
            let path = child.map_err(|_| BAD)?.path();
            let kind = path.symlink_metadata().map_err(|_| BAD)?;
            if kind.is_dir() {
                dirs.push(path);
            } else if kind.is_file() {
                files.push(path);
            } else if !kind.is_symlink()
                || path.parent() != Some(root.join("node_modules/.bin").as_path())
                || !path.canonicalize().map_err(|_| BAD)?.starts_with(root)
            {
                return Err(BAD);
            }
        }
    }
    files.sort_by(|a, b| {
        a.as_os_str()
            .as_encoded_bytes()
            .cmp(b.as_os_str().as_encoded_bytes())
    });
    let mut h = Sha256::new();
    for path in files {
        h.update(
            path.strip_prefix(root)
                .map_err(|_| BAD)?
                .as_os_str()
                .as_encoded_bytes(),
        );
        h.update([0]);
        h.update(digest(&path)?);
    }
    if h.finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<String>()
        != expected
    {
        return Err(BAD);
    }
    Ok(())
}

fn base(home: &Path, tmp: &Path) -> Command {
    let mut cmd = Command::new("/usr/bin/sandbox-exec");
    cmd.env_clear()
        .env("PATH", "/usr/bin:/bin:/usr/sbin:/sbin")
        .env("HOME", home)
        .env("TMPDIR", tmp)
        .env("NO_COLOR", "1")
        .env("LANG", "en_US.UTF-8")
        .env("NO_OPEN_BROWSER", "1")
        .current_dir(tmp)
        .arg("-D")
        .arg(format!("TEMP={}", tmp.display()));
    cmd
}

fn output(home: &Path, tmp: &Path, exe: &Path, args: &[&str]) -> Check<String> {
    let mut child = base(home, tmp)
        .args([
            "-p",
            r#"(version 1)(allow default)(deny file-write*)
        (allow file-write* (subpath (param "TEMP")) (literal "/dev/null"))"#,
        ])
        .arg(exe)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| FAIL)?;
    let out = child.stdout.take().ok_or(FAIL)?;
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    std::thread::spawn(move || {
        let mut s = String::new();
        if out.take(524289).read_to_string(&mut s).is_ok() && s.len() <= 524288 {
            let _ = tx.send(s);
        }
    });
    let deadline = Instant::now() + WAIT;
    while Instant::now() < deadline {
        match child.try_wait() {
            Ok(Some(exit)) if exit.success() => {
                return rx.recv_timeout(Duration::from_secs(1)).map_err(|_| FAIL)
            }
            Ok(Some(_)) => return Err(FAIL),
            Ok(None) => std::thread::sleep(Duration::from_millis(50)),
            Err(_) => break,
        }
    }
    let _ = child.kill();
    let _ = child.wait();
    Err("查询超时，请稍后重试。")
}

fn dsh(home: &Path, tmp: &Path) -> Check<String> {
    let app = Path::new("/Applications/DeepSeek Harness.app");
    if app.canonicalize().map_err(|_|BAD)? != app || !Command::new("/usr/bin/codesign")
        .env_clear().args(["--verify","--strict","--deep",r#"-R=anchor apple generic and identifier "com.deepseek.dsh" and certificate leaf[subject.OU] = "NAN929V4UM""#])
        .arg(app).output().map_err(|_|BAD)?.status.success(){return Err(BAD);}
    let mut cmd = base(tmp, tmp);
    cmd.arg("-D").arg(format!("USERHOME={}",home.display())).args(["-p",
        r#"(version 1)(allow default)(deny network*)(deny file-read* (subpath (param "USERHOME")))
        (deny file-write*)(allow file-write* (subpath (param "TEMP")) (literal "/dev/null"))
        (deny mach-lookup (global-name "com.apple.securityd") (global-name "com.apple.securityd.xpc")
        (global-name "com.apple.SecurityServer") (global-name "com.apple.coreservices.launchservicesd"))"#])
        .arg(app.join("Contents/Resources/runtime/cli/bin/dsh")).args(["--profile","acp"])
        .env("DSH_HOME",tmp.join(".dsh")).env("CI","1").env("TERM","dumb");
    let mut client = AcpClient::new(StdioAcpTransport::spawn(cmd).map_err(|_| FAIL)?);
    let hello = client.initialize(WAIT).map_err(|_| FAIL)?;
    if hello.protocol_version != 1 || !hello.session_close || !hello.session_resume {
        return Err(FAIL);
    }
    let cwd = tmp.to_str().ok_or(FAIL)?;
    let session = client.new_session(cwd, WAIT).map_err(|_| FAIL)?;
    client
        .close_session(&session.session_id, WAIT)
        .map_err(|_| FAIL)?;
    client
        .resume_session(&session.session_id, cwd, WAIT)
        .map_err(|_| FAIL)?;
    client
        .close_session(&session.session_id, WAIT)
        .map_err(|_| FAIL)?;
    if !client.transport_mut().finish_check() {
        return Err("客户端退出未确认，请稍后核对。");
    }
    let models: Vec<&str> = session
        .config
        .models
        .iter()
        .map(|m| m.name.as_str())
        .filter(|name| {
            !name.is_empty()
                && name.len() <= 64
                && name
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-/".contains(&b))
        })
        .take(16)
        .collect();
    let model_note = if models.is_empty() {
        format!("模型选项 {} 个", session.config.models.len())
    } else {
        format!(
            "模型选项 {} 个 · {}",
            session.config.models.len(),
            models.join(" / ")
        )
    };
    Ok(format!(
        "隔离会话已建立、关闭并恢复，已结束连接。{model_note}。未读取个人配置或验证计费。"
    ))
}

fn quota(line: &str) -> Option<String> {
    let label = match (
        line.contains("Gemini Models"),
        line.contains("Claude and GPT models"),
    ) {
        (true, false) => "Gemini",
        (false, true) => "Claude / GPT",
        _ => return None,
    };
    let window = if line.contains("Weekly Limit Remaining") {
        "每周"
    } else if line.contains("Five Hour Limit Remaining") {
        "5 小时"
    } else {
        return None;
    };
    let pct = line
        .split_once('%')?
        .0
        .rsplit(|c: char| !c.is_ascii_digit())
        .next()?
        .parse::<u8>()
        .ok()?;
    (pct <= 100).then(|| format!("{label} {window}剩余 {pct}%"))
}

fn read(agent: LocalAgent, home: &Path, identity: Option<RuntimeIdentity>) -> Check<String> {
    let dir = tempfile::Builder::new()
        .prefix("lv-status-")
        .tempdir_in("/private/tmp")
        .map_err(|_| FAIL)?;
    let tmp = dir.path();
    match agent {
        LocalAgent::DeepSeekHarness => dsh(home, tmp),
        LocalAgent::Antigravity => {
            let exe = home.join(".local/bin/agy");
            let raw = output(home, tmp, &exe, &["usage", "--json"])?;
            let usage: Value = serde_json::from_str(&raw).map_err(|_| FAIL)?;
            if usage["status"] != "SUCCESS" {
                return Err(FAIL);
            }
            let metrics = usage["response"]
                .as_str()
                .ok_or(FAIL)?
                .lines()
                .filter_map(quota)
                .collect::<Vec<_>>();
            let ids = output(home, tmp, &exe, &["models"])?;
            let models = ids
                .lines()
                .filter_map(|l| l.split_once('\t').map(|p| p.0))
                .filter(|id| {
                    id.len() <= 64
                        && ["gemini-", "claude-", "gpt-"]
                            .iter()
                            .any(|p| id.starts_with(p))
                        && id
                            .bytes()
                            .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
                })
                .take(64)
                .collect::<Vec<_>>();
            if models.is_empty() {
                return Err(FAIL);
            }
            // Structured evidence is additive and observation-only. Shapes
            // discovered by the Orca/CodexBar-derived parser are preferred;
            // the legacy text response keeps only its known label lines.
            let sampled = quota_evidence::now_secs();
            let view = crate::native::quota::agy_usage::evidence_view(&usage, sampled)
                .or_else(|| crate::native::quota::agy_usage::legacy_text_evidence(&usage, sampled));
            if let Some(view) = view {
                quota_evidence::observe_antigravity(identity, &view);
            } else {
                quota_evidence::fail("antigravity", "absent");
            }
            Ok(format!(
                "{}。{} 个模型 · {}。尚未确认额外付费已关闭。",
                if metrics.is_empty() {
                    "额度格式暂不支持".into()
                } else {
                    metrics.join("，")
                },
                models.len(),
                models.join(" / ")
            ))
        }
        LocalAgent::MiniMaxCode => {
            let root = home.join(".minimax-code/releases/0.9.2/lib/node_modules/@minimax-ai/code");
            release(
                &root,
                "3b97f498f0cfb97077bfb1bad1d1c2a87399e3c4f707dc4e2265efe0b567d88f",
            )?;
            let node = home.join(".local/share/fnm/node-versions/v24.24.0/installation/bin/node");
            if node.canonicalize().map_err(|_| BAD)? != node
                || digest(&node)?
                    != [
                        0x83, 0xf7, 0x66, 0xc7, 0xd5, 0x4f, 0x39, 0xf0, 0xf8, 0xf9, 0x9b, 0xf6,
                        0xae, 0x43, 0x64, 0xc1, 0xdb, 0x50, 0x53, 0x99, 0xc2, 0xfb, 0x27, 0x01,
                        0x55, 0xd3, 0xd9, 0x75, 0xd2, 0x78, 0x9c, 0x37,
                    ]
            {
                return Err(BAD);
            }
            let entry = root.join("cli.js");
            let active = home.join(".minimax-code/.mcode-active");
            if active.canonicalize().map_err(|_| BAD)? != active {
                return Err(BAD);
            }
            // provider list runs migrations on the personal profile. Never
            // permit them here. Negotiate ACP with an empty, offline HOME.
            let mut cmd = base(tmp, tmp);
            for (k, p) in [
                ("USERHOME", home),
                ("ACTIVE", active.as_path()),
                ("RELEASE", root.as_path()),
                ("NODE", node.parent().ok_or(BAD)?),
            ] {
                cmd.arg("-D").arg(format!("{k}={}", p.display()));
            }
            cmd.args(["-p", r#"(version 1)(allow default)(deny network*)
                (deny file-read* (subpath (param "USERHOME")))
                (allow file-read-metadata (subpath (param "USERHOME")))
                (allow file-read* (subpath (param "NODE")) (subpath (param "RELEASE")))
                (deny file-write*)(allow file-write* (subpath (param "TEMP")) (literal "/dev/null")
                  (subpath (param "ACTIVE")))
                (deny mach-lookup (global-name "com.apple.securityd") (global-name "com.apple.securityd.xpc")
                  (global-name "com.apple.SecurityServer") (global-name "com.apple.coreservices.launchservicesd"))"#])
                .arg(node).arg(entry).arg("acp").env("CI","1").env("TERM","dumb");
            let mut client = AcpClient::new(StdioAcpTransport::spawn(cmd).map_err(|_| FAIL)?);
            let hello = client.initialize(WAIT).map_err(|_| FAIL)?;
            let cwd = tmp.to_str().ok_or(FAIL)?;
            let isolated_auth = match client.new_session(cwd, WAIT) {
                Ok(session) => {
                    let _ = client.close_session(&session.session_id, WAIT);
                    "隔离会话可建立"
                }
                Err(err) if err.to_string().contains("Authentication required") => {
                    "隔离环境下需先通过 mcode login 登录"
                }
                Err(_) => "隔离会话能力待核对",
            };
            if !client.transport_mut().finish_check() {
                return Err("客户端退出未确认，请稍后核对。");
            }
            if hello.protocol_version != 1 {
                return Err(FAIL);
            }
            Ok(format!(
                "官方客户端已响应，已断开测试连接。{}；{isolated_auth}。读取个人账号需要写入数据目录，未授权迁移。",
                if hello.session_resume && hello.session_close {
                    "声明支持恢复和关闭会话"
                } else {
                    "会话能力待核对"
                }
            ))
        }
        LocalAgent::GrokBuild => {
            let root = home.join(".local/share/cursor-agent/versions/2026.12.15-99da7c2");
            release(
                &root,
                "e827e8b23611ac5766db3cd7050c62e3ce9e82d7b0f5e903696ae3beaa2550d9",
            )?;
            let entry = root.join("index.js");
            let text = output(
                home,
                tmp,
                &root.join("node"),
                &[
                    entry.to_str().ok_or(BAD)?,
                    "status",
                    "--output-format",
                    "json",
                ],
            )?;
            if text.to_lowercase().contains("not logged") {
                return Ok(
                    "Grok Build 旧版命令行尚未登录。请通过 cursor-agent login 完成官方登录，再重新核对。ACP v1 仅声明 list，未声明 resume/close。"
                        .into(),
                );
            }
            if text.to_lowercase().contains("logged in as") {
                return Ok("Grok Build 旧版命令行报告已登录。账户、订阅与按量付费状态待核对，暂不可发送。ACP v1 仅声明 list，未声明 resume/close。".into());
            }
            Err(FAIL)
        }
        _ => Err(BAD),
    }
}

#[tauri::command]
pub(crate) async fn check_client(
    window: tauri::WebviewWindow,
    agent: LocalAgent,
) -> crate::Ipc<String> {
    crate::only_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || -> crate::Ipc<String> {
        let _single = CHECK.try_lock().map_err(|_| "正在核对其他客户端。")?;
        let core = window.state::<crate::Core>();
        let _guard = core.updates.begin_agent_operation()?;
        let home = antigravity::install_dir()
            .and_then(|p| p.parent()?.parent().map(PathBuf::from))
            .ok_or(BAD)?;
        let detail = match agent {
            LocalAgent::Antigravity => "Antigravity 将访问官方服务读取模型与额度。",
            LocalAgent::GrokBuild => "Grok Build 旧版命令行将核对官方登录状态。",
            LocalAgent::MiniMaxCode => "MiniMax Code 将使用临时目录离线核对会话协议。",
            LocalAgent::DeepSeekHarness => {
                "DeepSeek Harness 将在临时目录离线新建、关闭并恢复空会话。"
            }
            _ => return Err(BAD.into()),
        };
        let available = || {
            !crate::provider_stats::no_provider_mode()
                && !core.control.requested().unwrap_or(true)
                && crate::collect_active_tasks(window.app_handle()).is_empty()
        };
        if !available() {
            return Err("请等待正在进行的任务结束。".into());
        }
        let (tx, rx) = std::sync::mpsc::sync_channel(1);
        window
            .run_on_main_thread(move || {
                let _ = tx.send(crate::mac_desktop::dialog(
                    "核对客户端？",
                    &format!("{detail}\n不会发送提示词或授权执行工程任务。"),
                    Some("核对"),
                ));
            })
            .map_err(|_| FAIL)?;
        if !rx.recv().unwrap_or(false) || !available() {
            return Err("核对已取消。".into());
        }
        let identity = if agent == LocalAgent::Antigravity {
            antigravity::require_selection(&core)?;
            antigravity::verified_identity(&core).map(|(version, fingerprint)| {
                RuntimeIdentity::verified(
                    "antigravity",
                    Some(version),
                    Some(fingerprint),
                    "mac_environment/antigravity",
                )
            })
        } else {
            None
        };
        // The existing single-flight lock covers every client; the evidence
        // book also refuses a duplicate read for the same runtime.
        let ticket = if agent == LocalAgent::Antigravity {
            let Some(ticket) = quota_evidence::begin("antigravity") else {
                return Err("正在核对其他客户端。".into());
            };
            Some(ticket)
        } else {
            None
        };
        let result = read(agent, &home, identity);
        if let Some(ticket) = ticket {
            quota_evidence::finish("antigravity", ticket);
        }
        if let Err(error) = &result {
            if agent == LocalAgent::Antigravity {
                quota_evidence::fail(
                    "antigravity",
                    if error.contains("超时") { "timeout" } else { "error" },
                );
            }
        }
        result.map_err(String::from)
    })
    .await
    .map_err(|_| FAIL.to_string())?
}
