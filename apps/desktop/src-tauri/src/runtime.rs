use crate::{
    native::{Registry, Server},
    Core, Result,
};
use std::time::Instant;
#[derive(serde::Deserialize)]
#[serde(rename_all="camelCase",deny_unknown_fields)]
pub struct Request {
    pub runtime_id: String,
    pub catalog_epoch: u64,
    pub request_id: String,
    pub session: i64,
    pub model: String,
    pub effort: Option<String>,
    pub prompt: String,
}

impl Registry {
    pub fn identify(&mut self, runtime: &str) -> Result<()> {
        self.maintain(Instant::now())?;
        if self
            .connection
            .as_ref()
            .is_some_and(|s| s.events.runtime == runtime && !runtime.is_empty())
        {
            return Ok(());
        }
        Err("连接已失效，请重新确认".into())
    }
}

impl Core {
    pub(crate) fn send_checked(&self, req: Request) -> std::result::Result<(), serde_json::Value> {
        self.send_admitted(req, None)
    }

    pub(crate) fn send_admitted(&self, req: Request, admission: Option<&mut crate::workflow::Admission>)
        -> std::result::Result<(), serde_json::Value> {
        use serde_json::json;
        self.guard().map_err(|e| {
            let reason = if e == "Codex 正忙" { "busy" } else { "runtime" };
            json!({"notSent":true,"reason":reason})
        })?;
        // Only the host can attest that execution failed before reservation.
        // A dropped IPC response or any failure after it remains uncertain.
        let mut reserved = false;
        self.execute_tracked(req, &mut reserved, admission).map_err(|e| {
            if reserved {
                return json!(e.to_string());
            }
            let detail = e.to_string();
            let reason = match detail.as_str() {
                "账户已登出或未认证" | "仅允许官方 ChatGPT OAuth 订阅账户" => "login",
                "Codex 正忙，未排队" => "busy",
                "临时原生线程已结束，不可原生恢复，请新建会话" => "expiredThread",
                _ if detail.contains("额度") || detail.contains("消费上限")
                    || detail.starts_with("account/rateLimits/read") => "quota",
                _ if detail.contains("模型") || detail.contains("思考强度") => "model",
                _ => "preflight",
            };
            json!({"notSent":true,"reason":reason})
        })
    }

    #[cfg(test)]
    pub fn execute(&self, req: Request) -> Result<()> {
        self.execute_tracked(req, &mut false, None)
    }

    // Same in-memory fixture path as execute(), with an actual workflow
    // admission. No new IPC or alternate production authorization.
    #[cfg(test)]
    pub(crate) fn execute_synthetic_workflow(&self, req: Request, admission: &mut crate::workflow::Admission) -> Result<()> {
        self.execute_tracked(req, &mut false, Some(admission))
    }

