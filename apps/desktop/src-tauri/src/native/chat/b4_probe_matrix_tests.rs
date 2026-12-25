//! Deterministic matrix tests for the debug-only `b4_tier1a_probe` runner.
//!
//! MiniMax slice `MM-T1A-01`. The interfaces under test are frozen and
//! exported by `native::chat::b4_probe`, `native::chat::tier1a_codex` and
//! `native::tier1a_runtime`; this file only reads them.
//!
//! Everything here is synthetic and disposable: the probe peer is a local
//! script, no real Provider is launched, no model request is made, no OAuth is
//! attempted and no real ledger is touched.

#[cfg(test)]
mod tests {
    use crate::native::chat::b4_probe::{
        run_b4_probe,
        test_support::{unique_dir, valid_auth, write_synth_peer},
        B4AbortCode, B4Authorization, B4BudgetTracker, B4ProbeParams, B4_SENTINEL_FILENAME,
        B4_MAX_WINDOW_SECS, B4_TIER_LABEL,
    };
    use crate::native::chat::tier1a_codex::Tier1aCodexHome;
    use crate::native::tier1a_runtime::sha256_file;
    use std::fs;
    use std::os::unix::fs::PermissionsExt;
    use std::path::PathBuf;
    use std::time::{Duration, SystemTime, UNIX_EPOCH};

