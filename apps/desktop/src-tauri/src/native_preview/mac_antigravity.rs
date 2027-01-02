//! Protocol policy for the Mac Antigravity build. Keep its transport distinct
//! from the Windows 1.5.32 launch trace. Neither the ACP registry nor a valid
//! Apple signature supplies the missing process or account authorization.
use super::*;
use crate::agent_auth::{
    mac_antigravity::{Access, Identity},
    Host as Accounts,
};
use crate::mac_environment::antigravity::is_supported_version;
use std::fs::{File, OpenOptions};
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};

const EXIT_MARKER: &str = ".antigravity-acp-active";

pub(super) fn exit_marker_exists(root: &Path) -> bool {
    !matches!(root.join(EXIT_MARKER).symlink_metadata(), Err(err) if err.kind() == std::io::ErrorKind::NotFound)
}

// Mark the ownership gap durably *before* spawn. A crash, a missing handle or
// an inconclusive spawn error cannot clear this by reopening the application.
// Never use a stored PID or an ACP response to infer that a tree has exited.
pub(super) fn mark_start(root: &Path) -> Result<File, String> {
    let path = root.join(EXIT_MARKER);
    let file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW_ANY | libc::O_NONBLOCK)
        .open(&path)
        .map_err(|_| EXIT_UNKNOWN)?;
    file.sync_all()
        .and_then(|()| sync_parent_dir(&path))
        .map_err(|_| EXIT_UNKNOWN)?;
    Ok(file)
}

pub(super) fn clear_exit_marker(root: &Path, file: &File) -> bool {
    let path = root.join(EXIT_MARKER);
    let (Ok(before), Ok(now)) = (file.metadata(), path.symlink_metadata()) else {
        return false;
    };
    now.is_file()
        && now.nlink() == 1
        && now.len() == 0
        && now.uid() == unsafe { libc::geteuid() }
        && before.dev() == now.dev()
        && before.ino() == now.ino()
        && std::fs::remove_file(&path)
            .and_then(|()| sync_parent_dir(&path))
            .is_ok()
}

pub(super) fn close_sessions(conn: &mut Connection) {
    // Bound the whole batch, then rely on the process owner for exit proof.
    let deadline = Instant::now() + Duration::from_secs(2);
    for id in &conn.open {
        let Some(left) = deadline.checked_duration_since(Instant::now()) else {
            break;
        };
        if left.is_zero() || conn.client.close_session(id, left).is_err() {
            break;
        }
    }
}

fn invalid() -> AcpError {
    AcpError::Protocol("Antigravity 连接、账户或会话权限已变化，请重新核验。".into())
}

fn identifier(value: &Value) -> Result<&str, AcpError> {
    value
        .as_str()
        .filter(|s| {
            !s.is_empty()
                && s.len() <= 128
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
        })
        .ok_or_else(invalid)
}

pub(super) fn handshake(
    client: &mut AcpClient<PreviewTransport>,
    hello: &AcpInitialize,
) -> Result<PreviewAuthState, String> {
    if hello.agent_name != "Antigravity ACP Server"
        || !is_supported_version(&hello.agent_version)
        || hello.protocol_version != 1
        || !hello.session_close
        || !client.supports_agent_auth("oauth-personal")
    {
        return Err("Antigravity 版本、会话能力或官方登录方式未通过核验。".into());
    }
    // A successful read does not prove stable account identity or billing.
    // Defer all session creation and native history access until authorized.
    Ok(match client.auth_status(WAIT).map_err(protocol)? {
        AcpAuthStatus::Unauthenticated => PreviewAuthState::NeedsLogin,
        _ => PreviewAuthState::Unknown,
    })
}

fn model(config: &Value) -> Result<&str, AcpError> {
    let mut seen = BTreeSet::new();
    let mut selected = None;
    for option in config.as_array().ok_or_else(invalid)? {
        let id = identifier(&option["id"])?;
        if !seen.insert(id)
            || option["category"] != id
            || option["type"] != "select"
            || option.get("_meta").is_some()
        {
            return Err(invalid());
        }
        let current = identifier(&option["currentValue"])?;
        let mut choices = BTreeSet::new();
        for choice in option["options"].as_array().ok_or_else(invalid)? {
            if !choices.insert(identifier(&choice["value"])?)
                || choice.get("options").is_some()
                || choice.get("group").is_some()
                || choice.get("_meta").is_some()
                || choices.len() > 128
            {
                return Err(invalid());
            }
        }
        if !choices.contains(current) {
            return Err(invalid());
        }
        match id {
            "mode" if current == "default" => {}
            "model" => selected = Some(current),
            "thought_level" => {}
            _ => return Err(invalid()),
        }
    }
    if !seen.contains("mode") {
        return Err(invalid());
    }
    selected.ok_or_else(invalid)
}

