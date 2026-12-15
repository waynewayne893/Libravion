use crate::{
    native::{Registry, Server},
    Core, Result,
};
use std::time::Instant;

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
    pub fn execute(&self, req: Request) -> Result<()> {
        let mut registry = self.registry.try_lock().map_err(|_| "Codex 正忙，未排队")?;
        registry.identify(&req.runtime_id)?;
        let s = registry.connection(req.catalog_epoch)?;
        let (thread, last) = {
            let db = self.db()?;
            db.check_request(&req.request_id, &req.prompt)?;
            (db.thread(req.session)?, db.last_turn(req.session)?)
        };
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
            let id = self.db()?.reserve(
                req.session,
                &p.thread_id,
                &req.model,
                p.requested_effort.as_deref(),
                p.effective_effort.as_deref(),
                &req.prompt,
                Some(&req.runtime_id),
                Some(&req.request_id),
            )?;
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
                s.events.emit("turn.unknown");
                registry.close(if cancelled { "cancel" } else { "unknown" })?;
                marked?;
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
    server.touched = Instant::now();
    server.events.clear();
    server.events.emit("runtime.ready");
}
