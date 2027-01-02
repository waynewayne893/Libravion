use super::*;
use native_preview::Request as Command;

pub(super) struct Acp;
pub(super) struct WindowsDsh;

pub(super) fn needs_admission(command: &Command) -> bool {
    !matches!(command, Command::Status {} | Command::Poll { .. } | Command::HistoryPage { .. } | Command::Cancel { .. })
}

// Preserve the original short update hold across the entire native call,
// even if the webview or the awaiting task disappears before it returns.
async fn run(
    app: AppHandle,
    admitted: bool,
    events: Option<Stream>,
    call: impl FnOnce(&AppHandle, Stream) -> Ipc<Value> + Send + 'static,
) -> Reply {
    let events = events.ok_or_else(|| json!(INVALID))?;
    let guard = if admitted {
        Some(app.state::<Core>().updates.begin_agent_operation()?)
    } else {
        None
    };
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        call(&app, events)
    })
    .await
    .map_err(|_| json!("运行状态未知，请核对会话记录"))?
    .map_err(Value::String)
}

// A peer may exit between the host's last sweep and the final job count.
// Keep ownership visible for disconnect, but never advertise a new prompt
// from a stale snapshot. No I/O, lifecycle transition or receipt rewrite.
pub(super) fn project_process_state(mut view: Value) -> Value {
    if let Some(agents) = view.get_mut("agents").and_then(Value::as_object_mut) {
        for state in agents.values_mut() {
            if state["connected"] == true && !matches!(state["jobActive"].as_u64(), Some(1..)) {
                state["next"] = Value::Null;
                state["blocked"] = json!(true);
                state["safeToStart"] = json!(false);
                if state["reason"].is_null() {
                    state["reason"] = json!("原进程状态待确认，请先核对连接。不会自动重发消息。");
                }
            }
        }
    }
    view
}

pub(super) async fn reconnect_lost(app: AppHandle) -> Reply {
    // The same update service as every other admission, acquired and held
    // on the blocking worker even if the webview drops the response.
    tauri::async_runtime::spawn_blocking(move || {
        let core = app.state::<Core>();
        app.state::<native_preview::Host>()
            .reconnect_lost(&core.updates)
            .map(project_process_state)
            .map_err(Value::String)
    })
    .await
    .map_err(|_| json!("重连状态未知，请核对连接"))?
}

pub(super) fn is_not_sent_receipt(value: &Value) -> bool {
    value
        .get("notSent")
        .is_some_and(|n| n.is_object() || n == &Value::Bool(true))
}

#[cfg(target_os = "macos")]
pub(super) fn require_mac_antigravity_connect(
    core: &crate::Core,
    host: &native_preview::Host,
) -> Ipc<()> {
    if crate::provider_stats::no_provider_mode() || core.control.requested().unwrap_or(true) {
        return Err("当前运行不允许启动 Antigravity。".into());
    }
    if host.has_verified_mac_personal_opt_in(native_preview::PreviewAgent::Antigravity) {
        return Ok(());
    }
    crate::mac_environment::antigravity::require_selection(core)
}

impl ProviderDriver for Acp {
    type Command = Command;
    async fn execute(app: AppHandle, command: Command, events: Option<Stream>) -> Reply {
        run(
            app,
            needs_admission(&command),
            events,
            move |app, stream| {
                let core = app.state::<Core>();
                let host = app.state::<native_preview::Host>();
                match &command {
                    #[cfg(windows)]
                    Command::Connect { agent } => {
                        crate::windows_runtime::confirm_acp(app, *agent)?;
                    }
                    #[cfg(target_os = "macos")]
                    Command::Connect { agent: native_preview::PreviewAgent::Antigravity } => {
                        require_mac_antigravity_connect(&core, &host)?;
                    }
                    Command::NewInProject { project_id, .. }
                    | Command::SessionLifecycle {
                        project_id: Some(project_id),
                        ..
                    } => {
                        core.db()?
                            .require_project(*project_id)
                            .map_err(|e| e.to_string())?;
                    }
                    _ => {}
                }
                host.handle_checked(&core, command, |event| stream.emit(event))
                    .map(project_process_state)
            },
        )
        .await
    }
}

pub(super) async fn send_workflow(
    app: AppHandle,
    command: Command,
    events: Option<Stream>,
    binding: crate::workflow::Binding,
) -> Reply {
    if !matches!(command, Command::Send { .. }) {
        return Err(json!(INVALID));
    }
    run(app, true, events, move |app, stream| {
        let core = app.state::<Core>();
        if crate::provider_stats::no_provider_mode() || core.control.requested().unwrap_or(true) {
            return Err("当前运行不允许发送工作流消息。".into());
        }
        let host = app.state::<native_preview::Host>();
        let mut gate = crate::workflow::Admission::new(&core, binding);
        let result =
            host.handle_admitted_checked(&core, command, |event| stream.emit(event), Some(&mut gate));
        let not_sent = result.as_ref().is_ok_and(is_not_sent_receipt);
        gate.finish(Some(&host), not_sent)
            .map_err(|_| crate::workflow::UNCONFIRMED)?;
        result.map(project_process_state)
    })
    .await
}

impl ProviderDriver for WindowsDsh {
    type Command = dsh_live::Request;
    async fn execute(app: AppHandle, command: Self::Command, events: Option<Stream>) -> Reply {
        let admitted = !matches!(
            &command,
            dsh_live::Request::Status {} | dsh_live::Request::Cancel { .. }
        );
        run(app, admitted, events, move |app, stream| {
            let host = app.state::<dsh_live::Host>();
            let target = match &command {
                dsh_live::Request::Send { id, .. } => Some((id, None)),
                dsh_live::Request::Select { id, key, value } => Some((id, Some((key.as_str(), value.as_str())))),
                _ => None,
            };
            if let Some((id, change)) = target {
                let status = host.handle(dsh_live::Request::Status {}, |_| {})?;
                dsh_catalog::check_legacy(&status, id, change)?;
            }
            host.handle(command, |event| stream.emit(event))
                .map(|view| dsh_catalog::project(view, true))
        })
        .await
    }
}