struct Pending {
    rpc: u64,
    method: String,
    session: Option<String>,
    tool: Option<String>,
    denied: bool,
    permission: Option<Value>,
}

pub(super) struct Transport {
    pub(super) io: StdioAcpTransport,
    accounts: Accounts,
    runtime: String,
    cwd: String,
    identity: Option<Identity>,
    signed_in: bool,
    login_required: bool,
    sessions: BTreeMap<String, String>,
    pending: Option<Pending>,
    revoked: bool,
}

impl Transport {
    pub(super) fn new(io: StdioAcpTransport, accounts: Accounts, cwd: String) -> Self {
        Self {
            runtime: format!("antigravity-{}", io.stream_id()),
            io,
            accounts,
            cwd,
            identity: None,
            signed_in: false,
            login_required: false,
            sessions: BTreeMap::new(),
            pending: None,
            revoked: false,
        }
    }

    fn check(&self, access: Access<'_>) -> Result<Identity, AcpError> {
        if !self.signed_in || self.revoked {
            return Err(invalid());
        }
        self.accounts
            .check_agy_subscription(&self.runtime, self.identity.as_ref(), access)
            .ok_or_else(invalid)
    }

    pub(super) fn ready(&self) -> bool {
        self.pending.is_none() && self.identity.is_some() && self.check(Access::Open).is_ok()
    }

    pub(super) fn revoke(&mut self) {
        self.accounts.revoke_agy_subscription(&self.runtime);
        self.identity = None;
        self.signed_in = false;
        self.login_required = false;
        self.revoked = true;
        self.sessions.clear();
    }

    pub(super) fn check_idle(&mut self) -> Result<(), AcpError> {
        // Preserve queued replies for a timed-out prompt on this exact pipe.
        if self.revoked {
            return Err(invalid());
        }
        if self.identity.is_some() {
            self.check(Access::Observe)?;
        }
        match &self.pending {
            Some(request) if request.method != "session/prompt" => return Err(invalid()),
            None => self.io.ensure_quiet()?,
            _ => {}
        }
        Ok(())
    }

    pub(super) fn submit(
        &mut self,
        frame: &Value,
        check: &mut dyn FnMut() -> Result<(), AcpError>,
        submitted: &mut bool,
    ) -> Result<(), AcpError> {
        if self.revoked {
            return Err(invalid());
        }
        let params = &frame["params"];
        let sid = params["sessionId"].as_str();
        if let Some(pending) = self.pending.as_mut() {
            if pending.method != "session/prompt" {
                return Err(invalid());
            }
            // A denied tool request and a cancel are the only writes allowed
            // on the prompt's control channel. Neither grants execution.
            if frame.get("method").is_none()
                && pending.permission.as_ref() == frame.get("id")
                && pending.permission.is_some()
                && frame["result"] == json!({"outcome":{"outcome":"cancelled"}})
            {
                pending.permission = None;
                pending.denied = true;
            } else if frame["method"] != "session/cancel"
                || frame.get("id").is_some()
                || sid != pending.session.as_deref()
            {
                return Err(invalid());
            }
            return self.io.submit(frame, check, submitted);
        }
        let method = frame["method"].as_str().ok_or_else(invalid)?;
        let mut charge = None;
        match method {
            "initialize" | "auth/status" => {}
            "authenticate"
                if params == &json!({"methodId":"oauth-personal"})
                    && self.sessions.is_empty()
                    && self.login_required =>
            {
                self.login_required = false;
            }
            "session/new" if params["cwd"] == self.cwd && params["mcpServers"] == json!([]) => {
                self.identity = Some(self.check(Access::Open)?);
            }
            "session/set_config_option" | "session/prompt" | "session/close" => {
                let name = self
                    .sessions
                    .get(sid.ok_or_else(invalid)?)
                    .ok_or_else(invalid)?;
                self.check(if method == "session/close" {
                    Access::Observe
                } else {
                    Access::Select(name)
                })?;
                match method {
                    "session/prompt" => charge = Some(name.clone()),
                    "session/set_config_option" => match params["configId"].as_str() {
                        Some("model") => {
                            self.check(Access::Select(identifier(&params["value"])?))?;
                        }
                        Some("thought_level") => {}
                        _ => return Err(invalid()),
                    },
                    _ => {}
                }
            }
            // Old on-disk session ids are not proofs of account ownership.
            _ => return Err(invalid()),
        }
        let rpc = frame["id"].as_u64().ok_or_else(invalid)?;
        let reservation = Pending {
            rpc,
            method: method.into(),
            session: sid.map(str::to_owned),
            tool: None,
            denied: false,
            permission: None,
        };
        let accounts = &self.accounts;
        let runtime = &self.runtime;
        let pin = self.identity.as_ref();
        self.io.submit(
            frame,
            &mut || {
                check()?;
                if let Some(name) = charge.as_deref() {
                    // Last check before queue ownership transfers. Never refund an
                    // ambiguous write or restore it from history on a new stream.
                    accounts
                        .check_agy_subscription(runtime, pin, Access::Submit(name))
                        .ok_or_else(invalid)?;
                }
                Ok(())
            },
            submitted,
        )?;
        self.pending = Some(reservation);
        Ok(())
    }

