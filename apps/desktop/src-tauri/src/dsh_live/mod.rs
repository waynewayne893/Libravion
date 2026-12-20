//! Serialized ACP controls and one active prompt. Cancel uses a separate
//! mailbox so an IPC waiter never needs the runtime lock held by send.
mod gate;
mod ledger;
#[cfg(test)]
mod tests;
use crate::agent_adapter::dsh_acp::*;
use gate::{account, Gate, Peer};
use ledger::{Book, Ledger, Turn, WRITE};
use rusqlite::{Connection as SqliteConnection, OpenFlags};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, BTreeSet},
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};
const WAIT: Duration = Duration::from_secs(12);
const UNKNOWN: &str = "UNKNOWN · 未取得可核验的原连接终态，禁止重发";
fn protocol(e: AcpError) -> String {
    match e {
        AcpError::Rpc(-32000..=-31999, _) | AcpError::Rpc(-32001, _) => {
            "ACP 拒绝请求，请检查 DeepSeek Account 认证"
        }
        AcpError::Disconnected(_) => "ACP 连接已中断",
        AcpError::Timeout(_) => "ACP 等待超时",
        _ => "ACP 身份、选项或协议异常",
    }
    .into()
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
struct Active {
    id: String,
    request: String,
    cancel: bool,
}
type Mailbox = Mutex<Option<Active>>;
pub struct Host {
    gate: Result<Gate, String>,
    ledger_root: Option<PathBuf>,
    connection: Mutex<Option<Connection>>,
    active: Mailbox,
    failed_start: Mutex<Option<(gate::Startup, Ledger)>>,
}
struct Connection {
    peer: Peer,
    ledger: Ledger,
    book: Book,
    open: BTreeSet<String>,
    blocked: bool,
    refund: Option<Book>,
}
impl Host {
    /// Read-only update probe. Mutex contention means a request (including a
    /// long-running send) owns the connection and must not be interrupted.
    pub fn active_tasks(&self) -> Vec<String> {
        let mut tasks = Vec::new();
        match self.failed_start.try_lock() {
            Ok(slot) if slot.is_some() => tasks.push("DSH 初始化进程退出尚未确认".into()),
            Err(_) => tasks.push("DSH Live 初始化状态正在检查".into()),
            _ => {}
        }
        match self.active.try_lock() {
            Ok(slot) if slot.is_some() => tasks.push("DeepSeek Harness（Live）任务正在运行".into()),
            Err(_) => tasks.push("DSH Live 任务请求正在处理".into()),
            _ => {}
        }
        if self.connection.try_lock().is_err() {
            tasks.push("DeepSeek Harness（Live）正在处理请求".into());
        }
        if let Some(root) = &self.ledger_root {
            match persisted_unsettled_turns(&root.join("chat.sqlite3")) {
                Ok((turns, sessions)) => {
                    let unsettled = turns.max(sessions);
                    if unsettled > 0 {
                        tasks.push(format!(
                            "DeepSeek Harness（Live）有 {unsettled} 个未确认的持久轮次，需先只读核对；不会自动重发"
                        ));
                    }
                }
                Err(_) => tasks.push(
                    "DeepSeek Harness（Live）持久账本无法核验，需先只读核对；不会自动重发".into(),
                ),
            }
        }
        tasks
    }

    pub fn new(root: PathBuf) -> Self {
        let gate = Gate::production(root.clone());
        Self {
            gate,
            ledger_root: Some(root),
            connection: Mutex::new(None),
            active: Mutex::new(None),
            failed_start: Mutex::new(None),
        }
    }
    fn with_gate(gate: Result<Gate, String>) -> Self {
        let ledger_root = gate.as_ref().ok().map(|gate| gate.root.clone());
        Self {
            gate,
            ledger_root,
            connection: Mutex::new(None),
            active: Mutex::new(None),
            failed_start: Mutex::new(None),
        }
    }
    pub fn close(&self) -> bool {
        let Ok(mut slot) = self.connection.try_lock() else {
            return false;
        };
        self.stop(&mut slot).is_ok()
    }
    fn stop(&self, slot: &mut Option<Connection>) -> Result<(), String> {
        let mut failed = self.failed_start.lock().map_err(|_| UNKNOWN)?;
        if let Some((start, _)) = failed.as_ref() {
            if !start.stop() { return Err("初始化失败，Windows Job 退出状态未知".into()); }
            failed.take();
        }
        if let Some(c) = slot {
            c.blocked = true;
            if let Some(book) = &c.refund {
                c.ledger.save(book)?;
                c.refund = None;
            }
            if !c.peer.stop() {
                return Err("Windows Job 退出状态未知，保留所有权".into());
            }
        }
        *slot = None;
        Ok(())
    }
    pub fn handle(&self, r: Request, mut emit: impl FnMut(Value)) -> Result<Value, String> {
        if let Request::Cancel { id, request } = r {
            let mut slot = self.active.lock().map_err(|_| UNKNOWN)?;
            let active = slot
                .as_mut()
                .filter(|a| a.id == id && a.request == request && !a.cancel)
                .ok_or("没有匹配的可取消请求")?;
            active.cancel = true;
            return Ok(json!({"queued":true,"stopConfirmed":false}));
        }
        let mut slot = self.connection.try_lock().map_err(|_| "DSH 正在处理请求")?;
        if matches!(r, Request::Disconnect {}) {
            self.stop(&mut slot)?;
            return Ok(json!({"connected":false,"jobEmpty":true,"stopConfirmed":false}));
        }
        if self.failed_start.lock().map_err(|_| UNKNOWN)?.is_some() {
            if matches!(r, Request::Status {}) {
                return Ok(json!({"connected":true,"admitted":false,"sessions":[],"remaining":0,"reason":"初始化失败，需断开并确认进程树退出"}));
            }
            return Err("初始化失败，保留所有权".into());
        }
        let auth = self.gate.as_ref().map_err(Clone::clone).and_then(|g| {
            g.valid()?;
            Ok(g)
        });
        if matches!(r, Request::Status {}) {
            if let Some(c) = slot.as_mut() {
                if !matches!(c.peer.job.active(),Ok(n) if n>0) || auth.is_err() {
                    c.blocked = true
                }
                return Ok(c.view(auth.ok()));
            }
            let reason = auth
                .err()
                .or_else(|| self.gate.as_ref().ok()?.verify().err());
            return Ok(
                json!({"admitted":reason.is_none(),"reason":reason,"connected":false,"sessions":[]}),
            );
        }
        if auth.is_err() {
            if let Some(c) = slot.as_mut() { c.blocked = true; }
        }
        let g = auth?;
        if matches!(r, Request::Connect {}) {
            if slot.is_some() {
                return Err("已有连接，禁止重复启动".into());
            }
            g.verify()?;
            let (ledger, book) = Ledger::open(g)?;
            let mut startup = None;
            let peer = match g.spawn(book.recovery.clone(), &mut startup) {
                Ok(peer) => peer,
                Err(e) => {
                    if let Some(start) = startup {
                        if !start.stop() {
                            *self.failed_start.lock().map_err(|_| UNKNOWN)? = Some((start, ledger));
                        }
                    }
                    return Err(e);
                }
            };
            *slot = Some(Connection {
                peer,
                ledger,
                book,
                open: BTreeSet::new(),
                blocked: false,
                refund: None,
            });
            return Ok(slot.as_ref().unwrap().view(Some(g)));
        }
        let c = slot.as_mut().ok_or("请先连接 DSH")?;
        if c.blocked || !matches!(c.peer.job.active(),Ok(n) if n>0) {
            return Err("需断开并在新传输上恢复".into());
        }

        let result = g.check_dirs().and_then(|_| c.run(g, r, &self.active, &mut emit));
        if result.is_err() {
            // Never keep using a client with uncertain native configuration,
            // an uncommitted mutation or a damaged stream.
            c.blocked = true;
            // Failed writes must not appear as committed results in Status.
            c.book = c.ledger.committed.clone();
            let disk = c.ledger.read()?;
            if serde_json::to_vec(&disk).map_err(|_| WRITE)? != serde_json::to_vec(&c.book).map_err(|_| WRITE)? {
                return Err(WRITE.into());
            }
        }
        result.map(|_| c.view(Some(g)))
    }
}

/// Read-only persisted-UNKNOWN probe for the DSH Live sidecar. It intentionally
/// reopens only the `live` table and never claims the owner lock, mutates,
/// reconciles or resends a turn.
fn persisted_unsettled_turns(path: &Path) -> Result<(usize, usize), String> {
    if !path.exists() {
        return Ok((0, 0));
    }
    let connection = SqliteConnection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NOFOLLOW,
    )
    .map_err(|_| "dsh-ledger-unreadable".to_owned())?;
    let _ = connection.busy_timeout(Duration::from_millis(0));
    let data: String = connection
        .query_row("SELECT data FROM live WHERE id=1", [], |row| row.get(0))
        .map_err(|_| "dsh-ledger-unreadable".to_owned())?;
    let value: Value =
        serde_json::from_str(&data).map_err(|_| "dsh-ledger-invalid".to_owned())?;
    let turns = value
        .get("turns")
        .and_then(Value::as_array)
        .ok_or_else(|| "dsh-ledger-invalid".to_owned())?;
    let unsettled_turns = turns
        .iter()
        .filter(|turn| {
            let not_sent = turn
                .get("not_sent")
                .or_else(|| turn.get("notSent"))
                .and_then(Value::as_bool);
            let outcome = turn.get("outcome");
            not_sent != Some(true) && outcome.map_or(true, Value::is_null)
        })
        .count();
    let unknown_sessions = value
        .pointer("/recovery/sessions")
        .and_then(Value::as_array)
        .map(|sessions| {
            sessions
                .iter()
                .filter(|session| {
                    session
                        .get("unknownTurn")
                        .or_else(|| session.get("unknown_turn"))
                        .is_some_and(|turn| !turn.is_null())
                })
                .count()
        })
        .unwrap_or(0);
    Ok((unsettled_turns, unknown_sessions))
}
impl Connection {
    fn view(&self, g: Option<&Gate>) -> Value {
        let client = &self.peer.client;
        let sessions:Vec<_>=self.book.ids.iter().filter_map(|(sid,id)|{
            let b=self.book.recovery.as_ref()?.sessions.iter().find(|s|&s.session_id==sid)?;
            let history:Vec<_>=self.book.turns.iter().filter(|t| &t.session_id==sid)
                .map(|t|json!({"request":t.request_id,"prompt":t.prompt,"state":t.state(),"outcome":t.outcome,"cancelRegistered":t.cancel_registered})).collect();
            Some(json!({"id":id,"session":sid,"open":self.open.contains(sid),
                "locked":b.unknown_turn.is_some(),
                "config":b.config.as_ref().and_then(|cfg|account(cfg).ok()),"history":history}))
        }).collect();
        let reason = self
            .blocked
            .then_some("连接、配置或账本需重新核验，请断开后恢复");
        json!({"admitted":!self.blocked && g.is_some(),"connected":true,"reason":reason,
            "source":self.book.provenance,"runtime":client.runtime_id(),"transport":client.transport().stream_id(),
            "jobActive":self.peer.job.active().ok(),"sessions":sessions,
            "remaining":g.map(|g|self.remaining(g)).unwrap_or(0),
            "next":format!("{}-{}",client.runtime_id(),self.book.turns.len()+1)})
    }
    fn remaining(&self, g: &Gate) -> usize {
        g.grant.budget.saturating_sub(
            self.book
                .turns
                .iter()
                .filter(|t| !t.not_sent && t.authorization == g.grant.authorization)
                .count(),
        )
    }
    fn persist(&mut self) -> Result<(), String> {
        self.book.recovery = Some(self.peer.client.recovery_state());
        self.ledger.save(&self.book)
    }
    fn listed(&mut self, g: &Gate) -> Result<BTreeSet<String>, String> {
        let mut cursor = None;
        let mut found = BTreeSet::new();
        for _ in 0..64 {
            let page = self
                .peer
                .client
                .list_sessions(Some(&g.cwd()), cursor.as_deref(), WAIT)
                .map_err(protocol)?;
            for row in page.sessions {
                if row.cwd != g.cwd() || !found.insert(row.session_id) {
                    return Err("会话路径或身份冲突".into());
                }
            }
            cursor = page.next_cursor;
            if cursor.is_none() {
                return Ok(found);
            }
        }
        Err("会话分页未结束".into())
    }
    fn run(
        &mut self,
        g: &Gate,
        r: Request,
        active: &Mailbox,
        emit: &mut impl FnMut(Value),
    ) -> Result<(), String> {
        match r {
            Request::New {} => {
                let s = self
                    .peer
                    .client
                    .new_session(&g.cwd(), WAIT)
                    .map_err(protocol)?;
                account(&s.config)?;
                let selected: [String;2] = serde_json::from_str(s.config.current_model.as_deref().ok_or(UNKNOWN)?).map_err(|_| UNKNOWN)?;
                if g.grant.report["acp_model"] != selected[1] { return Err("初始账户模型漂移".into()); }
                let local = format!("{}-s{}", s.runtime_id, self.book.ids.len() + 1);
                self.book.ids.insert(s.session_id.clone(), local);
                self.open.insert(s.session_id);
            }
            Request::List {} => {
                let found = self.listed(g)?;
                if self.book.ids.keys().any(|k| !found.contains(k)) {
                    return Err("原生会话清单缺少已绑定会话，未导入陌生会话".into());
                }
                return Ok(());
            }
            Request::Resume { id } => {
                let sid = self.book.resolve(&id)?;
                if self.peer.client.pending_unknown(&sid).is_some() {
                    return Err(UNKNOWN.into());
                }
                if self.open.contains(&sid) || !self.listed(g)?.contains(&sid) {
                    return Err("无法恢复该原生会话".into());
                }
                let config = self
                    .peer
                    .client
                    .resume_session(&sid, &g.cwd(), WAIT)
                    .map_err(protocol)?;
                account(&config)?;
                self.open.insert(sid);
            }
            Request::Select { id, key, value } => {
                let sid = self.book.resolve(&id)?;
                let cfg = self.ready(&sid)?;
                if !(cfg.model_config_id.as_ref() == Some(&key) && cfg.model_value_allowed(&value)
                    || cfg.effort_config_id.as_ref() == Some(&key)
                        && cfg.effort_value_allowed(&value))
                {
                    return Err("仅可选择当前 Account 目录中的选项".into());
                }
                let cfg = self
                    .peer
                    .client
                    .set_config_option(&sid, &key, &value, WAIT)
                    .map_err(protocol)?;
                account(&cfg)?;
            }
            Request::Send { id, request, text } => {
                return self.send(g, id, request, text, active, emit)
            }
            Request::Reconcile { id } => {
                let sid = self.book.resolve(&id)?;
                // Read-only on ACP. Presence on session/list alone never
                // proves delivery, completion or stop.
                if !self.listed(g)?.contains(&sid) {
                    return Err(UNKNOWN.into());
                }
                let t = self
                    .book
                    .turns
                    .iter_mut()
                    .find(|t| t.session_id == sid && t.pending())
                    .ok_or(UNKNOWN)?;
                let u = self.peer.client.pending_unknown(&sid).ok_or(UNKNOWN)?;
                if t.transport == self.peer.client.transport().stream_id()
                    || u.progress.invalid
                    || u.json_rpc_id != t.rpc
                    || u.request_id != t.request_id
                {
                    return Err(UNKNOWN.into());
                }
                let receipt = t.receipt.take().ok_or(UNKNOWN)?;
                self.peer
                    .client
                    .reconcile_unknown_turn(&sid)
                    .map_err(protocol)?;
                t.outcome = Some(receipt);
            }
            _ => return Err("操作不可用".into()),
        }
        self.persist()
    }
    fn ready(&self, sid: &str) -> Result<AcpConfigCatalog, String> {
        let b = self.peer.client.session(sid).ok_or(UNKNOWN)?;
        if !self.open.contains(sid)
            || b.unknown_turn.is_some()
            || b.lifecycle != AcpSessionLifecycle::Active
        {
            return Err(UNKNOWN.into());
        }
        account(b.config.as_ref().ok_or(UNKNOWN)?)
    }

