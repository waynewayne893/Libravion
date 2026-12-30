//! Interactive workspaces are human initiated. No API for model-generated
//! shell commands, arbitrary executable paths, environment or permission flags.
mod browser;
pub(crate) mod cloud;
mod documents;
use crate::{
    human_terminal::{
        confirm,
        policy::{self, Directory},
    },
    mac_desktop, mac_environment,
    native_preview::{mac_personal_acp as acp, PreviewAgent as Agent},
    Core, Ipc,
};
pub(crate) use browser::*;
pub(crate) use cloud::*;
pub(crate) use documents::*;
use portable_pty::{CommandBuilder, MasterPty, PtySize};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{mpsc, Arc, Mutex},
};
use tauri::{ipc::Channel, Manager, WebviewWindow};

fn available(core: &Core) -> Ipc<()> {
    mac_desktop::installed_only()?;
    if mac_desktop::temporary_webview()
        || !policy::ordinary_identity()
        || mac_desktop::root() != Some(core.data_root.as_path())
        || core.control.requested().unwrap_or(true)
    {
        return Err("离线、临时工作区或正在停止时无法使用此功能".into());
    }
    Ok(())
}
fn directory(core: &Core, project: i64, bound: Option<i64>) -> Ipc<Directory> {
    let db = core.db()?;
    Directory::open(&db, project, bound, &core.data_root)
        .map_err(|_| "请先选择项目并绑定有效的本机目录".into())
}

#[derive(Deserialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum Tool {
    Shell,
    Codex,
    Antigravity,
    DeepseekHarness,
    MinimaxCode,
    GrokBuild,
    Remote,
    Ssh,
    Codespace,
    Workflow,
    Runs,
    Log,
    Pr,
    Issues,
    Branches,
    Changes,
    Worktrees,
    CodexCloud,
    Mcp,
    Plugins,
    Conversations,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Launch {
    tool: Tool,
    project: Option<i64>,
    #[serde(default)]
    target: String,
    #[serde(default)]
    repo: String,
    #[serde(default)]
    branch: String,
    #[serde(default)]
    resume: bool,
    #[serde(default)]
    login: bool,
    #[serde(default)]
    isolated_login: bool,
    image: Option<String>,
}
fn name(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 180
        && s.as_bytes()[0].is_ascii_alphanumeric()
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_-.".contains(&b))
        && !s.contains("..")
}
fn decode_png(encoded: &str) -> Ipc<Vec<u8>> {
    use base64::Engine;
    if encoded.len() > 8 * 1024 * 1024 {
        return Err("图片超过 6 MiB".into());
    }
    let data = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .map_err(|_| "图片格式错误")?;
    if !data.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Err("请使用 PNG 图片".into());
    }
    Ok(data)
}
fn options(q: &Launch) -> Ipc<Vec<String>> {
    use Tool::*;
    let t = q.target.as_str();
    let repo = q.repo.as_str();
    if q.isolated_login && !(q.login && q.tool == MinimaxCode) {
        return Err("隔离登录仅适用于 MiniMax Code".into());
    }
    if q.login {
        if q.resume || q.image.is_some() || q.project.is_some() || !t.is_empty() {
            return Err("登录必须在独立窗口中进行".into());
        }
        return match q.tool {
            MinimaxCode if q.isolated_login => {
                let mut args = acp::MINIMAX_ISOLATED_ARGS.map(String::from).to_vec();
                args.push("login".into());
                Ok(args)
            }
            Codex | Antigravity | GrokBuild | MinimaxCode => Ok(vec!["login".into()]),
            _ => Err("该客户端未提供独立登录入口".into()),
        };
    }
    let mut args = match q.tool {
        Shell => vec!["--noprofile", "--norc", "-i"],
        MinimaxCode if q.resume => vec!["--session"],
        Codex if q.resume => vec!["resume"],
        Antigravity if q.resume => vec!["--continue"],
        GrokBuild if q.resume => vec!["--resume"],
        Codex | Antigravity | MinimaxCode | GrokBuild => vec![],
        DeepseekHarness if t.is_empty() => vec![
            "--profile",
            "headless",
            "--json",
            "--approval-policy",
            "ask",
            "-",
        ],
        DeepseekHarness if name(t) => vec![
            "--profile",
            "headless",
            "--json",
            "--session-id",
            t,
            "--approval-policy",
            "ask",
            "-",
        ],
        Remote if t.is_empty() => vec!["--remote-agent"],
        Remote if name(t) => vec!["--remote-agent", "--project", t],
        Conversations => vec!["conversations", "list"],
        Ssh if name(t) => vec!["--", t],
        Codespace if name(t) => vec!["codespace", "ssh", "-c", t],
        Workflow
            if name(t)
                && (t.ends_with(".yml") || t.ends_with(".yaml"))
                && q.branch.split('/').all(name) =>
        {
            vec!["workflow", "run", t, "--ref", &q.branch]
        }
        Runs => vec!["run", "list", "--limit", "20"],
        Log if !t.is_empty() && t.len() <= 20 && t.bytes().all(|b| b.is_ascii_digit()) => {
            vec!["run", "view", t, "--log"]
        }
        Pr => vec!["pr", "list"],
        Issues => vec!["issue", "list"],
        Branches => vec!["--no-pager", "branch", "-avv"],
        Changes => vec!["--no-pager", "diff", "--no-ext-diff", "--no-textconv"],
        Worktrees => vec!["worktree", "list"],
        CodexCloud if t.is_empty() => vec!["--cloud"],
        CodexCloud if name(t) => vec!["--cloud", "--env", t],
        Mcp => vec!["mcp", "list"],
        Plugins => vec!["plugin", "list"],
        _ => return Err("请检查目标名称、分支或运行编号".into()),
    };
    if matches!(q.tool, Workflow | Runs | Log | Pr | Issues) {
        if repo.split('/').count() != 2 || !repo.split('/').all(name) {
            return Err("请填写 GitHub 仓库 owner/repo".into());
        }
        args.extend(["--repo", repo]);
    }
    Ok(args.into_iter().map(str::to_owned).collect())
}

