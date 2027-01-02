//! A chat-only lease. No tree-exit token is produced or consumed here.
use super::*;
#[cfg(any(test, b1_ui_fixture, h1_handshake_probe, b4_tier1a_probe))]
use ledger::Ledger;
#[cfg(any(test, b1_ui_fixture, h1_handshake_probe, b4_tier1a_probe))]
use rusqlite::params;
use std::{ffi::c_void, os::unix::process::CommandExt, sync::atomic::Ordering};
#[cfg(all(b1_ui_fixture, not(debug_assertions)))]
compile_error!("The synthetic desktop harness is forbidden in release builds");
#[cfg(all(h1_handshake_probe, not(debug_assertions)))]
compile_error!("The H1 handshake diagnostic probe is forbidden in release builds");
#[cfg(all(b4_tier1a_probe, not(debug_assertions)))]
compile_error!("The B4 Tier 1A diagnostic probe is forbidden in release builds");
#[cfg(all(h1_handshake_probe, b4_tier1a_probe))]
compile_error!("h1_handshake_probe and b4_tier1a_probe are mutually exclusive");
#[cfg(any(test, h1_handshake_probe))]
pub(crate) mod h1_probe;
#[cfg(any(test, h1_handshake_probe))]
pub(crate) mod h2_auth_probe;
#[cfg(any(test, h1_handshake_probe))]
pub(crate) mod h3_probe;
#[cfg(any(test, h1_handshake_probe))]
pub(crate) mod recovery;
#[cfg(any(test, h1_handshake_probe))]
pub(crate) mod provider_storage;
pub(crate) use trust::{
    binding::Selection, private_dir, release::{approved_root, standalone_bin}, standalone_identity,
    standalone_publisher_identity,
};
#[cfg(test)]
pub(crate) use trust::standalone_publisher_identity_for_home_test;
#[cfg(any(test, b4_tier1a_probe))]
pub(crate) mod tier1a_codex;
#[cfg(any(test, b4_tier1a_probe))]
pub(crate) mod b4_probe;
#[cfg(test)]
mod b4_probe_matrix_tests;
#[cfg(any(test, b1_ui_fixture, h1_handshake_probe, b4_tier1a_probe))]
mod decision;
mod home;
#[cfg(any(test, b1_ui_fixture, h1_handshake_probe, b4_tier1a_probe))]
mod ledger;
pub(crate) mod policy;
#[cfg(any(test, b1_ui_fixture, h1_handshake_probe, b4_tier1a_probe))]
pub(crate) mod product;
#[cfg(test)] mod lifecycle;
#[cfg(test)] mod containment;
#[cfg(test)] mod arch_eval;
#[cfg(test)]
mod tests;
mod trust;

extern "C" {
    fn sysctlbyname(
        name: *const i8,
        old: *mut c_void,
        len: *mut usize,
        new: *mut c_void,
        size: usize,
    ) -> i32;
    fn getpgid(pid: i32) -> i32;
    fn kill(pid: i32, signal: i32) -> i32;
}

fn valid_boot(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(i, b)| {
            if [8, 13, 18, 23].contains(&i) {
                b == b'-'
            } else {
                b.is_ascii_hexdigit()
            }
        })
        && id.bytes().any(|b| b != b'-' && b != b'0')
}
fn boot() -> Result<String> {
    let mut buf = [0u8; 37];
    let mut len = buf.len();
    // SAFETY: fixed NUL-terminated name, bounded output, no write request.
    if unsafe {
        sysctlbyname(
            c"kern.bootsessionuuid".as_ptr(),
            buf.as_mut_ptr().cast(),
            &mut len,
            std::ptr::null_mut(),
            0,
        )
    } != 0
        || len != 37
        || buf[36] != 0
    {
        return Err("无法读取系统启动代次".into());
    }
    let value = std::str::from_utf8(&buf[..36])?;
    if !valid_boot(value) {
        return Err("启动代次无效".into());
    }
    Ok(value.to_ascii_lowercase())
}

