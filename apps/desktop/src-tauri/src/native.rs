use crate::{events::Events, Result};
#[cfg(target_os = "macos")]
pub(crate) mod chat;
#[cfg(target_os = "macos")]
#[cfg_attr(not(any(test, b4_tier1a_probe)), allow(dead_code))]
pub(crate) mod darwin_session;
#[cfg(target_os = "macos")]
pub(crate) mod darwin_identity;
#[cfg(all(target_os = "macos", any(test, b4_tier1a_probe)))]
pub(crate) mod tier1a_runtime;
#[cfg(all(target_os = "macos", test))]
mod tier1a_host_contract_tests;
mod terminal;
pub(crate) mod turn_outcome;
#[cfg(target_os = "macos")]
pub(crate) mod darwin_pty;
#[cfg(all(target_os = "macos", test))]
mod darwin_pty_offline;
mod login;
pub(crate) mod quota;
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::mpsc::{sync_channel, Receiver},
    time::{Duration, Instant},
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ReasoningCapability {
    Supported,
    Unsupported,
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EffortOption {
    pub value: String,
    pub description: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelSpec {
    pub id: String,
    pub model: String,
    pub display_name: String,
    pub reasoning_capability: ReasoningCapability,
    pub supported_reasoning_efforts: Vec<EffortOption>,
    pub default_reasoning_effort: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Catalog {
    pub runtime_id: String,
    pub epoch: u64,
    pub models: Vec<ModelSpec>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PreparedThread {
    pub thread_id: String,
    pub requested_effort: Option<String>,
    pub effective_effort: Option<String>,
}

#[cfg(windows)]
pub(crate) use crate::process_host::IntegrityLevel;
#[cfg(windows)]
use crate::process_host::ProcessTree;
#[cfg(not(windows))]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum IntegrityLevel {
    Low,
    Medium,
    High,
    System,
    Unknown,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessStatus {
    pub warning: Option<String>,
    pub blocked: bool,
}

pub struct Registry {
    pub codex: Option<PathBuf>,
    pub connection: Option<Server>,
    pub catalog_epoch: u64,
    #[cfg(target_os = "macos")]
    pub(crate) mac_pin: Option<String>,
    #[cfg(target_os = "macos")]
    pub(crate) mac_generation: i64,
}

impl Registry {
    /// A lock is held for the whole send/reconcile operation, so a live turn
    /// is visible either as lock contention or as an event-bound turn when the
    /// lock is free. This probe deliberately does not start or stop anything.
    pub fn active_tasks(&self) -> Vec<String> {
        if self
            .connection
            .as_ref()
            .is_some_and(|server| server.events.turn.is_some() || server.stop.requested)
        {
            vec!["Codex 任务正在运行".into()]
        } else {
            Vec::new()
        }
    }

    pub fn discover() -> Self {
        // Never resolve via the project, a shell shim or an IPC-supplied command.
        #[cfg(target_os = "macos")]
        let (codex, mac_pin) = if personal_mac_b1_chat_enabled() {
            match chat::inspect_official_b1() {
                Ok((exe, pin)) => (Some(exe), Some(pin)),
                Err(_) => (None, None),
            }
        } else {
            (None, None)
        };
        #[cfg(not(target_os = "macos"))]
        let codex = {
            let configured = std::env::var_os("LIBRAVION_CODEX_EXE").map(PathBuf::from);
            const NPM_BIN: &str = concat!(
                "node_modules/@openai/codex/node_modules/@openai/",
                "codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe"
            );
            configured
                .or_else(desktop_runtime)
                .or_else(|| {
                    let dirs = std::env::var_os("PATH")?;
                    std::env::split_paths(&dirs)
                        .filter(|p| p.is_absolute())
                        .map(|p| p.join(NPM_BIN))
                        .find(|p| p.is_file())
                })
                .filter(|p| {
                    p.is_absolute()
                        && p.is_file()
                        && p.file_name().is_some_and(|s| s == "codex.exe")
                })
        };
        Self {
            codex,
            connection: None,
            catalog_epoch: 0,
            #[cfg(target_os = "macos")]
            mac_pin,
            #[cfg(target_os = "macos")]
            mac_generation: 0,
        }
    }

    pub fn connect(&mut self, dir: &Path, mut events: Events) -> Result<Catalog> {
        if self.connection.is_some() {
            return Err("请先断开已有连接".into());
        }
        if crate::provider_stats::no_provider_mode() {
            events.emit("connection.failed");
            return Err("无 Provider GUI 测试模式已禁用 Codex 连接（LIBRAVION_GUI_NO_PROVIDER=1）".into());
        }
        events.emit("runtime.connecting");
        let status = access_status();
        if status.blocked {
            events.emit("connection.failed");
            return Err(status
                .warning
                .unwrap_or_else(|| "当前进程访问受限，已阻止启动 Codex".to_owned())
                .into());
        }
        #[cfg(target_os = "macos")]
        {
            if !personal_mac_b1_chat_enabled() {
                events.emit("connection.failed");
                return Err("请先在「Agent 与账户」中确认连接 Codex。".into());
            }
            if self.codex.is_none() || self.mac_pin.is_none() {
                events.emit("connection.failed");
                return Err("Codex 的安装位置、签名或文件校验未通过。请重新选择受支持的官方版本。".into());
            }
            let expected_pin = self.mac_pin.clone().unwrap();
            let b1_base = if dir.file_name().is_some_and(|n| n == "runtime")
                && dir
                    .parent()
                    .and_then(Path::file_name)
                    .is_some_and(|n| n == "workspace-v1")
            {
                let data_root = dir.parent().and_then(Path::parent).ok_or("无效数据目录")?;
                let providers = data_root.join("providers");
                let codex_dir = providers.join("codex");
                use std::os::unix::fs::DirBuilderExt;
                for d in [&providers, &codex_dir] {
                    match std::fs::DirBuilder::new()
                        .mode(0o700)
                        .create(d)
                    {
                        Ok(()) => {}
                        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
                        Err(e) => return Err(e.into()),
                    }
                }
                codex_dir.join("personal-b1-chat")
            } else {
                dir.parent().unwrap_or(dir).join("mac-b1-chat")
            };
            let now_gen = i64::try_from(
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_millis(),
            )
            .unwrap_or(1);
            let generation = now_gen.max(self.mac_generation + 1);
            self.mac_generation = generation;
            crate::provider_stats::note_codex_start();
            let server = match chat::launch_official_b1(
                &b1_base,
                &expected_pin,
                generation,
                &events.runtime,
            ) {
                Ok(s) => s,
                Err(e) => {
                    events.emit("connection.failed");
                    return Err(e);
                }
            };
            if let Err(err) = self.initialize_b1(server) {
                events.emit("connection.failed");
                return Err(err);
            }
            let server = self.connection.as_mut().unwrap();
            events.data(
                "process.started",
                json!({"pid": server.child.id(), "contained": false}),
            );
            server.events = events;
            server.events.emit("connection.initialized");
            self.catalog_epoch += 1;
            server.events.emit("runtime.ready");
            return Ok(Catalog {
                runtime_id: server.events.runtime.clone(),
                epoch: self.catalog_epoch,
                models: server.models.clone(),
            });
        }
        #[cfg(not(target_os = "macos"))]
        {
            let Some(exe) = self.codex.as_deref() else {
                events.emit("connection.failed");
                return Err("未找到 Codex Runtime".into());
            };
            crate::provider_stats::note_codex_start();
            let server = Server::open(exe, dir);
            let mut server = server.map_err(|e| {
                events.emit("connection.failed");
                e
            })?;
            #[cfg(windows)]
            events.data("process.started",json!({"pid":server.child.id(),"host":server.tree.owner,"child":server.tree.root,"contained":true}));
            #[cfg(not(windows))]
            events.data("process.started", json!({"pid":server.child.id()}));
            server.events = events;
            self.connection = Some(server);
            let server = self.connection.as_mut().unwrap();
            if let Err(e) = server.initialize() {
                server.events.emit("initialization.failed");
                self.close("initialization")?;
                return Err(e);
            }
            self.catalog_epoch += 1;
            server.events.emit("runtime.ready");
            let catalog = Catalog {
                runtime_id: server.events.runtime.clone(),
                epoch: self.catalog_epoch,
                models: server.models.clone(),
            };

            Ok(catalog)
        }
    }

    pub fn close(&mut self, reason: &'static str) -> Result<()> {
        if let Some(server) = self.connection.as_mut() {
            server.shutdown(reason)?;
        }
        self.connection = None;
        Ok(())
    }
    pub fn maintain(&mut self, _now: Instant) -> Result<()> {
        if let Some(server) = self.connection.as_mut() {
            // The Codex runtime is persistent for the lifetime of the workbench.
            // There is no idle reclaim: only an explicit disconnect, window close,
            // a confirmed process exit or a protocol/transport fault closes it.
            if server.input.is_none() || !matches!(server.child.try_wait(), Ok(None)) {
                return self.close("exit");
            }
            // Drain late notifications only while no RPC owns the stream.
            for _ in 0..32 {
                match server.frames.try_recv() {
                    Err(std::sync::mpsc::TryRecvError::Empty) => break,
                    Ok(Ok(v)) if v.get("id").is_none() => {
                        // Notifications have the same authority while idle as
                        // they do inside an RPC. Never forward the raw payload.
                        server.observe_account_signal(&v);
                    }
                    Ok(Ok(v)) if v.get("method").is_some() => {
                        let denial = crate::harness::reject_native(&v, &mut server.events);
                        let _ = server.write(denial);
                        return self.close("unexpected-request");
                    }
                    _ => return self.close("transport"),
                }
            }
        }
        Ok(())
    }
    pub fn connection(&mut self, expected_epoch: u64) -> Result<&mut Server> {
        if self.connection.is_none() {
            return Err("请先连接 Codex".into());
        }
        if self.catalog_epoch != expected_epoch {
            return Err("模型目录已更新，请重新确认模型与思考强度后再发送".into());
        }
        let s = self.connection.as_mut().unwrap();
        s.require_current_account()?;
        if s.input.is_none() || s.child.try_wait()?.is_some() {
            return Err("原生进程已断开".into());
        }
        Ok(s)
    }
    /// Read-only account and usage view for the Agent & Account Center, taken
    /// over the connection the workbench already owns. A missing or exited
    /// connection answers "notConnected"; nothing is started for a read.
    pub fn read_account_at(&mut self, read_at: u64) -> Value {
        let live = self.connection.as_mut().is_some_and(|server| {
            server.input.is_some() && matches!(server.child.try_wait(), Ok(None))
        });
        match self.connection.as_mut() {
            Some(server) if live => {
                // A passive account/updated event invalidates this catalog
                // even if consecutive identity reads look identical. Login's
                // direct Server readback does not represent a live catalog.
                let mut snapshot = server.require_current_account().ok()
                    .map(|_| server.read_account_at(read_at))
                    .filter(|_| server.require_current_account().is_ok())
                    .unwrap_or_else(|| crate::agent_account::identity_failure(read_at, "accountMismatch"));
                snapshot["catalogEpoch"] = json!(self.catalog_epoch);
                snapshot
            },
            _ => crate::agent_account::idle_view("notConnected", read_at),
        }
    }
}

type WriteRequest = (Value, std::sync::mpsc::SyncSender<std::io::Result<()>>);
pub struct Server {
    #[cfg(target_os = "macos")]
    chat: Option<chat::Evidence>,
    #[cfg(target_os = "macos")]
    stderr_eof: std::sync::Arc<std::sync::atomic::AtomicBool>,
    #[cfg(all(target_os = "macos", any(test, h1_handshake_probe)))]
    stderr_lines: std::sync::Arc<std::sync::Mutex<Vec<String>>>,
    child: Child,
    pub control: crate::stop::Control,
    pub(crate) job: Option<crate::engineering::Job>,
    pub stop: crate::stop::Stop,
    #[cfg(windows)]
    tree: ProcessTree,
    pub events: Events,
    exited: bool,
    early: Vec<Value>,
    input: Option<std::sync::mpsc::SyncSender<WriteRequest>>,
    frames: Receiver<std::result::Result<Value, &'static str>>,
    diagnostics: Receiver<&'static str>,
    seq: u64,
    models: Vec<ModelSpec>,
    account_revoked: bool,
    quota: quota::Watch,
    // Threads already admitted by this stdio runtime. A later turn on any of
    // them is read, not resumed. Policy fields come from that admission.
    loaded: HashMap<String, AdmittedThread>,
}

struct AdmittedThread {
    model: String,
    approval_policy: String,
    sandbox_type: String,
    network_access: bool,
    reasoning_effort: Option<String>,
    #[cfg(target_os = "macos")]
    last_completed: Option<String>,
    #[cfg(target_os = "macos")]
    isolated_dynamic_tools: bool,
    #[cfg(target_os = "macos")]
    ephemeral: bool,
    #[cfg(target_os = "macos")]
    cwd: Option<String>,
}

fn public_rpc(method: &str, error: &Value) -> String {
    let code = error["code"].as_i64().unwrap_or(-1);
    // Free-form provider diagnostics may include workspace names, arguments
    // or account data. Only reproduce a fixed, actionable protocol detail.
    let detail = match (method, code, error["message"].as_str()) {
        ("thread/resume", -32600, Some("thread already loaded")) => "：thread already loaded",
        _ => "",
    };
    format!("Codex 未完成 {method}，错误码 {code}{detail}")
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.shutdown("drop");
    }
}
impl Server {
    // Invalidate an entire catalog, including already issued billing
    // permission. Only a new connection can bind a new identity. Do not
    // change the outcome or stop binding of an already dispatched turn.
    fn revoke_account(&mut self) {
        #[cfg(target_os = "macos")]
        if let Some(evidence) = self.chat.as_mut() {
            evidence.account_dirty = true;
            evidence.identity = None;
            evidence.billing_receipt = None;
        }
        if !self.account_revoked {
            self.account_revoked = true;
            // WS02 v1 already carries a bounded check outcome in data.reason.
            self.events.data("account.checked", json!({"reason":"accountChanged"}));
        }
    }

    fn require_current_account(&self) -> Result<()> {
        #[cfg(target_os = "macos")]
        let dirty = self.chat.as_ref().is_some_and(|c| c.account_dirty);
        #[cfg(not(target_os = "macos"))]
        let dirty = false;
        if self.account_revoked || dirty {
            return Err("账号状态已变化，请重新连接并核对账号和额度".into());
        }
        Ok(())
    }

    pub(crate) fn shutdown(&mut self, reason: &'static str) -> Result<()> {
        #[cfg(target_os = "macos")]
        if let Some(chat) = &self.chat {
            if self.exited {
                return chat.check_b1_release();
            }
            if !self.stop.requested {
                self.events.clear();
            }
            self.events
                .data("runtime.closing", json!({"reason": reason}));
            let close_res = self.close_chat();
            let chat = self.chat.as_ref().ok_or("缺少聊天运行证据")?;
            let (code, forced, drained, group) = chat.close_summary();
            if close_res.is_ok() {
                self.events.data(
                    "process.exit",
                    json!({
                        "pid": self.child.id(),
                        "code": code,
                        "forced": forced,
                        "treeConfirmed": false,
                        "pgrpState": group,
                        "residuals": "unknown",
                        "drained": drained
                    }),
                );
                if self.stop.requested {
                    // Frozen macOS contract: empty pgrp never proves descendants exited.
                    self.events.emit(self.stop.verdict(false));
                    self.events.clear();
                }
                if let Err(err) = chat.check_b1_release() {
                    self.events.emit("process.unknown");
                    return Err(err);
                }
                self.events.emit("runtime.disconnected");
                return Ok(());
            }
            if self.stop.requested {
                self.events.emit(self.stop.verdict(false));
            }
            self.events.emit("process.unknown");
            return close_res;
        }
        if self.exited {
            return Ok(());
        }
        if !self.stop.requested {
            self.events.clear();
        }
        self.events
            .data("runtime.closing", json!({"reason":reason}));
        self.input.take();
        let mut forced = false;
        for attempt in 0..60 {
            #[cfg(windows)]
            let tree_empty = matches!(self.tree.active(), Ok(0));
            #[cfg(not(windows))]
            let tree_empty = true;
            if let (true, Ok(Some(status))) = (tree_empty, self.child.try_wait()) {
                self.exited = true;
                self.events.data(
                    "process.exit",
                    json!({"pid":self.child.id(),"code":status.code(),"forced":forced,"treeConfirmed":cfg!(windows)}),
                );
                if self.stop.requested {
                    self.events.emit(self.stop.verdict(cfg!(windows)));
                    self.events.clear()
                }
                self.events.emit("runtime.disconnected");
                return Ok(());
            }
            if attempt == 19 {
                #[cfg(windows)]
                {
                    forced = self.tree.terminate().is_ok();
                }
                #[cfg(not(windows))]
                {
                    forced = self.child.kill().is_ok();
                }
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        if self.stop.requested {
            self.events.emit(self.stop.verdict(false))
        }
        self.events.emit("process.unknown");
        Err("子进程退出未确认，禁止重新连接".into())
    }
}

const LIMIT: u64 = 4 * 1024 * 1024;
fn frame(reader: &mut impl BufRead) -> std::result::Result<Value, &'static str> {
    let mut buf = Vec::new();
    let n = reader
        .take(LIMIT)
        .read_until(b'\n', &mut buf)
        .map_err(|_| "读取失败")?;
    if n == 0 {
        return Err("标准输出已关闭");
    }
    if buf.last() != Some(&b'\n') {
        return Err("消息截断或超出 4 MiB");
    }
    serde_json::from_slice(&buf).map_err(|_| "收到非 JSON 消息")
}

// Classify locally. Never send raw diagnostics, account data or paths to the webview.
fn category(bytes: &[u8]) -> Option<&'static str> {
    let line = String::from_utf8_lossy(bytes).to_ascii_lowercase();
    if line.contains("sqlite state runtime") || line.contains("failed to open state db") {
        Some("状态数据库不可用")
    } else if line.contains("access is denied")
        || line.contains("os error 5)")
        || line.contains("permission denied")
    {
        Some("拒绝访问")
    } else if line.contains("unexpected argument") || line.contains("invalid value") {
        Some("参数不兼容")
    } else if line.contains("database") || line.contains("sqlite") {
        Some("存储错误")
    } else if line.contains("config") {
        Some("配置错误")
    } else if line.contains("panic") {
        Some("进程异常")
    } else {
        None
    }
}
// Check the access needed by Codex 0.177.4 without creating, reading or
// modifying the installation ID. This is the host's view, not a guarantee
// that a different executable has the same Windows permissions.
fn check_id(path: &Path) -> std::io::Result<()> {
    let metadata = match std::fs::symlink_metadata(path) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e),
    };
    if !metadata.is_file() {
        return Err(std::io::Error::other("not a regular file"));
    }
    let handle = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(path)?;
    handle.try_lock_shared().map_err(std::io::Error::from)
}

#[cfg(windows)]
pub fn process_integrity() -> IntegrityLevel {
    crate::process_host::host()
        .map(|p| p.integrity)
        .unwrap_or(IntegrityLevel::Unknown)
}
#[cfg(not(windows))]
pub fn process_integrity() -> IntegrityLevel {
    IntegrityLevel::Unknown
}

fn format_probe_reason(error: &std::io::Error) -> String {
    match error.raw_os_error() {
        Some(5) => "拒绝访问（Windows 5）".to_owned(),
        Some(n) => format!("系统错误 {n}"),
        None => "文件类型或锁状态异常".to_owned(),
    }
}

fn assess_access(integrity: IntegrityLevel, probe: std::io::Result<()>) -> AccessStatus {
    match integrity {
        IntegrityLevel::Low => AccessStatus {
            warning: Some(
                "当前 Libravion 进程运行在 Windows 低完整性级别（通常因程序位于带低完整性标签的目录或由受限沙箱启动），子进程 Codex 将无法读写 installation_id（Windows 5）。请将 Libravion.exe 复制到正常目录（如 D:\\Libravion 下的独立空目录）后再运行，无需修改 .codex 权限。"
                    .to_owned(),
            ),
            blocked: true,
        },
        IntegrityLevel::Unknown => {
            if let Err(ref error) = probe {
                let reason = format_probe_reason(error);
                AccessStatus {
                    warning: Some(format!(
                        "无法确认当前进程完整性级别，且无法读写打开并共享锁定 Codex 的 installation_id（{reason}）。请核对运行目录、沙箱状态或宿主安全策略，勿放宽 .codex 权限。未读取标识内容。"
                    )),
                    blocked: error.raw_os_error() == Some(5),
                }
            } else {
                AccessStatus {
                    warning: Some(
                        "无法确认当前 Windows 进程完整性级别（令牌探测失败），请核对运行目录与沙箱环境，勿放宽 .codex 权限。"
                            .to_owned(),
                    ),
                    blocked: false,
                }
            }
        }
        IntegrityLevel::Medium|IntegrityLevel::High|IntegrityLevel::System => match probe {
            Ok(()) => AccessStatus {
                warning: None,
                blocked: false,
            },
            Err(error) => {
                let reason = format_probe_reason(&error);
                AccessStatus {
                    warning: Some(format!(
                        "Libravion 无法以读写方式打开并共享锁定 Codex 的 installation_id，{reason}。请勿放宽 .codex 目录权限，请先核对进程启动来源或宿主安全拦截策略。未读取标识内容。"
                    )),
                    blocked: error.raw_os_error() == Some(5),
                }
            }
        },
    }
}

#[cfg(target_os = "macos")]
pub(crate) fn mac_package_root() -> &'static str {
    chat::INSTALL
}

