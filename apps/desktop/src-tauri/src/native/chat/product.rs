//! Product commands never accept a path, RPC method, raw process id or provider.
use super::*;
use crate::stop::{Binding, Control};
use sha2::{Digest, Sha256};
use std::sync::{atomic::AtomicBool, Arc, Mutex};

#[derive(serde::Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum Action {
    Status,
    Health,
    Approve { fingerprint: String },
    Reject,
    Connect,
    New,
    Send { session: i64, text: String },
    Progress,
    Stop { request: String },
}

#[derive(Default)]
struct Stream {
    active: Option<Binding>,
    text: String,
}

#[derive(Default)]
pub(crate) struct Host {
    owner: Mutex<Option<Owner>>,
    stream: Arc<Mutex<Stream>>,
    control: Control,
    closing: Arc<AtomicBool>,
    rejected: AtomicBool,
}

impl Owner {
    // Only called while holding the owner between turns. No second waiter.
    fn check_idle(&mut self) -> Result<()> {
        use std::sync::mpsc::TryRecvError;
        let Some(server) = self.server.as_mut() else {
            return Ok(());
        };
        let live = matches!(server.child.try_wait(), Ok(None));
        let evidence = server.chat.as_mut().ok_or("无法确认运行时")?;
        let mut idle = false;
        for _ in 0..64 {
            match server.frames.try_recv() {
                Err(TryRecvError::Empty) => {
                    idle = true;
                    break;
                }
                Ok(Ok(v)) if evidence.retire_interrupt(&v) => continue,
                Ok(Ok(v)) if v.get("id").is_none() && evidence.observe(&v).is_ok() => continue,
                _ => break,
            }
        }
        if !live || !idle {
            self.ledger
                .quarantine(self.gen, if live { "IDLE_ACTIVITY" } else { "IDLE_EXIT" })?;
            let _ = self.close();
        }
        Ok(())
    }
}

impl Host {
    pub fn create() -> Result<Self> {
        #[cfg(not(b1_ui_fixture))]
        {
            Ok(Self::default())
        }
        #[cfg(b1_ui_fixture)]
        {
            // Separate opt-in debug binary only. Never accept a path from a webview.
            let base =
                PathBuf::from(std::env::var_os("LIBRAVION_B1_SANDBOX").ok_or("missing sandbox")?);
            if base.parent() != Some(Path::new("/private/tmp"))
                || !base
                    .file_name()
                    .unwrap()
                    .to_string_lossy()
                    .starts_with("libravion-close-")
            {
                return Err("invalid fixture directory".into());
            }
            trust::private_dir(&base)?;
            let install = base.join("package");
            if std::fs::read(install.join("peer.mjs"))?
                != include_bytes!("../../../tests/stdio-fixture.mjs")
            {
                return Err("wrong peer".into());
            }
            let owner = Owner::open(
                &base,
                Profile::Fixture {
                    install,
                    epoch: boot()?,
                    mode: "desktop",
                },
            )?;
            Self::with_owner(owner)
        }
    }