    fn send(
        &mut self,
        g: &Gate,
        id: String,
        request: String,
        text: String,
        active: &Mailbox,
        emit: &mut impl FnMut(Value),
    ) -> Result<(), String> {
        let sid = self.book.resolve(&id)?;
        let cfg = self.ready(&sid)?;
        let client = &mut self.peer.client;
        client.transport_mut().ensure_quiet().map_err(protocol)?;
        let mut state = client.recovery_state();
        if text.trim().is_empty()
            || text.len() > 32768
            || request != format!("{}-{}", state.runtime_id, self.book.turns.len() + 1)
            || self
                .book
                .turns
                .iter()
                .filter(|t| !t.not_sent && t.authorization == g.grant.authorization)
                .count()
                >= g.grant.budget
        {
            return Err("请求重复、文本无效或已到授权上限".into());
        }
        g.valid()?;
        let rpc = state.next_jsonrpc_id;
        state.next_jsonrpc_id = rpc.checked_add(1).ok_or(UNKNOWN)?;
        let binding = state
            .sessions
            .iter_mut()
            .find(|b| b.session_id == sid)
            .ok_or(UNKNOWN)?;
        binding.unknown_turn = Some(AcpUnknownTurn {
            request_id: request.clone(),
            json_rpc_id: rpc,
            reason: "dispatch intent".into(),
            progress: Default::default(),
            late_reply: None,
        });
        let transport = state.stream_id.clone();
        let runtime = state.runtime_id.clone();
        let mut sequence = 0;
        let mut event = |kind: &str, payload: Value, message: Option<&str>| {
            sequence += 1;
            emit(
                json!({"runtime":runtime,"transport":transport,"session":sid,"id":id,"request":request,"rpc":rpc,
                "message":message,"sequence":sequence,"kind":kind,"payload":payload}),
            );
        };
        self.book.recovery = Some(state);
        self.book.turns.push(Turn {
            local_id: id.clone(),
            session_id: sid.clone(),
            request_id: request.clone(),
            transport: transport.clone(),
            rpc,
            prompt: text.clone(),
            model: cfg.current_model.ok_or(UNKNOWN)?,
            effort: cfg.current_effort,
            authorization: g.grant.authorization.clone(),
            not_sent: false,
            cancel_registered: false,
            outcome: None,
            receipt: None,
        });
        let mut mailbox = active.lock().map_err(|_| UNKNOWN)?;
        if mailbox.is_some() { return Err(UNKNOWN.into()); }
        self.ledger.save(&self.book)?;
        *mailbox = Some(Active {
            id: id.clone(),
            request: request.clone(),
            cancel: false,
        });
        drop(mailbox);
        let mut submitted = false;
        event("registered", Value::Null, None);
        let (mut bytes, mut usages, mut cancel) = (0, 0, false);
        let answer =
            client.prompt_streaming(&sid, &request, &text, Duration::from_secs(120),
                &mut || g.check_dirs().and_then(|_| g.valid()).map_err(AcpError::Invalid), &mut submitted, |p| {
                let mid = p.message_id.as_deref();
                if p.text.len() > bytes {
                    event("delta", json!(&p.text[bytes..]), mid);
                    bytes = p.text.len();
                }
                if p.usage_updates.len() > usages {
                    event("usage", json!(p.usage_updates.last()), mid);
                    usages = p.usage_updates.len();
                }
                if !cancel
                    && active
                        .lock()
                        .map_err(|_| AcpError::Unknown(UNKNOWN.into()))?
                        .as_ref()
                        .is_some_and(|a| a.cancel)
                {
                    cancel = true;
                    self.book.turns.last_mut().unwrap().cancel_registered = true;
                    self.ledger.save(&self.book).map_err(AcpError::Io)?;
                    event("cancelRegistered", Value::Null, mid);
                    return Ok(true);
                }
                Ok(false)
            });
        active.lock().map_err(|_| UNKNOWN)?.take();
        if !submitted {
            // Only the local writer can establish non-submission. Never
            // infer it from an RPC error, peer silence or process exit.
            let mut refund = self.ledger.committed.clone();
            let turn = refund.turns.last_mut().ok_or(UNKNOWN)?;
            let binding = refund.recovery.as_mut().ok_or(UNKNOWN)?.sessions.iter_mut()
                .find(|b| b.session_id == sid).ok_or(UNKNOWN)?;
            let pending = binding.unknown_turn.take().ok_or(UNKNOWN)?;
            if turn.request_id != request || turn.rpc != rpc || turn.transport != transport
                || pending.request_id != request || pending.json_rpc_id != rpc { return Err(UNKNOWN.into()); }
            turn.not_sent = true;
            binding.closed_request_ids.push(request.clone());
            if self.ledger.save(&refund).is_err() {
                self.refund = Some(refund);
                return Err(WRITE.into());
            }
            event("notSent", Value::Null, None);
            return Err("未发送，已退回本次额度，请断开后恢复".into());
        }
        let outcome = match answer {
            Ok(o) => o,
            Err(e) => {
                event("unknown", Value::Null, None);
                // Keep the pre-dispatch lock even on ambiguous RPC errors.
                return Err(format!("{} · {UNKNOWN}", protocol(e)));
            }
        };
        event(
            "terminal",
            json!(outcome.stop_reason),
            outcome.message_id.as_deref(),
        );
        self.book.turns.last_mut().unwrap().receipt = Some(outcome.clone());
        if self.ledger.save(&self.book).is_err() {
            event("unknown", Value::Null, None);
            return Err(format!("{WRITE} · {UNKNOWN}"));
        }
        let mut settled = self.book.clone();
        let t = settled.turns.last_mut().unwrap();
        t.outcome = t.receipt.take();
        settled.recovery = Some(client.recovery_state());
        if self.ledger.save(&settled).is_err() {
            event("unknown", Value::Null, None);
            return Err(format!("{WRITE} · {UNKNOWN}"));
        }
        self.book = settled;
        event(
            "committed",
            json!(outcome.business_result),
            outcome.message_id.as_deref(),
        );
        Ok(())
    }
}
