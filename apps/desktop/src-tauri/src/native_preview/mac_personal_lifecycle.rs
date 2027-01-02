//! Lifecycle of the registered personal ACP owner. Kept separate from
//! Windows Jobs, the independent AGY guard and MCP inspection processes.
use super::*;
use mac_personal_acp::ownership::{self, Claim};

// Correlate a user-requested disconnect with the next status within this
// process. This opaque hint may abort a retry. It never authorizes a launch,
// identifies a login, or exposes the fingerprint or grant timestamp.
fn binding_revision(agent: PreviewAgent, grant: &mac_personal_acp::OptInEntry) -> String {
    use std::hash::{BuildHasher, RandomState};
    use std::sync::OnceLock;
    static KEY: OnceLock<RandomState> = OnceLock::new();
    let revision = KEY.get_or_init(RandomState::new).hash_one((
        agent.key(),
        &grant.mode,
        &grant.pinned_fingerprint,
        grant.authorized_at,
    ));
    format!("{revision:016x}")
}

impl Host {
    pub(super) fn open_mac_personal_connection(
        &self,
        agent: PreviewAgent,
        opt: mac_personal_acp::OptInEntry,
    ) -> Result<Connection, String> {
        let (fp, _) = mac_personal_acp::verify_runtime(agent)
            .map_err(|_| "启动前核验失败，请检查本机运行时。")?;
        if fp != opt.pinned_fingerprint {
            return Err("程序版本或摘要已变化，请在「Agent 与账户」重新核验并授权。".into());
        }
        let key = agent.key().to_string();
        let workspace = self.workspace(agent);
        std::fs::create_dir_all(&workspace).map_err(|_| "无法创建本机运行时工作目录。")?;
        let cwd = workspace.to_string_lossy().into_owned();
        {
            let mut inner = self
                .inner
                .lock()
                .map_err(|_| "Native Preview 状态已锁定".to_string())?;
            if inner.closed {
                return Err("工作台已关闭，取消启动 Preview 进程".into());
            }
            *inner.start_attempts.entry(key.clone()).or_insert(0) += 1;
        }
        crate::provider_stats::note_preview_start(&key);
        let (observed, runtime_id, marker) =
            mac_personal_acp::spawn_agent(agent, &opt.mode, &workspace, &self.root)
                .map_err(|_| "本机进程启动或退出记录核验失败，未建立连接。")?;
        self.initialize_personal(agent, opt, cwd, observed, runtime_id, marker, WAIT)
    }

