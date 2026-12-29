//! One explicit, project-scoped tools/list on a local, standalone MCP server.
//! Bookmarking a resource is never execution consent. No arbitrary arguments,
//! inherited environment, server writes or generic tools/call IPC.
#[cfg(test)]
mod tests;
mod transport;
mod lifecycle;
mod marker;

pub(crate) use lifecycle::Host;

use super::{preview, resolve_selection, valid_name, Binding};
use crate::{mac_desktop, provider_stats, Core, Ipc, Store};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs::OpenOptions,
    io::Read,
    os::unix::fs::{MetadataExt, OpenOptionsExt},
    path::{Path, PathBuf},
    time::Duration,
};
use tauri::{Manager, WebviewWindow};

const TIMEOUT: Duration = Duration::from_secs(12);
const MAX_TOOLS: usize = 64;
const MAX_EXE: u64 = 128 * 1024 * 1024;

type Check<T> = Result<T, &'static str>;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Probe {
    project_id: i64,
    item: Binding,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Receipt {
    project_id: i64,
    item: Binding,
    server: String,
    protocol: String,
    tools: Vec<String>,
    partial: bool,
}

#[derive(PartialEq, Eq)]
struct Target {
    name: String,
    exe: PathBuf,
    args: Vec<String>,
    hash: String,
    allowed: Option<Vec<String>>,
    excluded: Vec<String>,
}

impl Probe {
    fn check(&self, db: &Store) -> Check<()> {
        if !(1..=9_007_199_254_740_991).contains(&self.project_id)
            || !super::digest(&self.item.id)
            || !super::digest(&self.item.revision)
            || !self.item.server_id.as_deref().is_some_and(super::digest)
        {
            return Err("changed");
        }
        let bound =
            db.0.query_row(
                "SELECT EXISTS (SELECT 1 FROM project_local_resources r
             JOIN projects p ON p.id=r.project_id JOIN selection s ON s.id=1 AND s.project=p.id
             WHERE r.project_id=?1 AND r.resource_id=?2 AND r.revision=?3 AND r.server_id=?4)",
                rusqlite::params![
                    self.project_id,
                    self.item.id,
                    self.item.revision,
                    self.item.server_id
                ],
                |row| row.get::<_, bool>(0),
            )
            .map_err(|_| "busy")?;
        if bound {
            Ok(())
        } else {
            Err("project")
        }
    }

    fn resolve(&self, home: &Path) -> Check<Target> {
        let selected =
            resolve_selection(home, &self.item.id, &self.item.revision).ok_or("changed")?;
        let (name, record) = preview::selected_command(&selected, &self.item)?;
        target(home, name, record)
    }
}

fn list(record: &toml::Table, key: &str) -> Check<Option<Vec<String>>> {
    let Some(value) = record.get(key) else {
        return Ok(None);
    };
    let items = value
        .as_array()
        .filter(|a| a.len() <= MAX_TOOLS)
        .ok_or("unsupported")?;
    let names = items
        .iter()
        .map(|t| {
            t.as_str()
                .filter(|v| valid_name(v))
                .map(str::to_owned)
                .ok_or("unsupported")
        })
        .collect::<Check<Vec<_>>>()?;
    Ok(Some(names))
}

fn target(home: &Path, name: String, record: toml::Table) -> Check<Target> {
    // Accept only a standalone command. No shells, scripts, package launchers,
    // environment, working directory, endpoints, or config-provided secrets.
    if !valid_name(&name)
        || record.keys().any(|key| {
            !matches!(
                key.as_str(),
                "command"
                    | "args"
                    | "enabled"
                    | "disabled"
                    | "enabled_tools"
                    | "disabled_tools"
                    | "startup_timeout_sec"
                    | "tool_timeout_sec"
                    | "required"
            )
        })
        || record
            .get("disabled")
            .is_some_and(|v| v.as_bool() != Some(false))
        || record
            .get("enabled")
            .is_some_and(|v| v.as_bool() != Some(true))
    {
        return Err("unsupported");
    }
    let args = if let Some(raw) = record.get("args") {
        let args = raw.as_array().ok_or("unsupported")?;
        match args.as_slice() {
            [] => vec![],
            [v] if matches!(v.as_str(), Some("stdio" | "--stdio")) => {
                vec![v.as_str().unwrap().to_owned()]
            }
            _ => return Err("unsupported"),
        }
    } else {
        vec![]
    };
    let raw = record
        .get("command")
        .and_then(toml::Value::as_str)
        .ok_or("unsupported")?;
    let exe = PathBuf::from(raw);
    let file = exe
        .file_name()
        .and_then(|v| v.to_str())
        .ok_or("unsupported")?;
    if !valid_name(file)
        || !file.split(['.', '-', '_']).any(|s| s == "mcp")
        || ![
            home.join(".local/bin"),
            PathBuf::from("/opt/homebrew/bin"),
            PathBuf::from("/usr/local/bin"),
        ]
        .iter()
        .any(|bin| bin.join(file).as_os_str() == exe.as_os_str())
    {
        return Err("unsupported");
    }
    let hash = executable_hash(&exe)?;
    Ok(Target {
        name,
        exe,
        args,
        hash,
        allowed: list(&record, "enabled_tools")?,
        excluded: list(&record, "disabled_tools")?.unwrap_or_default(),
    })
}

