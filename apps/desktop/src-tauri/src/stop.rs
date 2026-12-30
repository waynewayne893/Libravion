use crate::Result;
use serde::Deserialize;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Binding {
    pub runtime_id: String,
    pub session_id: i64,
    pub request_id: String,
    pub thread_id: String,
    pub turn_id: String,
}
#[derive(Default, Clone)]
pub struct Control(Arc<Mutex<Option<Owner>>>);

// While awaiting turn/start the host already owns a committed workflow
// reservation, but has no native turn ID. Never invent one for cancellation.
struct Owner {
    runtime: String,
    session: i64,
    request: String,
    thread: String,
    turn: Option<String>,
    workflow: bool,
    cancelled_at: Option<Instant>,
}

impl Owner {
    fn matches(&self, id: &Binding) -> bool {
        self.runtime == id.runtime_id
            && self.session == id.session_id
            && self.request == id.request_id
            && self.thread == id.thread_id
    }
}

impl Control {
    // Called under the same store guard as attach_codex. A racing halt
    // observes either no committed turn, or this exact registered owner.
    pub(crate) fn reserve_workflow<T>(
        &self,
        runtime: &str,
        session: i64,
        request: &str,
        thread: &str,
        reserve: impl FnOnce() -> Result<T>,
    ) -> Result<T> {
        let mut slot = self.0.lock().map_err(|_| "cancel state unavailable")?;
        if slot.is_some()
            || session <= 0
            || [runtime, request, thread]
                .iter()
                .any(|v| v.trim().is_empty())
        {
            return Err("invalid or active workflow owner".into());
        }
        let result = reserve()?;
        *slot = Some(Owner {
            runtime: runtime.into(),
            session,
            request: request.into(),
            thread: thread.into(),
            turn: None,
            workflow: true,
            cancelled_at: None,
        });
        Ok(result)
    }

    pub fn bind(&self, id: Binding) -> Result<()> {
        let mut slot = self.0.lock().map_err(|_| "cancel state unavailable")?;
        if id.turn_id.trim().is_empty() {
            return Err("missing native turn".into());
        }
        if let Some(owner) = slot.as_mut() {
            if !owner.workflow || owner.turn.is_some() || !owner.matches(&id) {
                return Err("active owner".into());
            }
            owner.turn = Some(id.turn_id);
        } else {
            *slot = Some(Owner {
                runtime: id.runtime_id,
                session: id.session_id,
                request: id.request_id,
                thread: id.thread_id,
                turn: Some(id.turn_id),
                workflow: false,
                cancelled_at: None,
            });
        }
        Ok(())
    }

    pub fn request(&self, id: &Binding) -> Result<()> {
        let mut slot = self.0.lock().map_err(|_| "cancel state unavailable")?;
        match slot.as_mut() {
            Some(owner)
                if owner.matches(id)
                    && owner.turn.as_ref() == Some(&id.turn_id)
                    && owner.cancelled_at.is_none() =>
            {
                owner.cancelled_at = Some(Instant::now());
                Ok(())
            }
            _ => Err("轮次不匹配、已结束或已申请取消".into()),
        }
    }

    pub(crate) fn request_workflow_stop(&self, session: &str, request: &str) -> bool {
        let Ok(mut slot) = self.0.lock() else {
            return false;
        };
        let Some(owner) = slot.as_mut() else {
            return false;
        };
        if !owner.workflow
            || owner.session.to_string() != session
            || owner.request != request
            || owner.cancelled_at.is_some()
        {
            return false;
        }
        owner.cancelled_at = Some(Instant::now());
        true
    }

    // A missing turn ID is never a license to interrupt another turn. Bound
    // the wait for the response and fall back to the normal unknown/exit path.
    pub(crate) fn pending_deadline(&self, deadline: Instant) -> Result<Option<Instant>> {
        let slot = self.0.lock().map_err(|_| "cancel state unavailable")?;
        Ok(slot
            .as_ref()
            .filter(|owner| owner.turn.is_none())
            .map(|owner| {
                owner
                    .cancelled_at
                    .map_or(deadline, |at| (at + Duration::from_secs(5)).min(deadline))
            }))
    }

    pub fn requested(&self) -> Result<bool> {
        Ok(self
            .0
            .lock()
            .map_err(|_| "cancel state unavailable")?
            .as_ref()
            .is_some_and(|owner| owner.cancelled_at.is_some()))
    }

    pub fn finish(&self) -> Result<bool> {
        Ok(self
            .0
            .lock()
            .map_err(|_| "cancel state unavailable")?
            .take()
            .is_some_and(|owner| owner.cancelled_at.is_some()))
    }
}

#[derive(Default)]
pub struct Stop {
    pub requested: bool,
    pub deadline: Option<std::time::Instant>,
    pub rpc: Option<u64>,
    pub acknowledged: bool,
    pub terminated: bool,
}
impl Stop {
    pub fn verdict(&self, tree_exited: bool) -> &'static str {
        if tree_exited && self.terminated {
            "stop.confirmed"
        } else {
            "stop.unknown"
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn workflow_intent_needs_the_original_owner_and_cannot_stop_an_ordinary_chat() -> Result<()> {
        let control = Control::default();
        let id = Binding {
            runtime_id: "run".into(),
            session_id: 2,
            request_id: "req".into(),
            thread_id: "thread".into(),
            turn_id: "turn".into(),
        };
        let failed = control.reserve_workflow("run", 2, "req", "thread", || -> Result<()> {
            Err("rolled back".into())
        });
        assert!(failed.is_err());
        assert!(!control.request_workflow_stop("2", "req"));
        control.bind(id.clone())?;
        assert!(!control.request_workflow_stop("2", "req"));
        assert!(!control.finish()?);
        control.reserve_workflow("run", 2, "req", "thread", || Ok(()))?;
        assert!(control.request(&id).is_err());
        assert!(!control.request_workflow_stop("2", "old"));
        assert!(!control.request_workflow_stop("1", "req"));
        assert!(control.request_workflow_stop("2", "req"));
        assert!(!control.request_workflow_stop("2", "req"));
        for stale in [
            Binding {
                runtime_id: "old".into(),
                ..id.clone()
            },
            Binding {
                thread_id: "other".into(),
                ..id.clone()
            },
            Binding {
                request_id: "previous".into(),
                ..id.clone()
            },
            Binding {
                turn_id: String::new(),
                ..id.clone()
            },
            Binding {
                session_id: 1,
                ..id.clone()
            },
        ] {
            assert!(control.bind(stale).is_err());
        }
        assert!(control
            .pending_deadline(Instant::now() + Duration::from_secs(35))?
            .is_some());
        control.bind(id.clone())?;
        assert!(control.pending_deadline(Instant::now())?.is_none());
        assert!(control.requested()?);
        assert!(control.request(&id).is_err());
        assert!(control.finish()?);
        assert!(!control.requested()?);
        Ok(())
    }
}