    fn initialize_personal(
        &self,
        agent: PreviewAgent,
        opt: mac_personal_acp::OptInEntry,
        cwd: String,
        observed: mac_observed_acp::MacObservedAcp,
        runtime_id: String,
        marker: Claim,
        wait: Duration,
    ) -> Result<Connection, String> {
        let key = agent.key();
        let filtered = !matches!(agent, PreviewAgent::Dsh);
        let transport = PreviewTransport::MacPersonal {
            inner: Box::new(observed),
            filtered,
            expected_config_echo: None,
        };
        let mut client = AcpClient::new_for_runtime(&runtime_id, transport);
        let fail_mac =
            |mut client: AcpClient<PreviewTransport>, marker: Claim, error: String| -> String {
                client.shutdown();
                // An observed residual always requires a second, explicit
                // ownership check, even if it exited during this close.
                let clean = matches!(client.transport(), PreviewTransport::MacPersonal { inner, .. }
                    if inner.close_evidence().is_some_and(|e| e.may_release_personal_marker()))
                    && marker.finish(&self.root, agent).is_ok();
                let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                inner.reconnect_pending.remove(key);
                inner.manual_disconnect.insert(key.into());
                inner.quota.remove(key);
                inner.mac_failure.insert(key.into(), error.clone());
                if clean {
                    return error;
                }
                inner.unconfirmed_exits.insert(
                    key.into(),
                    UnconfirmedExit {
                        job: OwnedProcess::MacObserved {
                            marker: Box::new(marker),
                            consent: opt.clone(),
                            retained: Some(Box::new(client)),
                        },
                        agy_lock: None,
                    },
                );
                format!("{error} · {EXIT_UNKNOWN}")
            };
        let hello = match client.initialize(wait) {
            Ok(hello) => hello,
            Err(error) => {
                return Err(fail_mac(
                    client,
                    marker,
                    format!("ACP 初始化失败：{}", protocol(error)),
                ));
            }
        };
        if hello.protocol_version != 1 {
            return Err(fail_mac(
                client,
                marker,
                "该 Agent 未声明 ACP protocolVersion=1；Preview 未建立".into(),
            ));
        }
        // Consent is for one pinned release. Another allowlisted version
        // or product must not supply its session list or model catalog.
        if agent == PreviewAgent::Antigravity
            && (hello.agent_name != "Antigravity ACP Server"
                || !crate::mac_environment::antigravity::matches_bound_version(
                    &opt.pinned_fingerprint,
                    &hello.agent_version,
                )
                || !hello.session_close
                || !client.supports_agent_auth("oauth-personal"))
        {
            return Err(fail_mac(
                client,
                marker,
                "ACP 版本核验失败，产品或版本与已授权的 Antigravity 程序不一致。".into(),
            ));
        }
        if matches!(agent, PreviewAgent::Dsh | PreviewAgent::MiniMaxCode) && !(hello.session_resume || hello.load_session) {
            return Err(fail_mac(
                client,
                marker,
                "该 Agent 未声明 session/resume 或 session/load 能力。".into(),
            ));
        }
        // Honor the negotiated account signal before looking at private session
        // metadata or probing a model. Authentication alone never proves billing.
        let auth = match client.auth_status(wait) {
            Ok(status) => status,
            Err(error) => return Err(fail_mac(
                client, marker, format!("读取原生登录状态失败：{}", protocol(error)),
            )),
        };
        let (present, needs_login) = if auth == AcpAuthStatus::Unauthenticated {
            (BTreeSet::new(), true)
        } else if hello.session_list {
            match list_native_optional(&mut client, &cwd) {
                Ok(pair) => pair,
                Err(error) => {
                    return Err(fail_mac(
                        client,
                        marker,
                        format!("读取 ACP 会话列表失败：{error}"),
                    ))
                }
            }
        } else {
            (BTreeSet::new(), false)
        };
        let (catalog, auth_state) = if needs_login {
            (None, PreviewAuthState::NeedsLogin)
        } else {
            self.probe_connection_catalog(agent, &mut client, &hello, &cwd)
        };
        if !client.transport().mac_personal_is_open() {
            return Err(fail_mac(
                client,
                marker,
                "ACP 握手后进程状态无法确认，未建立连接。".into(),
            ));
        }
        Ok(Connection {
            client,
            job: OwnedProcess::MacObserved {
                marker: Box::new(marker),
                consent: opt,
                retained: None,
            },
            agy_lock: None,
            hello,
            catalog,
            auth_state,
            login_at_connect: match auth {
                AcpAuthStatus::Authenticated if !needs_login && auth_state != PreviewAuthState::NeedsLogin => Some(true),
                AcpAuthStatus::Unauthenticated => Some(false),
                _ => None,
            },
            runtime_id,
            cwd,
            present,
            open: BTreeSet::new(),
            minimax_proofs: BTreeMap::new(),
            blocked: false,
            block_reason: None,
        })
    }

    pub(super) fn holds_mac_process(inner: &Inner) -> bool {
        inner.connections.values().any(|c| matches!(c.job, OwnedProcess::MacObserved { .. }))
    }

    #[cfg(test)]
    fn mac_personal_update_blocked(&self) -> bool {
        self.inner.try_lock().map_or(true, |inner| Self::holds_mac_process(&inner))
    }

    fn unowned_record(&self, agent: PreviewAgent) -> Option<PathBuf> {
        if mac_personal_acp::marker_exists(&self.root, agent) {
            return Some(self.root.clone());
        }
        let legacy = self.mac_opt_in_root()?.join("mac-personal-acp");
        mac_personal_acp::marker_exists(&legacy, agent).then_some(legacy)
    }

    pub(super) fn reconcile_exit(
        &self,
        inner: &mut Inner,
        agent: PreviewAgent,
        ticket: &str,
    ) -> Result<(), String> {
        let key = agent.key();
        if inner.closed
            || inner.store_error.is_some()
            || inner.connecting.contains(key)
            || inner.connections.contains_key(key)
            || inner.unconfirmed_exits.contains_key(key)
            || self.active.lock().map_or(true, |turn| turn.is_some())
        {
            return Err(EXIT_UNKNOWN.into());
        }
        let root = self.unowned_record(agent).ok_or(EXIT_UNKNOWN)?;
        ownership::reconcile(&root, agent, ticket)?;
        inner.reconnect_pending.remove(key);
        inner.manual_disconnect.insert(key.into());
        inner.quota.remove(key);
        Ok(())
    }

    // A replacement preference must not transfer a running session, or even
    // select a different program to verify while recovering the original owner.
    pub(super) fn mac_owner_grant(
        &self,
        inner: &Inner,
        agent: PreviewAgent,
    ) -> Option<mac_personal_acp::OptInEntry> {
        let opt = self.mac_personal_opt_in(agent)?;
        let key = agent.key();
        let original = inner
            .connections
            .get(key)
            .map(|c| &c.job)
            .or_else(|| inner.unconfirmed_exits.get(key).map(|exit| &exit.job));
        match original {
            Some(OwnedProcess::MacObserved { consent, .. }) if consent != &opt => None,
            _ => Some(opt),
        }
    }

