//! One native turn. Private, bounded view for the owning workbench only.
//! Do not put commands, diffs or terminal output on the diagnostic event bus.
use crate::{
    stop::{Binding, Control},
    Result,
};
use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    path::Path,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

#[derive(Clone)]
pub(crate) struct Job {
    pub cwd: String,
    pub binding_revision: i64,
    pub control: Control,
    state: Arc<Mutex<State>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct State {
    pub project: i64,
    pub session: i64,
    pub request: String,
    pub phase: &'static str,
    pub result: String,
    pub stop: Option<&'static str>,
    pub terminal: Option<String>,
    #[serde(skip)]
    pub input: Option<super::TerminalInput>,
    tools: Vec<Tool>,
    #[serde(skip)]
    binding: Option<Binding>,
    #[serde(skip)]
    used: HashSet<String>,
    #[serde(skip)]
    pending: Option<Pending>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Tool {
    id: String,
    kind: &'static str,
    status: String,
    command: Option<String>,
    changes: Vec<Value>,
    output: String,
    exit_code: Option<i64>,
    decision: Option<&'static str>,
}
struct Pending {
    rpc: Value,
    digest: String,
    index: usize,
    deadline: Instant,
    answer: Option<bool>,
}

fn field<'a>(v: &'a Value, key: &str, max: usize) -> Result<&'a str> {
    v[key]
        .as_str()
        .filter(|s| {
            !s.is_empty()
                && s.len() <= max
                && !s.chars().any(
                    |c| matches!(c,'\0'|'\x1b'|'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}'),
                )
        })
        .ok_or("无效工程字段".into())
}

fn output(s: &str) -> String {
    s.chars()
        .filter(|c| !c.is_control() || matches!(c, '\n' | '\t'))
        .take(16384)
        .collect()
}
fn changes(v: &Value, cwd: &str) -> Result<Vec<Value>> {
    let paths = v["changes"]
        .as_array()
        .filter(|a| !a.is_empty() && a.len() <= 16)
        .ok_or("变更清单无效")?;
    let mut total = 0;
    paths
        .iter()
        .map(|change| {
            let path = Path::new(field(change, "path", 1024)?);
            let relative = if path.is_absolute() {
                path.strip_prefix(cwd)?
            } else {
                path
            };
            #[cfg(windows)]
            if !crate::harness::policy::workspace_guard::relative(relative) {
                return Err("工程路径越界".into());
            }
            #[cfg(not(windows))]
            if relative.as_os_str().is_empty()
                || relative
                    .components()
                    .any(|c| !matches!(c, std::path::Component::Normal(_)))
            {
                return Err("工程变更路径超出项目目录".into());
            }
            if !relative
                .components()
                .all(|c| matches!(c, std::path::Component::Normal(_)))
                || !matches!(
                    change["kind"]["type"].as_str(),
                    Some("add" | "delete" | "update")
                )
                || !change["kind"]["movePath"].is_null()
                || !change["kind"]["move_path"].is_null()
            {
                return Err("变更类型未准入".into());
            }
            let diff = field(change, "diff", 32768)?;
            total += diff.len();
            if total > 32768 {
                return Err("补丁过长，不允许截断审批".into());
            }
            Ok(json!({"path":relative,"kind":change["kind"]["type"],"diff":diff}))
        })
        .collect()
}