fn executable_hash(path: &Path) -> Check<String> {
    let mut file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW_ANY | libc::O_CLOEXEC | libc::O_NONBLOCK | libc::O_NOCTTY)
        .open(path)
        .map_err(|_| "unsafe")?;
    let meta = file.metadata().map_err(|_| "unsafe")?;
    if !meta.is_file()
        || meta.nlink() != 1
        || meta.len() > MAX_EXE
        || meta.mode() & 0o6022 != 0
        || meta.mode() & 0o111 == 0
        || (meta.uid() != 0 && meta.uid() != unsafe { libc::geteuid() })
    {
        return Err("unsafe");
    }
    let mut magic = [0u8; 4];
    file.read_exact(&mut magic).map_err(|_| "unsafe")?;
    // Mach-O 64 or a universal app binary. The OS remains responsible for
    // executable validity and code-signing policy.
    if !matches!(
        u32::from_be_bytes(magic),
        0xcffaedfe | 0xcafebabe | 0xcafebabf
    ) {
        return Err("unsupported");
    }
    let mut digest = Sha256::new();
    digest.update(magic);
    let mut size = 0;
    let mut block = [0u8; 32768];
    loop {
        let n = file.read(&mut block).map_err(|_| "unsafe")?;
        if n == 0 {
            break;
        }
        size += n as u64;
        if size > MAX_EXE {
            return Err("changed");
        }
        digest.update(&block[..n]);
    }
    let after = file.metadata().map_err(|_| "unsafe")?;
    if size + 4 != meta.len()
        || after.len() != meta.len()
        || meta.ctime() != after.ctime()
        || meta.ctime_nsec() != after.ctime_nsec()
        || meta.mode() != after.mode()
    {
        return Err("changed");
    }
    Ok(digest
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect())
}

const ACTIVE: &str = ".mcp-inspection-active";

pub(crate) fn blocks_update(root: &Path) -> bool {
    !matches!(root.join(ACTIVE).symlink_metadata(), Err(e) if e.kind() == std::io::ErrorKind::NotFound)
}

// Explicit recovery is global to this data root. It also works when the
// bookmarked resource no longer exists. No service path or pid from IPC.
#[tauri::command]
pub(crate) async fn reconcile_local_mcp(window: WebviewWindow) -> Ipc<marker::Outcome> {
    crate::only_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || -> Ipc<marker::Outcome> {
        let host = window.state::<Host>();
        let lease = host.begin()?;
        let core = window.state::<Core>();
        if provider_stats::no_provider_mode() || mac_desktop::root().is_none()
            || core.control.requested().unwrap_or(true) {
            return Err("restricted".into());
        }
        let _hold = core.updates.begin_agent_operation().map_err(|_| "busy")?;
        lease.check()?;
        marker::reconcile(&core.data_root).map_err(str::to_owned)
    }).await.map_err(|_| "unsettled".to_owned())?
}

#[tauri::command]
pub(crate) async fn inspect_local_mcp(window: WebviewWindow, request: Probe) -> Ipc<Receipt> {
    crate::only_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || -> Ipc<Receipt> {
        let host = window.state::<Host>();
        let lease = host.begin()?;
        let core = window.state::<Core>();
        if blocks_update(&core.data_root) {return Err("unsettled".into())}
        let _hold = core.updates.begin_agent_operation().map_err(|_| "busy")?;
        let check = || -> Check<()> {
            lease.check()?;
            if provider_stats::no_provider_mode() || mac_desktop::root().is_none()
                || core.control.requested().unwrap_or(true) {
                return Err("restricted");
            }
            core.updates.check_workspace().map_err(|_| "busy")?;
            let db = core.db.try_lock().map_err(|_| "busy")?;
            request.check(&db)
        };
        check()?;
        let home = std::env::home_dir().filter(|p| p.is_absolute()).ok_or("restricted")?;
        let plan = request.resolve(&home)?;
        let label = format!(
            "项目 #{} · {}\n程序　{}\n参数　{}\nSHA-256　{}\n\n只在临时目录核对工具列表，限制联网、文件访问和子进程。程序仍会执行，请仅允许可信来源。本次不会调用工具或发送聊天内容。",
            request.project_id, plan.name, plan.exe.display(),
            plan.args.first().map(String::as_str).unwrap_or("无"), plan.hash
        );
        let (tx, rx) = std::sync::mpsc::sync_channel(1);
        let token = lease.token();
        window.run_on_main_thread(move || {
            if token.load(std::sync::atomic::Ordering::Acquire) { return; }
            let _ = tx.send(mac_desktop::dialog("允许启动一次本地 MCP 程序？", &label, Some("核对一次")));
        }).map_err(|_| "busy")?;
        lease.confirmation(rx)?;
        check()?;
        if request.resolve(&home)? != plan { return Err("changed".into()) }
        let found = transport::discover(&core.data_root, &plan, TIMEOUT, check)?;
        check()?;
        if request.resolve(&home)? != plan { return Err("changed".into()) }
        Ok(Receipt { project_id: request.project_id, item: request.item, server: plan.name,
            protocol: found.protocol, tools: found.tools, partial: found.partial })
    }).await.map_err(|_| "failed".to_owned())?
}