    // A model picker must not echo account-specific descriptions, links,
    // provider routing data or unentitled models to the WebView / ledger.
    fn project_config(&self, config: &mut Value) -> Result<String, AcpError> {
        let selected = model(config)?.to_owned();
        self.check(Access::Select(&selected))?;
        for option in config.as_array_mut().ok_or_else(invalid)? {
            let is_model = option["id"] == "model";
            let choices = option["options"].as_array_mut().ok_or_else(invalid)?;
            choices.retain_mut(|choice| {
                let Some(value) = choice["value"].as_str() else {
                    return false;
                };
                if is_model && self.check(Access::Select(value)).is_err() {
                    return false;
                }
                *choice = json!({"value":value, "name":value});
                true
            });
        }
        self.check(Access::Select(&selected))?;
        Ok(selected)
    }

    fn response(&mut self, frame: &mut Value) -> Result<(), AcpError> {
        let pending = self.pending.take().ok_or_else(invalid)?;
        if frame["id"].as_u64() != Some(pending.rpc)
            || frame.get("params").is_some()
            || frame.get("result").is_some() == frame.get("error").is_some()
        {
            return Err(invalid());
        }
        if frame.get("error").is_some() {
            self.revoke();
            return Ok(());
        }
        if pending.tool.is_some() || pending.permission.is_some() {
            return Err(invalid());
        }
        let result = &mut frame["result"];
        if !result.is_object() {
            return Err(invalid());
        }
        match pending.method.as_str() {
            "auth/status" => {
                self.signed_in = result["state"] == "authenticated";
                self.login_required = result["state"] == "unauthenticated";
                if self.identity.is_some() && !self.signed_in {
                    return Err(invalid());
                }
                *result = json!({"state": result["state"]});
            }
            "session/new" | "session/set_config_option" => {
                let selected = self.project_config(&mut result["configOptions"])?;
                let sid = match pending.session {
                    None => {
                        let sid = identifier(&result["sessionId"])?;
                        if self.sessions.contains_key(sid) {
                            return Err(invalid());
                        }
                        sid.to_owned()
                    }
                    Some(sid) => {
                        if result.get("sessionId").is_some_and(|id| id != &sid) {
                            return Err(invalid());
                        }
                        sid
                    }
                };
                self.sessions.insert(sid, selected);
            }
            "session/close" => {
                self.sessions.remove(&pending.session.ok_or_else(invalid)?);
            }
            "session/prompt" => {
                self.check(Access::Observe)?;
            }
            _ => {}
        }
        Ok(())
    }

