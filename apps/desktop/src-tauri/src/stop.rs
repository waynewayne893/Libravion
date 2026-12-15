use crate::Result;
use serde::Deserialize;
use std::sync::{Arc, Mutex};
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
pub struct Control(Arc<Mutex<Option<(Binding, bool)>>>);
impl Control {
    pub fn bind(&self, id: Binding) -> Result<()> {
        let mut slot = self.0.lock().map_err(|_| "cancel state unavailable")?;
        if slot.is_some() {
            return Err("active owner".into());
        }
        *slot = Some((id, false));
        Ok(())
    }
    pub fn request(&self, id: &Binding) -> Result<()> {
        let mut slot = self.0.lock().map_err(|_| "cancel state unavailable")?;
        match slot.as_mut() {
            Some((current, requested)) if current == id && !*requested => {
                *requested = true;
                Ok(())
            }
            _ => Err("轮次不匹配、已结束或已申请取消".into()),
        }
    }
    pub fn requested(&self) -> Result<bool> {
        Ok(self
            .0
            .lock()
            .map_err(|_| "cancel state unavailable")?
            .as_ref()
            .is_some_and(|(_, v)| *v))
    }
    pub fn finish(&self) -> Result<bool> {
        Ok(self
            .0
            .lock()
            .map_err(|_| "cancel state unavailable")?
            .take()
            .is_some_and(|(_, v)| v))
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