    fn execute_tracked(&self, req: Request, reserved: &mut bool,
        mut admission: Option<&mut crate::workflow::Admission>) -> Result<()> {
        if req.prompt.contains(crate::workflow::HEADER) != admission.is_some() {
            return Err(crate::workflow::CHANGED.into());
        }
        let mut registry = self.registry.try_lock().map_err(|_| "Codex 正忙，未排队")?;
        registry.identify(&req.runtime_id)?;
        let s = registry.connection(req.catalog_epoch)?;
        let (thread, last) = {
            let db = self.db()?;
            db.check_request(&req.request_id, &req.prompt)?;
            (db.thread(req.session)?, db.last_turn(req.session)?)
        };
        if let Some(gate) = admission.as_deref_mut() {
            gate.admit(crate::workflow::Send {
                agent: crate::provider_driver::Provider::Codex,
                session: &req.session.to_string(),
                request: &req.request_id,
                prompt: &req.prompt,
                stamp: &crate::workflow::hash((&req.runtime_id, req.catalog_epoch, &req.model, &req.effort))?,
                destination: crate::workflow::Destination {
                    runtime_id: req.runtime_id.clone(), catalog_epoch: Some(req.catalog_epoch),
                    model: req.model.clone(), effort: req.effort.clone(),
                },
            })?;
        }
        s.events.scope(req.session, &req.request_id);
        s.events.thread = thread.clone();
        s.events.emit("session.checking");
        let prepared = (|| -> Result<_> {
            let p = s.prepare(thread.as_deref(), &req.model, req.effort.as_deref())?;
            if thread.is_some() {
                s.verify_head(&p.thread_id, last.as_deref().ok_or("缺少上次原生轮次")?)?;
                s.events.emit("thread.resumed");
            } else {
                s.events.emit("thread.started");
            }
            let mut db = self.db()?;
            if let Some(gate) = admission.as_deref() {
                gate.before_codex_turn(&db)?;
            }
            // History and project checks can overlap a rolling quota update.
            s.require_current_billing()?;
            let mut reserve = || db.reserve(
                req.session,
                &p.thread_id,
                &req.model,
                p.requested_effort.as_deref(),
                p.effective_effort.as_deref(),
                &req.prompt,
                Some((&req.runtime_id, req.catalog_epoch)),
                Some(&req.request_id),
            );
            let id = if admission.is_some() {
                self.control.reserve_workflow(
                    &req.runtime_id, req.session, &req.request_id, &p.thread_id, reserve,
                )?
            } else {
                reserve()?
            };
            Ok((p, id))
        })();
        let (p, id) = match prepared {
            Ok(pair) => pair,
            Err(e) => {
                s.events.emit("request.rejected");
                registry.close("preflight")?;
                return Err(e);
            }
        };
        *reserved = true;
        s.control = self.control.clone();
        let result = s
            .submit(
                &p.thread_id,
                &req.model,
                p.requested_effort.as_deref(),
                &req.request_id,
                req.prompt.trim(),
                |turn| self.db()?.acknowledge(id, turn),
            )
            .and_then(|(turn, reply)| self.db()?.finish(id, Some((&turn, &reply))));
        let cancelled = self.control.finish()?;
        if cancelled && !s.stop.requested {
            s.stop.requested = true;
            s.events.emit("cancel.requested");
        }
        match result {
            Ok(()) => {
                s.events.emit("turn.completed");
                if cancelled {
                    registry.close("cancel")?;
                } else {
                    ready(s);
                }
                Ok(())
            }
            Err(e) => {
                // Commit uncertainty before releasing ownership. A failed DB write
                // still leaves a pending row that blocks sending across restart.
                let marked = self
                    .db()
                    .map_err(|e| e.into())
                    .and_then(|db| db.finish(id, None));
                let proof = e.downcast_ref::<crate::native::turn_outcome::Unsuccessful>()
                    .filter(|proof| {
                        let b = &proof.binding;
                        marked.is_ok()
                            && b.runtime_id == req.runtime_id && b.session_id == req.session
                            && b.request_id == req.request_id && b.thread_id == p.thread_id
                            && s.events.binding().as_ref() == Some(b)
                            && (!cancelled || (cfg!(windows) && s.stop.terminated))
                    });
                if proof.is_none() {
                    s.events.emit("turn.unknown");
                }
                let reason = if cancelled { "cancel" } else if proof.is_some() { "failure" } else { "unknown" };
                registry.close(reason)?;
                marked?;
                if let Some(proof) = proof {
                    self.db()?.record_unsuccessful(id, proof, cancelled)?;
                    return Err(format!("{e}，请新建会话继续").into());
                }
                Err(format!("{e}，请先核对原生轮次").into())
            }
        }
    }

    pub fn reconcile(&self, runtime: &str, session: i64) -> Result<()> {
        let mut registry = self.registry.try_lock().map_err(|_| "Codex 正忙")?;
        registry.identify(runtime)?;
        let (id, thread, request, known) = self.db()?.unresolved(session)?;
        let s = registry.connection.as_mut().ok_or("连接已失效")?;
        s.events.scope(session, &request);
        s.events.thread = Some(thread.clone());
        s.events.turn = known.clone();
        s.events.emit("reconciliation.started");
        let outcome = s
            .recover(&thread, &request, known.as_deref())
            .and_then(|(turn, reply)| {
                self.db()?.reconcile(id, &turn, &reply)?;
                s.events.turn = Some(turn);
                Ok(())
            });
        if let Err(e) = outcome {
            s.events.emit("reconciliation.blocked");
            registry.close("reconciliation")?;
            return Err(e);
        }
        s.events.emit("reconciliation.completed");
        ready(s);
        Ok(())
    }
}

fn ready(server: &mut Server) {
    server.events.clear();
    server.events.emit("runtime.ready");
}