pub(super) fn allow_rpc(method: &str) -> Result<()> {
    match method {
        "initialize"
        | "config/read"
        | "configRequirements/read"
        | "model/list"
        | "account/read"
        | "account/rateLimits/read"
        | "thread/start"
        | "thread/read"
        | "turn/start" => Ok(()),
        _ => Err("聊天 RPC 未授权".into()),
    }
}

pub(super) fn allow_h1_rpc(method: &str) -> Result<()> {
    match method {
        "initialize" | "config/read" | "configRequirements/read" => Ok(()),
        _ => Err("H1 诊断阶段仅允许 initialize、config/read 与 configRequirements/read".into()),
    }
}

pub(super) fn allow_h2_auth_rpc(method: &str) -> Result<()> {
    match method {
        "initialize"
        | "config/read"
        | "configRequirements/read"
        | "account/login/start"
        | "account/login/cancel" => Ok(()),
        _ => Err("H2 认证诊断阶段仅允许 initialize、config/read、configRequirements/read、account/login/start 与 account/login/cancel".into()),
    }
}

#[derive(Default)]
pub(super) struct Evidence {
    pub terminal: Option<String>,
    pub codex_home: Option<PathBuf>,
    pub cwd: Option<PathBuf>,
    pub identity: Option<policy::AccountIdentity>,
    pub billing_receipt: Option<policy::BillingReceipt>,
    pub account_dirty: bool,
    // One workspace routing notification is expected before the first
    // authenticated account read completes on 0.179.0.
    pub awaiting_initial_route: bool,
    pub generation: i64,
    pub h1_only_rpc: bool,
    pub h2_auth_only: bool,
    pub h3_account_only: bool,
    #[cfg(any(test, h1_handshake_probe))]
    pub observed_notifications: Vec<Value>,
    late_interrupt: Option<u64>,
    anomaly: bool,
    waited: Option<std::process::ExitStatus>,
    forced: bool,
    drained: bool,
    group: &'static str,
    #[cfg(test)]
    test_group_probe: Option<std::io::Result<()>>,
}

impl Evidence {
    // Reaping the root is final, but it does not clear the group observation.
    // Keep a failed release sticky across watcher ticks and explicit retries.
    pub(super) fn check_b1_release(&self) -> Result<()> {
        if self.waited.is_some() && self.group == "EMPTY_OBSERVED" {
            Ok(())
        } else {
            Err("子进程组残留未清空或未知，禁止重新连接".into())
        }
    }

    pub(super) fn close_summary(&self) -> (Option<i32>, bool, bool, &'static str) {
        (
            self.waited.and_then(|s| s.code()),
            self.forced,
            self.drained,
            self.group,
        )
    }