fn program(tool: Tool, home: &Path) -> Ipc<(PathBuf, Vec<String>)> {
    use Tool::*;
    let plain = |p: PathBuf| Ok((p, vec![]));
    match tool {
        Shell => {
            policy::verify_shell().map_err(|_| "系统终端核验失败")?;
            plain("/bin/bash".into())
        }
        Ssh => plain("/usr/bin/ssh".into()),
        Branches | Changes | Worktrees => plain("/usr/bin/git".into()),
        Workflow | Runs | Log | Pr | Issues | Codespace => {
            plain(mac_environment::github_cli().ok_or("未找到 GitHub CLI")?)
        }
        Codex | CodexCloud => {
            if let Some(dir) = crate::native::chat::standalone_bin() {
                let p = dir.join("codex");
                crate::native::chat::Selection::select(&p).map_err(|_| "Codex 安装身份已变化")?;
                return plain(p);
            }
            let p=PathBuf::from("/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex");
            if p.canonicalize().ok().as_ref()!=Some(&p) || !std::process::Command::new("/usr/bin/codesign").env_clear()
                .args(["--verify","--strict",r#"-R=anchor apple generic and identifier "codex" and certificate leaf[subject.OU] = "2DC432GLL2""#])
                .arg(&p).output().is_ok_and(|r|r.status.success()){return Err("未找到通过签名核验的 Codex CLI".into())}
            plain(p)
        }
        _ => {
            let agent = match tool {
                DeepseekHarness => Agent::Dsh,
                MinimaxCode => Agent::MiniMaxCode,
                GrokBuild => Agent::CursorAgent,
                _ => Agent::Antigravity,
            };
            let (digest, p) = acp::verify_runtime(agent).map_err(|e| e.to_string())?;
            if tool == Remote
                && !matches!(
                    mac_environment::antigravity::version_for_digest(&digest),
                    Some("1.6.5" | "1.6.6")
                )
            {
                return Err("当前版本未核验远程参数".into());
            }
            match agent {
                Agent::MiniMaxCode => Ok((
                    home.join(".local/share/fnm/node-versions/v24.24.0/installation/bin/node"),
                    vec![p],
                )),
                Agent::CursorAgent => Ok((
                    p.into(),
                    vec![acp::cursor_root(home)
                        .join("index.js")
                        .display()
                        .to_string()],
                )),
                _ => plain(p.into()),
            }
        }
    }
}
struct Console {
    master: Mutex<Box<dyn MasterPty + Send>>,
    input: Mutex<Box<dyn Write + Send>>,
    stop: mpsc::SyncSender<mpsc::Sender<bool>>,
}
#[derive(Clone, Default)]
pub(crate) struct Consoles(Arc<Mutex<HashMap<String, Arc<Console>>>>);
fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        cols: cols.clamp(20, 400),
        rows: rows.clamp(5, 200),
        pixel_width: 0,
        pixel_height: 0,
    }
}
#[tauri::command]
pub(crate) async fn launch_console(
    window: WebviewWindow,
    request: Launch,
    events: Channel<Value>,
) -> Ipc<String> {
    crate::only_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || launch(window, request, events))
        .await
        .map_err(|_| "启动结果未知，请先核对运行状态")?
}
fn launch(window: WebviewWindow, request: Launch, events: Channel<Value>) -> Ipc<String> {
    let core = window.state::<Core>();
    available(&core)?;
    let hold = core.updates.begin_agent_operation()?;
    let pool = window.state::<Consoles>().inner().clone();
    let args = options(&request)?;
    let check_profile = || {
        if request.tool == Tool::MinimaxCode && request.login {
            acp::check_minimax_login(&core.data_root, request.isolated_login)?;
        }
        Ok::<(), String>(())
    };
    check_profile()?;
    let home = std::env::var_os("HOME")
        .map(PathBuf::from)
        .filter(|h| {
            Some(h.as_path())
                == core
                    .data_root
                    .parent()
                    .and_then(Path::parent)
                    .and_then(Path::parent)
        })
        .ok_or("无法核验用户目录")?;
    let root = request
        .project
        .map(|id| directory(&core, id, None))
        .transpose()?;
    let scratch = if root.is_none() {
        Some(
            tempfile::Builder::new()
                .prefix("libravion-console-")
                .tempdir_in("/private/tmp")
                .map_err(|_| "无法创建临时目录")?,
        )
    } else {
        None
    };
    let cwd = root
        .as_ref()
        .map(|d| d.path.as_path())
        .or_else(|| scratch.as_ref().map(|s| s.path()))
        .ok_or("目录不可用")?;
    let (exe, mut argv) = program(request.tool, &home)?;
    argv.extend(args);
    let media = if let Some(encoded) = request.image.as_ref() {
        if request.tool != Tool::Codex || request.resume {
            return Err("仅可在新 Codex CLI 会话中附图".into());
        }
        let data = decode_png(encoded)?;
        let mut media = tempfile::Builder::new()
            .prefix("libravion-image-")
            .suffix(".png")
            .tempfile_in("/private/tmp")
            .map_err(|_| "无法创建图片副本")?;
        media.write_all(&data).map_err(|_| "无法写入图片副本")?;
        argv.push("--image".to_owned());
        argv.push(media.path().display().to_string());
        Some(media)
    } else {
        None
    };
    let warning = if request.login {
        "这是原生 CLI 登录，将更新该客户端本机账户。只使用厂商登录流程。不要在此输入 API 密钥。"
    } else if request.tool == Tool::DeepseekHarness {
        "DeepSeek 使用原生 headless 配置。请先确认账户和计费方式，再输入任务，回车后按 Ctrl+D 提交。"
    } else if request.tool == Tool::Workflow {
        "将向 GitHub 提交工作流，可能产生费用。关闭本机窗口不会取消已提交的任务。"
    } else {
        "请核对原生账户、订阅和用量。未确认费用前不要发送或确认付费。"
    };
    confirm(&window,"允许启动这一个原生终端？",format!("{} {}\n目录  {}\n\n以本机用户权限运行，可访问网络、原生配置和项目外文件。保留原生权限提示。临时目录退出后清除。\n{}\n停止主进程不保证所有后台进程退出。",exe.display(),argv.join(" "),cwd.display(),warning),"允许本次启动")?;
    available(&core)?;
    if let Some(d) = root.as_ref() {
        let db = core.db()?;
        d.recheck(&db, &core.data_root).map_err(|_| "目录已变化")?;
    }
    check_profile()?;
    if program(request.tool, &home)?.0 != exe {
        return Err("程序已变更".into());
    }
    let mut cmd = CommandBuilder::new(&exe);
    cmd.env_clear();
    cmd.env("HOME", &home);
    cmd.env("TERM", "xterm-256color");
    cmd.env("LANG", "en_US.UTF-8");
    cmd.env(
        "PATH",
        "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
    );
    cmd.env("SHELL", "/bin/bash");
    for key in ["USER", "LOGNAME", "TMPDIR", "SSH_AUTH_SOCK"] {
        if let Some(v) = std::env::var_os(key) {
            cmd.env(key, v)
        }
    }
    cmd.cwd(cwd);
    cmd.args(argv);
    let pair = portable_pty::native_pty_system()
        .openpty(size(96, 28))
        .map_err(|_| "无法创建终端")?;
    let mut reader = pair
        .master
        .try_clone_reader()
        .map_err(|_| "终端读取不可用")?;
    let input = pair.master.take_writer().map_err(|_| "终端输入不可用")?;
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    let id = NEXT
        .fetch_add(1, std::sync::atomic::Ordering::Relaxed)
        .to_string();
    let mut slots = pool.0.lock().map_err(|_| "终端状态未知")?;
    if slots.len() >= 12 {
        return Err("最多同时打开 12 个终端".into());
    }
    let mut child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|_| "无法启动 CLI，请核对安装和目录")?;
    drop(pair.slave);
    let (stop, requests) = mpsc::sync_channel(1);
    slots.insert(
        id.clone(),
        Arc::new(Console {
            master: Mutex::new(pair.master),
            input: Mutex::new(input),
            stop,
        }),
    );
    drop(slots);
    let key = id.clone();
    let output = events.clone();
    std::thread::spawn(move || {
        let mut buf = [0u8; 8192];
        loop {
            match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    if output.send(json!({"bytes":&buf[..n]})).is_err() {
                        break;
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(_) => break,
            }
        }
    });
    std::thread::spawn(move || {
        let _hold = hold;
        let _scratch = scratch;
        let _media = media;
        // Reap and signal on a single owner. A stale control cannot signal a
        // recycled PID, and a blocked PTY paste never prevents a stop request.
        let status = loop {
            match child.try_wait() {
                Ok(Some(status)) => break Ok(status),
                Err(err) if err.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(err) => break Err(err),
                Ok(None) => {}
            }
            match requests.recv_timeout(std::time::Duration::from_millis(150)) {
                Ok(reply) => {
                    let _ = reply.send(child.kill().is_ok());
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => break child.wait(),
                Err(mpsc::RecvTimeoutError::Timeout) => {}
            }
        };
        if let Ok(mut slots) = pool.0.lock() {
            slots.remove(&key);
        }
        let _ = events.send(json!({"exit":status.ok().map(|s|s.exit_code())}));
    });
    Ok(id)
}