    // Never call connect, disconnect, quit, auth, or quota discovery from this projection.
    pub(super) fn mac_lifecycle(
        &self,
        inner: &Inner,
        agent: PreviewAgent,
        installed: impl FnOnce(&mac_personal_acp::OptInEntry) -> bool,
    ) -> Option<Value> {
        let key = agent.key();
        let owned = inner
            .unconfirmed_exits
            .get(key)
            .and_then(|exit| match &exit.job {
                OwnedProcess::MacObserved { retained, .. } => retained.as_deref(),
                _ => None,
            });
        let current = inner
            .connections
            .get(key)
            .filter(|c| matches!(c.job, OwnedProcess::MacObserved { .. }));
        let failure = inner.mac_failure.get(key);
        let opt = self.mac_owner_grant(inner, agent);
        let mut authorized = opt.is_some();
        let mut view = if inner.connecting.contains(key)
            && (authorized || owned.is_some() || mac_personal_acp::marker_exists(&self.root, agent))
        {
            json!({"phase":"connecting"})
        } else if let Some(client) = owned.or_else(|| current.map(|c| &c.client)) {
            let transport = client.transport();
            let eligible = current.is_some_and(|c| !c.blocked)
                && authorized
                && !self.exit_unconfirmed(inner, key)
                && transport.mac_personal_is_open();
            let verified = eligible && opt.as_ref().is_some_and(installed);
            // A program check can outlive both the consent and the process.
            // Re-read the grant before exporting any negotiated fields.
            if eligible {
                authorized = self.mac_personal_opt_in(agent) == opt;
            }
            let phase = if verified && authorized && transport.mac_personal_is_open() {
                "connected"
            } else if transport.mac_personal_exit_confirmed() == Some(true) {
                "settled"
            } else if matches!(transport,PreviewTransport::MacPersonal {inner,..} if inner.running()==Some(true))
            {
                "owned"
            } else {
                "unconfirmed"
            };
            json!({"phase":phase})
        } else if let Some(root) = self.unowned_record(agent) {
            json!(ownership::review(&root, agent))
        } else if self.exit_unconfirmed(inner, key) {
            json!({"phase":"unknown"})
        } else if failure.is_some() {
            json!({"phase":"failed"})
        } else if authorized {
            json!({"phase":"idle"})
        } else {
            return None;
        };
        view["authorized"] = json!(authorized);
        if let Some(grant) = opt.filter(|_| authorized) {
            view["bindingRevision"] = json!(binding_revision(agent, &grant));
            view["profile"] = json!(grant.mode);
            // Only disclose the public release label, never a path or digest.
            if let Some(version) = mac_personal_acp::pinned_release(agent, &grant.pinned_fingerprint) {
                view["approvedVersion"] = json!(version);
            }
        }
        if let Some(reason) = failure {
            view["failure"] = json!(reason);
        }
        Some(view)
    }

    // The compatibility IPC must not mistake a live process for an authorized
    // session. Only a matching live grant needs an installed-program check.
    pub(super) fn project_personal_status(&self, status: Value) -> crate::Ipc<Value> {
        self.project_personal_status_with(status, |agent, grant| {
            mac_personal_acp::verify_runtime(agent)
                .is_ok_and(|(digest, _)| digest == grant.pinned_fingerprint)
        })
    }

    fn project_personal_status_with(
        &self,
        mut status: Value,
        installed: impl Fn(PreviewAgent, &mac_personal_acp::OptInEntry) -> bool,
    ) -> crate::Ipc<Value> {
        let inner = self.inner.try_lock().map_err(|_| "正在核对本机进程。")?;
        for agent in ALL_PREVIEW_AGENTS {
            let Some(view) = self.mac_lifecycle(&inner, agent, |opt| installed(agent, opt)) else {
                continue;
            };
            let row = &mut status["agents"][agent.key()];
            let connected = view["phase"] == "connected";
            row["connected"] = json!(connected);
            row["exitUnconfirmed"] = json!(!matches!(
                view["phase"].as_str(),
                Some("idle" | "failed" | "connected" | "connecting")
            ));
            row["macLifecycle"] = view;
            // The old IPC owner cannot supply session or model evidence for
            // this host. Only return negotiated fields for a current connection.
            for field in [
                "runtimeId",
                "version",
                "sessionId",
                "model",
                "effort",
                "supportsResume",
                "supportsClose",
            ] {
                row[field] = Value::Null;
            }
            if let Some(c) = inner.connections.get(agent.key()).filter(|_| connected) {
                row["runtimeId"] = json!(c.runtime_id);
                row["version"] = json!(c.hello.agent_version);
                row["supportsResume"] = json!(c.hello.session_list && (c.hello.session_resume || c.hello.load_session));
                row["supportsClose"] = json!(c.hello.session_close);
            }
        }
        Ok(status)
    }