    #[cfg(any(test, h1_handshake_probe))]
    fn record_notification(&mut self, v: &Value) {
        if self.observed_notifications.len() < 64 {
            let summary = json!({
                "method": v.get("method").cloned().unwrap_or(Value::Null),
                "hasId": v.get("id").is_some(),
                "params": v.get("params").cloned().unwrap_or(Value::Null),
            });
            self.observed_notifications.push(summary);
        }
    }
    // An interrupt reply may follow its terminal. Retire only that exact
    // sequence from this connection, never a request or an unrelated id.
    pub(super) fn retire_interrupt(&mut self, v: &Value) -> bool {
        if self.late_interrupt.is_some()
            && v["id"].as_u64() == self.late_interrupt
            && v.get("method").is_none()
            && v["result"] == json!({})
            && v.get("error").is_none()
        {
            self.late_interrupt = None;
            return true;
        }
        false
    }
    pub(super) fn observe(&mut self, v: &Value) -> Result<()> {
        if v.get("method").is_some() && v.get("id").is_none() {
            #[cfg(any(test, h1_handshake_probe))]
            self.record_notification(v);
        }
        if v.get("id").is_none() && v["method"].as_str() == Some("account/updated") {
            if self.h1_only_rpc {
                self.anomaly = true;
                return Err("H1 诊断阶段收到非预期 account/updated 通知".into());
            }
            self.account_dirty = true;
            self.billing_receipt = None;
            return Ok(());
        }
        if self.h2_auth_only
            && v.get("id").is_none()
            && v["method"].as_str() == Some("account/login/completed")
        {
            // H2 records the completion locally and validates loginId in its
            // wait loop; it never treats this notification as account admission.
            return Ok(());
        }
        if v.get("id").is_none() && v["method"].as_str() == Some("remoteControl/status/changed") {
            if v["params"]["status"].as_str() == Some("disabled") {
                return Ok(());
            }
            self.anomaly = true;
            return Err("收到未批准的 remoteControl 状态通知".into());
        }
        let ok = match v.get("method") {
            None => v.get("id").is_some(),
            Some(method) if v.get("id").is_none() && !self.h1_only_rpc && !self.h2_auth_only && !self.h3_account_only => match method.as_str() {
                // Passive notifications from the pinned v2 server. Never grant
                // a request, tool, billing decision or thread admission here.
                Some("deprecationNotice") => v["params"]["summary"].is_string(),
                Some("warning") => v["params"]["message"].is_string(),
                Some("thread/settings/updated") => {
                    let settings = &v["params"]["threadSettings"];
                    settings["approvalPolicy"] == "never"
                        && settings["sandboxPolicy"]["type"] == "readOnly"
                        && settings["sandboxPolicy"]["networkAccess"] == false
                        && settings["modelProvider"] == "openai"
                        && self.cwd.as_deref().and_then(Path::to_str).is_some_and(|cwd| settings["cwd"] == cwd)
                }
                Some("thread/queue/changed" | "turn/moderationMetadata" | "model/verification"
                    | "model/safetyBuffering/updated") => v["params"]["threadId"].is_string(),
                Some("thread/started" | "thread/status/changed" | "thread/readState/changed"
                    | "thread/tokenUsage/updated" | "thread/name/updated"
                    | "account/rateLimits/updated" | "turn/started" | "turn/completed"
                    | "item/agentMessage/delta" | "item/reasoning/summaryPartAdded"
                    | "item/reasoning/summaryTextDelta" | "item/reasoning/textDelta") => true,
                Some("item/started" | "item/completed") => matches!(
                    v["params"]["item"]["type"].as_str(),
                    Some("agentMessage" | "userMessage" | "reasoning" | "plan")
                ),
                _ => false,
            },
            _ => false,
        };
        if !ok {
            #[cfg(any(test, h1_handshake_probe))]
            if v.get("method").is_some() && v.get("id").is_some() {
                self.record_notification(v);
            }
            self.anomaly = true;
            return Err("收到非聊天事件".into());
        }
        Ok(())
    }
}

fn group_state(result: std::io::Result<()>) -> &'static str {
    match result {
        Ok(()) => "KNOWN_RESIDUAL",
        Err(e) if e.raw_os_error() == Some(3) => "EMPTY_OBSERVED",
        Err(_) => "UNKNOWN",
    }
}

