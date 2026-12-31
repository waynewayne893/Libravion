//! A rolling Codex update is not a replacement for account/rateLimits/read.
//! Keep one positive, full check for one submission only. Detect notifications
//! already decoded by the pipe reader even while the main thread is checking
//! history, reserving a turn or validating project inputs.
use super::{Server, Value};
use serde_json::json;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};

pub(crate) mod agy_usage;
pub(crate) mod evidence;

const UPDATED: &str = "account/rateLimits/updated";
const RETRY: &str = "额度已变化或尚未核验，请重新读取账户与额度。";

#[derive(Default, PartialEq)]
enum Phase {
    #[default]
    Idle,
    Checking,
    Approved,
}

#[derive(Default)]
pub(super) struct Watch {
    changed: Arc<AtomicBool>,
    phase: Phase,
    announced: bool,
}

impl Watch {
    pub(super) fn reader(&self) -> impl Fn(&Value) + Send + 'static {
        let changed = self.changed.clone();
        move |frame| {
            if frame.get("id").is_none()
                && matches!(frame["method"].as_str(), Some(UPDATED | "account/updated"))
            {
                changed.store(true, Ordering::Release);
            }
        }
    }

    pub(super) fn begin(&mut self) {
        self.phase = Phase::Checking;
        self.announced = false;
        self.changed.store(false, Ordering::Release);
    }

    pub(super) fn approve(&mut self) {
        if self.phase == Phase::Checking {
            self.phase = Phase::Approved;
        }
    }

    pub(super) fn finish(&mut self) -> bool {
        self.phase = Phase::Idle;
        !self.changed.load(Ordering::Acquire)
    }
}

impl Server {
    pub(super) fn observe_account_signal(&mut self, frame: &Value) {
        if frame.get("id").is_some() {
            return;
        }
        match frame["method"].as_str() {
            Some("account/updated") => self.revoke_account(),
            Some(UPDATED) => {
                // Also mark frames queued *before* begin() and consumed during
                // the check. No delta can grant permission or restore a cap.
                self.quota.changed.store(true, Ordering::Release);
                #[cfg(target_os = "macos")]
                if let Some(chat) = self.chat.as_mut() {
                    chat.billing_receipt = None;
                }
                // A routine in-turn usage delta need not force a new login or
                // invalidate the timestamped last read. Warn for a restriction,
                // malformed payload, or any update crossing an admission/read.
                let snapshot = &frame["params"]["rateLimits"];
                if self.quota.phase != Phase::Idle
                    || !snapshot.is_object()
                    || !matches!(
                        snapshot["spendControlReached"],
                        Value::Null | Value::Bool(false)
                    )
                    || !snapshot["rateLimitReachedType"].is_null()
                {
                    self.warn_quota_changed();
                }
            }
            _ => {}
        }
    }

    fn warn_quota_changed(&mut self) {
        // The second identity RPC may have completed after the notification.
        // Never retain the positive response it was checking.
        #[cfg(target_os = "macos")]
        if let Some(chat) = self.chat.as_mut() {
            chat.billing_receipt = None;
        }
        if !self.quota.announced && !self.account_revoked {
            self.quota.announced = true;
            self.events
                .data("resource.checked", json!({"reason":"quotaChanged"}));
        }
    }

    pub(crate) fn require_current_billing(&mut self) -> crate::Result<()> {
        self.require_current_account()?;
        if self.quota.phase != Phase::Approved || self.quota.changed.load(Ordering::Acquire) {
            self.warn_quota_changed();
            return Err(RETRY.into());
        }
        Ok(())
    }

    pub(super) fn consume_billing(&mut self) -> crate::Result<()> {
        self.require_current_billing()?;
        if !self.quota.finish() {
            self.warn_quota_changed();
            return Err(RETRY.into());
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests;