    // One host owns runtime authorization and the connect slot. Never retain
    // this guard while prompting the user.
    pub(super) fn while_mac_idle<T>(
        &self,
        agent: PreviewAgent,
        op: impl FnOnce() -> crate::Ipc<T>,
    ) -> crate::Ipc<T> {
        let inner = self
            .inner
            .try_lock()
            .map_err(|_| "正在检查本机进程，请稍后再试。")?;
        let key = agent.key();
        if inner.closed
            || inner.connections.contains_key(key)
            || inner.connecting.contains(key)
            || self.exit_unconfirmed(&inner, key)
        {
            return Err("请先断开本机运行时并核对退出状态，再更改授权。".into());
        }
        op()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::native::darwin_session::ObserveOnlySession;

    const AGENT: PreviewAgent = PreviewAgent::Antigravity;
    // The fixture pins the reviewed 1.6.4 digest, without reading a client.
    const PIN: &str = "13582618a5470511c1fdecfb77f725757076785defb807e6803a06413e43f926";
    const GOOD: &str = r#"read hello; printf '%s\n' '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1,"agentInfo":{"name":"Antigravity ACP Server","version":"1.6.4"}}}'; read eof"#;

    fn isolated() -> (tempfile::TempDir, Host) {
        let data = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
        let root = data.path().join("native-preview");
        std::fs::create_dir_all(&root).unwrap();
        let host = Host::new(root).with_mac_opt_in_root(data.path().to_path_buf());
        (data, host)
    }

    fn synthetic(host: &Host, script: &str, wait: Duration) -> Result<Connection, String> {
        let mut claim = None;
        let (session, stdin, stdout, stderr) = ObserveOnlySession::spawn_guarded(
            Path::new("/bin/sh"),
            &["-c", script],
            &[],
            &host.root,
            |child| {
                claim = Some(Claim::arm(&host.root, AGENT, child)?);
                Ok(())
            },
        )
        .unwrap();
        let opt = mac_personal_acp::OptInEntry {
            enabled: true,
            mode: "personal".into(),
            pinned_fingerprint: PIN.into(),
            authorized_at: 1,
        };
        let observed = mac_observed_acp::MacObservedAcp::attach(session, stdin, stdout, stderr);
        host.initialize_personal(
            AGENT,
            opt,
            host.root.to_string_lossy().into_owned(),
            observed,
            "synthetic".into(),
            claim.unwrap(),
            wait,
        )
    }

    fn status(host: &Host) -> Value {
        let snap = host.handle(Request::Status {}, |_| {}).unwrap();
        assert_ne!(snap["reconnectPending"], true);
        snap["agents"][AGENT.key()].clone()
    }

    #[test]
    fn negotiated_signed_out_connection_skips_history_and_catalog() {
        let (_data, host) = isolated();
        let script = GOOD.replace(
            r#""version":"1.6.4"}}"#,
            r#""version":"1.6.4"},"agentCapabilities":{"auth":{"status":{}},"sessionCapabilities":{"list":{},"close":{}}}}"#,
        ).replace("read eof", r#"read status
            case "$status" in *auth/status*) ;; *) exit 2 ;; esac
            printf '%s\n' '{"jsonrpc":"2.0","id":2,"result":{"state":"unauthenticated"}}'
            read eof"#);
        let mut conn = synthetic(&host, &script, Duration::from_secs(2)).unwrap();
        assert_eq!(conn.auth_state, PreviewAuthState::NeedsLogin);
        assert_eq!(conn.login_at_connect, Some(false));
        assert!(conn.catalog.is_none() && conn.present.is_empty());
        assert!(host.stop_connection(AGENT.key(), &mut conn));
    }