#[cfg(target_os = "macos")]
pub(crate) fn inspect_mac_package() -> Result<(PathBuf, String)> {
    chat::inspect_official_b1()
}

#[cfg(target_os = "macos")]
pub(crate) fn personal_mac_b1_chat_enabled() -> bool {
    crate::mac_desktop::active().unwrap_or_else(|| {
        cfg!(any(test, debug_assertions))
            && !crate::provider_stats::no_provider_mode()
            && std::env::var_os("LIBRAVION_PERSONAL_MVP_MAC_CHAT_B1").is_some_and(|v| v == "1")
    })
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn personal_mac_b1_chat_enabled() -> bool {
    false
}

pub fn access_status() -> AccessStatus {
    #[cfg(target_os = "macos")]
    if personal_mac_b1_chat_enabled() {
        // B1 uses an isolated ExclusiveHome and never inherits or probes ~/.codex.
        return AccessStatus {
            warning: None,
            blocked: false,
        };
    }
    if cfg!(target_os = "macos") {
        return AccessStatus {
            warning: Some(if crate::provider_stats::no_provider_mode() {
                "离线模式已禁用连接。"
            } else {
                "请前往「Agent 与账户」，检查这台 Mac 的 Codex 连接。"
            }.into()),
            blocked: true,
        };
    }
    let integrity = process_integrity();
    if integrity == IntegrityLevel::Unknown {
        return AccessStatus {
            blocked: true,
            warning: Some("无法确认进程完整性，禁止启动".into()),
        };
    }
    let home = std::env::var_os("CODEX_HOME")
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .or_else(|| std::env::home_dir().map(|p| p.join(".codex")));
    let Some(home) = home.filter(|p| p.is_absolute()) else {
        return assess_access(integrity, Ok(()));
    };
    assess_access(integrity, check_id(&home.join("installation_id")))
}

fn desktop_runtime() -> Option<PathBuf> {
    if let Some(exe) = std::env::var_os("CODEX_APP_RUNTIME_CLI_PATH")
        .map(PathBuf::from)
        .filter(|p| {
            p.is_absolute() && p.is_file() && p.file_name().is_some_and(|s| s == "codex.exe")
        })
    {
        return Some(exe);
    }
    let root = PathBuf::from(std::env::var_os("LOCALAPPDATA")?).join("OpenAI/Codex/bin");
    if !root.is_absolute() {
        return None;
    }
    let mut choices = std::fs::read_dir(root)
        .ok()?
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .map(|e| e.path().join("codex.exe"))
        .filter(|p| p.is_file());
    let exe = choices.next()?;
    // Do not guess the active version if an update left several installations.
    choices.next().is_none().then_some(exe)
}

impl Server {
    #[cfg(not(target_os = "macos"))]
    fn open(exe: &Path, dir: &Path) -> Result<Self> {
        Self::launch(exe, dir, None)
    }
    pub(crate) fn launch(exe: &Path, dir: &Path, job: Option<crate::engineering::Job>) -> Result<Self> {
        if job.is_some() {
            crate::engineering::admit()?;
        }
        std::fs::create_dir_all(dir)?;
        if dir.read_dir()?.next().is_some() {
            return Err("运行目录非空，已停止连接".into());
        }
        let mut cmd = Command::new(exe);
        cmd.current_dir(dir).args(["app-server", "--stdio"]);
        for key in [
            "hooks",
            "shell_tool",
            "apps",
            "plugins",
            "computer_use",
            "image_generation",
            "browser_use",
            "view_image",
            "sleep_tool",
            "shell_snapshot",
            "multi_agent",
        ] {
            if job.is_none() || key != "shell_tool" {
                cmd.args(["--disable", key]);
            }
        }
        for setting in [
            "notify=[]",
            "agents.enabled=false",
            "web_search=\"disabled\"",
            "mcp_servers={}",
            "project_doc_max_bytes=0",
            "model_provider=\"openai\"",
            "sandbox_mode=\"read-only\"",
            if job.is_some() { "approval_policy=\"untrusted\"" } else { "approval_policy=\"never\"" },
        ] {
            cmd.args(["-c", setting]);
        }
        for key in [
            "OPENAI_API_KEY",
            "CODEX_API_KEY",
            "OPENAI_BASE_URL",
            "CODEX_THREAD_ID",
            "CODEX_SESSION_ID",
            "CODEX_APP_TOOLS_PIPE_PATH",
            "CODEX_MCP_PARENT_PID",
            "CODEX_MCP_PARENT_BINDING",
            "CODEX_INTERNAL_ORIGINATOR_OVERRIDE",
        ] {
            cmd.env_remove(key);
        }
        let mut server = Self::spawn_checked(cmd, false)?;
        if let Some(job) = job {
            #[cfg(windows)]
            if server.tree.root.elevated || server.tree.root.integrity != IntegrityLevel::Medium {
                return Err("工程进程完整性不符合要求".into());
            }
            server.control = job.control.clone();
            server.job = Some(job);
        }
        Ok(server)
    }
    #[cfg(test)]
    pub(crate) fn spawn(cmd: Command) -> Result<Self> {
        Self::spawn_checked(cmd, true)
    }
    fn spawn_checked(mut cmd: Command, fixture: bool) -> Result<Self> {
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        let (child, tree) = ProcessTree::spawn(&mut cmd, |host, child| {
            (cfg!(test) && fixture)
                || (!matches!(
                    child.integrity,
                    IntegrityLevel::Low | IntegrityLevel::Unknown
                ) && (!child.elevated || host.elevated)
                    && child.rid <= host.rid)
        })?;
        #[cfg(not(windows))]
        let child = if cfg!(test) && fixture {
            cmd.spawn()?
        } else {
            return Err("process isolation unavailable on this platform".into());
        };
        Self::attach(
            child,
            #[cfg(windows)]
            tree,
        )
    }

    fn attach(mut child: Child, #[cfg(windows)] tree: ProcessTree) -> Result<Self> {
        // A dead reader must not hold the runtime mutex indefinitely. Only
        // one frame may be outstanding. A timeout always retires the process.
        let mut pipe = child.stdin.take().unwrap();
        let (writer, writes) = sync_channel::<WriteRequest>(1);
        std::thread::spawn(move || {
            while let Ok((value, ack)) = writes.recv() {
                let result = writeln!(pipe, "{value}").and_then(|_| pipe.flush());
                let failed = result.is_err();
                if ack.send(result).is_err() || failed {
                    break;
                }
            }
        });
        let input = Some(writer);
        let mut reader = BufReader::new(child.stdout.take().unwrap());
        let mut stderr = BufReader::new(child.stderr.take().unwrap());
        #[cfg(target_os = "macos")]
        let stderr_eof = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        #[cfg(target_os = "macos")]
        let eof = stderr_eof.clone();
        #[cfg(all(target_os = "macos", any(test, h1_handshake_probe)))]
        let stderr_lines = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
        #[cfg(all(target_os = "macos", any(test, h1_handshake_probe)))]
        let stderr_capture = stderr_lines.clone();
        let (errors, diagnostics) = sync_channel(4);
        std::thread::spawn(move || {
            let mut line = vec![];
            loop {
                line.clear();
                match (&mut stderr).take(8192).read_until(b'\n', &mut line) {
                    #[cfg(target_os = "macos")]
                    Ok(0) => {
                        eof.store(true, std::sync::atomic::Ordering::Release);
                        break;
                    }
                    Ok(n) if n > 0 => {
                        #[cfg(all(target_os = "macos", any(test, h1_handshake_probe)))]
                        if let Ok(mut buf) = stderr_capture.lock() {
                            if buf.len() < 64 {
                                let raw = String::from_utf8_lossy(&line);
                                let trimmed = raw.trim_end_matches(&['\r', '\n'][..]);
                                let capped: String = trimmed.chars().take(256).collect();
                                buf.push(capped);
                            }
                        }
                        if let Some(reason) = category(&line) {
                            let _ = errors.try_send(reason);
                        }
                    }
                    _ => break,
                }
            }
        });
        let (tx, frames) = sync_channel(32);
        let quota = quota::Watch::default();
        let observe = quota.reader();
        std::thread::spawn(move || loop {
            let value = frame(&mut reader);
            if let Ok(v) = &value { observe(v); }
            let stop = value.is_err();
            if tx.send(value).is_err() || stop {
                break;
            }
        });
        Ok(Self {
            #[cfg(target_os = "macos")]
            chat: None,
            #[cfg(target_os = "macos")]
            stderr_eof,
            #[cfg(all(target_os = "macos", any(test, h1_handshake_probe)))]
            stderr_lines,
            diagnostics,
            job: None,
            control: Default::default(),
            stop: Default::default(),
            events: Events::default(),
            exited: false,
            early: Vec::new(),
            child,
            #[cfg(windows)]
            tree,
            input,
            frames,
            seq: 0,
            models: vec![],
            account_revoked: false,
            quota,
            loaded: HashMap::new(),
        })
    }
    fn write(&mut self, value: Value) -> Result<()> {
        self.write_with_timeout(value, Duration::from_secs(5))
    }
    fn write_with_timeout(&mut self, value: Value, timeout: Duration) -> Result<()> {
        let writer = self.input.as_ref().ok_or("连接已关闭")?;
        let (ack, done) = sync_channel(1);
        writer
            .try_send((value, ack))
            .map_err(|_| "写入通道不可用")?;
        done.recv_timeout(timeout)
            .map_err(|_| "未确认写入")??;
        Ok(())
    }
    fn next(&mut self, deadline: Instant, interrupt_ready: bool) -> Result<Value> {
        let v = loop {
            let cancellable = self.events.turn.is_some() && self.stop.rpc.is_none();
            if cancellable && !self.stop.requested && self.control.requested()? {
                self.stop.requested = true;
                self.stop.deadline = Some((Instant::now() + Duration::from_secs(5)).min(deadline));
                self.events.emit("cancel.requested");
                if !interrupt_ready {
                    self.events.emit("cancel.deferred");
                }
            }
            let awaiting_turn = if self.events.turn.is_none() {
                self.control.pending_deadline(deadline)?
            } else {
                None
            };
            let limit = self.stop.deadline.or(awaiting_turn).unwrap_or(deadline).min(deadline);
            if cancellable {
                if let Some(job) = &self.job {
                    if let Some(answer) = job.reply()? {
                        self.write(answer)?;
                    }
                }
            }
            let remaining = limit.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                if self.stop.requested {
                    self.events.emit("cancel.timeout");
                }
                return Err("Codex 超时".into());
            }
            // turn/start can return before the user item reaches the native
            // turn. Keep the original deadline, reserving at least the last
            // three seconds for the RPC if this peer emits no item events.
            let gate = remaining.saturating_sub(Duration::from_secs(3));
            if cancellable && self.stop.requested && (interrupt_ready || gate.is_zero())
            {
                self.seq += 1;
                self.stop.rpc = Some(self.seq);
                self.write_with_timeout(
                    json!({"method":"turn/interrupt","id":self.seq,"params":{"threadId":self.events.thread,"turnId":self.events.turn}}),
                    remaining,
                )?;
                self.events.data("cancel.sent", json!({"ready":interrupt_ready}));
                continue;
            }
            let wait = if cancellable {
                let tick = remaining.min(Duration::from_millis(80));
                if self.stop.requested { tick.min(gate) } else { tick }
            } else if awaiting_turn.is_some() {
                remaining.min(Duration::from_millis(80))
            } else {
                remaining
            };
            match self.frames.recv_timeout(wait) {
                Ok(Ok(value)) => break value,
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) if remaining > wait => continue,
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                    if self.stop.requested {
                        self.events.emit("cancel.timeout");
                    }
                    return Err("Codex 等待响应超时".into())
                }
                result => {
                    let reason = result
                        .ok()
                        .and_then(|v| v.err())
                        .unwrap_or("读取线程已结束");
                    let detail = self
                        .diagnostics
                        .recv_timeout(Duration::from_millis(120))
                        .unwrap_or("无附加诊断");
                    let status = self
                        .child
                        .try_wait()?
                        .map(|s| s.to_string())
                        .unwrap_or_else(|| "退出状态未确认".into());
                    return Err(format!("Codex {reason} · {status} · {detail}").into());
                }
            }
        };
        #[cfg(target_os = "macos")]
        if let Some(chat) = &mut self.chat {
            if chat.retire_interrupt(&v) {
                return Ok(Value::Null);
            }
            if chat.awaiting_initial_route && v.get("id").is_none()
                && v["method"] == "account/updated" && v["params"]["reason"] == "workspaceRoutingReady"
            {
                chat.awaiting_initial_route = false;
                return Ok(Value::Null);
            }
            chat.observe(&v)?;
        }
        self.observe_account_signal(&v);
        if v.get("id").is_some() && v.get("method").is_some() {
            if self.events.turn.is_some() && !self.stop.requested
                && self.job.as_ref().is_some_and(|job| job.request(&v).is_ok()) {
                // Return to the turn loop. Keep reading the pipe while Human decides.
                return Ok(Value::Null);
            }
            let denial = crate::harness::reject_native(&v, &mut self.events);
            self.write(denial)?;
            return Err("已拒绝 Codex 客户端请求".into());
        }
        Ok(v)
    }
    fn call(&mut self, method: &str, params: Value) -> Result<Value> {
        #[cfg(target_os = "macos")]
        if let Some(chat) = &self.chat {
            if chat.h2_auth_only {
                chat::allow_h2_auth_rpc(method)?;
            } else if chat.h1_only_rpc {
                chat::allow_h1_rpc(method)?;
            } else if chat.h3_account_only {
                #[cfg(any(test, h1_handshake_probe))]
                chat::h3_probe::allow_h3_rpc(method)?;
                #[cfg(not(any(test, h1_handshake_probe)))]
                {
                    return Err("聊天 RPC 未授权".into());
                }
            } else {
                chat::allow_rpc(method)?;
            }
        }
        self.seq += 1;
        self.write(json!({"id":self.seq,"method":method,"params":params}))?;
        let deadline = Instant::now() + Duration::from_secs(35);
        loop {
            let mut v = self.next(deadline, false).map_err(|e| format!("{method} · {e}"))?;
            if v.get("id").is_none() {
                // A notification racing the last metadata read invalidates admission.
                if method == "thread/read"
                    && v["params"]["threadId"] == params["threadId"]
                    && (v["method"] == "turn/started"
                        || (v["method"] == "thread/status/changed"
                            && v["params"]["status"]["type"] == "active"))
                {
                    return Err("检测到活动轮次，已停止".into());
                }
                if method == "turn/start"
                    && matches!(
                        v["method"].as_str(),
                        Some(
                            "item/started"
                                | "item/commandExecution/outputDelta"
                                | "item/completed"
                                | "item/agentMessage/delta"
                                | "item/reasoning/summaryTextDelta"
                                | "turn/completed"
                        )
                    )
                {
                    if self.early.len() >= 64 {
                        return Err("提前通知过多".into());
                    }
                    self.early.push(v);
                }
                continue;
            }
            if v["id"] != self.seq {
                return Err("响应序号不匹配".into());
            }
            if v.get("error").is_some() || v.get("result").is_none() {
                return Err(public_rpc(method, &v["error"]).into());
            }
            return Ok(v["result"].take());
        }
    }
    #[cfg(all(target_os = "macos", any(test, h1_handshake_probe)))]
    pub(super) fn handshake_with_response(&mut self) -> Result<(u64, Value)> {
        let resp = self.call("initialize",json!({"clientInfo":{"name":"libravion","title":"Libravion","version":"0.1.0"},"capabilities":{"experimentalApi":true}}))?;
        let req_id = self.seq;
        if let Some(chat) = &self.chat {
            let expected_home = chat
                .codex_home
                .as_deref()
                .ok_or("缺少专属 CODEX_HOME 绑定")?;
            chat::policy::validate_initialize_response(&resp, expected_home)?;
        }
        self.write(json!({"method":"initialized","params":{}}))?;
        self.events.emit("connection.initialized");
        Ok((req_id, resp))
    }
    fn handshake(&mut self) -> Result<()> {
        #[cfg(all(target_os = "macos", any(test, h1_handshake_probe)))]
        {
            let _ = self.handshake_with_response()?;
            return Ok(());
        }
        #[cfg(not(all(target_os = "macos", any(test, h1_handshake_probe))))]
        {
            let resp = self.call("initialize",json!({"clientInfo":{"name":"libravion","title":"Libravion","version":"0.1.0"},"capabilities":{"experimentalApi":true}}))?;
            #[cfg(target_os = "macos")]
            if let Some(chat) = &self.chat {
                let expected_home = chat
                    .codex_home
                    .as_deref()
                    .ok_or("缺少专属 CODEX_HOME 绑定")?;
                chat::policy::validate_initialize_response(&resp, expected_home)?;
            }
            #[cfg(not(target_os = "macos"))]
            let _ = resp;
            self.write(json!({"method":"initialized","params":{}}))?;
            self.events.emit("connection.initialized");
            Ok(())
        }
    }
    #[cfg(all(target_os = "macos", any(test, h1_handshake_probe)))]
    pub(super) fn audit_chat_config_with_responses(
        &mut self,
        cwd: &Path,
        codex_home: &Path,
    ) -> Result<((u64, Value), (u64, Value))> {
        let cfg = self.call(
            "config/read",
            json!({"includeLayers": true, "cwd": cwd.to_string_lossy()}),
        )?;
        let cfg_id = self.seq;
        chat::policy::validate_effective_config(&cfg, codex_home)?;
        let reqs = self.call("configRequirements/read", json!({}))?;
        let req_id = self.seq;
        chat::policy::validate_config_requirements(&reqs, codex_home)?;
        Ok(((cfg_id, cfg), (req_id, reqs)))
    }
    #[cfg(target_os = "macos")]
    pub(super) fn audit_chat_config(&mut self, cwd: &Path, codex_home: &Path) -> Result<()> {
        #[cfg(any(test, h1_handshake_probe))]
        {
            let _ = self.audit_chat_config_with_responses(cwd, codex_home)?;
            return Ok(());
        }
        #[cfg(not(any(test, h1_handshake_probe)))]
        {
            let cfg = self.call(
                "config/read",
                json!({"includeLayers": true, "cwd": cwd.to_string_lossy()}),
            )?;
            chat::policy::validate_effective_config(&cfg, codex_home)?;
            let reqs = self.call("configRequirements/read", json!({}))?;
            chat::policy::validate_config_requirements(&reqs, codex_home)?;
            Ok(())
        }
    }
    #[cfg(target_os = "macos")]
    fn checked_chat_identity(&mut self, generation: i64) -> Result<chat::policy::AccountIdentity> {
        let account = self.call("account/read", json!({"refreshToken": false}))?;
        self.require_current_account()?;
        chat::policy::validate_account_response(&account, generation)
            .inspect_err(|_| self.revoke_account())
    }
    #[cfg(target_os = "macos")]
    pub(super) fn verify_chat_account_and_billing(
        &mut self,
        loaded_thread: Option<&str>,
    ) -> Result<chat::policy::BillingReceipt> {
        self.require_current_account()?;
        let (generation, previous_identity) = {
            let chat = self.chat.as_mut().ok_or("缺少聊天运行证据")?;
            // A previous turn can never supply spending consent to this one.
            chat.billing_receipt = None;
            (chat.generation, chat.identity.clone())
        };
        let id1 = self.checked_chat_identity(generation)?;
        if let Some(ref prev) = previous_identity {
            if !prev.matches(&id1) {
                self.revoke_account();
                return Err("检测到账户变更，当前会话许可已失效".into());
            }
        }
        let mut rl_params = json!({
            "supportsLunaReserve": false,
            "excludeResetCreditDetails": true,
        });
        if let Some(tid) = loaded_thread {
            rl_params["threadId"] = json!(tid);
        }
        let limits = self.call("account/rateLimits/read", rl_params)?;
        let receipt = chat::policy::validate_rate_limits_response(&limits, &id1, Instant::now())?;
        if let Some(ref prev) = previous_identity {
            if !prev.matches(&receipt.identity) {
                self.revoke_account();
                return Err("额度账户标识与已绑定账户不一致".into());
            }
        }
        // Second account read confirms no logout or account swap happened in flight.
        let id2 = self.checked_chat_identity(generation)?;
        if !id2.matches(&id1) {
            self.revoke_account();
            return Err("账户核验期间发生变更，已拒绝发送".into());
        }
        if !receipt.is_valid_for(&receipt.identity, Instant::now(), chat::policy::BILLING_RECEIPT_MAX_AGE) {
            return Err("普通订阅额度回执已过期或无效".into());
        }
        if let Some(chat) = self.chat.as_mut() {
            if chat.account_dirty {
                chat.billing_receipt = None;
                return Err("核验期间收到 account/updated 通知，当前会话许可已失效".into());
            }
            chat.identity = Some(receipt.identity.clone());
            chat.billing_receipt = Some(receipt.clone());
        }
        Ok(receipt)
    }
    pub(crate) fn initialize(&mut self) -> Result<()> {
        self.handshake()?;
        self.catalog()?;
        self.require_current_account()
    }
    fn catalog(&mut self) -> Result<()> {
        self.models.clear();
        let mut cursor = Value::Null;
        for _ in 0..16 {
            let page = self.call(
                "model/list",
                json!({"cursor":cursor,"limit":100,"includeHidden":false,"modelProvider":"openai"}),
            )?;
            for m in page["data"].as_array().ok_or("无效的模型目录")? {
                if m["hidden"] == true {
                    continue;
                }
                let spec = parse_model(m)?;
                if !self
                    .models
                    .iter()
                    .any(|existing| existing.model == spec.model)
                {
                    if m["isDefault"] == true {
                        self.models.insert(0, spec)
                    } else {
                        self.models.push(spec)
                    }
                }
            }
            cursor = page["nextCursor"].clone();
            if cursor.is_null() {
                if self.models.is_empty() {
                    return Err("没有可用模型".into());
                }
                return Ok(());
            }
        }
        Err("模型分页超限".into())
    }
    fn check_account(&mut self) -> Result<Value> {
        let account = self.call("account/read", json!({"refreshToken":false}))?;
        if account["account"]["type"] != "chatgpt" {
            return Err("仅允许使用现有 ChatGPT 登录".into());
        }
        self.events.emit("account.checked");
        Ok(account)
    }
    fn verify_subscription(&mut self) -> Result<()> {
        self.require_current_account()?;
        let account = self.check_account()?;
        self.require_current_account()?;
        if !crate::agent_account::valid_subscription(&account) {
            return Err("无法核验当前订阅账户，未发送".into());
        }
        let limits = self.call("account/rateLimits/read", json!({
            "supportsLunaReserve": false, "excludeResetCreditDetails": true,
        }))?;
        self.require_current_account()?;
        crate::agent_account::require_subscription_quota(
            &limits, account["workspaceRouting"]["chatgptAccountId"].as_str(),
        )?;
        Ok(())
    }
    /// Account, billing source and quota for the Agent & Account Center. Only
    /// the documented reads are sent, and only while no turn or stop is
    /// unresolved on this connection. The WebView gets the projection built by
    /// `agent_account`, never the raw account payload.
    pub(crate) fn read_account_at(&mut self, read_at: u64) -> Value {
        let pending = self.events.turn.is_some() || self.stop.requested;
        if !pending { self.quota.begin(); }
        #[cfg(target_os = "macos")]
        let mut view = {
            let generation = self.chat.as_ref().map(|chat| chat.generation);
            let mut observed = None;
            let view = crate::agent_account::snapshot_with_binding(
                pending, read_at, |method, params| self.call(method, params),
                |read| {
                    observed = generation.and_then(|g| chat::policy::validate_account_response(read, g).ok());
                },
            );
            if let Some(chat) = self.chat.as_mut().filter(|c| !pending && !c.account_dirty) {
                // Bind only identity, never a spending receipt. A stale view
                // must not authorize the first turn on a silently changed plan.
                chat.billing_receipt = None;
                if let Some(identity) = observed {
                    if chat.identity.as_ref().is_some_and(|old| !old.matches(&identity)) {
                        self.revoke_account();
                        return crate::agent_account::identity_failure(read_at, "accountMismatch");
                    }
                    chat.identity = Some(identity);
                } else if chat.identity.is_some() || view["account"]["failure"]["kind"] == "accountMismatch" {
                    self.revoke_account();
                }
            }
            view
        };
        #[cfg(not(target_os = "macos"))]
        let mut view = crate::agent_account::codex_snapshot(pending, read_at, |method, params| self.call(method, params));
        if !pending && !self.quota.finish() && view["account"]["status"] == "signedIn" {
            let mut unread = crate::agent_account::idle_view("quotaChanged", read_at);
            view["quota"] = unread["quota"].take();
            view["usage"] = unread["usage"].take();
        }
        view
    }
    pub fn prepare(
        &mut self,
        previous: Option<&str>,
        model: &str,
        effort: Option<&str>,
    ) -> Result<PreparedThread> {
        if self.job.is_some() && previous.is_some() {
            return Err("工程任务必须使用独立线程".into());
        }
        self.quota.begin();
        let requested_effort = validate_effort_for_model(&self.models, model, effort)?;
        #[cfg(target_os = "macos")]
        let is_mac_chat = self.chat.is_some();
        #[cfg(not(target_os = "macos"))]
        let is_mac_chat = false;
        #[cfg(target_os = "macos")]
        if is_mac_chat {
            let (cwd, codex_home) = {
                let chat = self.chat.as_ref().ok_or("缺少聊天运行证据")?;
                (
                    chat.cwd.clone().ok_or("缺少受控 cwd")?,
                    chat.codex_home.clone().ok_or("缺少专属 CODEX_HOME")?,
                )
            };
            self.audit_chat_config(&cwd, &codex_home)?;
            let loaded_tid = previous.filter(|tid| self.loaded.contains_key(*tid));
            self.verify_chat_account_and_billing(loaded_tid)?;
            self.events.emit("account.checked");
        }
        if !is_mac_chat {
            self.verify_subscription()?;
        }
        self.quota.approve();
        self.require_current_billing()?;
        self.events.emit("resource.checked");
        let old = self.models.clone();
        self.catalog()?;
        self.require_current_billing()?;
        if old != self.models {
            return Err("模型目录发生变化，请重新连接".into());
        }
        self.events.emit("models.checked");
        let (id, effective_effort) = if previous.is_some_and(|tid| self.loaded.contains_key(tid))
        {
            let id = previous.unwrap();
            let read = self.call(
                "thread/read",
                json!({"threadId":id,"includeTurns":false}),
            )?;
            let t = &read["thread"];
            if t["id"] != id
                || t["status"]["type"] != "idle"
                || t.get("modelProvider")
                    .is_some_and(|provider| !provider.is_null() && provider != "openai")
                || t["turns"].as_array().is_some_and(|turns| {
                    turns.iter().any(|turn| turn["status"] == "inProgress")
                })
            {
                return Err("原生线程忙或历史不一致，未发送".into());
            }
            let admitted = self.loaded.get(id).ok_or("已加载线程缺少已确认策略")?;
            if admitted.model != model {
                return Err("已加载线程的模型与本次请求不一致，未发送".into());
            }
            if admitted.approval_policy != "never"
                || admitted.sandbox_type != "readOnly"
                || admitted.network_access
            {
                return Err("线程、模型或隔离策略不匹配，未发送".into());
            }
            #[cfg(target_os = "macos")]
            if is_mac_chat
                && (!admitted.isolated_dynamic_tools
                    || !admitted.ephemeral
                    || t["ephemeral"] != true
                    || t["cwd"].as_str() != admitted.cwd.as_deref()
                    || t["modelProvider"] != "openai")
            {
                return Err("已加载线程未处于隔离临时模式，禁止继续发送".into());
            }
            let effective = match &admitted.reasoning_effort {
                Some(eff) => Some(eff.clone()),
                None if requested_effort.is_some() => Some("unknown".to_owned()),
                None => None,
            };
            (id.to_owned(), effective)
        } else if is_mac_chat {
            #[cfg(target_os = "macos")]
            {
                if previous.is_some() {
                    return Err("临时原生线程已结束，不可原生恢复，请新建会话".into());
                }
                let cwd = self
                    .chat
                    .as_ref()
                    .and_then(|c| c.cwd.clone())
                    .ok_or("缺少受控空 cwd")?;
                let args = chat::policy::build_isolated_thread_start_params(
                    model,
                    &cwd,
                    requested_effort.as_deref(),
                );
                let r = self.call("thread/start", args)?;
                let id = chat::policy::validate_isolated_thread_start_response(&r, model, &cwd)?;
                let echoed = match r.get("reasoningEffort") {
                    None | Some(Value::Null) => None,
                    Some(Value::String(s)) => {
                        let trimmed = s.trim();
                        if trimmed.is_empty() {
                            None
                        } else {
                            Some(trimmed.to_owned())
                        }
                    }
                    Some(_) => return Err("Codex 返回了无效的思考强度字段".into()),
                };
                let effective = match &echoed {
                    None if requested_effort.is_some() => Some("unknown".to_owned()),
                    other => other.clone(),
                };
                self.loaded.insert(
                    id.clone(),
                    AdmittedThread {
                        model: model.to_owned(),
                        approval_policy: "never".to_owned(),
                        sandbox_type: "readOnly".to_owned(),
                        network_access: false,
                        reasoning_effort: echoed,
                        last_completed: None,
                        isolated_dynamic_tools: true,
                        ephemeral: true,
                        cwd: Some(cwd.to_string_lossy().into_owned()),
                    },
                );
                (id, effective)
            }
            #[cfg(not(target_os = "macos"))]
            unreachable!()
        } else {
            let mut args = json!({"model":model,"modelProvider":"openai","sandbox":"read-only","approvalPolicy":"never",
                "developerInstructions":"Respond only with plain text. Never use any tools, files, commands, agents or web search."});
            let policy = if let Some(job) = &self.job {
                args["cwd"] = json!(job.cwd);
                args["approvalPolicy"] = json!("untrusted");
                args["approvalsReviewer"] = json!("user");
                args["developerInstructions"] = json!("Use native command and patch tools only within the assigned project. No network, external paths, agents, or permission changes.");
                "untrusted"
            } else { "never" };
            if let Some(ref req) = requested_effort {
                args["config"] = json!({"model_reasoning_effort": req});
            }
            let method = if let Some(id) = previous {
                args["threadId"] = json!(id);
                args["excludeTurns"] = json!(true);
                "thread/resume"
            } else {
                if self.job.is_none() {
                    args["environments"] = json!([]);
                }
                "thread/start"
            };
            let r = self.call(method, args)?;
            let id = field(&r["thread"], "id")?;
            if previous.is_some_and(|p| p != id)
                || r["modelProvider"] != "openai"
                || r["model"] != model
                || r["approvalPolicy"] != policy
                || self.job.as_ref().is_some_and(|job| r["cwd"] != job.cwd
                    || r["thread"]["cwd"] != job.cwd || r["approvalsReviewer"] != "user")
                || r["sandbox"]["type"] != "readOnly"
                || r["sandbox"]["networkAccess"] != false
                || r["thread"]["status"]["type"] != "idle"
                || r["thread"]["turns"]
                    .as_array()
                    .is_some_and(|ts| ts.iter().any(|t| t["status"] == "inProgress"))
            {
                return Err("线程、模型或隔离策略不匹配，未发送".into());
            }
            let echoed = match r.get("reasoningEffort") {
                None | Some(Value::Null) => None,
                Some(Value::String(s)) => {
                    let trimmed = s.trim();
                    if trimmed.is_empty() {
                        None
                    } else {
                        Some(trimmed.to_owned())
                    }
                }
                Some(_) => return Err("Codex 返回了无效的思考强度字段".into()),
            };
            let effective = match &echoed {
                None if requested_effort.is_some() => Some("unknown".to_owned()),
                other => other.clone(),
            };
            self.loaded.insert(
                id.to_owned(),
                AdmittedThread {
                    model: model.to_owned(),
                    approval_policy: policy.to_owned(),
                    sandbox_type: "readOnly".to_owned(),
                    network_access: false,
                    reasoning_effort: echoed,
                    #[cfg(target_os = "macos")]
                    last_completed: None,
                    #[cfg(target_os = "macos")]
                    isolated_dynamic_tools: false,
                    #[cfg(target_os = "macos")]
                    ephemeral: false,
                    #[cfg(target_os = "macos")]
                    cwd: None,
                },
            );
            (id.to_owned(), effective)
        };
        if requested_effort.is_none() && effective_effort.as_deref().is_some_and(|eff| eff != "unknown")
        {
            return Err("未请求思考强度，但原生线程保留了该参数".into());
        }
        if let (Some(ref req), Some(ref eff)) = (&requested_effort, &effective_effort) {
            if eff != "unknown" && eff != req {
                return Err(format!(
                    "Codex 实际生效思考强度为「{eff}」，与请求的「{req}」不一致，未发送"
                )
                .into());
            }
        }
        self.require_current_billing()?;
        self.events.thread = Some(id.clone());
        Ok(PreparedThread {
            thread_id: id,
            requested_effort,
            effective_effort,
        })
    }
    // Bound history reads: request only the latest native turn. Recheck
    // liveness after the page, immediately before admitting a new submission.
    fn latest(&mut self, thread: &str, recovery: bool) -> Result<Value> {
        let view = if recovery { "full" } else { "summary" };
        let mut page = self.call(
            "thread/turns/list",
            json!({"threadId":thread,"sortDirection":"desc","limit":1,"itemsView":view}),
        )?;
        let latest = page["data"].get_mut(0).ok_or("无可核对轮次")?.take();
        let r = self.call(
            "thread/read",
            json!({"threadId":thread,"includeTurns":false}),
        )?;
        let t = &r["thread"];
        let status = &t["status"]["type"];
        if t["id"] != thread
            || latest["status"] != "completed"
            || !(status == "idle" || (recovery && status == "notLoaded"))
        {
            return Err("原生线程忙或历史不一致，未发送".into());
        }
        Ok(latest)
    }
    pub fn verify_head(&mut self, thread: &str, last: &str) -> Result<()> {
        #[cfg(target_os = "macos")]
        if self.chat.is_some() {
            // 0.179.0 forbids turns/list on ephemeral threads. prepare()
            // already checked the live thread ID, idle state and admission.
            let admitted = self.loaded.get(thread).ok_or("临时线程未准入")?;
            if !admitted.ephemeral || admitted.last_completed.as_deref() != Some(last) {
                return Err("临时线程与本地已完成轮次不一致，未发送".into());
            }
            return Ok(());
        }
        if self.latest(thread, false)?["id"] != last {
            return Err("原生轮次与本地记录不一致，未发送".into());
        }
        Ok(())
    }
    // Read history only. Never resume the engineering thread in a chat process.
    pub(crate) fn verify_engineering_turn(&mut self, thread: &str, request: &str, turn: &str) -> Result<()> {
        self.check_account()?;
        let latest = self.latest(thread, true)?;
        let items = latest["items"].as_array().ok_or("缺少工程记录")?;
        let mut users = items.iter().filter(|i| i["type"] == "userMessage");
        if latest["id"] != turn || latest["itemsView"] != "full"
            || users.next().is_none_or(|u| u["clientId"] != request) || users.next().is_some() {
            return Err("工程轮次无法唯一对应".into());
        }
        for item in items {
            match item["type"].as_str() {
                Some("agentMessage" | "userMessage" | "reasoning" | "plan") => (),
                Some("commandExecution" | "fileChange") if matches!(item["status"].as_str(),
                    Some("declined")) => (),
                // Native history cannot prove the local approval or filesystem outcome.
                Some("commandExecution" | "fileChange") => return Err("工程操作缺少本地审批与结果证明，需人工核对".into()),
                _ => return Err("工具结果不完整".into()),
            }
        }
        Ok(())
    }
    pub fn recover(
        &mut self,
        thread: &str,
        request: &str,
        known: Option<&str>,
    ) -> Result<(String, String)> {
        self.check_account()?;
        let latest = &self.latest(thread, true)?;
        let id = field(latest, "id")?;
        let items = latest["items"].as_array().ok_or("缺少完整消息")?;
        let users: Vec<_> = items
            .iter()
            .filter(|i| i["type"] == "userMessage")
            .collect();
        if latest["itemsView"] != "full"
            || users.len() != 1
            || known.is_some_and(|k| k != id)
            || (known.is_none() || !users[0]["clientId"].is_null())
                && users[0]["clientId"] != request
        {
            return Err("无法唯一核对原生轮次，仍禁止发送".into());
        }
        let mut messages = vec![];
        for i in items {
            match i["type"].as_str() {
                Some("agentMessage") => messages.push(field(i, "text")?),
                Some("userMessage" | "plan" | "reasoning") => {}
                _ => return Err("非文本轮次不可恢复".into()),
            }
        }
        let reply = messages.join("\n");
        if reply.trim().is_empty() {
            return Err("回复不完整".into());
        }
        Ok((id.to_owned(), reply))
    }
    pub fn submit(
        &mut self,
        thread: &str,
        model: &str,
        effort: Option<&str>,
        request: &str,
        prompt: &str,
        acknowledge: impl FnOnce(&str) -> Result<()>,
    ) -> Result<(String, String)> {
        self.require_current_account()?;
        #[cfg(target_os = "macos")]
        if let Some(chat) = &self.chat {
            let admitted = self.loaded.get(thread).ok_or("未准入的临时线程，禁止发送")?;
            if !admitted.isolated_dynamic_tools || !admitted.ephemeral {
                return Err("禁止向非隔离或非临时线程发送 turn/start".into());
            }
            if chat.account_dirty {
                return Err("账户状态已变更，禁止发送".into());
            }
            let (Some(identity), Some(receipt)) = (&chat.identity, &chat.billing_receipt) else {
                return Err("缺少当前代次普通订阅额度回执，禁止发送".into());
            };
            if !receipt.is_valid_for(identity, Instant::now(), chat::policy::BILLING_RECEIPT_MAX_AGE) {
                return Err("普通订阅额度回执已过期，禁止发送".into());
            }
        }
        let mut params = json!({"threadId":thread,"model":model,"clientUserMessageId":request,"input":[{"type":"text","text":prompt,"text_elements":[]}],
            "environments":[],"serviceTierForTurn":"default","sandboxPolicy":{"type":"readOnly","networkAccess":false},"approvalPolicy":"never"});
        if let Some(job) = &self.job {
            params["cwd"] = json!(job.cwd);
            params["approvalPolicy"] = json!("untrusted");
            params["approvalsReviewer"] = json!("user");
            params.as_object_mut().unwrap().remove("environments");
        }
        if let Some(eff) = effort {
            params["effort"] = json!(eff);
        }
        #[cfg(target_os = "macos")]
        if self.chat.is_some() {
            params["summary"] = json!("auto");
        }
        self.consume_billing()?;
        let r = self.call("turn/start", params)?;
        let turn = field(&r["turn"], "id")?;
        turn_outcome::verify(&r, thread, turn, request)?;
        self.events.turn = Some(turn.to_owned());
        acknowledge(turn)?;
        match r["turn"]["status"].as_str() {
            Some("failed") => return Err(self.unsuccessful("failed")),
            Some("interrupted") => return Err(self.unsuccessful("interrupted")),
            _ => {}
        }
        self.stop = Default::default();
        if let Some(binding) = self.events.binding() {
            self.control.bind(binding.clone())?;
            if let Some(job) = &self.job {
                job.bind(binding)?;
            }
        }
        self.events.emit("turn.started");
        let mut early = std::mem::take(&mut self.early).into_iter();
        let mut seen = std::collections::HashSet::new();
        let deadline = Instant::now() + Duration::from_secs(120);
        let mut reply = String::new();
        let mut summaries = HashMap::<String, String>::new();
        let mut interrupt_ready = false;
        loop {
            let v = match early.next() {
                Some(v) => v,
                None => self.next(deadline, interrupt_ready)?,
            };
            if let Some(job) = &self.job {
                if job.observe(&v)? {
                    interrupt_ready = true;
                    continue;
                }
            }
            if let Some(rpc) = self.stop.rpc {
                if v["id"] == rpc && v.get("error").is_some() {
                    self.events.emit("cancel.rejected");
                    continue;
                }
                if v["id"] == rpc
                    && v["result"] == json!({})
                    && v.get("error").is_none()
                    && !self.stop.acknowledged
                {
                    self.stop.acknowledged = true;
                    self.events.emit("cancel.acknowledged");
                    continue;
                }
            }
            let p = &v["params"];
            if v["method"] == "turn/completed"
                && p["threadId"] == thread
                && p["turn"]["id"] == turn
                && matches!(
                    p["turn"]["status"].as_str(),
                    Some("completed" | "failed" | "interrupted")
                )
            {
                turn_outcome::verify(p, thread, turn, request)?;
                #[cfg(target_os = "macos")]
                if let Some(chat) = &mut self.chat {
                    chat.terminal = p["turn"]["status"].as_str().map(str::to_owned);
                }
                self.stop.terminated = true;
                self.events
                    .data("turn.terminated", json!({"status":p["turn"]["status"]}));
                match p["turn"]["status"].as_str() {
                    Some("failed") => return Err(self.unsuccessful("failed")),
                    Some("interrupted") => return Err(self.unsuccessful("interrupted")),
                    _ => {}
                }
            }
            // Only the public summary channel is eligible. Raw reasoning
            // textDelta and item.content never enter the UI or the ledger.
            if v["method"] == "item/reasoning/summaryTextDelta"
                && p["threadId"] == thread && p["turnId"] == turn
            {
                let id = field(p, "itemId")?;
                if let Some(buf) = summaries.get_mut(id) {
                    let delta = field(p, "delta")?;
                    if buf.len() + delta.len() <= 64 * 1024 {
                        buf.push_str(delta);
                    }
                }
                continue;
            }
            if p["threadId"] == thread
                && p["turnId"] == turn
                && matches!(
                    v["method"].as_str(),
                    Some("item/started" | "item/completed")
                )
            {
                let item = &p["item"];
                let kind = field(item, "type")?;
                if !matches!(kind, "agentMessage" | "userMessage" | "reasoning" | "plan") {
                    crate::harness::public_activity(
                        &mut self.events,
                        v["method"].as_str().unwrap_or_default(),
                        item,
                    );
                    return Err("已停止非文本操作".into());
                }
                let id = field(item, "id")?;
                if kind == "userMessage"
                    && !item["clientId"].is_null()
                    && item["clientId"] != request
                {
                    return Err("原生用户消息标识冲突".into());
                }
                if !seen.insert((v["method"].clone(), id.to_owned())) {
                    continue;
                }
                // This branch has checked thread, turn, item identity and
                // the echoed client ID if present. Never use a foreign frame.
                if (kind == "userMessage" && v["method"] == "item/completed") || kind == "agentMessage" {
                    interrupt_ready = true;
                }
                if matches!(kind, "agentMessage" | "userMessage" | "reasoning") {
                    let mut data = json!({"method":v["method"],"itemType":kind,"itemId":id});
                    if kind == "reasoning" {
                        if v["method"] == "item/started" {
                            summaries.insert(id.to_owned(), String::new());
                        } else {
                            let delta = summaries.remove(id).unwrap_or_default();
                            let summary = item["summary"].as_array().map(|parts| {
                                parts.iter().filter_map(Value::as_str).collect::<Vec<_>>().join("\n")
                            }).filter(|s| !s.trim().is_empty()).unwrap_or(delta);
                            if !summary.trim().is_empty() && summary.len() <= 64 * 1024 {
                                data["publicSummary"] = json!(summary);
                            }
                        }
                    }
                    self.events.data("provider.activity", data);
                }
            }
            match event(&v, thread, turn)? {
                Event::Delta(s) => {
                    let id = field(p, "itemId")?;
                    interrupt_ready = true;
                    if !seen.contains(&(json!("item/completed"), id.to_owned())) {
                        self.events
                            .data("text.delta", json!({"itemId":id,"text":s}));
                    }
                }
                Event::Message(s) => {
                    if !reply.is_empty() {
                        reply.push('\n')
                    }
                    reply.push_str(s)
                }
                Event::Done if self.job.is_some() => {
                    self.job.as_ref().unwrap().complete()?;
                    return Ok((turn.into(), reply))
                }
                Event::Done if !reply.trim().is_empty() => {
                    #[cfg(target_os = "macos")]
                    if self.chat.is_some() {
                        self.loaded.get_mut(thread).ok_or("临时线程未准入")?
                            .last_completed = Some(turn.to_owned());
                    }
                    return Ok((turn.into(), reply));
                }
                Event::Done => return Err(self.unsuccessful("empty")),
                Event::Skip => {}
            }
        }
    }
}

