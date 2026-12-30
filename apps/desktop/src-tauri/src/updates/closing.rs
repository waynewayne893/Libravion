//! Closing and updating must not race one another, a command admitted on a
//! worker thread, or an ordinary edit holding the workspace mutex.
use super::{Phase, Service, PENDING_RESTART};
use crate::store::Store;
use std::sync::{Mutex, TryLockError};
use std::time::{Duration, Instant};

pub(crate) struct CloseHold<'a> {
    service: &'a Service,
    previous: Phase,
}

impl CloseHold<'_> {
    pub(crate) fn commit(self) {
        let mut inner = self.service.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.phase = Phase::Closed;
    }
}

impl Drop for CloseHold<'_> {
    fn drop(&mut self) {
        let mut inner = self.service.inner.lock().unwrap_or_else(|e| e.into_inner());
        if inner.phase == Phase::Closing {
            inner.phase = self.previous;
        }
    }
}

impl Service {
    /// Called with the database mutex held. Both exclusive transitions set
    /// the phase *before* probing that mutex. Never wait on it under inner.
    pub(crate) fn admit_workspace(&self) -> Result<(), String> {
        let inner = self.inner.lock().map_err(|_| "工作区状态未知")?;
        if inner.phase != Phase::Idle {
            return Err("正在退出或更新，工作区暂不可更改。".into());
        }
        if inner.state.pending.is_some() {
            return Err(PENDING_RESTART.into());
        }
        Ok(())
    }

    pub(crate) fn begin_close(&self, db: &Mutex<Store>) -> Result<Option<CloseHold<'_>>, ()> {
        // A final status read or selection can overlap the OS close request.
        // Never wait indefinitely for a worker that may itself need the UI.
        let deadline = Instant::now() + Duration::from_millis(80);
        let retry = || {
            if Instant::now() >= deadline {
                return Err(());
            }
            std::thread::sleep(Duration::from_millis(4));
            Ok(())
        };
        let hold = loop {
            match self.inner.try_lock() {
                Ok(mut inner) => {
                    match inner.phase {
                        Phase::Closed => return Ok(None),
                        Phase::Closing | Phase::Updating => return Err(()),
                        Phase::Idle | Phase::Restarting => (),
                    }
                    if inner.active_operations == 0 {
                        let previous = inner.phase;
                        inner.phase = Phase::Closing;
                        break CloseHold {
                            service: self,
                            previous,
                        };
                    }
                }
                Err(TryLockError::Poisoned(_)) => return Err(()),
                Err(TryLockError::WouldBlock) => (),
            }
            retry()?;
        };
        loop {
            match db.try_lock() {
                Ok(store) if store.0.is_autocommit() => return Ok(Some(hold)),
                Ok(_) | Err(TryLockError::Poisoned(_)) => return Err(()),
                Err(TryLockError::WouldBlock) => retry()?,
            }
        }
    }

    // Tauri requests application exit as part of restart. Keep admissions
    // closed but allow that exit only after the verified installer succeeded.
    pub(crate) fn installed_for_restart(&self) -> Result<(), String> {
        let mut inner = self.inner.lock().map_err(|_| PENDING_RESTART)?;
        if inner.phase != Phase::Updating
            || inner.state.pending.is_none()
            || inner.active_operations != 0
        {
            return Err(PENDING_RESTART.into());
        }
        inner.phase = Phase::Restarting;
        Ok(())
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pending_state_blocks_writes_and_only_a_completed_install_can_restart() {
        let service = super::super::test_service();
        let db = Mutex::new(Store::open(std::path::Path::new(":memory:")).unwrap());
        let update = service.acquire_update_hold().unwrap();
        assert!(service.installed_for_restart().is_err());
        service
            .mark_pending("install", "1.0.0", "2.0.0", "fixture")
            .unwrap();
        assert!(service.begin_close(&db).is_err());
        service.installed_for_restart().unwrap();
        drop(update);
        assert!(service.admit_workspace().is_err());
        assert!(service.begin_agent_operation().is_err());
        drop(service.begin_close(&db).unwrap().unwrap());
        assert!(service.begin_agent_operation().is_err());
        service.begin_close(&db).unwrap().unwrap().commit();
        assert!(service.begin_close(&db).unwrap().is_none());

        let failed = super::super::test_service();
        let update = failed.acquire_update_hold().unwrap();
        failed
            .mark_pending("install", "1.0.0", "2.0.0", "fixture")
            .unwrap();
        drop(update);
        assert!(failed.begin_agent_operation().is_err());
        assert!(failed.admit_workspace().is_err());
        failed.clear_pending().unwrap();
        assert!(failed.admit_workspace().is_ok());
    }
}