    #[test]
    fn signed_in_without_close_reports_login_but_does_not_create_a_probe_session() {
        let (_data, host) = isolated();
        let script = GOOD.replace(
            r#""version":"1.6.4"}}"#,
            r#""version":"1.6.4"},"agentCapabilities":{"auth":{"status":{}},"sessionCapabilities":{}}}"#,
        ).replace("read eof", r#"read status
            case "$status" in *auth/status*) ;; *) exit 2 ;; esac
            printf '%s\n' '{"jsonrpc":"2.0","id":2,"result":{"state":"authenticated","account":{"email":"private@example.invalid"}}}'
            read eof"#);
        let mut conn = synthetic(&host, &script, Duration::from_secs(2)).unwrap();
        assert_eq!(conn.auth_state, PreviewAuthState::Unknown);
        assert_eq!(conn.login_at_connect, Some(true));
        assert!(conn.catalog.is_none() && conn.present.is_empty());
        assert!(host.stop_connection(AGENT.key(), &mut conn));
    }

    #[test]
    fn known_but_different_release_cannot_reuse_mac_consent() {
        for script in [
            GOOD.replace("1.6.4", "1.6.2"),
            GOOD.replace("1.6.4", "1.6.3"),
            GOOD.replace("1.6.4", " 1.6.4 "),
            GOOD.replace("Antigravity ACP Server", "OTHER_PRIVATE"),
        ] {
            let (_data, host) = isolated();
            let rejected = synthetic(&host, &script, Duration::from_secs(1));
            assert!(rejected.is_err(), "wrong release or identity was admitted");
            let view = status(&host);
            assert!(!view.to_string().contains("OTHER_PRIVATE"));
            assert_eq!(view["connected"], false);
            assert!(view["next"].is_null());
            assert!(!mac_personal_acp::marker_exists(&host.root, AGENT));
        }
    }

    #[test]
    fn handshake_stage_is_preserved_without_raw_rpc_version_or_credentials() {
        let cases = [
            (
                r#"read hello; printf '%s\n' '{"jsonrpc":"2.0","id":1,"error":{"code":-32001,"message":"FAKE_PRIVATE"}}'; read eof"#,
                "ACP 初始化失败",
            ),
            (
                r#"read hello; printf '%s\n' '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1,"agentInfo":{"version":"FAKE_PRIVATE"}}}'; read eof"#,
                "版本核验失败",
            ),
            (
                r#"read hello; printf '%s\n' '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1,"agentInfo":{"name":"Antigravity ACP Server","version":"1.6.4"},"agentCapabilities":{"sessionCapabilities":{"list":{}}}}}'; read list; printf '%s\n' '{"jsonrpc":"2.0","id":2,"error":{"code":-32603,"message":"FAKE_PRIVATE"}}'; read eof"#,
                "会话列表失败",
            ),
            ("read hello; read eof", "超时"),
        ];
        for (script, stage) in cases {
            let (_data, host) = isolated();
            let err = synthetic(&host, script, Duration::from_millis(500))
                .err()
                .unwrap();
            assert!(err.contains(stage), "{err}");
            assert!(!err.contains("FAKE_PRIVATE"));
            assert!(!mac_personal_acp::marker_exists(&host.root, AGENT));
            let view = status(&host);
            assert_eq!(view["macLifecycle"]["phase"], "failed");
            assert_eq!(view["macLifecycle"]["failure"], err);
            assert!(!view.to_string().contains("FAKE_PRIVATE"));
            assert_eq!(view["connected"], false);
            assert!(view["next"].is_null());
            assert!(host.active_tasks().is_empty());
        }
    }

    #[test]
    fn failed_initialize_keeps_observer_until_helper_exits_and_user_confirms() {
        let (_data, host) = isolated();
        let script = r#"read hello; /bin/sleep 2 & printf '%s\n' '{"jsonrpc":"2.0","id":1,"result":{}}'; exit 0"#;
        let err = synthetic(&host, script, Duration::from_secs(1))
            .err()
            .unwrap();
        assert!(err.contains(EXIT_UNKNOWN), "{err}");
        let key = AGENT.key();
        let before = status(&host);
        assert!(matches!(before["macLifecycle"]["phase"].as_str(), Some("unconfirmed" | "settled")));
        assert_eq!(before["connected"], false);
        assert_eq!(before["safeToStart"], false);
        assert_eq!(before["blocked"], true);
        assert!(before["next"].is_null());
        assert!(!host.active_tasks().is_empty());
        assert!(host
            .while_mac_idle::<()>(AGENT, || panic!("must not grant"))
            .is_err());
        assert!(host
            .handle(Request::Connect { agent: AGENT }, |_| {})
            .is_err());
        assert!(host
            .inner
            .lock()
            .unwrap()
            .unconfirmed_exits
            .contains_key(key));
        assert!(mac_personal_acp::marker_exists(&host.root, AGENT));
        let until = Instant::now() + Duration::from_secs(6);
        while status(&host)["macLifecycle"]["phase"] != "settled" && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(40));
        }
        assert_eq!(status(&host)["macLifecycle"]["phase"], "settled");
        assert!(
            mac_personal_acp::marker_exists(&host.root, AGENT),
            "status never releases"
        );
        assert!(!host.active_tasks().is_empty());
        host.handle(Request::Disconnect { agent: AGENT }, |_| {})
            .unwrap();
        assert!(!mac_personal_acp::marker_exists(&host.root, AGENT));
        assert!(host.active_tasks().is_empty());
        assert!(host.inner.lock().unwrap().unconfirmed_exits.is_empty());
        assert_eq!(status(&host)["startAttempts"], before["startAttempts"]);
        assert_eq!(status(&host)["macLifecycle"]["phase"], "failed");
    }

    #[test]
    fn retained_live_owner_is_never_a_connection_or_relaunched_by_status() {
        let (_data, host) = isolated();
        let conn = synthetic(&host, GOOD, Duration::from_secs(1)).unwrap();
        assert_eq!(conn.active().unwrap(), 1);
        let mut job = conn.job;
        let OwnedProcess::MacObserved { retained, .. } = &mut job else {
            panic!()
        };
        *retained = Some(Box::new(conn.client));
        let key = AGENT.key();
        host.inner.lock().unwrap().unconfirmed_exits.insert(
            key.into(),
            UnconfirmedExit {
                job,
                agy_lock: None,
            },
        );
        for _ in 0..3 {
            let state = status(&host);
            assert_eq!(state["macLifecycle"]["phase"], "owned");
            assert_eq!(state["safeToStart"], false);
            assert_eq!(state["connected"], false);
            assert!(state["next"].is_null());
            assert!(state["macLifecycle"]["ticket"].is_null());
            assert!(host
                .handle(Request::Connect { agent: AGENT }, |_| {})
                .is_err());
            assert_eq!(state["startAttempts"], 0);
        }
        assert!(host
            .handle(
                Request::ReconcileExit {
                    agent: AGENT,
                    ticket: "a".repeat(64)
                },
                |_| {}
            )
            .is_err());
        assert_eq!(status(&host)["macLifecycle"]["phase"], "owned");
        host.handle(Request::Disconnect { agent: AGENT }, |_| {})
            .unwrap();
        assert!(host.active_tasks().is_empty());
        assert!(!mac_personal_acp::marker_exists(&host.root, AGENT));
        assert!(host.while_mac_idle(AGENT, || Ok(())).is_ok());
    }

    #[test]
    fn legacy_host_and_primary_owner_require_the_scoped_ticket_never_a_pid() {
        for legacy in [false, true] {
            let (data, host) = isolated();
            let root = if legacy {
                data.path().join("mac-personal-acp")
            } else {
                host.root.clone()
            };
            drop(mac_personal_acp::acquire_marker(&root, AGENT).unwrap());
            let before = status(&host);
            assert_eq!(before["macLifecycle"]["phase"], "witness");
            let ticket = before["macLifecycle"]["ticket"].as_str().unwrap();
            assert_eq!(ticket.len(), 64);
            assert!(serde_json::from_value::<Request>(json!({
                "op":"reconcileExit","agent":"antigravity","ticket":ticket,"pid":42
            }))
            .is_err());
            let req = serde_json::from_value::<Request>(json!({
                "op":"reconcileExit","agent":"antigravity","ticket":ticket
            }))
            .unwrap();
            let after = host.handle(req, |_| {}).unwrap();
            assert_eq!(
                after["agents"][AGENT.key()]["macLifecycle"]["phase"],
                "reboot"
            );
            assert!(host
                .handle(
                    Request::ReconcileExit {
                        agent: AGENT,
                        ticket: ticket.into()
                    },
                    |_| {}
                )
                .is_err());
            assert!(host
                .handle(Request::Connect { agent: AGENT }, |_| {})
                .is_err());
            assert!(host
                .handle(Request::Disconnect { agent: AGENT }, |_| {})
                .is_err());
            assert!(host.while_mac_idle(AGENT, || Ok(())).is_err());
            assert!(mac_personal_acp::marker_exists(&root, AGENT));
            assert_ne!(status(&host)["safeToStart"], true);
            assert!(!host.active_tasks().is_empty());
        }
    }

    fn write_consent(data: &Path, consent: &mac_personal_acp::OptInEntry) {
        let path = data.join(".mac-personal-acp-opt-in.json");
        let entry = json!({"schema":1, "agents":{AGENT.key():consent}});
        std::fs::write(path, serde_json::to_vec(&entry).unwrap()).unwrap();
    }

    #[test]
    fn revision_is_stable_only_for_the_original_program_profile_and_grant() {
        let (data, host) = isolated();
        let grant = mac_personal_acp::OptInEntry {
            enabled: true,
            mode: "personal".into(),
            pinned_fingerprint: PIN.into(),
            authorized_at: 1,
        };
        let key = binding_revision(AGENT, &grant);
        assert_eq!(key.len(), 16);
        assert_ne!(binding_revision(PreviewAgent::Dsh, &grant), key);
        write_consent(data.path(), &grant);
        let lifecycle = || host.mac_lifecycle(&host.inner.lock().unwrap(), AGENT, |_| {
            panic!("no program check while idle")
        }).unwrap();
        let idle = lifecycle();
        assert_eq!(idle["phase"], "idle");
        assert_eq!(idle["bindingRevision"], key);
        assert!(!idle.to_string().contains(PIN));
        assert!(idle.get("authorizedAt").is_none());
        assert_eq!(lifecycle(), idle);
        let mut renewed = grant.clone();
        renewed.authorized_at += 1;
        write_consent(data.path(), &renewed);
        assert_ne!(lifecycle()["bindingRevision"], key);
        let mut moved = grant.clone();
        moved.mode = "isolated".into();
        assert_ne!(binding_revision(AGENT, &moved), key);
        let mut changed = grant;
        changed.pinned_fingerprint.push('1');
        assert_ne!(binding_revision(AGENT, &changed), key);
    }

    #[test]
    fn live_owner_without_the_original_consent_is_only_available_for_disconnect() {
        let (data, host) = isolated();
        let key = AGENT.key();
        let conn = synthetic(&host, GOOD, Duration::from_secs(1)).unwrap();
        let OwnedProcess::MacObserved { consent, .. } = &conn.job else {
            panic!()
        };
        let original = consent.clone();
        host.inner
            .lock()
            .unwrap()
            .connections
            .insert(key.into(), conn);
        let mut changed = original.clone();
        changed.authorized_at += 1;
        let mut mode = original.clone();
        mode.mode = "isolated".into();
        let mut digest = original.clone();
        digest.pinned_fingerprint = "new-runtime".into();
        let mut disabled = original.clone();
        disabled.enabled = false;
        for grant in [
            None,
            Some(changed),
            Some(mode),
            Some(digest),
            Some(disabled),
        ] {
            if let Some(grant) = grant {
                write_consent(data.path(), &grant);
            }
            let legacy = mac_personal_acp::MacPersonalAcpHost::new();
            let raw = legacy.status(data.path(), &data.path().join("mac-personal-acp"));
            let projected = host.project_personal_status(raw).unwrap();
            let row = &projected["agents"][key];
            assert_eq!(
                row["connected"], false,
                "process ownership alone is not a connection"
            );
            assert_eq!(row["exitUnconfirmed"], true);
            assert_eq!(row["macLifecycle"]["phase"], "owned");
            assert_eq!(row["macLifecycle"]["authorized"], false);
            assert!(row["macLifecycle"].get("bindingRevision").is_none());
            for field in [
                "runtimeId",
                "version",
                "sessionId",
                "model",
                "effort",
                "supportsResume",
                "supportsClose",
            ] {
                assert!(row[field].is_null(), "{field}");
            }
            let state = host.inner.lock().unwrap();
            assert!(host.mac_owner_grant(&state, AGENT).is_none());
            let shown = host.agent_view(&state, AGENT, json!({"available": true}));
            assert_eq!(shown["macLifecycle"], row["macLifecycle"]);
            assert_eq!(shown["connected"], false);
            assert_eq!(shown["safeToStart"], false);
            assert_eq!(shown["authState"], "unknown");
            assert!(shown["runtime"].is_null() && shown["next"].is_null());
            assert_eq!(state.connections[key].active().unwrap(), 1);
            drop(state);
            let actual = status(&host);
            assert_eq!(actual["macLifecycle"], row["macLifecycle"]);
            assert_eq!(actual["safeToStart"], false);
            assert_eq!(actual["blocked"], true);
            assert!(host.mac_personal_update_blocked());
            assert!(host.while_mac_idle(AGENT, || Ok(())).is_err());
            assert!(mac_personal_acp::marker_exists(&host.root, AGENT));
        }
        host.handle(Request::Disconnect { agent: AGENT }, |_| {})
            .unwrap();
        assert!(!host.mac_personal_update_blocked());
        assert!(!mac_personal_acp::marker_exists(&host.root, AGENT));
    }

    #[test]
    fn changed_grant_during_install_check_cannot_publish_old_runtime_metadata() {
        let (data, host) = isolated();
        let key = AGENT.key();
        let conn = synthetic(&host, GOOD, Duration::from_secs(1)).unwrap();
        let OwnedProcess::MacObserved { consent, .. } = &conn.job else {
            panic!()
        };
        write_consent(data.path(), consent);
        host.inner
            .lock()
            .unwrap()
            .connections
            .insert(key.into(), conn);
        let legacy = mac_personal_acp::MacPersonalAcpHost::new();
        let raw = legacy.status(data.path(), &data.path().join("mac-personal-acp"));
        let status = host
            .project_personal_status_with(raw, |agent, grant| {
                assert_eq!(agent, AGENT);
                let mut changed = grant.clone();
                changed.authorized_at += 1;
                write_consent(data.path(), &changed);
                true
            })
            .unwrap();
        let row = &status["agents"][key];
        assert_eq!(row["connected"], false);
        assert_eq!(row["macLifecycle"]["phase"], "owned");
        assert_eq!(row["macLifecycle"]["authorized"], false);
        assert!(row["runtimeId"].is_null());
        assert!(host.mac_personal_update_blocked());
        host.handle(Request::Disconnect { agent: AGENT }, |_| {})
            .unwrap();
        assert!(!host.mac_personal_update_blocked());
    }

    #[test]
    fn lost_connected_observer_revokes_session_authority_and_remains_actionable() {
        let (data, host) = isolated();
        let key = AGENT.key();
        let mut conn = synthetic(&host, GOOD, Duration::from_secs(1)).unwrap();
        let OwnedProcess::MacObserved { consent, .. } = &conn.job else {
            panic!()
        };
        write_consent(data.path(), consent);
        conn.auth_state = PreviewAuthState::Verified;
        conn.open.insert("synthetic".into());
        conn.present.insert("synthetic".into());
        {
            let mut state = host.inner.lock().unwrap();
            state.connections.insert(key.into(), conn);
            state
                .quota
                .insert(key.into(), json!({"status":"ok","runtimeId":"synthetic"}));
            let live = host.agent_view(&state, AGENT, json!({"available":true}));
            assert_eq!(live["macLifecycle"]["phase"], "connected");
            assert_eq!(live["jobActive"], 1);
            assert_eq!(live["connected"], true);
        }
        assert!(host.mac_personal_update_blocked());
        assert!(host.update_tasks().iter().any(|task| task.contains("断开本机 Agent")));
        assert!(
            host.active_tasks().is_empty(),
            "idle connection cannot block Git"
        );
        assert!(host.while_mac_idle(AGENT, || Ok(())).is_err());
        let legacy = mac_personal_acp::MacPersonalAcpHost::new();
        let raw = legacy.status(data.path(), &data.path().join("mac-personal-acp"));
        let other = host
            .project_personal_status_with(raw, |agent, grant| {
                assert_eq!(agent, AGENT);
                grant.pinned_fingerprint == PIN
            })
            .unwrap();
        assert_eq!(other["agents"][key]["connected"], true);
        assert_eq!(other["agents"][key]["runtimeId"], "synthetic");
        let missing = host
            .project_personal_status_with(other, |_, _| false)
            .unwrap();
        assert_eq!(missing["agents"][key]["connected"], false);
        assert_eq!(missing["agents"][key]["macLifecycle"]["phase"], "owned");
        assert!(missing["agents"][key]["runtimeId"].is_null());
        assert!(missing["agents"][key]["version"].is_null());
        host.inner
            .lock()
            .unwrap()
            .connections
            .get_mut(key)
            .unwrap()
            .client
            .shutdown();
        let lost = status(&host);
        assert_eq!(lost["macLifecycle"]["phase"], "settled");
        assert_eq!(lost["connected"], false);
        assert_eq!(lost["safeToStart"], false);
        assert!(lost["next"].is_null() && lost["catalog"].is_null());
        assert_ne!(lost["quota"]["status"], "ok");
        {
            let state = host.inner.lock().unwrap();
            let conn = &state.connections[key];
            assert!(conn.open.is_empty() && conn.present.is_empty() && conn.blocked);
            assert_eq!(conn.auth_state, PreviewAuthState::Unknown);
            assert!(!state.quota.contains_key(key));
        }
        assert!(host.mac_personal_update_blocked());
        assert!(mac_personal_acp::marker_exists(&host.root, AGENT));
        host.handle(Request::Disconnect { agent: AGENT }, |_| {})
            .unwrap();
        assert!(!host.mac_personal_update_blocked());
        assert!(host.active_tasks().is_empty());
        assert!(!mac_personal_acp::marker_exists(&host.root, AGENT));
    }

    #[test]
    fn separate_legacy_antigravity_guard_is_not_a_personal_record() {
        let (_data, host) = isolated();
        let legacy = mac_antigravity::mark_start(&host.root).unwrap();
        let view = status(&host);
        assert_eq!(view["macLifecycle"]["phase"], "unknown");
        assert!(view["macLifecycle"]["ticket"].is_null());
        assert!(host.while_mac_idle(AGENT, || Ok(())).is_err());
        assert!(host
            .handle(
                Request::ReconcileExit {
                    agent: AGENT,
                    ticket: "a".repeat(64)
                },
                |_| {}
            )
            .is_err());
        assert!(mac_antigravity::exit_marker_exists(&host.root));
        assert!(mac_antigravity::clear_exit_marker(&host.root, &legacy));
    }

    #[test]
    fn short_mac_status_poll_does_not_veto_quit_but_busy_or_connecting_must() {
        // A wall-clock sleep can overshoot the entire 80 ms budget on a
        // loaded runner. Advance only the clock and keep the real ledger lock.
        for (hold, connecting, accepted) in [(12, false, true), (12, true, false), (84, false, false)] {
            let (_data, host) = isolated();
            let mut state = host.inner.lock().unwrap();
            if connecting {
                state.connecting.insert(AGENT.key().into());
            }
            let _ = host.mac_lifecycle(&state, AGENT, |_| panic!("idle status cannot probe"));
            let mut poll = Some(state);
            let clock = std::cell::Cell::new(Duration::ZERO);
            let observed = host.close_with_clock(
                || clock.get(),
                |step| {
                    assert_eq!(step, Duration::from_millis(4));
                    clock.set(clock.get() + step);
                    assert!(clock.get() <= Duration::from_millis(80));
                    if clock.get() >= Duration::from_millis(hold) {
                        drop(poll.take());
                    }
                },
            );
            assert_eq!(clock.get(), Duration::from_millis(hold.min(80)));
            drop(poll);
            assert_eq!(observed, accepted, "hold={hold} connecting={connecting}");
            assert_eq!(host.inner.lock().unwrap().closed, accepted);
        }
        let (_data, host) = isolated();
        let busy = host.inner.lock().unwrap();
        assert!(!host.close());
        assert!(!busy.closed);
        drop(busy);
        assert!(host.close());
    }
}
