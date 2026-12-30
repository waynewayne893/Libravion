//! Human-only local PTY. No provider, workflow, diagnostics or test IPC is
//! connected to this host. The webview cannot name a command, executable,
//! environment or working directory at launch. No session auto-restarts.
mod display;
mod ledger;
pub(crate) mod policy;
mod process;
mod run;

use crate::{engineering, mac_desktop, Core, Ipc, Result, Store};
use ledger::{Observation, Ticket};
use policy::Directory;
use run::{Input, Run};
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use tauri::{Manager, WebviewWindow};

const MAX_SAFE: i64 = (1 << 53) - 1;

fn valid_id(id: i64) -> bool {
    (1..=MAX_SAFE).contains(&id)
}
fn valid_request(s: &str) -> bool {
    s.len() == 32
        && s.bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}

pub(crate) fn unresolved(db: &Store, project: Option<i64>) -> Result<bool> {
    Ok(ledger::pending(db)?.is_some_and(|(t, _)| project.is_none_or(|p| p == t.project)))
}

pub(crate) fn update_blocker(core: &Core) -> Option<&'static str> {
    match core.db.try_lock() {
        Ok(db) if matches!(unresolved(&db, None), Ok(false)) => None,
        Ok(_) => Some("本地终端未确认退出，请在原项目核对进程状态"),
        Err(_) => Some("本地终端记录暂时无法核对"),
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Cursor {
    request: String,
    revision: u64,
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum Action {
    Status {
        cursor: Option<Cursor>,
    },
    Open {
        bound: i64,
    },
    Input {
        request: String,
        serial: u32,
        input: Input,
    },
    Stop {
        request: String,
    },
    Recover {
        request: String,
    },
}

// Only open() creates this one-use authority, after both checks and native
// approval. No Deserialize, no test override, no public constructor.
struct Permit;

#[derive(Default)]
pub(crate) struct Host {
    admission: Mutex<()>,
    current: Mutex<Option<Arc<Run>>>,
    closing: AtomicBool,
}

pub(crate) fn confirm(
    window: &WebviewWindow,
    title: &'static str,
    body: String,
    button: &'static str,
) -> Ipc<()> {
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    window
        .run_on_main_thread(move || {
            let _ = tx.send(mac_desktop::dialog(title, &body, Some(button)));
        })
        .map_err(|_| "busy")?;
    if rx.recv().unwrap_or(false) {
        Ok(())
    } else {
        Err("cancelled".into())
    }
}

fn available(window: &WebviewWindow, core: &Core) -> Ipc<()> {
    policy::require(core)?;
    if core.control.requested().unwrap_or(true)
        || !crate::collect_active_tasks(window.app_handle()).is_empty()
    {
        return Err("busy".into());
    }
    Ok(())
}

impl Host {
    fn run(&self) -> Ipc<Option<Arc<Run>>> {
        Ok(self.current.lock().map_err(|_| "unknown")?.clone())
    }

    fn owner(&self, project: i64, request: &str) -> Ipc<Arc<Run>> {
        self.run()?
            .filter(|r| {
                r.ticket.project == project
                    && r.ticket.request == request
                    && !r.finished.load(Ordering::Acquire)
            })
            .ok_or("stale".into())
    }

    fn status(&self, core: &Core, project: i64, cursor: Option<Cursor>) -> Ipc<Value> {
        let db = core.db().map_err(|_| "busy")?;
        policy::selected(&db, project).map_err(|_| "stale")?;
        let pending = ledger::pending(&db).map_err(|_| "unknown")?;
        if let Some((ticket, observed)) = pending {
            if ticket.project != project {
                return Ok(json!({"project":project,"phase":"elsewhere"}));
            }
            if let Some(run) = self.run()?.filter(|r| r.ticket == ticket) {
                let readable = run.root.recheck(&db, &core.data_root).is_ok();
                drop(db);
                if !readable {
                    run.cancel();
                    return Ok(json!({"project":project,"request":ticket.request,
                        "phase":if run.finished.load(Ordering::Acquire) {"unknown"} else {"stopping"},
                        "observed":observed,"canRecover":false,"stale":true}));
                }
                return run
                    .view(cursor.as_ref(), observed)
                    .map_err(|_| "unknown".into());
            }
            // Previous host lost, launch failed, or this is the interval
            // before an owner is published. Never send input or signals to
            // this row. The kernel boot ID is not supplied by the webview.
            let recoverable = !mac_desktop::temporary_webview()
                && mac_desktop::root() == Some(core.data_root.as_path())
                && ticket.can_recover();
            return Ok(
                json!({"project":project,"phase":"unknown","request":ticket.request,
                "observed":observed,"canRecover":recoverable}),
            );
        }
        if let Some(reason) = policy::restriction(core) {
            return Ok(json!({"project":project, "phase":reason}));
        }
        if db.project_folder(project).map_err(|_| "stale")?.is_none() {
            return Ok(json!({"project":project,"phase":"unbound"}));
        }
        let root = Directory::open(&db, project, None, &core.data_root).map_err(|_| "stale")?;
        Ok(json!({"project":project,"phase":"ready","bound":root.bound,"cwd":root.path}))
    }

    fn open(&self, window: &WebviewWindow, project: i64, bound: i64) -> Ipc<()> {
        let _admission = self.admission.try_lock().map_err(|_| "busy")?;
        if self.closing.load(Ordering::Acquire) || self.run()?.is_some() {
            return Err("busy".into());
        }
        let core = window.state::<Core>();
        policy::require(&core)?;
        let hold = core.updates.begin_agent_operation().map_err(|_| "busy")?;
        available(window, &core)?;
        let root = {
            let db = core.db().map_err(|_| "busy")?;
            if unresolved(&db, None).map_err(|_| "unknown")? {
                return Err("busy".into());
            }
            Directory::open(&db, project, Some(bound), &core.data_root).map_err(|_| "stale")?
        };
        let shell = policy::verify_shell().map_err(|_| "shell")?;
        confirm(window,"仅为本人打开本地终端？",format!(
            "初始目录\n{}\n\n系统 /bin/bash 以你的 Mac 用户权限运行。这个终端没有沙箱，命令可离开项目、修改文件或访问网络。请勿输入凭据。Agent 无权操作终端。\n\n退出 shell 不能证明全部后代进程已退出。更新、切换目录和再次打开终端可能需要先重启 Mac 并手动核对记录。",root.path.display()),"打开一次")?;
        available(window, &core)?;
        if policy::verify_shell().map_err(|_| "shell")? != shell {
            return Err("shell".into());
        }
        let bench = window.state::<engineering::Workbench>();
        let _binding = bench.binding_guard(project).map_err(|_| "busy")?;
        let registry = core.registry.try_lock().map_err(|_| "busy")?;
        let db = core.db().map_err(|_| "busy")?;
        root.recheck(&db, &core.data_root).map_err(|_| "stale")?;
        if !registry.active_tasks().is_empty()
            || core.control.requested().unwrap_or(true)
            || unresolved(&db, None).map_err(|_| "unknown")?
            || !crate::updates::persisted_store_tasks(&db).is_empty()
        {
            return Err("busy".into());
        }
        if self.closing.load(Ordering::Acquire) {
            return Err("busy".into());
        }
        policy::require(&core)?;
        let (master, slave) = process::endpoints().map_err(|_| "pty")?;
        let ticket = Ticket::reserve(&db, project, bound).map_err(|_| "unknown")?;
        let run = Arc::new(Run::new(ticket, root, master).map_err(|_| "unknown")?);
        let child = process::Child::start(Permit, &run.root, slave).map_err(|_| "unknown")?;
        let mut slot = self.current.lock().map_err(|_| "unknown")?;
        let worker = run.clone();
        let app = window.app_handle().clone();
        std::thread::Builder::new()
            .name("human-pty".into())
            .spawn(move || {
                let _hold = hold;
                let core = app.state::<Core>();
                // Unwind or failed storage leaves the original row blocking.
                let observed = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    child.supervise(&worker, &core)
                }))
                .unwrap_or_default();
                worker.stop.store(true, Ordering::Release);
                worker.detach();
                if let Ok(db) = core.db() {
                    let _ = worker.ticket.observe(&db, observed);
                }
                worker.finished.store(true, Ordering::Release);
            })
            .map_err(|_| "unknown")?;
        *slot = Some(run);
        Ok(())
    }

    fn input(
        &self,
        window: &WebviewWindow,
        project: i64,
        request: &str,
        serial: u32,
        input: Input,
    ) -> Ipc<()> {
        let core = window.state::<Core>();
        policy::require(&core)?;
        let run = self.owner(project, request)?;
        let _one = run.input.try_lock().map_err(|_| "busy")?;
        if !run.accepts(serial) {
            return Err("stale".into());
        }
        let _hold = core.updates.begin_agent_operation().map_err(|_| "busy")?;
        let check = |db: &Store| -> Ipc<()> {
            policy::require(&core)?;
            if core.control.requested().unwrap_or(true)
                || db.unsettled_turn_count().map_err(|_| "busy")? != 0
            {
                return Err("busy".into());
            }
            if ledger::pending(db)
                .map_err(|_| "unknown")?
                .is_none_or(|(t, _)| t != run.ticket)
            {
                return Err("stale".into());
            }
            run.root
                .recheck(db, &core.data_root)
                .map_err(|_| "stale".into())
        };
        if let Some(detail) = input.confirmation()? {
            {
                let db = core.db().map_err(|_| "busy")?;
                check(&db)?;
            }
            confirm(
                window,
                "发送到本地终端？",
                format!("初始目录\n{}\n\n{detail}", run.root.path.display()),
                "发送一次",
            )?;
        }
        let db = core.db().map_err(|_| "busy")?;
        check(&db)?;
        run.send(serial, input)
    }

    fn recover(&self, window: &WebviewWindow, project: i64, request: &str) -> Ipc<()> {
        let _admission = self.admission.try_lock().map_err(|_| "busy")?;
        let core = window.state::<Core>();
        if self.closing.load(Ordering::Acquire)
            || self.run()?.is_some()
            || mac_desktop::temporary_webview()
            || mac_desktop::root() != Some(core.data_root.as_path())
        {
            return Err("busy".into());
        }
        let _hold = core.updates.begin_agent_operation().map_err(|_| "busy")?;
        let ticket = {
            let db = core.db().map_err(|_| "busy")?;
            policy::selected(&db, project).map_err(|_| "stale")?;
            ledger::pending(&db)
                .map_err(|_| "unknown")?
                .map(|(t, _)| t)
                .filter(|t| t.project == project && t.request == request && t.can_recover())
                .ok_or("unverified")?
        };
        confirm(window,"核对系统重启记录？",
            "Mac 已重新启动。解除旧终端的进程互锁不会确认命令是否成功，也不会重新打开终端或重发命令。请自行检查项目中的文件改动。".into(),"核对并解除")?;
        let db = core.db().map_err(|_| "busy")?;
        policy::selected(&db, project).map_err(|_| "stale")?;
        ticket.recover(&db).map_err(|_| "unverified".into())
    }

    // Close and open share admission. Refuse to abandon a live shell or
    // a confirmation in progress. After durable UNKNOWN let the user quit
    // for a reboot, without interpreting that decision as settlement.
    pub(crate) fn begin_close(&self, core: &Core) -> bool {
        let Ok(_guard) = self.admission.try_lock() else {
            return false;
        };
        if self.closing.load(Ordering::Acquire) {
            return true;
        }
        if !self
            .run()
            .is_ok_and(|r| r.is_none_or(|r| r.finished.load(Ordering::Acquire)))
        {
            return false;
        }
        // A selection or final UI save can briefly hold the database at
        // Cmd-Q. Keep admission locked and read the actual ledger once it is
        // available. Never block the main thread on a writer requiring UI.
        let deadline = std::time::Instant::now() + std::time::Duration::from_millis(80);
        let pending = loop {
            match core.db.try_lock() {
                Ok(db) => break unresolved(&db, None).unwrap_or(true),
                Err(std::sync::TryLockError::WouldBlock) => {
                    if std::time::Instant::now() >= deadline {
                        return false;
                    }
                    std::thread::sleep(std::time::Duration::from_millis(4));
                }
                Err(std::sync::TryLockError::Poisoned(_)) => break true,
            }
        };
        if pending && !mac_desktop::dialog("终端还有未核对的进程",
            "退出应用不会解除目录或更新限制。请保存其他工作并重启 Mac，再回到项目核对终端记录。",Some("保留记录并退出"))
        { return false; }
        self.closing.store(true, Ordering::Release);
        true
    }

    pub(crate) fn resume(&self) {
        self.closing.store(false, Ordering::Release);
    }

    pub(crate) fn shutdown(&self) {
        self.closing.store(true, Ordering::Release);
        if let Ok(Some(run)) = self.run() {
            run.cancel();
            let until = std::time::Instant::now() + std::time::Duration::from_secs(4);
            while !run.finished.load(Ordering::Acquire) && std::time::Instant::now() < until {
                std::thread::sleep(std::time::Duration::from_millis(20));
            }
        }
    }
}

#[tauri::command]
pub(crate) async fn human_terminal_request(
    window: WebviewWindow,
    project: i64,
    action: Action,
) -> Ipc<Value> {
    crate::only_main_window(&window)?;
    if !valid_id(project) {
        return Err("stale".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let host = window.state::<Host>();
        match action {
            Action::Status { cursor } => {
                return host.status(&window.state::<Core>(), project, cursor)
            }
            Action::Open { bound } => host.open(&window, project, bound)?,
            Action::Input {
                request,
                serial,
                input,
            } => host.input(&window, project, &request, serial, input)?,
            Action::Stop { request } => host.owner(project, &request)?.cancel(),
            Action::Recover { request } => host.recover(&window, project, &request)?,
        }
        Ok(Value::Null)
    })
    .await
    .map_err(|_| "unknown")?
}

#[cfg(test)]
mod tests;
