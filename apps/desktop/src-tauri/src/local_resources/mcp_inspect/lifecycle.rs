//! One owner per desktop host. Quit cancels both a pending confirmation
//! and a running exchange. Never wait indefinitely on the main thread.
use super::Check;
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{Receiver, RecvTimeoutError},
        Arc, Condvar, Mutex,
    },
    time::{Duration, Instant},
};

#[derive(Default)]
struct State {
    closing: bool,
    active: Option<Arc<AtomicBool>>,
}

#[derive(Default)]
pub(crate) struct Host {
    state: Mutex<State>,
    idle: Condvar,
}

pub(super) struct Lease<'a> {
    host: &'a Host,
    cancelled: Arc<AtomicBool>,
}

impl Host {
    pub(super) fn begin(&self) -> Check<Lease<'_>> {
        let mut state = self.state.lock().map_err(|_| "busy")?;
        if state.closing || state.active.is_some() {
            return Err("busy");
        }
        let cancelled = Arc::new(AtomicBool::new(false));
        state.active = Some(cancelled.clone());
        Ok(Lease {
            host: self,
            cancelled,
        })
    }

    pub(crate) fn begin_close(&self) -> bool {
        self.close_within(Duration::from_secs(3))
    }

    pub(super) fn close_within(&self, limit: Duration) -> bool {
        let Ok(mut state) = self.state.lock() else {
            return false;
        };
        state.closing = true;
        if let Some(token) = &state.active {
            token.store(true, Ordering::Release);
        }
        let Ok((mut state, _)) = self
            .idle
            .wait_timeout_while(state, limit, |s| s.active.is_some())
        else {
            return false;
        };
        if state.active.is_some() {
            // Refuse the close. The old lease stays cancelled, and still
            // owns the slot until the last finish/marker write has returned.
            state.closing = false;
            return false;
        }
        true
    }

    pub(crate) fn resume(&self) {
        if let Ok(mut state) = self.state.lock() {
            state.closing = false;
        }
    }

    pub(crate) fn active(&self) -> bool {
        self.state.lock().map_or(true, |s| s.active.is_some())
    }
}

impl Lease<'_> {
    pub(super) fn token(&self) -> Arc<AtomicBool> {
        self.cancelled.clone()
    }

    pub(super) fn check(&self) -> Check<()> {
        if self.cancelled.load(Ordering::Acquire) {
            Err("closing")
        } else {
            Ok(())
        }
    }

    pub(super) fn confirmation(&self, rx: Receiver<bool>) -> Check<()> {
        let start = Instant::now();
        loop {
            self.check()?;
            if start.elapsed() >= Duration::from_secs(120) {
                return Err("cancelled");
            }
            match rx.recv_timeout(Duration::from_millis(60)) {
                Ok(true) => return self.check(),
                Ok(false) | Err(RecvTimeoutError::Disconnected) => return Err("cancelled"),
                Err(RecvTimeoutError::Timeout) => {}
            }
        }
    }
}

impl Drop for Lease<'_> {
    fn drop(&mut self) {
        self.cancelled.store(true, Ordering::Release);
        if let Ok(mut state) = self.host.state.lock() {
            state.active = None;
            self.host.idle.notify_all();
        }
    }
}
