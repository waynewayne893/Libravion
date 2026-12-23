//! DSH live is unavailable without the Windows trust and process controls.
use serde::Deserialize;
use serde_json::Value;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

const UNKNOWN: &str = "DSH Live UNKNOWN：历史任务或退出状态无法核验，已阻止共享工作区操作";

/// No Windows ledger ownership or tree accounting here. Only a proven
/// absence of the entire live directory permits use of a fresh workspace.
/// Inspect every existing component without resolving links or opening SQLite.
fn require_absent(root: &Path) -> Result<(), String> {
    if !root.is_absolute() || root.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err(UNKNOWN.into());
    }
    let mut current = PathBuf::new();
    for component in root.components() {
        current.push(component);
        match current.symlink_metadata() {
            Ok(meta) if meta.is_dir() => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            _ => return Err(UNKNOWN.into()),
        }
    }
    Err(UNKNOWN.into())
}

pub(crate) fn check_workspace(workspace: &Path) -> Result<(), String> {
    require_absent(&workspace.join("dsh-live"))
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
pub enum Request {
    Status {},
    Connect {},
    Disconnect {},
    New {},
    List {},
    Resume {
        id: String,
    },
    Select {
        id: String,
        key: String,
        value: String,
    },
    Send {
        id: String,
        request: String,
        text: String,
    },
    Cancel {
        id: String,
        request: String,
    },
    Reconcile {
        id: String,
    },
}
#[derive(Clone)]
pub struct Host {
    root: PathBuf,
    unknown: std::sync::Arc<AtomicBool>,
}
impl Host {
    pub fn new(root: PathBuf) -> Self {
        let unknown = AtomicBool::new(require_absent(&root).is_err());
        Self {
            root,
            unknown: unknown.into(),
        }
    }
    pub fn check(&self) -> Result<(), String> {
        if require_absent(&self.root).is_err() {
            self.unknown.store(true, Ordering::SeqCst);
        }
        if self.unknown.load(Ordering::SeqCst) {
            Err(UNKNOWN.into())
        } else {
            Ok(())
        }
    }
    pub fn active_tasks(&self) -> Vec<String> {
        self.check().err().into_iter().collect()
    }
    pub fn close(&self) -> bool {
        self.check().is_ok()
    }
    pub fn handle(&self, _: Request, _: impl FnMut(Value)) -> Result<Value, String> {
        Err("DSH live 当前平台不可用".into())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unknown_is_sticky_and_never_confirms_close() {
        let root = crate::app_data::fixture_dir("live");
        let live = root.join("dsh-live");
        let host = Host::new(live.clone());
        assert!(host.active_tasks().is_empty());
        assert!(host.close());
        std::fs::create_dir(&live).unwrap();
        assert_eq!(host.active_tasks(), [UNKNOWN]);
        std::fs::remove_dir(live).unwrap();
        assert!(!host.close());
        assert!(!Host::new(PathBuf::new()).close());
    }

    #[cfg(unix)]
    #[test]
    fn dangling_live_link_and_linked_ancestor_block() {
        let root = crate::app_data::fixture_dir("live-link");
        std::os::unix::fs::symlink(root.join("absent"), root.join("dsh-live")).unwrap();
        assert!(check_workspace(&root).is_err());
        std::os::unix::fs::symlink(&root, root.join("alias")).unwrap();
        assert!(check_workspace(&root.join("alias/fresh")).is_err());
    }

    #[test]
    fn requests_are_denied() {
        let host = Host::new(PathBuf::new());
        assert!(host.handle(Request::Status {}, |_| {}).is_err());
        assert!(host
            .handle(Request::Connect {}, |_| panic!("must not emit"))
            .is_err());
    }
}