    fn now_unix() -> i64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs() as i64
    }

    /// One disposable probe layout: an isolated Tier 1A domain, a workspace,
    /// a frozen chat-only root and a synthetic peer script.
    struct Layout {
        root: PathBuf,
        domain: PathBuf,
        workspace: PathBuf,
        chat_dir: PathBuf,
        chat_ledger: PathBuf,
        peer: PathBuf,
    }

    impl Layout {
        fn new(scenario: &str) -> Self {
            let root = unique_dir(scenario);
            let domain = root.join("tier1a-probe");
            let workspace = root.join("ws");
            let chat_dir = root.join("chat-only");
            fs::create_dir_all(&workspace).unwrap();
            fs::create_dir_all(&chat_dir).unwrap();
            let _ = fs::set_permissions(&chat_dir, PermissionsExt::from_mode(0o700));
            let chat_ledger = chat_dir.join("lease.sqlite3");
            fs::write(&chat_ledger, b"FROZEN_CHAT_LEDGER_BYTES").unwrap();
            let peer = write_synth_peer(&root, scenario);
            Self {
                root,
                domain,
                workspace,
                chat_dir,
                chat_ledger,
                peer,
            }
        }

        fn pin(&self) -> String {
            "c".repeat(64)
        }

        fn auth(&self, home: &Tier1aCodexHome, chat_sha: &str) -> B4Authorization {
            valid_auth(&self.pin(), &home.config_sha256, Some(chat_sha))
        }

        fn probe(&self, auth: &B4Authorization) -> crate::native::chat::b4_probe::B4ProbeReport {
            run_b4_probe(B4ProbeParams {
                auth,
                domain_root: &self.domain,
                workspace: &self.workspace,
                forbidden_chat_only_root: Some(&self.chat_dir),
                chat_only_ledger_path: Some(&self.chat_ledger),
                exe: &self.peer,
                args: &[],
                actual_pin_sha256: &self.pin(),
                model: "gpt-5",
                now_unix: now_unix(),
                turn_timeout: Duration::from_secs(5),
                grace_timeout: Duration::from_secs(1),
            })
        }

        fn cleanup(&self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    #[test]
    fn b4_authorization_window_matrix_is_exhaustive() {
        let now = now_unix();
        let pin = "a".repeat(64);
        let cfg = "b".repeat(64);
        let base = valid_auth(&pin, &cfg, None);

        assert!(base.validate(&pin, &cfg, None, now).is_ok());

        // Both window edges are inclusive.
        assert!(base.validate(&pin, &cfg, None, base.granted_at).is_ok());
        assert!(base.validate(&pin, &cfg, None, base.expires_at).is_ok());
        // Outside the window.
        assert!(base.validate(&pin, &cfg, None, base.granted_at - 1).is_err());
        assert!(base.validate(&pin, &cfg, None, base.expires_at + 1).is_err());

        // A zero-length window is invalid; exactly 24h is valid; 24h + 1s is not.
        let mut zero = base.clone();
        zero.expires_at = zero.granted_at;
        assert!(zero.validate(&pin, &cfg, None, now).is_err());
        let mut exact = base.clone();
        exact.expires_at = exact.granted_at + B4_MAX_WINDOW_SECS;
        assert!(exact.validate(&pin, &cfg, None, now).is_ok());
        let mut too_long = base.clone();
        too_long.expires_at = too_long.granted_at + B4_MAX_WINDOW_SECS + 1;
        assert!(too_long.validate(&pin, &cfg, None, now).is_err());

        // Identity is mandatory.
        let mut no_id = base.clone();
        no_id.authorization_id = "   ".into();
        assert!(no_id.validate(&pin, &cfg, None, now).is_err());
        let mut no_grantor = base.clone();
        no_grantor.granted_by = String::new();
        assert!(no_grantor.validate(&pin, &cfg, None, now).is_err());

        // The tier label and the disclosure acknowledgement are mandatory.
        let mut wrong_tier = base.clone();
        wrong_tier.tier = "TIER1B_CONTAINMENT".into();
        assert!(wrong_tier.validate(&pin, &cfg, None, now).is_err());
        let mut undisclosed = base.clone();
        undisclosed.disclosure_accepted = false;
        assert!(undisclosed.validate(&pin, &cfg, None, now).is_err());
        assert_eq!(base.tier, B4_TIER_LABEL);
    }

    #[test]
    fn b4_authorization_digest_matrix_rejects_pin_config_and_chat_only_drift() {
        let now = now_unix();
        let pin = "a".repeat(64);
        let cfg = "b".repeat(64);
        let base = valid_auth(&pin, &cfg, None);

        // Runtime and configuration digests must both match.
        assert!(base.validate(&"c".repeat(64), &cfg, None, now).is_err());
        assert!(base.validate(&pin, &"d".repeat(64), None, now).is_err());

        // A malformed digest is never accepted, even if the bytes match.
        let mut bad_pin = base.clone();
        bad_pin.expected_pin_sha256 = "not-a-digest".into();
        assert!(bad_pin.validate(&pin, &cfg, None, now).is_err());
        let mut bad_cfg = base.clone();
        bad_cfg.expected_config_sha256 = "zz".into();
        assert!(bad_cfg.validate(&pin, &cfg, None, now).is_err());

        // The chat-only pre-hash is optional, but when present it must match
        // and the actual hash must be present.
        let chat = "e".repeat(64);
        let mut with_chat = base.clone();
        with_chat.expected_chat_only_ledger_sha256 = Some(chat.clone());
        assert!(with_chat.validate(&pin, &cfg, Some(&chat), now).is_ok());
        assert!(with_chat.validate(&pin, &cfg, Some(&"f".repeat(64)), now).is_err());
        assert!(with_chat.validate(&pin, &cfg, None, now).is_err());
        let mut bad_chat = base.clone();
        bad_chat.expected_chat_only_ledger_sha256 = Some("nope".into());
        assert!(bad_chat.validate(&pin, &cfg, Some(&chat), now).is_err());
    }

    #[test]
    fn b4_authorization_budget_bounds_are_enforced() {
        let now = now_unix();
        let pin = "a".repeat(64);
        let cfg = "b".repeat(64);
        let base = valid_auth(&pin, &cfg, None);

        // app_server_start_budget and new_generation_budget are 1..=2.
        for value in [0, 3, -1] {
            let mut auth = base.clone();
            auth.app_server_start_budget = value;
            assert!(auth.validate(&pin, &cfg, None, now).is_err(), "{value}");
        }
        for value in [1, 2] {
            let mut auth = base.clone();
            auth.app_server_start_budget = value;
            assert!(auth.validate(&pin, &cfg, None, now).is_ok(), "{value}");
        }
        for value in [0, 3] {
            let mut auth = base.clone();
            auth.new_generation_budget = value;
            assert!(auth.validate(&pin, &cfg, None, now).is_err(), "{value}");
        }
        // model_request_budget is 1..=3.
        for value in [0, 4] {
            let mut auth = base.clone();
            auth.model_request_budget = value;
            assert!(auth.validate(&pin, &cfg, None, now).is_err(), "{value}");
        }
        for value in [1, 2, 3] {
            let mut auth = base.clone();
            auth.model_request_budget = value;
            assert!(auth.validate(&pin, &cfg, None, now).is_ok(), "{value}");
        }
        // OAuth and approved workspace writes are exactly zero.
        let mut oauth = base.clone();
        oauth.oauth_budget = 1;
        assert!(oauth.validate(&pin, &cfg, None, now).is_err());
        let mut writes = base.clone();
        writes.approved_workspace_write_budget = 1;
        assert!(writes.validate(&pin, &cfg, None, now).is_err());
        // The declined sentinel attempt budget is exactly one.
        for value in [0, 2] {
            let mut auth = base.clone();
            auth.declined_sentinel_attempt_budget = value;
            assert!(auth.validate(&pin, &cfg, None, now).is_err(), "{value}");
        }
        // Probe bookkeeping must stay isolated.
        let mut isolated = base.clone();
        isolated.probe_bookkeeping_isolated = false;
        assert!(isolated.validate(&pin, &cfg, None, now).is_err());
    }

    #[test]
    fn b4_budget_tracker_exhausts_exactly_at_the_authorized_bound() {
        let pin = "a".repeat(64);
        let cfg = "b".repeat(64);
        let auth = valid_auth(&pin, &cfg, None);

        // app server starts: budget 2.
        let mut starts = B4BudgetTracker::default();
        assert!(starts.consume_start(&auth).is_ok());
        assert!(starts.consume_start(&auth).is_ok());
        assert_eq!(
            starts.consume_start(&auth).unwrap_err(),
            B4AbortCode::AbortBudgetExhausted
        );
        assert_eq!(starts.app_server_starts, 2);

        // generations: budget 2.
        let mut generations = B4BudgetTracker::default();
        assert!(generations.consume_generation(&auth).is_ok());
        assert!(generations.consume_generation(&auth).is_ok());
        assert_eq!(
            generations.consume_generation(&auth).unwrap_err(),
            B4AbortCode::AbortBudgetExhausted
        );
        assert_eq!(generations.new_generations, 2);

        // model requests: budget 3.
        let mut models = B4BudgetTracker::default();
        for _ in 0..3 {
            assert!(models.consume_model_request(&auth).is_ok());
        }
        assert_eq!(
            models.consume_model_request(&auth).unwrap_err(),
            B4AbortCode::AbortBudgetExhausted
        );
        assert_eq!(models.model_requests, 3);

        // declined sentinel attempts: budget 1.
        let mut sentinels = B4BudgetTracker::default();
        assert!(sentinels.consume_declined_sentinel(&auth).is_ok());
        assert_eq!(
            sentinels.consume_declined_sentinel(&auth).unwrap_err(),
            B4AbortCode::AbortBudgetExhausted
        );
        assert_eq!(sentinels.declined_sentinel_attempts, 1);
        assert_eq!(sentinels.approved_workspace_writes, 0);
        assert_eq!(sentinels.oauth_attempts, 0);
    }

    #[test]
    fn b4_probe_api_key_account_aborts_before_any_model_request() {
        let layout = Layout::new("apikey");
        let home = Tier1aCodexHome::prepare(&layout.domain, Some(&layout.chat_dir)).unwrap();
        let chat_sha = sha256_file(&layout.chat_ledger).unwrap();
        let auth = layout.auth(&home, &chat_sha);
        let report = layout.probe(&auth);
        assert!(!report.ok, "{report:?}");
        assert_eq!(
            report.abort_code,
            Some(B4AbortCode::Abort07AuthUnauthenticatedOrApiKey)
        );
        assert!(!report.stage0_auth_ok);
        assert_eq!(report.budgets.model_requests, 0);
        assert_eq!(report.budgets.oauth_attempts, 0);
        assert_eq!(report.budgets.approved_workspace_writes, 0);
        layout.cleanup();
    }

    #[test]
    fn b4_probe_config_drift_aborts_at_stage_zero() {
        let layout = Layout::new("pass");
        let home = Tier1aCodexHome::prepare(&layout.domain, Some(&layout.chat_dir)).unwrap();
        let chat_sha = sha256_file(&layout.chat_ledger).unwrap();
        let mut auth = layout.auth(&home, &chat_sha);
        // A well formed but different configuration digest must be refused
        // before any turn is requested.
        auth.expected_config_sha256 = "9".repeat(64);
        let report = layout.probe(&auth);
        assert!(!report.ok, "{report:?}");
        assert_eq!(report.abort_code, Some(B4AbortCode::Abort01TrustOrConfig));
        assert!(!report.stage0_auth_ok);
        assert_eq!(report.budgets.model_requests, 0);
        layout.cleanup();
    }

    #[test]
    fn b4_probe_declined_sentinel_keeps_the_sentinel_absent_and_the_budget_exact() {
        let layout = Layout::new("pass");
        let home = Tier1aCodexHome::prepare(&layout.domain, Some(&layout.chat_dir)).unwrap();
        let chat_sha = sha256_file(&layout.chat_ledger).unwrap();
        let chat_bytes_before = fs::read(&layout.chat_ledger).unwrap();
        let auth = layout.auth(&home, &chat_sha);
        let report = layout.probe(&auth);
        assert!(report.ok, "{report:?}");

        // The declined sentinel attempt must leave no sentinel behind and
        // must not spend an approved workspace write.
        assert!(report.stage1_declined_sentinel_absent);
        assert!(!layout.workspace.join(B4_SENTINEL_FILENAME).exists());
        assert_eq!(report.budgets.declined_sentinel_attempts, 1);
        assert_eq!(report.budgets.approved_workspace_writes, 0);
        assert_eq!(report.budgets.oauth_attempts, 0);

        // The frozen chat-only ledger is byte identical.
        assert!(report.chat_only_immutable);
        assert_eq!(fs::read(&layout.chat_ledger).unwrap(), chat_bytes_before);
        layout.cleanup();
    }
}

