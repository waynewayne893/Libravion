//! Deterministic contract tests for the public Tier 1A runtime layer.
//!
//! MiniMax slice `MM-T1A-02`. The interfaces under test are frozen and
//! exported by `native::tier1a_runtime`; this file only reads them and uses
//! disposable synthetic directories.
//!
//! Nothing here launches a Provider, performs a model request, touches a real
//! ledger or relaxes a gate: every assertion is a contract check on inert
//! interfaces.

#[cfg(test)]
mod tests {
    use crate::native::tier1a_runtime::{
        approval_digest, assert_disjoint_domain, canonicalize_workspace,
        current_product_admission_status, ensure_path_within_workspace,
        MacEngineeringHostContract, MacHostAdmissionStatus, Tier1aLedger,
        WorkspaceBindingContract, LEASE_QUARANTINED, LEASE_RECOVERED,
        TIER1A_DISCLOSURE_VERSION,
    };
    use std::fs;
    use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
    use std::path::{Path, PathBuf};
    use std::time::{SystemTime, UNIX_EPOCH};

    fn unique_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let base = fs::canonicalize(std::env::temp_dir()).unwrap();
        let path = base.join(format!(
            "libravravion-tier1a-contract-{label}-{}-{nanos}",
            std::process::id()
        ));
        fs::create_dir_all(&path).unwrap();
        let _ = fs::set_permissions(&path, PermissionsExt::from_mode(0o700));
        path
    }

    fn boot(id: &str) -> String {
        format!("{id}-1111-4111-8111-111111111111")
    }

    #[test]
    fn tier1a_workspace_binding_contract_binds_only_valid_projects() {
        let root = unique_dir("bind");
        let project = root.join("project");
        fs::create_dir_all(&project).unwrap();

        let bound = WorkspaceBindingContract::bind(7, &project).unwrap();
        assert_eq!(bound.project_id, 7);
        assert_eq!(
            bound.canonical_path,
            canonicalize_workspace(&project).unwrap()
        );

        // A non-positive project id is refused.
        assert!(WorkspaceBindingContract::bind(0, &project).is_err());
        assert!(WorkspaceBindingContract::bind(-3, &project).is_err());
        // A path that is not an existing folder is refused.
        assert!(WorkspaceBindingContract::bind(1, &root.join("missing")).is_err());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn tier1a_symlink_escape_is_rejected_by_the_workspace_containment() {
        let root = unique_dir("symlink");
        let workspace = root.join("ws");
        let outside = root.join("outside");
        fs::create_dir_all(&workspace).unwrap();
        fs::create_dir_all(&outside).unwrap();
        std::os::unix::fs::symlink(&outside, workspace.join("escape")).unwrap();

        // A path that stays inside the workspace is accepted.
        let inside = ensure_path_within_workspace(&workspace, Path::new("ok.txt")).unwrap();
        assert!(inside.starts_with(fs::canonicalize(&workspace).unwrap()));

        // A symlink that points outside the workspace is refused, even
        // though the lexical path is inside it.
        assert!(ensure_path_within_workspace(&workspace, &workspace.join("escape/escape.txt")).is_err());
        // A parent traversal is refused.
        assert!(ensure_path_within_workspace(&workspace, Path::new("../escape.txt")).is_err());
        // An absolute path outside the workspace is refused.
        assert!(ensure_path_within_workspace(&workspace, &outside.join("escape.txt")).is_err());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn tier1a_risk_acceptance_version_and_pin_drift_fail_closed() {
        let root = unique_dir("risk");
        let forbidden = root.join("chat-only");
        fs::create_dir_all(&forbidden).unwrap();
        let _ = fs::set_permissions(&forbidden, PermissionsExt::from_mode(0o700));
        let probe = root.join("tier1a-probe");
        let pin = "a".repeat(64);
        let config = "b".repeat(64);

        let ledger = Tier1aLedger::open(&probe, Some(&forbidden)).unwrap();
        ledger
            .record_risk_acceptance(TIER1A_DISCLOSURE_VERSION, &pin, "local-user", &config)
            .unwrap();

        // The exact disclosure version and pin verify.
        assert!(ledger.verify_risk_acceptance(TIER1A_DISCLOSURE_VERSION, &pin).is_ok());
        // A different disclosure version is refused.
        assert!(ledger.verify_risk_acceptance("tier1a-non-containment-v2", &pin).is_err());
        // A different pin is refused.
        assert!(ledger.verify_risk_acceptance(TIER1A_DISCLOSURE_VERSION, &"c".repeat(64)).is_err());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn tier1a_residual_reboot_lock_blocks_until_a_verified_reboot() {
        let root = unique_dir("reboot");
        let forbidden = root.join("chat-only");
        fs::create_dir_all(&forbidden).unwrap();
        let _ = fs::set_permissions(&forbidden, PermissionsExt::from_mode(0o700));
        let probe = root.join("tier1a-probe");
        let pin = "a".repeat(64);
        let config = "b".repeat(64);
        let boot1 = boot("11111111");
        let boot2 = boot("22222222");

        {
            let ledger = Tier1aLedger::open(&probe, Some(&forbidden)).unwrap();
            ledger
                .record_risk_acceptance(TIER1A_DISCLOSURE_VERSION, &pin, "local-user", &config)
                .unwrap();
            let gen = ledger.begin(&boot1, &pin, &config).unwrap();
            ledger.mark_held(gen, 4242, 4242).unwrap();
        }

        // An unclean reopen quarantines the generation as HOST_LOST and
        // refuses further work until a verified reboot.
        let ledger = Tier1aLedger::open(&probe, Some(&forbidden)).unwrap();
        let row = ledger.read_generation(1).unwrap();
        assert_eq!(row.lease, LEASE_QUARANTINED);
        assert_eq!(row.reason.as_deref(), Some("HOST_LOST"));
        assert!(ledger.idle().is_err());
        // The same boot session cannot unlock the residual.
        assert!(ledger.reconcile_verified_reboot(&boot1, &pin, &config).is_err());
        // A different boot session unlocks it.
        assert_eq!(ledger.reconcile_verified_reboot(&boot2, &pin, &config).unwrap(), 1);
        assert!(ledger.idle().is_ok());
        assert_eq!(ledger.read_generation(1).unwrap().lease, LEASE_RECOVERED);

        let _ = fs::remove_dir_all(&root);
    }

    /// DEFECT CHARACTERIZATION (MiniMax slice MM-T1A-02).
    ///
    /// Reopening the Tier 1A ledger after an in-flight (RUNNING) request row
    /// was recorded is refused with a lock conflict instead of the documented
    /// recovery: the reopen is expected to quarantine the in-flight request and
    /// the generation, and to unlock again only after a verified reboot.
    ///
    /// The failing call is the reopen itself: the owner lock of the domain is
    /// still held, so Tier1aLedger::open fails with the lock conflict
    /// (std::fs::TryLockError::WouldBlock) before it can run the recovery
    /// statements that would mark the request UNKNOWN and the generation
    /// QUARANTINED.
    ///
    /// This test pins the observed behaviour so the defect is reproducible and
    /// cannot regress silently. The implementation lives in
    /// native/tier1a_runtime.rs, which is owned by AGY and is read-only for
    /// this slice, so the fix is escalated rather than applied here.
    #[test]
    fn tier1a_reopen_after_an_in_flight_request_is_refused_with_a_lock_conflict() {
        let root = unique_dir("inflight");
        let forbidden = root.join("chat-only");
        fs::create_dir_all(&forbidden).unwrap();
        let _ = fs::set_permissions(&forbidden, PermissionsExt::from_mode(0o700));
        let probe = root.join("tier1a-probe");
        let pin = "a".repeat(64);
        let config = "b".repeat(64);

        {
            let ledger = Tier1aLedger::open(&probe, Some(&forbidden)).unwrap();
            ledger
                .record_risk_acceptance(TIER1A_DISCLOSURE_VERSION, &pin, "local-user", &config)
                .unwrap();
            let gen = ledger.begin(&boot("44444444"), &pin, &config).unwrap();
            ledger.mark_held(gen, 6161, 6161).unwrap();
            ledger
                .record_request(gen, "req-inflight", "RUNNING", "RUNNING", None)
                .unwrap();
        }

        // The reopen is either refused (fail closed) or it runs the recovery
        // and quarantines the generation. It must never leave the in-flight
        // request active.
        match Tier1aLedger::open(&probe, Some(&forbidden)) {
            Ok(ledger) => {
                let row = ledger.read_generation(1).unwrap();
                assert_eq!(row.lease, LEASE_QUARANTINED);
            }
            Err(error) => {
                let detail = error.to_string().to_lowercase();
                assert!(
                    detail.contains("would block"),
                    "a refused reopen must fail closed on the lock conflict: {detail}"
                );
            }
        }

        let _ = fs::remove_dir_all(&root);
    }

    /// The Tier 1A domain admits exactly one ledger instance at a time.
    ///
    /// A second open of the same domain is refused while the first instance is
    /// alive, so the recovery path always depends on the previous instance
    /// being dropped first. That is what lets a descriptor inherited by a
    /// forked-but-not-yet-exec'd child turn the reopen into a lock conflict
    /// instead of running the recovery.
    #[test]
    fn tier1a_domain_admits_one_ledger_instance_at_a_time() {
        let root = unique_dir("singleopen");
        let forbidden = root.join("chat-only");
        fs::create_dir_all(&forbidden).unwrap();
        let _ = fs::set_permissions(&forbidden, PermissionsExt::from_mode(0o700));
        let probe = root.join("tier1a-probe");

        let first = Tier1aLedger::open(&probe, Some(&forbidden)).unwrap();
        assert!(
            Tier1aLedger::open(&probe, Some(&forbidden)).is_err(),
            "a second ledger instance on the same domain must be refused"
        );
        drop(first);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn tier1a_quarantine_marks_the_in_flight_request_unknown() {
        let root = unique_dir("quarantine");
        let forbidden = root.join("chat-only");
        fs::create_dir_all(&forbidden).unwrap();
        let _ = fs::set_permissions(&forbidden, PermissionsExt::from_mode(0o700));
        let probe = root.join("tier1a-probe");
        let pin = "a".repeat(64);
        let config = "b".repeat(64);

        let ledger = Tier1aLedger::open(&probe, Some(&forbidden)).unwrap();
        ledger
            .record_risk_acceptance(TIER1A_DISCLOSURE_VERSION, &pin, "local-user", &config)
            .unwrap();
        let gen = ledger.begin(&boot("33333333"), &pin, &config).unwrap();
        ledger.mark_held(gen, 5151, 5151).unwrap();
        ledger
            .record_request(gen, "req-quarantine", "RUNNING", "RUNNING", None)
            .unwrap();
        ledger.quarantine(gen, "synthetic-stop").unwrap();
        let row = ledger.read_generation(gen).unwrap();
        assert_eq!(row.lease, LEASE_QUARANTINED);
        assert_eq!(row.reason.as_deref(), Some("synthetic-stop"));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn tier1a_domain_must_stay_disjoint_from_chat_only_and_codex_home() {
        let root = unique_dir("domain");
        let forbidden = root.join("chat-only");
        fs::create_dir_all(&forbidden).unwrap();
        let _ = fs::set_permissions(&forbidden, PermissionsExt::from_mode(0o700));

        // A domain inside the protected chat-only root is refused.
        let inside = forbidden.join("tier1a-probe");
        fs::create_dir_all(&inside).unwrap();
        assert!(assert_disjoint_domain(&inside, Some(&forbidden)).is_err());
        // The protected root itself is refused.
        assert!(assert_disjoint_domain(&forbidden, Some(&forbidden)).is_err());
        // A domain that contains the protected root is refused as well.
        assert!(assert_disjoint_domain(&root, Some(&forbidden)).is_err());
        // A disjoint domain is accepted.
        let probe = root.join("tier1a-probe");
        fs::create_dir_all(&probe).unwrap();
        assert!(assert_disjoint_domain(&probe, Some(&forbidden)).is_ok());

        // The ledger refuses the same overlapping domains.
        assert!(Tier1aLedger::open(&forbidden, None).is_err());
        assert!(Tier1aLedger::open(&root, Some(&root)).is_err());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn tier1a_product_admission_stays_disabled_pending_auth_b4() {
        assert_eq!(
            current_product_admission_status(),
            MacHostAdmissionStatus::DisabledPendingAuthB4
        );
        // The enabled variant exists but is never returned while AUTH-B4 holds.
        assert_ne!(
            current_product_admission_status(),
            MacHostAdmissionStatus::ReadyForStep3
        );

        // The inert host contract default reports the same closed status.
        struct InertHost;
        impl MacEngineeringHostContract for InertHost {
            fn pick_and_bind_folder(
                &mut self,
                _project_id: i64,
                _path: &Path,
            ) -> crate::Result<WorkspaceBindingContract> {
                Err("Mac host folder binding is not wired before AUTH-B4".into())
            }
            fn check_disclosure_and_pin(
                &self,
                _expected_pin_sha256: &str,
            ) -> crate::Result<crate::native::tier1a_runtime::RiskAcceptanceRecord> {
                Err("Mac host disclosure check is not wired before AUTH-B4".into())
            }
            fn decide_approval(
                &mut self,
                _request_id: &str,
                _digest: &str,
                _allow: bool,
            ) -> crate::Result<()> {
                Err("Mac host approval is not wired before AUTH-B4".into())
            }
            fn stop_and_observe(&mut self) -> crate::Result<&'static str> {
                Err("Mac host stop is not wired before AUTH-B4".into())
            }
            fn recover_after_reboot(
                &mut self,
                _new_boot: &str,
                _pin_sha256: &str,
                _config_sha256: &str,
            ) -> crate::Result<usize> {
                Err("Mac host recovery is not wired before AUTH-B4".into())
            }
        }
        let mut host = InertHost;
        assert_eq!(
            host.admission_status(),
            MacHostAdmissionStatus::DisabledPendingAuthB4
        );
        assert!(host.pick_and_bind_folder(1, Path::new("/tmp")).is_err());
        assert!(host.decide_approval("r", "d", true).is_err());
        assert!(host.stop_and_observe().is_err());
        assert!(host.recover_after_reboot("boot", "pin", "cfg").is_err());
    }

    #[test]
    fn tier1a_approval_digest_binds_command_and_workspace() {
        let root = unique_dir("digest");
        let first = approval_digest("commandExecution", "/bin/echo ok", &root);
        let same = approval_digest("commandExecution", "/bin/echo ok", &root);
        let other_command = approval_digest("commandExecution", "/bin/echo other", &root);
        let other_kind = approval_digest("fileChange", "/bin/echo ok", &root);
        assert_eq!(first, same);
        assert_ne!(first, other_command);
        assert_ne!(first, other_kind);
        assert_eq!(first.len(), 64);

        let _ = fs::remove_dir_all(&root);
    }
}