impl Job {
    pub fn new(project: i64, session: i64, request: String, cwd: String) -> Self {
        Self {
            cwd,
            binding_revision: 0,
            control: Default::default(),
            state: Arc::new(Mutex::new(State {
                project,
                session,
                request,
                phase: "preparing",
                result: String::new(),
                stop: None,
                terminal: None,
                input: None,
                tools: vec![],
                binding: None,
                used: Default::default(),
                pending: None,
            })),
        }
    }
    pub fn lock(&self) -> Result<std::sync::MutexGuard<'_, State>> {
        self.state.lock().map_err(|_| "工程状态已锁定".into())
    }
    pub fn snapshot(&self) -> Result<Value> {
        let s = self.lock()?;
        let mut v = json!(&*s);
        v["cwd"] = json!(self.cwd);
        if let Some(p) = &s.pending {
            if p.answer.is_none() && s.stop.is_none() && Instant::now() < p.deadline {
                v["approval"] = json!({"item":s.tools[p.index].id,"digest":p.digest,"seconds":p.deadline.saturating_duration_since(Instant::now()).as_secs()+1});
            }
        }
        Ok(v)
    }
    pub fn bind(&self, b: Binding) -> Result<()> {
        let mut s = self.lock()?;
        if s.session != b.session_id || s.request != b.request_id || s.binding.is_some() {
            return Err("工程轮次冲突".into());
        }
        s.binding = Some(b);
        s.phase = "running";
        Ok(())
    }
    pub fn decide(&self, request: &str, item: &str, digest: &str, allow: bool) -> Result<()> {
        let mut s = self.lock()?;
        let p = s.pending.as_ref().ok_or("请求已关闭")?;
        if s.request != request
            || s.stop.is_some()
            || p.digest != digest
            || s.tools[p.index].id != item
            || p.answer.is_some()
            || Instant::now() >= p.deadline
        {
            return Err("审批已失效".into());
        }
        s.pending.as_mut().unwrap().answer = Some(allow);
        Ok(())
    }
    pub fn stop(&self, request: &str) -> Result<()> {
        let mut s = self.lock()?;
        if s.request != request || s.phase != "running" {
            return Err("停止目标不匹配".into());
        }
        if s.stop.is_some() {
            return Err("已申请停止".into());
        }
        if s.terminal.is_none() {
            self.control
                .request(s.binding.as_ref().ok_or("尚未绑定轮次")?)?;
        }
        s.input = None;
        s.stop = Some("requested");
        Ok(())
    }
    pub fn reply(&self) -> Result<Option<Value>> {
        self.reply_at(Instant::now())
    }
    pub(super) fn reply_at(&self, now: Instant) -> Result<Option<Value>> {
        let mut s = self.lock()?;
        let Some(p) = s.pending.as_ref() else {
            return Ok(None);
        };
        let expired = now >= p.deadline || s.stop.is_some();
        if !expired && p.answer.is_none() {
            return Ok(None);
        }
        let p = s.pending.take().unwrap();
        let decision = if !expired && p.answer == Some(true) {
            "accept"
        } else {
            "decline"
        };
        s.tools[p.index].decision = Some(decision);
        Ok(Some(json!({"id":p.rpc,"result":{"decision":decision}})))
    }
    pub fn request(&self, v: &Value) -> Result<()> {
        let mut s = self.lock()?;
        let b = s.binding.clone().ok_or("缺少轮次")?;
        let p = &v["params"];
        let rpc = &v["id"];
        if s.phase != "running"
            || p["threadId"] != b.thread_id
            || p["turnId"] != b.turn_id
            || s.stop.is_some()
            || s.pending.is_some()
            || !(rpc.is_i64()
                || rpc
                    .as_str()
                    .is_some_and(|x| !x.is_empty() && x.len() <= 128))
            || !s.used.insert(rpc.to_string())
        {
            return Err("无效的审批归属".into());
        }
        let index = s
            .tools
            .iter()
            .position(|t| t.id == p["itemId"] && t.status == "inProgress" && t.decision.is_none())
            .ok_or("审批目标无效")?;
        let t = &s.tools[index];
        let keys = p.as_object().ok_or("无效审批")?.keys();
        if keys.into_iter().any(|k| {
            !matches!(
                k.as_str(),
                "kind"
                    | "startedAtMs"
                    | "threadId"
                    | "turnId"
                    | "itemId"
                    | "reason"
                    | "command"
                    | "cwd"
                    | "commandActions"
                    | "availableDecisions"
                    | "approvalId"
            ) && !p[k].is_null()
        }) {
            return Err("请求包含额外权限".into());
        }
        match v["method"].as_str() {
            Some("item/commandExecution/requestApproval")
                if t.command.is_some()
                    && p["command"] == json!(t.command)
                    && p["cwd"] == self.cwd
                    && (p["kind"].is_null() || p["kind"] == "command")
                    && (p["availableDecisions"].is_null()
                        || p["availableDecisions"].as_array().is_some_and(|a| {
                            a.contains(&json!("accept")) && a.contains(&json!("decline"))
                        })) =>
            {
                ()
            }
            Some("item/fileChange/requestApproval")
                if t.kind == "fileChange"
                    && p["command"].is_null()
                    && (p["cwd"].is_null() || p["cwd"] == self.cwd) =>
            {
                ()
            }
            _ => return Err("拒绝未绑定的操作".into()),
        }
        // A decision must echo the exact snapshot rendered for this operation.
        // Keep raw RPC identifiers, cwd and action data inside the host.
        let material = json!([
            "wp03-approval-v1",
            b.runtime_id,
            s.project,
            self.binding_revision,
            self.cwd,
            s.session,
            s.request,
            b.thread_id,
            b.turn_id,
            rpc,
            p["approvalId"],
            t.id,
            t.kind,
            t.command,
            t.changes,
            p["commandActions"]
        ]);
        let digest = Sha256::digest(serde_json::to_vec(&material)?)
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>();
        s.pending = Some(Pending {
            digest,
            index,
            rpc: rpc.clone(),
            deadline: Instant::now() + Duration::from_secs(30),
            answer: None,
        });
        Ok(())
    }
    pub fn observe(&self, v: &Value) -> Result<bool> {
        let p = &v["params"];
        let mut s = self.lock()?;
        let b = s.binding.as_ref().ok_or("未绑定")?;
        if s.phase != "running" {
            return Err("工程任务已结束".into());
        }
        if p["threadId"] != b.thread_id {
            return Ok(false);
        }
        if v["method"] == "serverRequest/resolved"
            && s.pending.as_ref().is_some_and(|a| a.rpc == p["requestId"])
        {
            let a = s.pending.take().unwrap();
            s.tools[a.index].decision = Some("cleared");
            return Ok(true);
        }
        if p["turnId"] != b.turn_id {
            return Ok(false);
        }
        if v["method"] == "item/commandExecution/outputDelta" {
            let t = s
                .tools
                .iter_mut()
                .find(|t| t.id == p["itemId"] && t.command.is_some() && t.status == "inProgress")
                .ok_or("输出目标无效")?;
            if t.decision != Some("accept") {
                return Err("未批准的命令输出".into());
            }
            if t.output.len() < 65536 {
                t.output
                    .push_str(&output(p["delta"].as_str().ok_or("无效输出")?))
            }
            return Ok(true);
        }
        if !matches!(
            v["method"].as_str(),
            Some("item/started" | "item/completed")
        ) {
            return Ok(false);
        }
        let item = &p["item"];
        let (kind, command, files) = match item["type"].as_str() {
            Some("commandExecution") => {
                if item["cwd"] != self.cwd {
                    return Err("命令目录不符".into());
                }
                let read = item["commandActions"]
                    .as_array()
                    .is_some_and(|a| !a.is_empty() && a.iter().all(|x| x["type"] == "read"));
                (
                    if read { "read" } else { "command" },
                    Some(field(item, "command", 4096)?.to_owned()),
                    vec![],
                )
            }
            Some("fileChange") => ("fileChange", None, changes(item, &self.cwd)?),
            _ => return Ok(false),
        };
        let id = field(item, "id", 128)?.to_owned();
        let status = field(item, "status", 32)?.to_owned();
        if v["method"] == "item/started" {
            if s.tools.len() >= 32 || status != "inProgress" || s.tools.iter().any(|t| t.id == id) {
                return Err("工具开始事件冲突".into());
            }
            s.tools.push(Tool {
                id,
                status,
                kind,
                command,
                changes: files,
                output: String::new(),
                exit_code: None,
                decision: None,
            });
        } else {
            if s.pending
                .as_ref()
                .is_some_and(|p| s.tools[p.index].id == id)
            {
                return Err("审批未结束".into());
            }
            let t = s
                .tools
                .iter_mut()
                .find(|t| t.id == id)
                .ok_or("工具无开始事件")?;
            if t.kind != kind
                || t.command != command
                || t.changes != files
                || t.status != "inProgress"
                || !matches!(status.as_str(), "completed" | "failed" | "declined")
                || (status == "completed" && t.decision != Some("accept"))
            {
                return Err("工具结果冲突".into());
            }
            t.status = status;
            t.exit_code = item["exitCode"].as_i64();
            if let Some(full) = item["aggregatedOutput"].as_str() {
                t.output = output(full)
            }
        }
        Ok(true)
    }
    /// A completed RPC describes what the peer reported. It does not prove
    /// the resulting bytes on disk or that a stopped write was rolled back.
    pub fn needs_file_verification(&self) -> Result<bool> {
        Ok(self
            .lock()?
            .tools
            .iter()
            .any(|t| t.kind == "fileChange" && t.status != "declined"))
    }
    pub fn complete(&self) -> Result<()> {
        let s = self.lock()?;
        if s.phase != "running"
            || s.pending.is_some()
            || s.tools.iter().any(|t| {
                t.status == "inProgress"
                    || (t.status == "completed" && t.decision != Some("accept"))
            })
        {
            return Err("缺少工具终态".into());
        }
        Ok(())
    }
    pub fn finish(
        &self,
        phase: &'static str,
        stop: Option<&'static str>,
        result: &str,
    ) -> Result<()> {
        let mut s = self.lock()?;
        s.pending = None;
        s.input = None;
        s.phase = phase;
        s.stop = stop;
        s.result = output(result);
        Ok(())
    }
}
