//! Dedicated Codex process per engineering task. Chat threads never change policy.
mod job;
#[cfg(test)]
mod tests;
use crate::{
    harness::{self, Profile},
    native::{self, Server},
    Core, Result, Store,
};
pub(crate) use job::Job;
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};
use std::{path::Path, sync::Mutex};
use tauri::Manager;

pub(crate) fn admit() -> Result<()> {
    for profile in [
        Profile::EngineeringReadOnly,
        Profile::ControlledToolExecution,
        Profile::ControlledWorkspaceWrite,
    ] {
        harness::admit_live(profile)?;
    }
    if crate::provider_stats::no_provider_mode() {
        return Err("工程运行环境未准入".into());
    }
    #[cfg(windows)]
    if native::process_integrity() != native::IntegrityLevel::Medium {
        return Err("工程运行环境未准入".into());
    }
    #[cfg(target_os = "macos")]
    if !native::personal_mac_tier1a_engineering_enabled() {
        return Err("工程运行环境未准入".into());
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        return Err("工程运行环境未准入".into());
    }
    Ok(())
}

#[derive(Default)]
pub(crate) struct Workbench(Mutex<Option<Job>>);

#[derive(serde::Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum TerminalInput {
    Line { text: String },
    Resize { cols: u16, rows: u16 },
    Interrupt,
}

#[derive(serde::Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum Request {
    Snapshot {
        project: i64,
        session: i64,
    },
    Start {
        project: i64,
        session: i64,
        bound: i64,
        request: String,
        model: String,
        effort: Option<String>,
        prompt: String,
    },
    OpenTerminal {
        project: i64,
        session: i64,
        bound: i64,
        request: String,
    },
    Input {
        request: String,
        input: TerminalInput,
    },
    Decide {
        request: String,
        item: String,
        digest: String,
        allow: bool,
    },
    Stop {
        request: String,
    },
    Reconcile {
        project: i64,
        session: i64,
        request: String,
    },
}

// Lazy side ledger: closed builds never create or migrate any workspace tables.
// Pending after a crash is deliberately unresolved. Never infer a result from chat.
fn last(db: &Store, project: i64, session: i64) -> Result<Option<Value>> {
    if !db.0.table_exists(None, "engineering_runs")? {
        return Ok(None);
    }
    Ok(db.0.query_row("SELECT request,phase,thread,turn FROM engineering_runs WHERE project=? AND session=? ORDER BY rowid DESC LIMIT 1",
        params![project,session],|r|Ok(json!({"project":project,"session":session,"request":r.get::<_,String>(0)?,
          "phase":r.get::<_,String>(1)?,"thread":r.get::<_,Option<String>>(2)?,"turn":r.get::<_,Option<String>>(3)?,"tools":[],"archived":true}))).optional()?)
}

/// A missing ledger is normal on a chat-only install. Unreadable or unknown
/// records must survive process restarts and block rebinding and upgrades.
pub(crate) fn unresolved(db: &Store, project: Option<i64>) -> Result<bool> {
    if !db.0.table_exists(None, "engineering_runs")? {
        return Ok(false);
    }
    Ok(db.0.query_row(
        "SELECT EXISTS(SELECT 1 FROM engineering_runs WHERE (?1 IS NULL OR project=?1)
         AND (phase NOT IN ('completed','stopped','reconciled') OR tree_exited<>1))",
        [project],
        |row| row.get(0),
    )?)
}

pub(crate) fn check_rebind(db: &Store, project: i64) -> crate::Ipc<()> {
    match unresolved(db, Some(project)) {
        Ok(false) => Ok(()),
        _ => Err("请先核对该项目的工程任务，再更改目录".into()),
    }
}

#[cfg(windows)]
fn verify_directory(db: &Store, project: i64, bound: i64, root: &Path) -> Result<()> {
    let (volume, id) = crate::harness::policy::workspace_guard::directory_id(root)?;
    let valid: bool = db.0.query_row(
        "SELECT EXISTS(SELECT 1 FROM project_folders WHERE project_id=?1
         AND bound_at_ms=?2 AND canonical_path=?3 AND volume_id=?4 AND directory_id=?5)",
        params![
            project,
            bound,
            root.to_str().ok_or("无效目录")?,
            volume.to_string(),
            id.to_string()
        ],
        |row| row.get(0),
    )?;
    if !valid {
        return Err("项目目录身份缺失或发生变化，请重新绑定".into());
    }
    Ok(())
}

#[cfg(target_os = "macos")]
pub(crate) fn verify_directory(db: &Store, project: i64, bound: i64, root: &Path) -> Result<()> {
    let identity = crate::project_folder::darwin_directory_identity(root)
        .map_err(|_| "项目目录身份缺失或发生变化，请重新绑定")?;
    let expected = root.to_str().ok_or("无效目录")?;
    if identity.canonical_path != Path::new(expected) {
        return Err("项目目录身份缺失或发生变化，请重新绑定".into());
    }
    let valid: bool = db.0.query_row(
        "SELECT EXISTS(SELECT 1 FROM project_folders WHERE project_id=?1
         AND bound_at_ms=?2 AND canonical_path=?3 AND volume_id=?4 AND directory_id=?5)",
        params![
            project,
            bound,
            expected,
            identity.volume_uuid,
            identity.inode.to_string()
        ],
        |row| row.get(0),
    )?;
    if !valid {
        return Err("项目目录身份缺失或发生变化，请重新绑定".into());
    }
    Ok(())
}