    /// Returns true only for a harmless notification to be discarded. Tool
    /// metadata is never sent to the renderer, persisted, logged or executed.
    fn filter(&mut self, frame: &mut Value) -> Result<bool, AcpError> {
        if frame["jsonrpc"] != "2.0" {
            return Err(invalid());
        }
        if frame.get("method").is_none() {
            self.response(frame)?;
            return Ok(false);
        }
        if frame.get("error").is_some() || frame.get("result").is_some() {
            return Err(invalid());
        }
        let pending = self.pending.as_mut().ok_or_else(invalid)?;
        if frame["method"] == "auth/status_update"
            && pending.method == "authenticate"
            && frame.get("id").is_none()
        {
            // A fresh explicit status read is still required after login.
            return Ok(true);
        }
        let params = &frame["params"];
        if pending.method != "session/prompt"
            || params["sessionId"].as_str() != pending.session.as_deref()
        {
            return Err(invalid());
        }
        if frame["method"] == "session/request_permission" {
            if !frame["id"].is_u64() && identifier(&frame["id"]).is_err() {
                return Err(invalid());
            }
            if params["toolCall"]
                .get("status")
                .is_some_and(|s| s != "pending")
            {
                return Err(invalid());
            }
            if let Some(tool) = pending.tool.as_ref() {
                if params["toolCall"]["toolCallId"] != *tool {
                    return Err(invalid());
                }
            }
            pending.permission = Some(frame["id"].clone());
            return Ok(false);
        }
        if frame["method"] != "session/update" || frame.get("id").is_some() {
            return Err(invalid());
        }
        let update = &params["update"];
        match update["sessionUpdate"].as_str() {
            Some(
                "available_commands_update" | "session_info_update" | "user_message_chunk",
            ) => Ok(true),
            Some("plan") if update["entries"].is_array() => Ok(false),
            Some("tool_call")
                if pending.tool.is_none()
                    && update.get("status").is_none_or(|v| v == "pending") =>
            {
                pending.tool = Some(identifier(&update["toolCallId"])?.to_owned());
                pending.denied = false;
                Ok(true)
            }
            Some("tool_call_update")
                if pending.denied
                    && update["status"] == "failed"
                    && pending.tool.as_deref() == Some(identifier(&update["toolCallId"])?) =>
            {
                pending.tool = None;
                Ok(true)
            }
            Some("agent_message_chunk")
                if update
                    .get("messageId")
                    .is_none_or(|id| identifier(id).is_ok()) =>
            {
                Ok(false)
            }
            Some("agent_thought_chunk") => Ok(false),
            Some("usage_update")
                if update
                    .get("cost")
                    .is_none_or(|v| v["amount"].as_f64() == Some(0.0)) =>
            {
                Ok(false)
            }
            // Includes account/mode/config changes and indications of tool
            // execution, even if the provider subsequently reports end_turn.
            _ => Err(invalid()),
        }
    }

    pub(super) fn recv(&mut self, timeout: Duration) -> Result<Value, AcpError> {
        let deadline = Instant::now() + timeout;
        loop {
            let left = deadline
                .checked_duration_since(Instant::now())
                .filter(|d| !d.is_zero())
                .ok_or_else(|| AcpError::Timeout("ACP receive deadline".into()))?;
            let mut frame = self.io.recv(left)?;
            if self.identity.is_some() {
                self.check(Access::Observe)?;
            }
            if !self.filter(&mut frame)? {
                return Ok(frame);
            }
        }
    }
}

impl Drop for Transport {
    fn drop(&mut self) {
        self.revoke();
    }
}

pub(super) fn preflight(inner: &mut Inner, model: Option<&str>) -> Result<(), String> {
    let key = PreviewAgent::Antigravity.key();
    if inner
        .book
        .sessions
        .iter()
        .any(|s| s.agent == key && session_locked(s))
    {
        return Err(UNKNOWN.into());
    }
    let conn = inner
        .connections
        .get_mut(key)
        .ok_or("请先连接 Antigravity。")?;
    if conn.blocked {
        return Err("请断开后重新核验 Antigravity。".into());
    }
    let PreviewTransport::MacAntigravity(transport) = conn.client.transport_mut() else {
        return Err(MAC_PREVIEW_CLOSED.into());
    };
    transport
        .check(model.map(Access::Select).unwrap_or(Access::Open))
        .map_err(|_| "无法核对本连接的账号、订阅额度与工具限制，请重新核验。")?;
    if !matches!(
        conn.client.auth_status(WAIT),
        Ok(AcpAuthStatus::Authenticated)
    ) {
        conn.blocked = true;
        conn.auth_state = PreviewAuthState::Unknown;
        conn.catalog = None;
        conn.open.clear();
        conn.present.clear();
        inner.quota.remove(key);
        return Err("供应商授权未确认，已停止使用此连接。".into());
    }
    Ok(())
}