    #[cfg(any(test, b1_ui_fixture))]
    pub(super) fn with_owner(owner: Owner) -> Result<Self> {
        owner.ledger.db.execute_batch("BEGIN IMMEDIATE;
                CREATE TABLE IF NOT EXISTS chat_session(id INTEGER PRIMARY KEY AUTOINCREMENT,generation INTEGER NOT NULL REFERENCES runtime,thread TEXT,UNIQUE(generation,thread));
                CREATE TABLE IF NOT EXISTS chat_message(request_id TEXT PRIMARY KEY REFERENCES request(id),session INTEGER NOT NULL REFERENCES chat_session(id),prompt TEXT NOT NULL);
                COMMIT;")?;
        Ok(Self {
            owner: Mutex::new(Some(owner)),
            ..Default::default()
        })
    }

    pub fn handle(&self, action: Action) -> Result<Value> {
        if self.closing.load(Ordering::Acquire) {
            return Err("正在关闭".into());
        }
        // These two actions do not touch the owner mutex held during a turn.
        match &action {
            Action::Progress | Action::Stop { .. } => {
                let stream = self.stream.lock().map_err(|_| "进度不可用")?;
                if let Action::Stop { request } = action {
                    let binding = stream
                        .active
                        .as_ref()
                        .filter(|b| b.request_id == request)
                        .ok_or("请求已结束或不匹配")?;
                    self.control.request(binding)?;
                }
                return Ok(
                    json!({"request":stream.active.as_ref().map(|b|&b.request_id),"text":stream.text}),
                );
            }
            _ => {}
        }
        let mut slot = self.owner.try_lock().map_err(|_| "运行时忙，请稍后再试")?;
        let Some(owner) = slot.as_mut() else {
            match action {
                Action::Status => {}
                Action::Reject => self.rejected.store(true, Ordering::Release),
                _ => return Err("真实 Codex 尚未通过权限与来源核验".into()),
            }
            return Ok(json!({
                "connected": false,
                "providerAllowed": false,
                "synthetic": false,
                "ephemeralOnly": true,
                "codexHomeIsolated": false,
                "credentialsStore": "keyring",
                "authMethod": "chatgpt",
                "ordinaryUsageGate": "required",
                "rejected": self.rejected.load(Ordering::Acquire),
                "installations": trust::installations(),
                "sessions": [],
                "approved": false,
                "locked": false,
                "generation": 0
            }));
        };
        if self.closing.load(Ordering::Acquire) {
            return Err("正在关闭".into());
        }
        owner.check_idle()?;
        if matches!(action, Action::Health) {
            return Ok(json!({"connected":owner.server.is_some()}));
        }
        let package = owner.profile.approved_package();
        if owner.server.is_some() && !matches!(&package,Ok((_,p)) if p==&owner.pin) {
            owner.ledger.quarantine(owner.gen, "IDENTITY")?;
            let _ = owner.close();
        }
        let (exe, pin) = package?;
        let fingerprint = trust::hex(&Sha256::digest(pin.as_bytes()));
        let db = &owner.ledger.db;
        match action {
            Action::Status => {}
            Action::Reject | Action::Approve { .. } if owner.server.is_some() => {
                return Err("请先关闭运行时".into())
            }
            Action::Reject => {
                owner.ledger.idle()?;
                db.execute("DELETE FROM approval", [])?;
                self.rejected.store(true, Ordering::Release);
            }
            Action::Approve { fingerprint: shown } => {
                if shown != fingerprint {
                    return Err("指纹已变化，请重新核对".into());
                }
                owner.approve(&pin)?;
                self.rejected.store(false, Ordering::Release);
            }
            Action::Connect => {
                owner.start()?;
                let server = owner.server.as_mut().ok_or("启动未确认")?;
                server.control = self.control.clone();
                let stream = self.stream.clone();
                let control = self.control.clone();
                let closing = self.closing.clone();
                server.events = Events::new(server.events.runtime.clone(), move |v| {
                    let Ok(mut state) = stream.lock() else { return };
                    if v["kind"] == "turn.started" {
                        if let Ok(binding) = serde_json::from_value::<Binding>(json!({
                            "runtimeId":v["runtimeId"],"sessionId":v["sessionId"],"requestId":v["requestId"],
                            "threadId":v["threadId"],"turnId":v["turnId"]
                        })) {
                            if closing.load(Ordering::Acquire) {
                                let _ = control.request(&binding);
                            }
                            state.active = Some(binding);
                        }
                    } else if v["kind"] == "text.delta"
                        && state.active.as_ref().is_some_and(|b| {
                            v["requestId"] == b.request_id
                                && v["threadId"] == b.thread_id
                                && v["turnId"] == b.turn_id
                                && v["runtimeId"] == b.runtime_id
                        })
                    {
                        if state.text.len() < 1_000_000 {
                            state
                                .text
                                .push_str(v["data"]["text"].as_str().unwrap_or(""))
                        }
                    }
                });
            }
            Action::New => {
                if owner.server.is_none() {
                    return Err("请先连接".into());
                }
                db.execute(
                    "INSERT INTO chat_session(generation) VALUES(?)",
                    [owner.gen],
                )?;
            }
            Action::Send { session, text } => {
                if text.trim().is_empty() || text.len() > 40000 || owner.server.is_none() {
                    return Err("消息或运行时不可用".into());
                }
                let (session_gen, saved_thread): (i64, Option<String>) = db.query_row(
                    "SELECT generation, thread FROM chat_session WHERE id=?",
                    [session],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )?;
                if session_gen != owner.gen {
                    return Err("该历史会话对应的临时原生线程已结束且不可恢复，请新建会话".into());
                }
                owner.thread = saved_thread;
                owner.session = Some(session);
                *self.stream.lock().map_err(|_| "进度不可用")? = Stream::default();
                let result = owner.send("plain", &text);
                *self.stream.lock().map_err(|_| "进度不可用")? = Stream::default();
                if result.is_err() && owner.ledger.idle().is_ok() {
                    return Err("发送未完成".into());
                }
            }
            _ => unreachable!(),
        }
        owner.check_idle()?;
        let db = &owner.ledger.db;
        let approved = db
            .prepare("SELECT 1 FROM approval WHERE pin=?")?
            .exists([&pin])?;
        let locked = db
            .prepare("SELECT 1 FROM runtime WHERE lease='QUARANTINED'")?
            .exists([])?;
        let connected = owner.server.is_some() && approved && !locked;
        let mut sessions = Vec::new();
        let mut list = db.prepare("SELECT id,generation,thread FROM chat_session ORDER BY id DESC")?;
        for row in list.query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, Option<String>>(2)?,
            ))
        })? {
            let (id, generation, thread) = row?;
            let mut q=db.prepare("SELECT prompt,business,reply FROM chat_message JOIN request ON request.id=request_id WHERE session=? ORDER BY request.rowid")?;
            let turns=q.query_map([id],|r|Ok(json!({"prompt":r.get::<_,String>(0)?,"status":r.get::<_,String>(1)?,"reply":r.get::<_,Option<String>>(2)?})))?.collect::<rusqlite::Result<Vec<_>>>()?;
            let session_state = if connected && generation == owner.gen {
                "live_ephemeral"
            } else if thread.is_some() || !turns.is_empty() {
                "ended_unresumable"
            } else {
                "local_history"
            };
            sessions.push(json!({
                "id": id,
                "generation": generation,
                "sessionState": session_state,
                "ephemeral": true,
                "resumable": false,
                "turns": turns
            }));
        }
        Ok(json!({
            "synthetic": true,
            "connected": connected,
            "approved": approved,
            "fingerprint": fingerprint,
            "ephemeralOnly": true,
            "codexHomeIsolated": true,
            "credentialsStore": "keyring",
            "authMethod": "chatgpt",
            "ordinaryUsageGate": "required",
            "rejected": self.rejected.load(Ordering::Acquire),
            "locked": locked,
            "generation": owner.gen,
            "sessions": sessions,
            "installations": [{"path": exe, "package": fingerprint, "arch": "arm64"}]
        }))
    }

    pub fn shutdown(&self) {
        self.closing.store(true, Ordering::Release);
        if let Ok(state) = self.stream.lock() {
            if let Some(b) = &state.active {
                let _ = self.control.request(b);
            }
        }
        let until = Instant::now() + Duration::from_secs(8);
        while Instant::now() < until {
            if let Ok(mut guard) = self.owner.try_lock() {
                if let Some(mut owner) = guard.take() {
                    let _ = owner.close();
                }
                return;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        // A still-held lease recovers as UNKNOWN on the next open.
    }
}