#[tauri::command]
pub(crate) async fn console_control(
    window: WebviewWindow,
    id: String,
    input: Option<String>,
    resize: Option<(u16, u16)>,
    stop: Option<bool>,
) -> Ipc<()> {
    crate::only_main_window(&window)?;
    let entry = window
        .state::<Consoles>()
        .0
        .lock()
        .map_err(|_| "终端状态未知")?
        .get(&id)
        .cloned()
        .ok_or("终端已结束")?;
    tauri::async_runtime::spawn_blocking(move || {
        if stop == Some(true) {
            let (reply, status) = mpsc::channel();
            entry.stop.try_send(reply).map_err(|_| "已停止或正在停止")?;
            if status.recv_timeout(std::time::Duration::from_secs(3)) != Ok(true) {
                return Err("停止未确认".into());
            }
        } else if let Some((x, y)) = resize {
            entry
                .master
                .lock()
                .map_err(|_| "终端不可用")?
                .resize(size(x, y))
                .map_err(|_| "未能调整终端")?
        } else if let Some(text) = input {
            if text.len() > 65536 {
                return Err("请分段粘贴".into());
            }
            entry
                .input
                .lock()
                .map_err(|_| "终端不可用")?
                .write_all(text.as_bytes())
                .map_err(|_| "写入失败")?;
        }
        Ok(())
    })
    .await
    .map_err(|_| "终端状态未知")?
}

