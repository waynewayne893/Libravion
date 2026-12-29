// Test-copy-only shell peer, never called by a production launch path.
// Appended only to the throwaway crate by check-macos-account-panel.py.
impl Host {
    pub(crate) fn seed_synthetic_acp_exit_check(&self, width: u32, expected: &Path) {
        use crate::native::darwin_session::ObserveOnlySession;
        assert!(matches!(width, 1024 | 1152 | 1280));
        assert_eq!(self.root, expected.join("workspace-v1/native-preview"));
        std::fs::create_dir_all(&self.root).unwrap();
        let agent = PreviewAgent::Antigravity;
        assert!(self.mac_personal_opt_in(agent).is_none());
        let mut claim = None;
        let script = if width == 1280 {
            r#"read hello; printf '%s\n' '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1,"agentInfo":{"name":"Antigravity ACP Server","version":"1.6.4"}}}'; read eof"#
        } else {
            r#"read hello; /bin/sleep 14 & printf '%s\n' '{"jsonrpc":"2.0","id":1,"error":{"code":-32001,"message":"RAW_SHOULD_NOT_APPEAR"}}'; exit 0"#
        };
        let (session, stdin, stdout, stderr) = ObserveOnlySession::spawn_guarded(
            Path::new("/bin/sh"),
            &["-c", script],
            &[],
            &self.root,
            |child| {
                claim = Some(Claim::arm(&self.root, agent, child)?);
                Ok(())
            },
        )
        .unwrap();
        let opt = mac_personal_acp::OptInEntry {
            enabled: true,
            mode: "personal".into(),
            // Synthetic handshake only. No personal consent ledger is written.
            pinned_fingerprint: "13582618a5470511c1fdecfb77f725757076785defb807e6803a06413e43f926".into(),
            authorized_at: 0,
        };
        let observed = mac_observed_acp::MacObservedAcp::attach(session, stdin, stdout, stderr);
        let result = self.initialize_personal(
            agent,
            opt,
            self.root.to_string_lossy().into_owned(),
            observed,
            "synthetic".into(),
            claim.unwrap(),
            Duration::from_secs(1),
        );
        if width == 1280 {
            let conn = result.unwrap();
            assert_eq!(conn.active().unwrap(), 1);
            // A live peer alone is not usable without the user's ledger.
            self.inner
                .lock()
                .unwrap()
                .connections
                .insert(agent.key().into(), conn);
        } else {
            let failure = result.err().unwrap();
            assert!(
                failure.contains(EXIT_UNKNOWN)
                    && failure.contains("初始化失败")
                    && !failure.contains("RAW_SHOULD")
            );
            assert!(self
                .inner
                .lock()
                .unwrap()
                .unconfirmed_exits
                .contains_key(agent.key()));
        }
    }
}