impl Server {
    pub(super) fn close_chat(&mut self) -> Result<()> {
        let evidence = self.chat.as_mut().unwrap();
        if self.exited {
            return Ok(());
        }
        self.input.take();
        let start = Instant::now();
        let pid = i32::try_from(self.child.id())?;
        let graceful_ms = if evidence.h1_only_rpc || evidence.h2_auth_only { 1500 } else { 600 };
        let total_ms = if evidence.h1_only_rpc || evidence.h2_auth_only { 2500 } else { 1600 };
        let mut eof = false;
        while start.elapsed() < Duration::from_millis(total_ms) {
            for _ in 0..64 {
                match self.frames.try_recv() {
                    Ok(Ok(frame)) => {
                        let _ = evidence.observe(&frame);
                    }
                    Ok(Err("标准输出已关闭")) => eof = true,
                    Ok(Err(_)) => evidence.anomaly = true,
                    Err(_) => break,
                }
            }
            if evidence.waited.is_none() {
                evidence.waited = self.child.try_wait()?;
                if evidence.waited.is_none()
                    && !evidence.forced
                    && start.elapsed() > Duration::from_millis(graceful_ms)
                {
                    evidence.forced = true;
                    // Only our unreaped direct child. No saved pid or group kill.
                    if pid > 1 && unsafe { getpgid(pid) } == pid {
                        self.child.kill()?
                    }
                }
            }
            evidence.drained = eof && self.stderr_eof.load(Ordering::Acquire);
            if evidence.waited.is_some() && evidence.drained {
                break;
            }
            std::thread::sleep(Duration::from_millis(10))
        }
        // Signal zero only probes existence. A recycled group can only block.
        evidence.group = group_state(if pid <= 1 {
            Err(std::io::ErrorKind::InvalidInput.into())
        } else if unsafe { kill(-pid, 0) } == 0 {
            Ok(())
        } else {
            Err(std::io::Error::last_os_error())
        });
        #[cfg(test)]
        if let Some(probe) = evidence.test_group_probe.take() {
            evidence.group = group_state(probe);
        }
        self.exited = evidence.waited.is_some();
        if !self.exited {
            return Err("根进程退出未确认".into());
        }
        Ok(())
    }
}

#[cfg(test)]
pub(super) use trust::EXPECTED_MAIN_REL_PATH;
pub(super) use trust::INSTALL;

pub(super) fn inspect_official_b1() -> Result<(PathBuf, String)> {
    crate::mac_desktop::selection().inspect()
}

pub(super) fn launch_official_b1(
    base: &Path,
    expected_pin: &str,
    generation: i64,
    runtime_id: &str,
) -> Result<Server> {
    let (exe, pin) = inspect_official_b1()?;
    if pin != expected_pin {
        return Err("程序文件已变化，请重新核验后连接".into());
    }
    let epoch = boot()?;
    if !valid_boot(&epoch) {
        return Err("缺少启动代次".into());
    }
    if base.as_os_str().is_empty()
        || !base.is_absolute()
        || base
            .components()
            .any(|c| matches!(c, std::path::Component::ParentDir))
    {
        return Err("Codex 工作目录无效，请核对本机数据目录。".into());
    }
    use std::os::unix::fs::DirBuilderExt;
    match std::fs::DirBuilder::new().mode(0o700).create(base) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
        Err(e) => return Err(e.into()),
    }
    trust::private_dir(base)?;
    let validated_base = home::validate_path(base, None)?;
    let home = home::ExclusiveHome::prepare(&validated_base, None)?;
    let cwd = home.prepare_empty_cwd(&validated_base, generation)?;
    let env = home.build_spawn_env(&cwd)?;
    let mut cmd = Command::new(&exe);
    cmd.env_clear()
        .current_dir(&cwd)
        .process_group(0)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .args(["app-server", "--stdio", "--strict-config"])
        .envs(env.iter().map(|(k, v)| (k.as_str(), v.as_str())));
    let mut server = Server::attach(cmd.spawn()?)?;
    server.chat = Some(Evidence {
        codex_home: Some(home.codex_home.clone()),
        cwd: Some(cwd),
        generation,
        ..Default::default()
    });
    server.events.runtime = runtime_id.to_owned();
    Ok(server)
}