#[cfg(test)]
mod tests {
    use super::*;
    fn request(tool: Tool, target: &str) -> Launch {
        Launch {
            tool,
            target: target.into(),
            project: None,
            repo: "demo/workbench".into(),
            branch: "feature/a".into(),
            resume: false,
            login: false,
            isolated_login: false,
            image: None,
        }
    }
    #[test]
    fn only_explicit_actions_dispatch_and_no_shell_interpolation() {
        assert_eq!(
            options(&request(Tool::Workflow, "check.yml")).unwrap(),
            [
                "workflow",
                "run",
                "check.yml",
                "--ref",
                "feature/a",
                "--repo",
                "demo/workbench"
            ]
        );
        for t in [
            "-oProxyCommand=bad",
            "../x",
            "dev;whoami",
            "x\ny",
            "foo bar",
        ] {
            assert!(options(&request(Tool::Ssh, t)).is_err());
            assert!(options(&request(Tool::Remote, t)).is_err());
        }
        assert!(options(&request(Tool::Log, "123x")).is_err());
        assert_eq!(
            options(&request(Tool::DeepseekHarness, "")).unwrap(),
            [
                "--profile",
                "headless",
                "--json",
                "--approval-policy",
                "ask",
                "-"
            ]
        );
        assert!(options(&request(Tool::GrokBuild, "")).unwrap().is_empty());
        assert_eq!(size(0, 65535).rows, 200);
        assert_eq!(
            options(&request(Tool::CodexCloud, "env_1")).unwrap(),
            ["--cloud", "--env", "env_1"]
        );
        assert!(decode_png("ZmFrZQ==").is_err());
        let mut login = request(Tool::MinimaxCode, "");
        login.resume = true;
        assert_eq!(options(&login).unwrap(), ["--session"]);
        login.login = true;
        assert!(options(&login).is_err());
        login.resume = false;
        assert_eq!(options(&login).unwrap(), ["login"]);
        login.isolated_login = true;
        assert_eq!(options(&login).unwrap(), ["--profile", "libravion-iso", "login"]);
        login.tool = Tool::Codex;
        assert!(options(&login).is_err());
        login.isolated_login = false;
        login.tool = Tool::Shell;
        assert!(options(&login).is_err());
        assert!(
            serde_json::from_str::<Launch>(r#"{"tool":"shell","args":["-c","date"]}"#).is_err()
        );
    }
    #[test]
    #[ignore = "requires installed macOS native clients and GitHub CLI"]
    fn verify_installed_clients_without_launching() {
        let home = PathBuf::from(std::env::var_os("HOME").unwrap());
        let mut failures = Vec::new();
        for tool in [
            Tool::Shell,
            Tool::Codex,
            Tool::Antigravity,
            Tool::DeepseekHarness,
            Tool::MinimaxCode,
            Tool::GrokBuild,
            Tool::Remote,
            Tool::Pr,
        ] {
            match program(tool, &home) {
                Ok((path, _)) if path.is_file() => (),
                Ok(_) => failures.push(format!("{tool:?}: missing executable")),
                Err(e) => failures.push(format!("{tool:?}: {e}")),
            }
        }
        assert!(failures.is_empty(), "{failures:?}");
    }
    #[test]
    fn isolated_pty_round_trip_and_resize() {
        let pair = portable_pty::native_pty_system()
            .openpty(size(80, 24))
            .unwrap();
        pair.master.resize(size(93, 25)).unwrap();
        let mut cmd = CommandBuilder::new("/bin/cat");
        cmd.env_clear();
        cmd.cwd("/private/tmp");
        let mut child = pair.slave.spawn_command(cmd).unwrap();
        drop(pair.slave);
        let mut writer = pair.master.take_writer().unwrap();
        let mut reader = pair.master.try_clone_reader().unwrap();
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let mut bytes = Vec::new();
            let _ = reader.read_to_end(&mut bytes);
            let _ = tx.send(bytes);
        });
        writer.write_all(b"workspace-030\n\x04").unwrap();
        drop(writer);
        let result = rx.recv_timeout(std::time::Duration::from_secs(3));
        if result.is_err() {
            let _ = child.kill();
        }
        assert!(child.wait().unwrap().success());
        assert!(
            String::from_utf8(result.unwrap())
                .unwrap()
                .matches("workspace-030")
                .count()
                >= 2
        );
    }
}