fn reserve(
    db: &Store,
    project: i64,
    session: i64,
    request: &str,
    prompt: &str,
    bound: i64,
) -> Result<Job> {
    db.check_request(request, prompt)?;
    if unresolved(db, None)? {
        return Err("上次工程结果待核对".into());
    }
    db.thread(session)?;
    db.0.query_row("SELECT 1 FROM selection s JOIN sessions t ON t.project=s.project AND t.id=s.session WHERE s.project=? AND s.session=?",params![project,session],|_|Ok(()))?;
    let folder = db
        .project_folder(project)?
        .filter(|v| v.bound_at_ms == bound)
        .ok_or("项目未绑定或绑定已改变")?;
    let cwd = crate::project_folder::validated_folder(Path::new(&folder.canonical_path))?;
    if cwd != folder.canonical_path {
        return Err("项目目录已改变".into());
    }
    #[cfg(any(windows, target_os = "macos"))]
    verify_directory(db, project, bound, Path::new(&cwd))?;
    db.0.execute_batch(
        "CREATE TABLE IF NOT EXISTS engineering_runs(
      request TEXT PRIMARY KEY, project INTEGER NOT NULL, session INTEGER NOT NULL,
      thread TEXT, turn TEXT, phase TEXT NOT NULL, tree_exited INTEGER NOT NULL DEFAULT 0);",
    )?;
    if db.0.execute("INSERT INTO engineering_runs(request,project,session,phase)
        SELECT ?,?,?,'unknown' WHERE NOT EXISTS(SELECT 1 FROM engineering_runs WHERE phase='unknown')",
        params![request,project,session])?!=1{return Err("上次工程结果待核对".into())}
    let mut job = Job::new(project, session, request.into(), cwd);
    job.binding_revision = bound;
    Ok(job)
}

