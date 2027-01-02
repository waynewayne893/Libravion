use super::*;
use crate::{events::Events, native};

pub(super) struct AppServer;

pub(super) enum Command {
    Discover,
    Connect,
    ReadAccount,
    Send(runtime::Request, Option<crate::workflow::Binding>),
    Cancel(stop::Binding),
    Disconnect(String),
    Reconcile(String, i64),
}

impl Command {
    pub(super) fn needs_admission(&self) -> bool {
        matches!(self, Self::Send(..) | Self::Connect | Self::Reconcile(..))
    }
}

impl ProviderDriver for AppServer {
    type Command = Command;
    async fn execute(app: AppHandle, command: Command, events: Option<Stream>) -> Reply {
        let core = app.state::<Core>();
        // Cancellation cannot wait on the registry owned by a blocking send.
        if let Command::Cancel(target) = &command {
            return core
                .control
                .request(target)
                .map(|_| Value::Null)
                .map_err(|e| json!(e.to_string()));
        }
        let sending = matches!(command, Command::Send(..));
        let guard = if command.needs_admission() {
            Some(core.updates.begin_agent_operation().map_err(|e| {
                if sending {
                    json!({"notSent":true,"reason":"workspace"})
                } else {
                    Value::String(e)
                }
            })?)
        } else {
            None
        };
        let interrupted = match command {
            Command::Connect => "连接中断",
            Command::Disconnect(_) => "退出状态未知",
            Command::Reconcile(..) => "核对中断",
            Command::Send(..) => "发送状态未知，请核对会话",
            _ => "读取中断，请重新核对",
        };
        tauri::async_runtime::spawn_blocking(move || {
            let _guard = guard;
            let core = app.state::<Core>();
            let registry = || core.registry.try_lock().map_err(|_| json!("Codex 正忙"));
            match command {
                Command::Discover => {
                    #[cfg(windows)]
                    let mut r = registry()?;
                    #[cfg(windows)]
                    let check = crate::windows_runtime::refresh_idle(&mut r, &core.data_root);
                    #[cfg(not(windows))]
                    let r = registry()?;
                    #[cfg(not(windows))]
                    let check: Result<bool, String> = Ok(false);
                    let pending = matches!(check, Ok(true));
                    let changed = check.err();
                    let status = native::access_status();
                    Ok(json!({
                        "provider":"codex",
                        "macHost":cfg!(target_os="macos"),
                        "macB1Chat":native::personal_mac_b1_chat_enabled() && r.codex.is_some(),
                        "executable":r.codex.as_ref().filter(|_| changed.is_none()).map(|_| "codex"),
                        "blocked":status.blocked || changed.is_some(),
                        "requiresRuntimeConfirmation":pending,
                        "warning":changed.or(status.warning)
                    }))
                }
                Command::Connect => {
                    let events = events.ok_or_else(|| json!(INVALID))?;
                    let mut host = registry()?;
                    #[cfg(windows)]
                    if host.connection.is_some() {
                        return Err(json!("请先断开已有连接"));
                    }
                    #[cfg(windows)]
                    let _image = crate::windows_runtime::confirm_codex(&app, &mut host, || false)
                        .map_err(Value::String)?;
                    let runtime = core.db()?.runtime_id().map_err(|e| json!(e.to_string()))?;
                    host.connect(&core.cwd, Events::new(runtime, move |v| events.emit(v)))
                        .map(|catalog| json!(catalog))
                        .map_err(|error| {
                            #[cfg(target_os = "macos")]
                            let notice = crate::mac_environment::status::codex_connection::failure(&error.to_string()).1;
                            #[cfg(not(target_os = "macos"))]
                            let notice = error.to_string();
                            json!(notice)
                        })
                }
                Command::ReadAccount => Ok(agent_account::read(&core)),
                Command::Send(turn, None) => core.send_checked(turn).map(|_| Value::Null),
                Command::Send(turn, Some(binding)) => {
                    let sources = app.state::<crate::native_preview::Host>();
                    let mut gate = crate::workflow::Admission::new(&core, binding).with_sources(&sources);
                    let result = core.send_admitted(turn, Some(&mut gate));
                    let not_sent = result.as_ref().is_err_and(|e| e["notSent"] == true);
                    gate.finish(None, not_sent)
                        .map_err(|_| json!(crate::workflow::UNCONFIRMED))?;
                    result.map(|_| Value::Null)
                }
                Command::Disconnect(id) => {
                    let mut host = registry()?;
                    if host.connection.is_some() {
                        host.identify(&id).map_err(|e| json!(e.to_string()))?;
                        host.close("user").map_err(|e| json!(e.to_string()))?;
                    }
                    Ok(Value::Null)
                }
                Command::Reconcile(runtime, session) => {
                    core.guard()?;
                    core.reconcile(&runtime, session)
                        .map(|_| Value::Null)
                        .map_err(|e| json!(e.to_string()))
                }
                Command::Cancel(_) => Err(json!(INVALID)),
            }
        })
        .await
        .map_err(|_| json!(interrupted))?
    }
}
