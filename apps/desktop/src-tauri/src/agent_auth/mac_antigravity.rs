//! Independent native entitlement required by the Mac ACP transport. The
//! v1 auth/status accounts array is display-only, never a stable subject.
//! No IPC, environment variable or production issuer may populate this from
//! authentication success, model discovery or a usage snapshot.
use super::{AuthAgent, AuthRecord, Host};
use std::collections::BTreeSet;
use std::time::Instant;

#[derive(Clone, PartialEq, Eq)]
pub(crate) struct Identity {
    install: [u8; 32],
    subject: [u8; 32],
    epoch: u64,
}

pub(super) struct Subscription {
    runtime: String,
    identity: Identity,
    allowed: BTreeSet<String>,
    expires: Instant,
    remaining: u32,
    credits_disabled: bool,
    tools_disabled: bool,
}

#[derive(Clone, Copy)]
pub(crate) enum Access<'a> {
    Observe,
    Open,
    Select(&'a str),
    Submit(&'a str),
}

impl Host {
    pub(crate) fn check_agy_subscription(
        &self,
        runtime: &str,
        expected: Option<&Identity>,
        access: Access<'_>,
    ) -> Option<Identity> {
        let mut inner = self.inner.lock().ok()?;
        if self.no_provider || inner.closed || inner.update_holds != 0 || !inner.jobs.is_empty() {
            return None;
        }
        let current = inner.mac_agy.as_mut()?;
        if runtime.is_empty()
            || current.runtime != runtime
            || Instant::now() >= current.expires
            || current.identity.epoch == 0
            || current.identity.install == [0; 32]
            || current.identity.subject == [0; 32]
            || current.allowed.is_empty()
            || expected.is_some_and(|pin| pin != &current.identity)
            || !current.credits_disabled
            || !current.tools_disabled
        {
            return None;
        }
        if !matches!(access, Access::Observe) && current.remaining == 0 {
            return None;
        }
        if let Access::Select(name) | Access::Submit(name) = access {
            if name.is_empty() || !current.allowed.contains(name) {
                return None;
            }
        }
        if let Access::Submit(_) = access {
            expected?;
            current.remaining = current.remaining.checked_sub(1)?;
        }
        Some(current.identity.clone())
    }

    pub(crate) fn revoke_agy_subscription(&self, runtime: &str) {
        if let Ok(mut inner) = self.inner.lock() {
            if inner
                .mac_agy
                .as_ref()
                .is_some_and(|current| current.runtime == runtime)
            {
                inner.mac_agy = None;
                inner
                    .records
                    .insert(AuthAgent::Antigravity.key().into(), AuthRecord::initial());
            }
        }
    }

    // Synthetic peer only. Provider status, including an "authenticated"
    // reply with a personal account, cannot create this proof in any build.
    #[cfg(test)]
    pub(crate) fn synthetic_agy_subscription(
        &self,
        runtime: &str,
        epoch: u64,
        remaining: u32,
        credits_disabled: bool,
    ) {
        self.inner.lock().unwrap().mac_agy = Some(Subscription {
            runtime: runtime.into(),
            identity: Identity {
                install: [1; 32],
                subject: [2; 32],
                epoch,
            },
            allowed: ["gemini-4-neon".into(), "gemini-4-carbon".into()].into(),
            expires: Instant::now() + std::time::Duration::from_secs(60),
            remaining,
            credits_disabled,
            tools_disabled: true,
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn machine_subject_expiry_and_tool_policy_are_separate_from_oauth_or_budget() {
        let host = Host::new(false, false);
        let runtime = "synthetic-stream";
        let model = "gemini-4-neon";
        for invalidate in [
            (|s: &mut Subscription| s.identity.install = [0; 32]) as fn(&mut Subscription),
            |s| s.identity.subject = [0; 32],
            |s| s.identity.epoch = 0,
            |s| s.tools_disabled = false,
            |s| s.credits_disabled = false,
            |s| s.expires = Instant::now(),
            |s| s.allowed.clear(),
            |s| s.remaining = 0,
        ] {
            host.synthetic_agy_subscription(runtime, 1, 1, true);
            let identity = host
                .check_agy_subscription(runtime, None, Access::Open)
                .unwrap();
            invalidate(host.inner.lock().unwrap().mac_agy.as_mut().unwrap());
            assert!(host
                .check_agy_subscription(runtime, Some(&identity), Access::Submit(model))
                .is_none());
        }
        host.synthetic_agy_subscription(runtime, 1, 1, true);
        let identity = host
            .check_agy_subscription(runtime, None, Access::Open)
            .unwrap();
        assert!(host
            .check_agy_subscription(runtime, None, Access::Submit(model))
            .is_none());
        assert!(host
            .check_agy_subscription(runtime, Some(&identity), Access::Submit("paid"))
            .is_none());
        assert!(host
            .check_agy_subscription(runtime, Some(&identity), Access::Submit(model))
            .is_some());
        assert!(host
            .check_agy_subscription(runtime, Some(&identity), Access::Submit(model))
            .is_none());
        assert!(host
            .check_agy_subscription(runtime, Some(&identity), Access::Observe)
            .is_some());
    }
}