impl Workbench {
    pub fn binding_guard(
        &self,
        project: i64,
    ) -> crate::Ipc<std::sync::MutexGuard<'_, Option<Job>>> {
        let slot = self.0.lock().map_err(|_| "工程任务已锁定")?;
        if let Some(j) = slot.as_ref() {
            let s = j.lock().map_err(|_| "工程状态未知")?;
            if s.project == project && matches!(s.phase, "preparing" | "running" | "unknown") {
                return Err("请先核对工程任务终态再更改目录".into());
            }
        }
        Ok(slot)
    }
    fn current(&self) -> Result<Option<Job>> {
        Ok(self.0.lock().map_err(|_| "工程任务已锁定")?.clone())
    }

    fn handle(&self, core: &Core, action: Request) -> Result<Value> {
        use Request::*;
        // Hold through native shutdown and durable settlement. Stop and status
        // must remain available even if the updater has requested exclusion.
        let _guard = match &action {
            Start { .. }
            | OpenTerminal { .. }
            | Input { .. }
            | Decide { .. }
            | Reconcile { .. } => Some(core.updates.begin_agent_operation()?),
            Snapshot { .. } | Stop { .. } => None,
        };
        let terminal = matches!(action, OpenTerminal { .. });
        let action = match action {
            OpenTerminal {
                project,
                session,
                bound,
                request,
            } => Start {
                project,
                session,
                bound,
                request,
                model: String::new(),
                effort: None,
                prompt: "Human PTY".into(),
            },
            action => action,
        };
        match action {
            OpenTerminal { .. } => unreachable!(),
            Input { request, input } => {
                admit()?;
                let j = self.current()?.ok_or("终端未启动")?;
                j.input(&request, input)?;
            }
            Snapshot { project, session } => {
                let job = self.current()?;
                let db = core.db()?;
                let folder = db.project_folder(project)?;
                let mut task = last(&db, project, session)?;
                let mut background = None;
                if let Some(j) = job {
                    let v = j.snapshot()?;
                    if v["session"] == session && v["project"] == project {
                        task = Some(v)
                    } else if matches!(
                        v["phase"].as_str(),
                        Some("running" | "preparing" | "unknown")
                    ) {
                        background = Some(
                            json!({"session":v["session"],"project":v["project"],"phase":v["phase"],"waiting":v.get("approval").is_some()}),
                        );
                    }
                }
                return Ok(
                    json!({"provider":"codex","admitted":admit().is_ok(),"folder":folder,"task":task,"background":background}),
                );
            }
            Start {
                project,
                session,
                bound,
                request,
                model,
                effort,
                prompt,
            } => {
                admit()?;
                core.updates.check_tier1a_interlock()?;
                core.guard()?;
                // Share exclusion with chat/account reads, never its process or native thread.
                let registry = core.registry.try_lock().map_err(|_| "Codex 正忙")?;
                let exe = registry.codex.as_ref().ok_or("缺少 Codex")?;
                let job = {
                    let mut slot = self.0.lock().map_err(|_| "工程任务已锁定")?;
                    let db = core.db()?;
                    // Pin before reserving. A path rejected by the OS never
                    // creates an unresolvable, unsent ledger entry.
                    let folder = db
                        .project_folder(project)?
                        .filter(|f| f.bound_at_ms == bound)
                        .ok_or("项目目录绑定已改变")?;
                    #[cfg(windows)]
                    let pins = crate::harness::policy::workspace_guard::pin_root(Path::new(
                        &folder.canonical_path,
                    ))?;
                    #[cfg(not(windows))]
                    let pins = ();
                    let j = reserve(&db, project, session, &request, &prompt, bound)?;
                    *slot = Some(j.clone());
                    (j, pins)
                };
                let (job, _pins) = job;
                let run = (|| -> Result<_> {
                    let runtime = core.db()?.runtime_id()?;
                    crate::provider_stats::note_codex_start();
                    let mut s = Server::launch(exe, &core.cwd, Some(job.clone()))?;
                    s.events = crate::events::Events::new(runtime, |_| {});
                    s.events.scope(session, &request);
                    let result = (|| -> Result<_> {
                        s.initialize()?;
                        if terminal {
                            let code = s.terminal(&request)?;
                            return Ok((request.clone(), format!("终端退出码 {code}")));
                        }
                        let p = s.prepare(None, &model, effort.as_deref())?;
                        core.db()?.0.execute(
                            "UPDATE engineering_runs SET thread=? WHERE request=?",
                            params![p.thread_id, request],
                        )?;
                        s.submit(
                            &p.thread_id,
                            &model,
                            p.requested_effort.as_deref(),
                            &request,
                            prompt.trim(),
                            |turn| {
                                core.db()?.0.execute(
                                    "UPDATE engineering_runs SET turn=? WHERE request=?",
                                    params![turn, request],
                                )?;
                                Ok(())
                            },
                        )
                    })();
                    let cancelled = job.control.finish()? || job.lock()?.stop.is_some();
                    let exited = s.shutdown("engineering").is_ok() && (cfg!(windows) || cfg!(target_os = "macos"));
                    let stop = cancelled.then(|| s.stop.verdict(exited));
                    let (phase, text) = match result {
                        _ if job.needs_file_verification()? => {
                            ("unknown", "文件变更待独立核对".into())
                        }
                        Ok((_, reply)) if terminal && stop == Some("stop.confirmed") => {
                            ("stopped", reply)
                        }
                        Ok((_, reply)) if exited && !cancelled => ("completed", reply),
                        Err(_) if stop == Some("stop.confirmed") && s.stop.terminated => {
                            ("stopped", String::new())
                        }
                        _ => ("unknown", String::new()),
                    };
                    core.db()?.0.execute(
                        "UPDATE engineering_runs SET phase=?,tree_exited=? WHERE request=?",
                        params![phase, exited, request],
                    )?;
                    job.finish(phase, stop, &text)
                })();
                if run.is_err() {
                    job.finish("unknown", None, "")?
                }
                run?;
            }
            Reconcile {
                project,
                session,
                request,
            } => {
                admit()?;
                core.updates.check_tier1a_interlock()?;
                core.guard()?;
                let mut registry = core.registry.try_lock().map_err(|_| "Codex 正忙")?;
                registry.maintain(std::time::Instant::now())?;
                let (thread,turn):(String,String)=core.db()?.0.query_row(
                    "SELECT thread,turn FROM engineering_runs WHERE project=? AND session=? AND request=? AND phase='unknown' AND tree_exited=1",
                    params![project,session,request],|r|Ok((r.get(0)?,r.get(1)?)))?;
                let server = registry.connection.as_mut().ok_or("请先连接")?;
                if let Err(e) = server.verify_engineering_turn(&thread, &request, &turn) {
                    registry.close("reconciliation")?;
                    return Err(e);
                }
                let mut slot = self.0.lock().map_err(|_| "工程任务已锁定")?;
                if core.db()?.0.execute("UPDATE engineering_runs SET phase='reconciled' WHERE request=? AND phase='unknown' AND tree_exited=1",[&request])?!=1{
                    return Err("记录已变更".into())
                }
                *slot = None;
            }
            Decide {
                request,
                item,
                digest,
                allow,
            } => {
                admit()?;
                self.current()?
                    .ok_or("无待审批任务")?
                    .decide(&request, &item, &digest, allow)?
            }
            Stop { request } => self.current()?.ok_or("无活动任务")?.stop(&request)?,
        }
        Ok(Value::Null)
    }
}

#[tauri::command]
pub(crate) async fn engineering(
    window: tauri::WebviewWindow,
    action: Request,
) -> crate::Ipc<Value> {
    crate::only_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        window
            .state::<Workbench>()
            .handle(&window.state::<Core>(), action)
            .map_err(|_| "工程操作未确认，请只读核对状态".to_owned())
    })
    .await
    .map_err(|_| "工程状态未知")?
}