fn parse_model(m: &Value) -> Result<ModelSpec> {
    let model = field(m, "model")?.trim();
    if model.is_empty() {
        return Err("模型标识为空".into());
    }
    let id = m["id"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(model)
        .to_owned();
    let display_name = m["displayName"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(model)
        .to_owned();

    let (reasoning_capability, supported_reasoning_efforts, default_reasoning_effort) =
        match m.get("supportedReasoningEfforts") {
            None | Some(Value::Null) => (ReasoningCapability::Unknown, Vec::new(), None),
            Some(Value::Array(items)) if items.is_empty() => {
                (ReasoningCapability::Unsupported, Vec::new(), None)
            }
            Some(Value::Array(items)) => {
                let mut options: Vec<EffortOption> = Vec::new();
                for item in items {
                    let value = field(item, "reasoningEffort")?.trim();
                    if value.is_empty() {
                        return Err("模型思考强度选项为空".into());
                    }
                    let description = item["description"]
                        .as_str()
                        .map(str::trim)
                        .unwrap_or("")
                        .to_owned();
                    if !options.iter().any(|existing| existing.value == value) {
                        options.push(EffortOption {
                            value: value.to_owned(),
                            description,
                        });
                    }
                }
                let default = match m.get("defaultReasoningEffort") {
                    None | Some(Value::Null) => None,
                    Some(Value::String(s)) => {
                        let trimmed = s.trim();
                        if trimmed.is_empty() {
                            None
                        } else if options.iter().any(|o| o.value == trimmed) {
                            Some(trimmed.to_owned())
                        } else {
                            return Err("模型默认思考强度不在支持列表中".into());
                        }
                    }
                    Some(_) => return Err("模型默认思考强度格式无效".into()),
                };
                (ReasoningCapability::Supported, options, default)
            }
            Some(_) => return Err("模型思考强度能力格式无效".into()),
        };

    Ok(ModelSpec {
        id,
        model: model.to_owned(),
        display_name,
        reasoning_capability,
        supported_reasoning_efforts,
        default_reasoning_effort,
    })
}

pub fn validate_effort_for_model(
    models: &[ModelSpec],
    model: &str,
    effort: Option<&str>,
) -> Result<Option<String>> {
    let spec = models
        .iter()
        .find(|m| m.model == model)
        .ok_or("请选择本次发现的模型")?;
    let normalized = match effort {
        None => None,
        Some(raw) => {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                None
            } else if trimmed.len() > 64 || trimmed.chars().any(char::is_control) {
                return Err("思考强度参数无效，未发送".into());
            } else {
                Some(trimmed)
            }
        }
    };
    match spec.reasoning_capability {
        ReasoningCapability::Supported => {
            let Some(req) = normalized else {
                return Err("当前模型需选择受支持的思考强度，未发送".into());
            };
            if !spec
                .supported_reasoning_efforts
                .iter()
                .any(|o| o.value == req)
            {
                return Err(format!("当前模型不支持思考强度「{req}」，未发送").into());
            }
            Ok(Some(req.to_owned()))
        }
        ReasoningCapability::Unsupported => {
            if normalized.is_some() {
                return Err("当前模型不支持调整思考强度，未发送".into());
            }
            Ok(None)
        }
        ReasoningCapability::Unknown => {
            if normalized.is_some() {
                return Err("当前模型思考强度能力未知，拒绝猜测或传参，未发送".into());
            }
            Ok(None)
        }
    }
}

fn field<'a>(v: &'a Value, key: &str) -> Result<&'a str> {
    v[key]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Codex 响应缺少必需字段".into())
}
#[derive(Debug, PartialEq)]
enum Event<'a> {
    Delta(&'a str),
    Message(&'a str),
    Done,
    Skip,
}

fn event<'a>(v: &'a Value, thread: &str, turn: &str) -> Result<Event<'a>> {
    let p = &v["params"];
    if p["threadId"] != thread {
        return Ok(Event::Skip);
    }
    if v["method"] == "turn/completed" && p["turn"]["id"] == turn {
        if p["turn"]["status"] != "completed" {
            return Err("Codex 未成功完成本轮".into());
        }
        return Ok(Event::Done);
    }
    if p["turnId"] != turn {
        return Ok(Event::Skip);
    }
    match v["method"].as_str() {
        Some("item/agentMessage/delta") => Ok(Event::Delta(field(p, "delta")?)),
        Some("item/completed") if p["item"]["type"] == "agentMessage" => {
            Ok(Event::Message(field(&p["item"], "text")?))
        }
        Some("item/started")
            if !matches!(
                p["item"]["type"].as_str(),
                Some("userMessage" | "agentMessage" | "reasoning" | "plan")
            ) =>
        {
            Err("已停止非文本操作".into())
        }
        _ => Ok(Event::Skip),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(not(windows))]
    #[test]
    fn uncontained_launch_is_denied_even_in_test_binary() {
        let mut cmd = Command::new("must-never-run");
        cmd.arg("--version");
        assert!(Server::spawn_checked(cmd, false).err().unwrap().to_string().contains("isolation unavailable"));
    }

    #[test]
    fn integrity_guard_blocks_low_and_warns_unknown() {
        let low_ok = assess_access(IntegrityLevel::Low, Ok(()));
        assert!(low_ok.blocked);
        let low_msg = low_ok.warning.expect("low integrity should warn");
        assert!(low_msg.contains("低完整性级别"));
        assert!(low_msg.contains("无需修改 .codex 权限"));

        let unknown_ok = assess_access(IntegrityLevel::Unknown, Ok(()));
        assert!(!unknown_ok.blocked);
        let unknown_msg = unknown_ok
            .warning
            .expect("unknown integrity must never be treated as normal");
        assert!(unknown_msg.contains("无法确认当前 Windows 进程完整性级别"));

        let unknown_os5 = assess_access(
            IntegrityLevel::Unknown,
            Err(std::io::Error::from_raw_os_error(5)),
        );
        assert!(unknown_os5.blocked);
        assert!(unknown_os5
            .warning
            .unwrap()
            .contains("拒绝访问（Windows 5）"));

        let normal_ok = assess_access(IntegrityLevel::Medium, Ok(()));
        assert_eq!(
            normal_ok,
            AccessStatus {
                warning: None,
                blocked: false
            }
        );

        let normal_os5 = assess_access(
            IntegrityLevel::Medium,
            Err(std::io::Error::from_raw_os_error(5)),
        );
        assert!(normal_os5.blocked);
        let normal_msg = normal_os5
            .warning
            .expect("normal integrity os error 5 should warn");
        assert!(normal_msg.contains("拒绝访问（Windows 5）"));
        assert!(normal_msg.contains("请勿放宽 .codex 目录权限"));
    }

    #[cfg(windows)]
    #[test]
    fn windows_integrity_probe_reads_current_token() {
        assert_ne!(process_integrity(), IntegrityLevel::Unknown);
    }

    #[test]
    fn model_catalog_parses_three_capability_states() -> Result<()> {
        let supported = parse_model(&json!({
            "id": "m-1",
            "model": "m-1",
            "displayName": "Model One",
            "supportedReasoningEfforts": [
                {"reasoningEffort": "low", "description": "Fast"},
                {"reasoningEffort": "high", "description": "Deep"},
                {"reasoningEffort": "high", "description": "Duplicate ignored"}
            ],
            "defaultReasoningEffort": "high"
        }))?;
        assert_eq!(
            supported.reasoning_capability,
            ReasoningCapability::Supported
        );
        assert_eq!(supported.supported_reasoning_efforts.len(), 2);
        assert_eq!(supported.default_reasoning_effort.as_deref(), Some("high"));

        let unsupported = parse_model(&json!({
            "model": "plain",
            "supportedReasoningEfforts": [],
            "defaultReasoningEffort": ""
        }))?;
        assert_eq!(
            unsupported.reasoning_capability,
            ReasoningCapability::Unsupported
        );
        assert!(unsupported.supported_reasoning_efforts.is_empty());
        assert_eq!(unsupported.default_reasoning_effort, None);

        let unknown = parse_model(&json!({ "model": "legacy" }))?;
        assert_eq!(unknown.reasoning_capability, ReasoningCapability::Unknown);
        assert!(unknown.supported_reasoning_efforts.is_empty());
        assert_eq!(unknown.default_reasoning_effort, None);

        assert!(parse_model(&json!({
            "model": "bad-default",
            "supportedReasoningEfforts": [{"reasoningEffort": "low", "description": ""}],
            "defaultReasoningEffort": "xhigh"
        }))
        .is_err());

        assert!(parse_model(&json!({
            "model": "bad-type",
            "supportedReasoningEfforts": "high"
        }))
        .is_err());
        Ok(())
    }

    #[test]
    fn id_probe_neither_creates_nor_rewrites() -> Result<()> {
        let root = std::env::temp_dir().join(format!(
            "lv-probe-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)?
                .as_nanos()
        ));
        std::fs::create_dir(&root)?;
        let path = root.join("installation_id");
        check_id(&path)?;
        assert!(!path.exists());
        assert!(check_id(&root).is_err());
        std::fs::write(&path, b"fixture")?;
        check_id(&path)?;
        let other = std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(&path)?;
        other.try_lock()?;
        assert!(check_id(&path).is_err());
        drop(other);
        assert_eq!(std::fs::read(&path)?, b"fixture");
        std::fs::remove_file(path)?;
        std::fs::remove_dir(root)?;
        Ok(())
    }

    #[test]
    fn classify_without_disclosing_paths() {
        assert_eq!(
            category(b"Error: permission denied (os error 5)"),
            Some("拒绝访问")
        );
        assert_eq!(
            category(b"failed to initialize SQLite state runtime under /private: os error 5)"),
            Some("状态数据库不可用")
        );
        assert_eq!(category(b"opaque data /private"), None);
    }

    #[test]
    fn scoped_events_only() -> Result<()> {
        let v = json!({"method":"item/agentMessage/delta","params":{"threadId":"a","turnId":"b","delta":"hello"}});
        assert_eq!(event(&v, "a", "b")?, Event::Delta("hello"));
        assert_eq!(event(&v, "c", "b")?, Event::Skip);
        assert_eq!(event(&v, "a", "d")?, Event::Skip);
        let v = json!({"method":"item/completed","params":{"threadId":"a","turnId":"b","item":{"type":"agentMessage","text":"hello"}}});
        assert_eq!(event(&v, "a", "b")?, Event::Message("hello"));
        let mut end = json!({"method":"turn/completed","params":{"threadId":"a","turn":{"id":"b","status":"failed"}}});
        assert!(event(&end, "a", "b").is_err());
        end["params"]["turn"]["status"] = json!("completed");
        assert_eq!(event(&end, "a", "b")?, Event::Done);
        Ok(())
    }
    #[test]
    fn broken_or_unterminated_frames_stop() {
        for s in ["{", "{}\n\nbad", "bad\n"] {
            let mut reader = s.as_bytes();
            if s.starts_with("{}") {
                assert_eq!(frame(&mut reader), Ok(json!({})))
            }
            assert!(frame(&mut reader).is_err());
        }
    }
    fn fixture(mode: &str) -> Result<Server> {
        let mut cmd = Command::new("node");
        cmd.args(["tests/stdio-fixture.mjs", mode]);
        let mut server = Server::spawn(cmd)?;
        server.initialize()?;
        Ok(server)
    }
    #[test]
    fn subprocess_pagination_and_turn() -> Result<()> {
        let mut server = fixture("allow")?;
        let names: Vec<&str> = server.models.iter().map(|m| m.model.as_str()).collect();
        assert_eq!(names, ["a", "b", "plain", "legacy"]);
        assert_eq!(
            server.models[0].default_reasoning_effort.as_deref(),
            Some("low")
        );
        assert_eq!(
            server.models[1].default_reasoning_effort.as_deref(),
            Some("medium")
        );
        assert_eq!(
            server.models[2].reasoning_capability,
            ReasoningCapability::Unsupported
        );
        assert_eq!(
            server.models[3].reasoning_capability,
            ReasoningCapability::Unknown
        );

        assert!(server.prepare(None, "hidden", Some("low")).is_err());
        let prepared_a = server.prepare(None, "a", Some("high"))?;
        assert_eq!(prepared_a.requested_effort.as_deref(), Some("high"));
        assert_eq!(prepared_a.effective_effort.as_deref(), Some("high"));

        let (tx, rx) = std::sync::mpsc::channel();
        server.events = Events::new("fixture".into(), move |v| {
            if v["kind"] == "text.delta" {
                tx.send(v["data"]["text"].clone()).unwrap()
            }
        });
        let (_, reply) = server.submit(
            &prepared_a.thread_id,
            "a",
            Some("high"),
            "fixture",
            "hi",
            |_| Ok(()),
        )?;
        assert_eq!(rx.try_recv()?, "hel");
        assert_eq!(reply, "hello");

        let prepared_b = server.prepare(Some(&prepared_a.thread_id), "a", Some("high"))?;
        assert_eq!(prepared_b.thread_id, prepared_a.thread_id);
        assert_eq!(prepared_b.effective_effort.as_deref(), Some("high"));

        assert!(server
            .prepare(Some(&prepared_a.thread_id), "b", Some("xhigh"))
            .unwrap_err()
            .to_string()
            .contains("模型与本次请求不一致"));

        let prepared_plain = server.prepare(None, "plain", None)?;
        assert_eq!(prepared_plain.requested_effort, None);
        assert_eq!(prepared_plain.effective_effort, None);

        let prepared_legacy = server.prepare(None, "legacy", None)?;
        assert_eq!(prepared_legacy.requested_effort, None);
        assert_eq!(prepared_legacy.effective_effort, None);

        assert!(server
            .prepare(Some("different"), "b", Some("medium"))
            .is_err());
        Ok(())
    }

    #[test]
    fn loaded_thread_is_not_resumed_again() -> Result<()> {
        let mut server = fixture("loaded")?;
        let first = server.prepare(None, "a", Some("high"))?;
        let second = server.prepare(Some(&first.thread_id), "a", Some("high"))?;
        assert_eq!(second.thread_id, first.thread_id);
        assert_eq!(second.effective_effort.as_deref(), Some("high"));
        assert!(server.loaded.contains_key(&first.thread_id));
        Ok(())
    }

    #[test]
    fn switching_back_to_an_admitted_thread_does_not_resume() -> Result<()> {
        let mut server = fixture("loaded")?;
        let first = server.prepare(None, "a", Some("high"))?;
        let second = server.prepare(None, "b", Some("xhigh"))?;
        assert_ne!(first.thread_id, second.thread_id);
        let back = server.prepare(Some(&first.thread_id), "a", Some("high"))?;
        assert_eq!(back.thread_id, first.thread_id);
        assert_eq!(back.effective_effort.as_deref(), Some("high"));
        let again = server.prepare(Some(&second.thread_id), "b", Some("xhigh"))?;
        assert_eq!(again.thread_id, second.thread_id);
        assert_eq!(server.loaded.len(), 2);
        Ok(())
    }

    #[test]
    fn active_loaded_thread_is_rejected_without_resume() -> Result<()> {
        let mut server = fixture("racing")?;
        let first = server.prepare(None, "a", Some("high"))?;
        let err = server
            .prepare(Some(&first.thread_id), "a", Some("high"))
            .unwrap_err()
            .to_string();
        assert!(err.contains("忙或历史不一致"), "{err}");
        assert!(!err.contains("-32600"), "{err}");
        Ok(())
    }

    #[test]
    fn missing_loaded_effort_stays_unknown_across_reread() -> Result<()> {
        let mut server = fixture("no_echo")?;
        let first = server.prepare(None, "a", Some("high"))?;
        assert_eq!(first.effective_effort.as_deref(), Some("unknown"));
        let second = server.prepare(Some(&first.thread_id), "a", Some("high"))?;
        assert_eq!(second.thread_id, first.thread_id);
        assert_eq!(second.effective_effort.as_deref(), Some("unknown"));
        assert_ne!(second.effective_effort.as_deref(), Some("high"));
        Ok(())
    }

    #[test]
    fn loaded_thread_rejects_a_config_change() -> Result<()> {
        let mut server = fixture("loaded")?;
        let first = server.prepare(None, "a", Some("high"))?;
        let model = server
            .prepare(Some(&first.thread_id), "b", Some("xhigh"))
            .unwrap_err()
            .to_string();
        assert!(model.contains("模型与本次请求不一致"), "{model}");
        let effort = server
            .prepare(Some(&first.thread_id), "a", Some("low"))
            .unwrap_err()
            .to_string();
        assert!(effort.contains("不一致"), "{effort}");
        assert!(!effort.contains("-32600"), "{effort}");
        Ok(())
    }

    #[test]
    fn account_and_turn_errors_do_not_echo_provider_diagnostics() {
        for method in ["account/read", "account/rateLimits/read", "thread/resume", "turn/start"] {
            for message in ["PRIVATE workspace", "Bearer PRIVATE", "thread already loaded PRIVATE"] {
                let text = public_rpc(method, &json!({"code":-32600,"message":message}));
                assert_eq!(text, format!("Codex 未完成 {method}，错误码 -32600"));
                assert_eq!(crate::agent_account::classify(&text), ("rpc", Some(-32600)));
            }
        }
    }

    #[test]
    fn resume_error_keeps_a_short_safe_detail() -> Result<()> {
        let mut server = fixture("invalid")?;
        let err = server
            .prepare(Some("thread-unloaded"), "a", Some("low"))
            .unwrap_err()
            .to_string();
        assert!(err.contains("错误码 -32600：thread already loaded"), "{err}");
        assert!(!err.contains('\\'));
        Ok(())
    }

    #[test]
    fn unsupported_and_unknown_effort_rejected_before_rpc() -> Result<()> {
        let mut server = fixture("allow")?;
        let initial_seq = server.seq;
        assert!(server.prepare(None, "a", Some("xhigh")).is_err());
        assert!(server.prepare(None, "a", None).is_err());
        assert!(server.prepare(None, "a", Some(" ")).is_err());
        assert!(server.prepare(None, "plain", Some("low")).is_err());
        assert!(server.prepare(None, "legacy", Some("low")).is_err());
        assert!(server.prepare(None, "missing-model", Some("low")).is_err());
        assert_eq!(server.seq, initial_seq);
        Ok(())
    }

    #[test]
    fn silent_effort_downgrade_is_rejected() -> Result<()> {
        let mut server = fixture("downgrade")?;
        let err = server.prepare(None, "a", Some("high")).unwrap_err();
        assert!(err.to_string().contains("不一致"));
        Ok(())
    }

    #[test]
    fn missing_effective_effort_echo_is_recorded_honestly() -> Result<()> {
        let mut server = fixture("no_echo")?;
        let prepared = server.prepare(None, "a", Some("high"))?;
        assert_eq!(prepared.requested_effort.as_deref(), Some("high"));
        assert_eq!(prepared.effective_effort.as_deref(), Some("unknown"));
        Ok(())
    }

    #[test]
    fn stale_catalog_epoch_rejected_without_dropping_connection() -> Result<()> {
        let server = fixture("allow")?;
        let mut reg = Registry {
            codex: None,
            connection: Some(server),
            catalog_epoch: 2,
            #[cfg(target_os = "macos")]
            mac_pin: None,
            #[cfg(target_os = "macos")]
            mac_generation: 0,
        };
        let err = match reg.connection(1) {
            Ok(_) => panic!("stale epoch must be rejected"),
            Err(e) => e,
        };
        assert!(err.to_string().contains("模型目录已更新"));
        assert!(reg.connection.is_some());
        assert!(reg.connection(2).is_ok());
        Ok(())
    }

    // This is the App Server path used on Windows. Exercise it on macOS
    // too, without using the separately gated macOS chat runtime.
    #[test]
    fn subscription_gate_refuses_conflicting_receipts_before_a_turn() -> Result<()> {
        for mode in [
            "billing-top", "billing-main", "billing-hidden", "billing-bad-cap",
            "billing-bad-bucket", "billing-bad-map", "billing-foreign", "billing-bad-id",
            "billing-no-workspace", "billing-unbound", "billing-not-true", "billing-updated", "billing-capped-after-read",
            "billing-allow",
        ] {
            let mut server = fixture(mode)?;
            let result = server.prepare(None, "a", Some("low")).and_then(|p| {
                server.submit(&p.thread_id, "a", Some("low"), "fixture", "hi", |_| Ok(()))
            });
            let counts = server.call("fixture/billingCounts", json!({}))?;
            let allowed = mode == "billing-allow";
            assert_eq!(counts, json!({
                "accounts": 1, "resources": u8::from(mode != "billing-unbound"),
                "created": u8::from(allowed), "turnsSent": u8::from(allowed),
            }), "{mode}");
            if allowed {
                assert_eq!(result?.1, "hello");
            } else {
                assert!(result.is_err(), "{mode}");
            }
        }
        Ok(())
    }

    #[test]
    fn no_included_usage_no_thread() -> Result<()> {
        let mut server = fixture("deny")?;
        assert!(server.prepare(None, "a", Some("low")).is_err());
        assert_eq!(server.seq, 5);
        Ok(())
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn mac_b1_gate_keeps_default_offline_b2_closed_and_honors_no_provider() {
        let prev_b1 = std::env::var_os("LIBRAVION_PERSONAL_MVP_MAC_CHAT_B1");
        let prev_np = std::env::var_os("LIBRAVION_GUI_NO_PROVIDER");
        let restore = |k: &str, v: &Option<std::ffi::OsString>| match v {
            Some(val) => unsafe { std::env::set_var(k, val) },
            None => unsafe { std::env::remove_var(k) },
        };

        unsafe {
            std::env::remove_var("LIBRAVION_PERSONAL_MVP_MAC_CHAT_B1");
            std::env::remove_var("LIBRAVION_GUI_NO_PROVIDER");
        }
        assert!(!personal_mac_b1_chat_enabled());
        assert!(access_status().blocked);
        assert!(crate::harness::admit_live(crate::harness::Profile::EngineeringReadOnly).is_err());
        assert!(crate::engineering::admit().is_err());
        assert_eq!(crate::harness::capabilities()["strictMediumVerified"], json!(false));
        assert_eq!(crate::harness::capabilities()["engineeringDispatch"], json!(false));

        // Enabling B1 chat MUST keep B2 engineering and strictMediumVerified unconditionally closed.
        unsafe { std::env::set_var("LIBRAVION_PERSONAL_MVP_MAC_CHAT_B1", "1") };
        assert!(personal_mac_b1_chat_enabled());
        assert!(!access_status().blocked);
        assert!(crate::harness::admit_live(crate::harness::Profile::EngineeringReadOnly).is_err());
        assert!(crate::engineering::admit().is_err());
        let caps = crate::harness::capabilities();
        assert_eq!(caps["strictMediumVerified"], json!(false));
        assert_eq!(caps["engineeringDispatch"], json!(false));
        assert!(caps.get("personalMacTier1a").is_none());

        // NO_PROVIDER=1 veto ALWAYS overrides B1 opt-in.
        unsafe { std::env::set_var("LIBRAVION_GUI_NO_PROVIDER", "1") };
        assert!(!personal_mac_b1_chat_enabled());
        assert!(access_status().blocked);

        restore("LIBRAVION_PERSONAL_MVP_MAC_CHAT_B1", &prev_b1);
        restore("LIBRAVION_GUI_NO_PROVIDER", &prev_np);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn mac_b1_discover_rejects_env_and_non_pinned_paths() {
        let root = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("lv-b1-discover-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let fake = root.join("codex");
        std::fs::write(&fake, b"#!/bin/sh\n").unwrap();

        let prev_b1 = std::env::var_os("LIBRAVION_PERSONAL_MVP_MAC_CHAT_B1");
        let prev_np = std::env::var_os("LIBRAVION_GUI_NO_PROVIDER");
        let prev_exe = std::env::var_os("LIBRAVION_CODEX_EXE");
        let prev_cli = std::env::var_os("CODEX_APP_RUNTIME_CLI_PATH");
        let restore = |k: &str, v: &Option<std::ffi::OsString>| match v {
            Some(val) => unsafe { std::env::set_var(k, val) },
            None => unsafe { std::env::remove_var(k) },
        };

        unsafe {
            std::env::set_var("LIBRAVION_PERSONAL_MVP_MAC_CHAT_B1", "1");
            std::env::remove_var("LIBRAVION_GUI_NO_PROVIDER");
            std::env::set_var("LIBRAVION_CODEX_EXE", &fake);
            std::env::set_var("CODEX_APP_RUNTIME_CLI_PATH", &fake);
        }
        let reg = Registry::discover();
        assert_ne!(reg.codex.as_deref(), Some(fake.as_path()));
        if let Some(exe) = reg.codex.as_deref() {
            assert_eq!(exe, Path::new(chat::INSTALL).join(chat::EXPECTED_MAIN_REL_PATH));
            assert!(reg.mac_pin.is_some());
        }
        // Generic non-chat spawn_checked MUST stay fail-closed even when B1 is enabled.
        let err = Server::spawn_checked(Command::new("/usr/bin/false"), false)
            .err()
            .expect("non-chat spawn must remain closed")
            .to_string();
        assert!(err.contains("isolation unavailable"), "{err}");

        restore("LIBRAVION_PERSONAL_MVP_MAC_CHAT_B1", &prev_b1);
        restore("LIBRAVION_GUI_NO_PROVIDER", &prev_np);
        restore("LIBRAVION_CODEX_EXE", &prev_exe);
        restore("CODEX_APP_RUNTIME_CLI_PATH", &prev_cli);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn idle_account_change_invalidates_the_catalog_and_only_notifies_once() -> Result<()> {
        let mut cmd = Command::new("node");
        cmd.args(["tests/account-fixture.mjs", "idleChange"]);
        let mut server = Server::spawn(cmd)?;
        let (tx, rx) = std::sync::mpsc::channel();
        server.events = Events::new("idle".into(), move |msg| {
            let _ = tx.send(msg);
        });
        server.call("account/read", json!({"refreshToken": false}))?;
        let mut registry = Registry {
            codex: None,
            connection: Some(server),
            catalog_epoch: 4,
            #[cfg(target_os = "macos")]
            mac_pin: None,
            #[cfg(target_os = "macos")]
            mac_generation: 1,
        };
        let end = Instant::now() + Duration::from_secs(5);
        while !registry.connection.as_ref().unwrap().account_revoked && Instant::now() < end {
            registry.maintain(Instant::now())?;
            std::thread::sleep(Duration::from_millis(5));
        }
        registry.maintain(Instant::now())?;
        let event = rx.try_recv()?;
        assert_eq!(event["kind"], "account.checked");
        assert_eq!(event["runtimeId"], "idle");
        assert_eq!(event["data"], json!({"reason":"accountChanged"}));
        assert!(!event.to_string().contains("private-fixture-marker"));
        assert!(rx.try_recv().is_err());
        assert!(registry.connection(4).is_err());
        let before = registry.connection.as_ref().unwrap().seq;
        let view = registry.read_account_at(1_700_000_010);
        assert_eq!(view["account"]["failure"]["kind"], "accountMismatch");
        assert!(view["accountRevision"].is_null());
        assert_eq!(registry.connection.as_ref().unwrap().seq, before, "no new RPC on an invalid catalog");
        Ok(())
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn mac_quota_catalog_rejects_an_account_notification_before_or_during_a_read() -> Result<()> {
        for mode in ["chatgpt", "notifyChange"] {
            let mut cmd = Command::new("node");
            cmd.args(["tests/account-fixture.mjs", mode]);
            let mut server = Server::spawn(cmd)?;
            server.chat = Some(chat::Evidence::default());
            let mut registry = Registry {
                codex: None, connection: Some(server), catalog_epoch: 3, mac_pin: None, mac_generation: 1,
            };
            let result = registry.read_account_at(1_700_000_000);
            assert_eq!(result["catalogEpoch"], 3);
            let server = registry.connection.as_mut().unwrap();
            if mode == "chatgpt" {
                assert_eq!(result["quota"]["ordinaryUsageAllowed"], true);
                assert_eq!(result["usage"]["failure"]["kind"], "readRestricted");
                assert!(!server.chat.as_ref().unwrap().account_dirty);
            } else {
                assert!(server.chat.as_ref().unwrap().account_dirty);
                assert_eq!(result["account"]["failure"]["kind"], "accountMismatch");
                assert!(result["quota"]["ordinaryUsageAllowed"].is_null());
                assert_eq!(result["quota"]["buckets"], json!([]));
                assert!(result["accountRevision"].is_null());
                let seq = server.seq;
                let retry = registry.read_account_at(1_700_000_010);
                assert_eq!(retry["account"]["failure"]["kind"], "accountMismatch");
                assert_eq!(registry.connection.as_ref().unwrap().seq, seq, "a dirty catalog must not issue another RPC");
            }
        }
        Ok(())
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn mac_b1_chat_shutdown_emits_honest_non_tree_exit_and_stop_unknown() -> Result<()> {
        let seen = std::sync::Arc::new(std::sync::Mutex::new(Vec::<Value>::new()));
        let sink = seen.clone();
        let mut server = fixture("allow")?;
        server.chat = Some(chat::Evidence::default());
        server.events = crate::events::Events::new("rt-b1-test".into(), move |v| {
            sink.lock().unwrap().push(v);
        });
        server.stop.requested = true;
        server.stop.terminated = true;
        server.shutdown("cancel")?;
        let log = seen.lock().unwrap();
        let exit_evt = log
            .iter()
            .find(|v| v["kind"] == "process.exit")
            .expect("process.exit event");
        assert_eq!(exit_evt["data"]["treeConfirmed"], json!(false));
        assert_eq!(exit_evt["data"]["residuals"], json!("unknown"));
        assert_eq!(exit_evt["data"]["pgrpState"], json!("EMPTY_OBSERVED"));
        assert!(log.iter().any(|v| v["kind"] == "stop.unknown"));
        assert!(!log.iter().any(|v| v["kind"] == "stop.confirmed"));
        Ok(())
    }

    #[cfg(target_os = "macos")]
    #[test]
    #[ignore = "uses real local pinned codex-cli 0.179.0 package"]
    fn mac_live_b1_official_0179_strict_chat_probe() -> Result<()> {
        use std::os::unix::fs::DirBuilderExt;
        let prev_b1 = std::env::var_os("LIBRAVION_PERSONAL_MVP_MAC_CHAT_B1");
        let prev_np = std::env::var_os("LIBRAVION_GUI_NO_PROVIDER");
        let prev_exe = std::env::var_os("LIBRAVION_CODEX_EXE");
        let restore = |k: &str, v: &Option<std::ffi::OsString>| match v {
            Some(val) => unsafe { std::env::set_var(k, val) },
            None => unsafe { std::env::remove_var(k) },
        };
        unsafe {
            std::env::set_var("LIBRAVION_PERSONAL_MVP_MAC_CHAT_B1", "1");
            std::env::remove_var("LIBRAVION_GUI_NO_PROVIDER");
            std::env::remove_var("LIBRAVION_CODEX_EXE");
        }
        let result = (|| -> Result<()> {
            let mut reg = Registry::discover();
            let exe = reg.codex.clone().ok_or("pinned official 0.179.0 failed verification")?;
            assert_eq!(exe, Path::new(chat::INSTALL).join(chat::EXPECTED_MAIN_REL_PATH));
            assert!(reg.mac_pin.is_some());
            let data_root = crate::app_data::fixture_dir("b1-strict-probe");
            let ws = data_root.join("workspace-v1");
            let runtime = ws.join("runtime");
            std::fs::DirBuilder::new().mode(0o700).create(&ws)?;
            let seen = std::sync::Arc::new(std::sync::Mutex::new(Vec::<Value>::new()));
            let sink = seen.clone();
            let events = crate::events::Events::new("probe-b1".into(), move |v| {
                sink.lock().unwrap().push(v);
            });
            let catalog = reg.connect(&runtime, events)?;
            assert!(!catalog.models.is_empty());
            assert!(reg.connection.as_ref().unwrap().chat.is_some());
            let codex_home = reg
                .connection
                .as_ref()
                .unwrap()
                .chat
                .as_ref()
                .unwrap()
                .codex_home
                .clone()
                .unwrap();
            assert!(codex_home.starts_with(&data_root));
            // No login, thread creation, or turn. Reproduce the former guard
            // against the same layout that a first launch actually creates.
            assert_eq!(runtime.read_dir().unwrap_err().kind(), std::io::ErrorKind::NotFound);
            reg.check_b1_cwd()?;
            let account = reg.connection.as_mut().unwrap()
                .call("account/read", json!({"refreshToken":false}))?;
            assert_eq!(account.get("account"), Some(&Value::Null));
            println!("legacy_runtime=NotFound isolated_cwd=verified fresh_account=signed_out");
            println!("pinned_exe={}", exe.display());
            println!("exclusive_codex_home_isolated=true");
            println!("models_count={}", catalog.models.len());
            println!("audit_chat_config=passed");
            reg.close("verify")?;
            let log = seen.lock().unwrap();
            let exit_evt = log
                .iter()
                .find(|v| v["kind"] == "process.exit")
                .expect("process.exit");
            assert_eq!(exit_evt["data"]["treeConfirmed"], json!(false));
            assert_eq!(exit_evt["data"]["residuals"], json!("unknown"));
            println!(
                "close_exit=treeConfirmed:false,pgrpState:{},residuals:unknown",
                exit_evt["data"]["pgrpState"].as_str().unwrap_or("missing")
            );
            assert_eq!(data_root.canonicalize()?, data_root);
            assert_eq!(data_root.parent(), Some(Path::new("/private/tmp")));
            std::fs::remove_dir_all(&data_root)?;
            Ok(())
        })();
        restore("LIBRAVION_PERSONAL_MVP_MAC_CHAT_B1", &prev_b1);
        restore("LIBRAVION_GUI_NO_PROVIDER", &prev_np);
        restore("LIBRAVION_CODEX_EXE", &prev_exe);
        result
    }
}

#[cfg(test)]
#[path = "runtime_tests.rs"]
mod runtime_tests;

#[cfg(all(target_os = "macos", any(test, b4_tier1a_probe)))]
pub(crate) mod tier1a_host;