impl Registry {
    pub(crate) fn check_b1_cwd(&self) -> Result<()> {
        let chat = self.connection.as_ref().and_then(|s| s.chat.as_ref())
            .ok_or("尚未连接 Codex，请先在「Agent 与账户」中连接。")?;
        let cwd = chat.cwd.as_deref().ok_or("缺少受控工作目录")?;
        let base = chat.codex_home.as_deref().and_then(Path::parent).ok_or("缺少专属目录")?;
        let runtime = base.join(format!("runtime-{}", chat.generation));
        if cwd != runtime.join("cwd") || home::validate_path(cwd, None)? != cwd
            || cwd.read_dir()?.next().is_some()
        {
            return Err("受控工作目录不匹配或非空".into());
        }
        trust::private_dir(&runtime)?;
        for name in [".git", ".codex", "AGENTS.md", "codex.toml"] {
            if !matches!(runtime.join(name).symlink_metadata(), Err(e) if e.kind() == std::io::ErrorKind::NotFound) {
                return Err("受控工作目录包含未授权项目标记".into());
            }
        }
        Ok(())
    }

    pub(super) fn initialize_b1(&mut self, server: Server) -> Result<()> {
        // Own the child before any post-spawn validation. Failed cleanup must
        // keep the same reconnect guard as an explicit disconnect.
        if let Err(err) = self.connection.insert(server).initialize_chat() {
            if let Err(close_err) = self.close("initialization") {
                return Err(format!("{err}；{close_err}").into());
            }
            return Err(err);
        }
        Ok(())
    }
}

impl Server {
    fn initialize_chat(&mut self) -> Result<()> {
        let pid = i32::try_from(self.child.id())?;
        if pid <= 1 || unsafe { getpgid(pid) } != pid {
            return Err("进程组归属未确认".into());
        }
        let evidence = self.chat.as_mut().ok_or("缺少聊天运行证据")?;
        if evidence.identity.is_some() || evidence.billing_receipt.is_some() || self.events.turn.is_some() {
            return Err("请使用新连接核对账号".into());
        }
        evidence.awaiting_initial_route = true;
        let cwd = evidence.cwd.clone().ok_or("缺少聊天工作目录")?;
        let home = evidence.codex_home.clone().ok_or("缺少专属 CODEX_HOME 绑定")?;
        let generation = evidence.generation;
        self.handshake()?;
        self.audit_chat_config(&cwd, &home)?;
        // No catalog has been published. A routing-ready event at this
        // boundary requires matching identities on either side of model/list.
        // It cannot issue a billing receipt or reset an existing revocation.
        let first = self.call("account/read", json!({"refreshToken": false}))?;
        let routed_before_catalog = !self.chat.as_ref().unwrap().awaiting_initial_route;
        self.require_current_account()?;
        self.catalog()?;
        let routed = !std::mem::take(&mut self.chat.as_mut().unwrap().awaiting_initial_route)
            || routed_before_catalog;
        if routed {
            let before = policy::validate_account_response(&first, generation)?;
            let after = self.checked_chat_identity(generation)?;
            if !before.matches(&after) {
                return Err("连接期间账号信息不一致，请重新连接".into());
            }
            self.chat.as_mut().unwrap().identity = Some(after);
        }
        self.require_current_account()
    }
}

// The historical lease owner and diagnostic UI have no production entry.
// The real desktop owns one registry and one workspace ledger.
#[cfg(any(test, b1_ui_fixture, h1_handshake_probe, b4_tier1a_probe))]
enum Profile {
    Official,
    #[cfg(any(test, b1_ui_fixture))]
    Fixture {
        install: PathBuf,
        epoch: String,
        mode: &'static str,
    },
}
#[cfg(any(test, b1_ui_fixture, h1_handshake_probe, b4_tier1a_probe))]
impl Profile {
    // Explicit positive review of the fixed peer's no-helper branches.
    // Unknown or independent helpers need separate exit evidence. Empty
    // pipes + empty outer group do not establish that evidence.
    // The official peer is not admitted. The close decision refuses a
    // release for it independently of the reviewed helper gate.
    fn is_official(&self) -> bool {
        matches!(self, Profile::Official)
    }
    fn helpers_cleared(&self) -> bool {
        match self {
            Self::Official => false,
            #[cfg(any(test, b1_ui_fixture))]
            Self::Fixture { mode, .. } => matches!(
                *mode,
                "desktop"
                    | "allow"
                    | "persistent"
                    | "failed"
                    | "chat-stderr"
                    | "cancel-first"
                    | "cancel-early"
                    | "cancel-disconnect"
                    | "forbidden"
                    | "chat-exit"
                    | "crash"
                    | "chat-background"
                    | "chat-hang"
                    | "legacy-omit-isolated"
                    | "isolated-false"
                    | "isolated-string"
                    | "non-ephemeral"
                    | "nonempty-instructions"
                    | "nonempty-workspace-roots"
                    | "paid-tier"
                    | "tool-command"
                    | "tool-file"
                    | "tool-mcp"
                    | "tool-dynamic"
                    | "tool-pty"
                    | "managed-hook-session-start"
                    | "managed-hook-user-prompt"
                    | "config-file-store"
                    | "config-auto-store"
                    | "config-plugins-enabled"
                    | "config-mcp-configured"
                    | "config-custom-provider"
                    | "config-project-layer"
                    | "home-mismatch"
                    | "third-party-origin"
                    | "api-key-account"
                    | "quota-false"
                    | "quota-null"
                    | "quota-missing"
                    | "quota-string"
                    | "account-mismatch"
                    | "account-changed"
                    | "account-updated-dirty"
                    | "spend-control-reached"
                    | "logout"
            ),
        }
    }
    fn epoch(&self) -> Result<String> {
        match self {
            Self::Official => boot(),
            #[cfg(any(test, b1_ui_fixture))]
            Self::Fixture { epoch, .. } => Ok(epoch.clone()),
        }
    }
    fn approved_package(&self) -> Result<(PathBuf, String)> {
        match self {
            Self::Official => {
                Err("BLOCKED：发行来源、签名、辅助程序、账户与有效工具权限尚未核验".into())
            }
            #[cfg(any(test, b1_ui_fixture))]
            Self::Fixture { install, .. } => {
                trust::inspect(install).map(|(exe, pin, _audit)| (exe, pin))
            }
        }
    }
    fn command(&self, exe: &Path, dir: &Path) -> Result<Command> {
        let mut cmd = Command::new(exe);
        cmd.env_clear()
            .current_dir(dir)
            .process_group(0)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        match self {
            Self::Official => return Err("真实 Provider 未准入".into()),
            #[cfg(any(test, b1_ui_fixture))]
            Self::Fixture { install, mode, .. } => {
                cmd.arg(install.join("peer.mjs")).arg(mode);
            }
        }
        #[cfg(any(test, b1_ui_fixture))]
        return Ok(cmd);
    }
}

#[cfg(any(test, b1_ui_fixture, h1_handshake_probe, b4_tier1a_probe))]
struct Owner {
    ledger: Ledger,
    profile: Profile,
    home: home::ExclusiveHome,
    base: PathBuf,
    gen: i64,
    pin: String,
    epoch: String,
    server: Option<Server>,
    thread: Option<String>,
    next: u64,
    session: Option<i64>,
}

#[cfg(any(test, b1_ui_fixture, h1_handshake_probe, b4_tier1a_probe))]
impl Owner {
    fn open(base: &Path, profile: Profile) -> Result<Self> {
        let ledger = Ledger::open(base)?;
        let home = home::ExclusiveHome::prepare(base, None)?;
        let epoch = profile.epoch()?;
        if !valid_boot(&epoch) {
            return Err("缺少启动代次".into());
        }
        Ok(Self {
            ledger,
            profile,
            home,
            base: base.into(),
            gen: 0,
            pin: String::new(),
            epoch,
            server: None,
            thread: None,
            next: 0,
            session: None,
        })
    }
    fn approve(&mut self, reviewed: &str) -> Result<()> {
        self.ledger.idle()?;
        let (_, pin) = self.profile.approved_package()?;
        if reviewed != pin {
            return Err("指纹不匹配".into());
        }
        self.ledger.db.execute("INSERT OR REPLACE INTO approval(id,pin,approved_at,approver) VALUES(1,?,unixepoch(),'local-user')",[pin])?;
        Ok(())
    }
    fn scope(&self) -> Result<String> {
        crate::dsh_live::check_workspace(&self.base)?;
        trust::private_dir(&self.base)?;
        self.home.recheck()?;
        Ok(json!({
            "home": self.base,
            "codexHome": self.home.codex_home,
            "configSha256": self.home.config_sha256,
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
    fn recover(&mut self) -> Result<()> {
        let (_, pin) = self.profile.approved_package()?;
        self.ledger
            .reconcile(&self.profile.epoch()?, &pin, &self.scope()?)
    }
    fn start(&mut self) -> Result<()> {
        if self.gen != 0 {
            return Err("已有运行代次".into());
        }
        let (exe, pin) = self.profile.approved_package()?;
        let scope = self.scope()?;
        self.gen = self.ledger.begin(&self.epoch, &pin, &scope)?;
        self.pin = pin;
        if let Err(e) = self.launch(&exe) {
            self.ledger.quarantine(self.gen, "START_FAILED")?;
            let _ = self.close();
            return Err(e);
        }
        Ok(())
    }
    fn recheck(&self) -> Result<()> {
        self.scope()?;
        if self.profile.epoch()? != self.epoch || self.profile.approved_package()?.1 != self.pin {
            return Err("NEEDS_READMISSION".into());
        }
        Ok(())
    }
    fn launch(&mut self, exe: &Path) -> Result<()> {
        let cwd = self.home.prepare_empty_cwd(&self.base, self.gen)?;
        let env = self.home.build_spawn_env(&cwd)?;
        let mut cmd = self.profile.command(exe, &cwd)?;
        cmd.envs(env);
        self.recheck()?;
        let child = cmd.spawn()?;
        let pid = child.id() as i32;
        let mut server = Server::attach(child)?;
        server.chat = Some(Evidence {
            codex_home: Some(self.home.codex_home.clone()),
            cwd: Some(cwd.clone()),
            generation: self.gen,
            ..Default::default()
        });
        server.events.runtime = format!("{}:{}", self.epoch, self.gen);
        self.server = Some(server);
        if pid <= 1 || unsafe { getpgid(pid) } != pid {
            return Err("进程组归属未确认".into());
        }
        self.recheck()?;
        if self.ledger.db.execute("UPDATE runtime SET pid=?1,pgid=?1,root='OWNED_LIVE',grp='ANCHORED',lease='HELD' WHERE generation=?2 AND lease='STARTING'",params![pid,self.gen])?!=1 {return Err("租约失效".into())}
        let server = self.server.as_mut().unwrap();
        server.initialize()?;
        server.audit_chat_config(&cwd, &self.home.codex_home)
    }
    fn send(&mut self, model: &str, prompt: &str) -> Result<String> {
        if self.server.is_none() || !self.ledger.db.prepare("SELECT 1 FROM runtime WHERE generation=? AND lease='HELD' AND NOT EXISTS(SELECT 1 FROM request WHERE generation=?1 AND business IN ('UNKNOWN','PREPARED','RUNNING'))")?.exists([self.gen])?{
            return Err("无空闲请求槽".into())
        }
        let result = self.submit(model, prompt);
        if result.is_err() {
            self.ledger
                .quarantine(self.gen, "REQUEST_OR_IDENTITY_UNKNOWN")?;
            let _ = self.close();
        }
        result
    }
    fn submit(&mut self, model: &str, prompt: &str) -> Result<String> {
        self.recheck()?;
        let server = self.server.as_mut().unwrap();
        let db = &self.ledger.db;
        let gen = self.gen;
        self.next += 1;
        let id = format!("{}:{gen}:{}", self.epoch, self.next);
        server.events.scope(self.session.unwrap_or(gen), &id);
        server.chat.as_mut().unwrap().terminal = None;
        let thread = server
            .prepare(self.thread.as_deref(), model, None)?
            .thread_id;
        self.thread = Some(thread.clone());
        let tx = db.unchecked_transaction()?;
        tx.execute(
            "INSERT INTO request(generation,id,thread) VALUES(?,?,?)",
            params![gen, id, thread],
        )?;
        if let Some(session) = self.session {
            if tx.execute("UPDATE chat_session SET thread=?1 WHERE id=?2 AND generation=?3 AND (thread IS NULL OR thread=?1)",params![thread,session,gen])?!=1 {return Err("会话归属错误".into())}
            tx.execute(
                "INSERT INTO chat_message(request_id,session,prompt) VALUES(?,?,?)",
                params![id, session, prompt],
            )?;
        }
        tx.commit()?;
        let mut native = None;
        let result=server.submit(&thread,model,None,&id,prompt,|turn|{
            if db.execute("UPDATE request SET turn=?,business='RUNNING' WHERE id=? AND generation=? AND thread=? AND business='PREPARED'",params![turn,id,gen,thread])?!=1{return Err("请求登记失败".into())}
            native=Some(turn.to_owned());
            Ok(())
        });
        server.control.finish()?;
        if !server.stop.acknowledged {
            if let Some(rpc) = server.stop.rpc {
                server.chat.as_mut().unwrap().late_interrupt = Some(rpc);
            }
        }
        server.stop = Default::default();
        let status = server
            .chat
            .as_ref()
            .unwrap()
            .terminal
            .as_deref()
            .ok_or("业务终态未确认")?;
        let reply = result.as_ref().ok().map(|(_, text)| text.as_str());
        self.ledger.finish(
            gen,
            &id,
            &thread,
            native.as_deref().ok_or("缺少 turn ID")?,
            status,
            reply,
        )?;
        server.events.clear();
        if status == "completed" {
            Ok(result?.1)
        } else {
            Ok(status.to_owned())
        }
    }
    fn close(&mut self) -> Result<()> {
        let Some(mut server) = self.server.take() else {
            return Ok(());
        };
        let identity = self.recheck().is_ok();
        let live = matches!(server.child.try_wait(), Ok(None));
        let waited = server.close_chat().is_ok();
        let evidence = server.chat.as_ref().unwrap();
        let status = evidence
            .waited
            .map(|s| {
                format!(
                    "WAIT:{}",
                    s.code().map_or_else(|| s.to_string(), |c| c.to_string())
                )
            })
            .unwrap_or("UNKNOWN".into());
        // The decision is pure: it only reads the trusted internal evidence
        // gathered above and proposes a candidate intent. The final state is
        // decided by the commit layer from the actual transaction.
        let intent = decision::decide_close(&decision::CloseEvidence {
            official: self.profile.is_official(),
            helpers_cleared: self.profile.helpers_cleared(),
            child_live: live,
            exit_confirmed: waited,
            identity_ok: identity,
            identity_recheck_ok: self.recheck().is_ok(),
            anomaly: evidence.anomaly,
            forced: evidence.forced,
            drained: evidence.drained,
            group: decision::GroupState::from_code(evidence.group),
            root: decision::RootStatus::from_code(&status),
        });
        // The evidence and the lease settle in one transaction. The candidate
        // descendant value is only committed when the lease transition
        // actually landed.
        if self.ledger.commit_close(self.gen, &intent)? {
            return Ok(());
        }
        Err("聊天运行资源未确认退出".into())
    }
}
#[cfg(any(test, b1_ui_fixture, h1_handshake_probe, b4_tier1a_probe))]
impl Drop for Owner {
    fn drop(&mut self) {
        let _ = self.close();
    }
}
