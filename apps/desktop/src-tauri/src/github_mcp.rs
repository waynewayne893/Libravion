//! Project-scoped GitHub MCP read-only entry.
//!
//! Official server: https://github.com/github/github-mcp-server
//! Official remote read-only issues toolset:
//! https://api.githubcopilot.com/mcp/x/issues/readonly
//!
//! This module implements the local project/repository/tool gate and the official
//! `tools/call` envelope for `list_issues`. The live transport is a small
//! Streamable HTTP MCP client for the official remote endpoint. It reads the
//! already-authenticated GitHub CLI session in-process through `gh auth token`
//! (never stored, logged or sent to the WebView). A deterministic local fixture
//! remains available for offline verification. OAuth onboarding and a generic
//! credential manager are not implemented here.

use crate::store::Store;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const OFFICIAL_ISSUES_READONLY_ENDPOINT: &str =
    "https://api.githubcopilot.com/mcp/x/issues/readonly";
pub const ISSUE_LIST_TOOL: &str = "list_issues";
pub const LOCAL_FIXTURE_SOURCE: &str = "local_fixture";
pub const LIVE_SOURCE: &str = "github_mcp";
const LOCAL_FIXTURE_NOTICE: &str =
    "本地合成样例，不是 GitHub 实时数据；未连接 GitHub，也未读取任何凭据。";
const LIVE_NOTICE: &str = "已通过官方 GitHub MCP 远程只读端点读取 GitHub 数据。";
const MCP_PROTOCOL_VERSION: &str = "2025-06-18";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectGithubMcp {
    pub project_id: i64,
    pub repository: String,
    pub read_only_enabled: bool,
    pub updated_at_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueRow {
    pub number: u64,
    pub title: String,
    pub state: String,
    pub author: Option<String>,
    pub labels: Vec<String>,
    pub updated_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueListResult {
    pub source: &'static str,
    pub live: bool,
    pub notice: &'static str,
    pub repository: String,
    pub endpoint: &'static str,
    pub issues: Vec<IssueRow>,
    pub total_count: Option<u64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ToolCallRequest {
    pub project_id: i64,
    pub repository: String,
    pub tool: String,
    #[serde(default)]
    pub arguments: Value,
}

#[derive(Debug, PartialEq, Eq)]
pub struct GateError {
    pub code: &'static str,
    pub message: String,
}

impl GateError {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self { code, message: message.into() }
    }
}

impl std::fmt::Display for GateError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{} ({})", self.message, self.code)
    }
}

impl std::error::Error for GateError {}

fn invalid_repository() -> GateError {
    GateError::new(
        "invalid_repository",
        "GitHub 仓库格式应为 owner/repo，仅支持 github.com 仓库",
    )
}

fn project_not_found() -> GateError {
    GateError::new("project_not_found", "项目不存在或已删除")
}

fn not_bound() -> GateError {
    GateError::new("not_bound", "项目尚未绑定 GitHub 仓库")
}

fn repository_mismatch() -> GateError {
    GateError::new("repository_mismatch", "目标仓库与项目绑定的 GitHub 仓库不匹配")
}

fn not_enabled() -> GateError {
    GateError::new("not_enabled", "项目尚未开启 GitHub MCP 只读能力")
}

fn invalid_arguments(message: impl Into<String>) -> GateError {
    GateError::new("invalid_arguments", message)
}

fn storage_error(error: impl std::fmt::Display) -> GateError {
    GateError::new("storage_error", error.to_string())
}

fn invalid_response(message: impl Into<String>) -> GateError {
    GateError::new("invalid_response", message)
}

fn valid_owner(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 39
        && !value.starts_with('-')
        && !value.ends_with('-')
        && value.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

fn valid_repo(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 100
        && value != "."
        && value != ".."
        && value.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

/// Canonicalize the manual repository choice to lowercase `owner/repo`.
/// Accepts that form plus a github.com URL or git@github.com form; no other host.
pub fn normalize_repository(input: &str) -> Result<String, GateError> {
    let raw = input.trim();
    if raw.is_empty() || raw.len() > 300 || raw.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(invalid_repository());
    }
    let lower = raw.to_ascii_lowercase();
    let mut value = raw;
    for prefix in ["https://github.com/", "http://github.com/", "github.com/"] {
        if lower.starts_with(prefix) {
            value = &raw[prefix.len()..];
            break;
        }
    }
    if value.to_ascii_lowercase().starts_with("git@github.com:") {
        value = &value["git@github.com:".len()..];
    }
    let value = value.trim_end_matches('/');
    let value = value.strip_suffix(".git").unwrap_or(value);
    let Some((owner, repo)) = value.split_once('/') else {
        return Err(invalid_repository());
    };
    if repo.contains('/') || !valid_owner(owner) || !valid_repo(repo) {
        return Err(invalid_repository());
    }
    Ok(format!("{}/{}", owner.to_ascii_lowercase(), repo.to_ascii_lowercase()))
}

fn now_ms() -> Result<i64, GateError> {
    let millis = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| GateError::new("storage_error", "系统时间无效"))?
        .as_millis();
    i64::try_from(millis).map_err(|_| GateError::new("storage_error", "系统时间无效"))
}

fn project_exists(store: &Store, project_id: i64) -> Result<bool, GateError> {
    if project_id <= 0 {
        return Ok(false);
    }
    store
        .0
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM projects WHERE id=?1)",
            [project_id],
            |r| r.get::<_, i64>(0),
        )
        .map(|value| value != 0)
        .map_err(storage_error)
}

fn load_binding(store: &Store, project_id: i64) -> Result<Option<ProjectGithubMcp>, GateError> {
    store
        .0
        .query_row(
            "SELECT project_id, repository, read_only_enabled, updated_at_ms
             FROM project_github_mcp WHERE project_id=?1",
            [project_id],
            |row| {
                Ok(ProjectGithubMcp {
                    project_id: row.get(0)?,
                    repository: row.get(1)?,
                    read_only_enabled: row.get::<_, i64>(2)? != 0,
                    updated_at_ms: row.get(3)?,
                })
            },
        )
        .optional()
        .map_err(storage_error)
}

pub fn read_project_github_mcp(
    store: &Store,
    project_id: i64,
) -> Result<Option<ProjectGithubMcp>, GateError> {
    if !project_exists(store, project_id)? {
        return Err(project_not_found());
    }
    load_binding(store, project_id)
}

/// Save or replace the project's repository choice. New bindings are disabled;
/// changing the repository always clears the previous read-only opt-in.
pub fn save_project_github_repository(
    store: &mut Store,
    project_id: i64,
    repository: &str,
) -> Result<ProjectGithubMcp, GateError> {
    let repository = normalize_repository(repository)?;
    if !project_exists(store, project_id)? {
        return Err(project_not_found());
    }
    let now = now_ms()?;
    let tx = store.0.transaction().map_err(storage_error)?;
    tx.execute(
        "INSERT INTO project_github_mcp(project_id, repository, read_only_enabled, updated_at_ms)
         VALUES (?1, ?2, 0, ?3)
         ON CONFLICT(project_id) DO UPDATE SET
           repository=excluded.repository,
           read_only_enabled=CASE WHEN project_github_mcp.repository = excluded.repository
                                  THEN project_github_mcp.read_only_enabled ELSE 0 END,
           updated_at_ms=excluded.updated_at_ms",
        params![project_id, &repository, now],
    )
    .map_err(storage_error)?;
    let enabled: i64 = tx
        .query_row(
            "SELECT read_only_enabled FROM project_github_mcp WHERE project_id=?1",
            [project_id],
            |r| r.get(0),
        )
        .map_err(storage_error)?;
    tx.commit().map_err(storage_error)?;
    Ok(ProjectGithubMcp {
        project_id,
        repository,
        read_only_enabled: enabled != 0,
        updated_at_ms: now,
    })
}

pub fn set_project_github_mcp_enabled(
    store: &mut Store,
    project_id: i64,
    repository: &str,
    enabled: bool,
) -> Result<ProjectGithubMcp, GateError> {
    let requested = normalize_repository(repository)?;
    if !project_exists(store, project_id)? {
        return Err(project_not_found());
    }
    let Some(binding) = load_binding(store, project_id)? else {
        return Err(not_bound());
    };
    if binding.repository != requested {
        return Err(repository_mismatch());
    }
    let now = now_ms()?;
    store
        .0
        .execute(
            "UPDATE project_github_mcp SET read_only_enabled=?1, updated_at_ms=?2
             WHERE project_id=?3 AND repository=?4",
            params![enabled, now, project_id, &binding.repository],
        )
        .map_err(storage_error)?;
    Ok(ProjectGithubMcp { read_only_enabled: enabled, updated_at_ms: now, ..binding })
}

#[derive(Debug, Clone, PartialEq)]
pub struct AuthorizedCall {
    pub project_id: i64,
    pub repository: String,
    pub endpoint: &'static str,
    pub payload: Value,
}

fn canonical_issue_list_arguments(
    arguments: &Value,
    binding: &ProjectGithubMcp,
) -> Result<Value, GateError> {
    let Some(obj) = arguments.as_object() else {
        return Err(invalid_arguments("list_issues 参数必须是对象"));
    };
    if obj.keys().any(|key| !matches!(key.as_str(), "owner" | "repo" | "state" | "perPage" | "after")) {
        return Err(invalid_arguments("list_issues 请求包含首版未开放或未知的参数"));
    }
    let Some((owner, repo)) = binding.repository.split_once('/') else {
        return Err(storage_error("绑定仓库数据无效"));
    };
    let owner_arg = obj.get("owner").and_then(Value::as_str);
    let repo_arg = obj.get("repo").and_then(Value::as_str);
    if owner_arg.is_none() || repo_arg.is_none() {
        return Err(invalid_arguments("list_issues 必须包含 owner 与 repo"));
    }
    if !owner_arg.unwrap().eq_ignore_ascii_case(owner)
        || !repo_arg.unwrap().eq_ignore_ascii_case(repo)
    {
        return Err(repository_mismatch());
    }

    let mut canonical = Map::new();
    canonical.insert("owner".into(), Value::String(owner.to_owned()));
    canonical.insert("repo".into(), Value::String(repo.to_owned()));
    canonical.insert(
        "fields".into(),
        json!(["number", "title", "state", "user", "labels", "updated_at"]),
    );
    let per_page = match obj.get("perPage") {
        None => 10,
        Some(value) => match value.as_u64() {
            Some(value) if (1..=100).contains(&value) => value,
            _ => return Err(invalid_arguments("list_issues 的 perPage 必须是 1 到 100 的整数")),
        },
    };
    canonical.insert("perPage".into(), json!(per_page));
    if let Some(value) = obj.get("state") {
        let state = value
            .as_str()
            .ok_or_else(|| invalid_arguments("list_issues 的 state 必须是 OPEN 或 CLOSED"))?
            .to_ascii_uppercase();
        if !matches!(state.as_str(), "OPEN" | "CLOSED") {
            return Err(invalid_arguments("list_issues 的 state 必须是 OPEN 或 CLOSED"));
        }
        canonical.insert("state".into(), json!(state));
    }
    if let Some(value) = obj.get("after") {
        let after = value
            .as_str()
            .ok_or_else(|| invalid_arguments("list_issues 的 after 必须是分页游标字符串"))?;
        if after.is_empty() || after.len() > 512 || after.chars().any(char::is_control) {
            return Err(invalid_arguments("list_issues 的 after 游标无效"));
        }
        canonical.insert("after".into(), Value::String(after.to_owned()));
    }
    Ok(Value::Object(canonical))
}

/// The single call-time gate. A binding is not authorization: project existence,
/// explicit per-project opt-in, target repository equality in both places, and
/// the one-tool allowlist are all checked here, before any transport is called.
pub fn authorize_call(
    store: &Store,
    request: &ToolCallRequest,
) -> Result<AuthorizedCall, GateError> {
    if !project_exists(store, request.project_id)? {
        return Err(project_not_found());
    }
    let selected: Option<i64> = store
        .0
        .query_row("SELECT project FROM selection WHERE id=1", [], |r| r.get(0))
        .map_err(storage_error)?;
    if selected != Some(request.project_id) {
        return Err(GateError::new(
            "project_not_selected",
            "请求项目与宿主当前选择的项目不一致，已拒绝跨项目调用",
        ));
    }
    let Some(binding) = load_binding(store, request.project_id)? else {
        return Err(not_bound());
    };
    let requested = normalize_repository(&request.repository)?;
    if binding.repository != requested {
        return Err(repository_mismatch());
    }
    if !binding.read_only_enabled {
        return Err(not_enabled());
    }
    if request.tool != ISSUE_LIST_TOOL {
        return Err(GateError::new(
            "tool_not_allowed",
            "仅允许只读工具 list_issues；写操作与其他工具一律拒绝",
        ));
    }
    let arguments = canonical_issue_list_arguments(&request.arguments, &binding)?;
    let payload = json!({
        "jsonrpc": "2.0",
        "id": "libravion-issue-list",
        "method": "tools/call",
        "params": { "name": ISSUE_LIST_TOOL, "arguments": arguments }
    });
    Ok(AuthorizedCall {
        project_id: request.project_id,
        repository: binding.repository,
        endpoint: OFFICIAL_ISSUES_READONLY_ENDPOINT,
        payload,
    })
}

fn with_authorized_call<T, F>(
    store: &Store,
    request: &ToolCallRequest,
    transport: F,
) -> Result<T, GateError>
where
    F: FnOnce(&AuthorizedCall) -> Result<T, GateError>,
{
    let call = authorize_call(store, request)?;
    transport(&call)
}

fn fixture_issues() -> Vec<Value> {
    vec![
        json!({
            "number": 101,
            "title": "本地样例：确认项目级 Issue 只读链路",
            "state": "OPEN",
            "user": { "login": "local-fixture" },
            "labels": ["local-fixture", "read-only"],
            "updated_at": "2026-12-19T00:00:00Z"
        }),
        json!({
            "number": 102,
            "title": "本地样例：切换项目或仓库时在调用前拒绝",
            "state": "OPEN",
            "user": { "login": "local-fixture" },
            "labels": ["local-fixture", "safety"],
            "updated_at": "2026-12-19T00:01:00Z"
        }),
        json!({
            "number": 103,
            "title": "本地样例：写入工具请求应被拒绝",
            "state": "CLOSED",
            "user": { "login": "local-fixture" },
            "labels": ["local-fixture", "safety"],
            "updated_at": "2026-12-19T00:02:00Z"
        }),
    ]
}

fn local_fixture_response(call: &AuthorizedCall) -> Result<Value, GateError> {
    if call.payload.get("method").and_then(Value::as_str) != Some("tools/call")
        || call.payload.pointer("/params/name").and_then(Value::as_str) != Some(ISSUE_LIST_TOOL)
    {
        return Err(GateError::new("transport_error", "本地样例仅接受已授权的 list_issues 调用"));
    }
    let arguments = call
        .payload
        .pointer("/params/arguments")
        .and_then(Value::as_object)
        .ok_or_else(|| invalid_response("授权请求缺少 list_issues arguments"))?;
    let owner = arguments.get("owner").and_then(Value::as_str).unwrap_or("");
    let repo = arguments.get("repo").and_then(Value::as_str).unwrap_or("");
    if format!("{owner}/{repo}") != call.repository {
        return Err(repository_mismatch());
    }
    let state = arguments.get("state").and_then(Value::as_str);
    let issues: Vec<Value> = fixture_issues()
        .into_iter()
        .filter(|issue| state.map_or(true, |wanted| issue.get("state").and_then(Value::as_str) == Some(wanted)))
        .collect();
    let structured = json!({
        "issues": issues,
        "totalCount": issues.len(),
        "pageInfo": { "hasNextPage": false, "hasPreviousPage": false }
    });
    let text = serde_json::to_string(&structured)
        .map_err(|e| invalid_response(format!("本地样例 JSON 序列化失败：{e}")))?;
    Ok(json!({
        "jsonrpc": "2.0",
        "id": call.payload.get("id").cloned().unwrap_or(Value::Null),
        "result": {
            "content": [{ "type": "text", "text": text }],
            "structuredContent": structured,
            "isError": false
        }
    }))
}

fn content_text(result: &Value) -> Option<String> {
    let items = result.get("content")?.as_array()?;
    let texts: Vec<&str> = items
        .iter()
        .filter(|item| item.get("type").and_then(Value::as_str) == Some("text"))
        .filter_map(|item| item.get("text").and_then(Value::as_str))
        .collect();
    if texts.is_empty() {
        None
    } else {
        Some(texts.join("\n"))
    }
}

fn parse_issue_row(item: &Value) -> Result<IssueRow, GateError> {
    let Some(obj) = item.as_object() else {
        return Err(invalid_response("Issue 条目不是对象"));
    };
    let number = obj
        .get("number")
        .and_then(Value::as_u64)
        .filter(|number| *number > 0)
        .ok_or_else(|| invalid_response("Issue 缺少 number"))?;
    let title = obj
        .get("title")
        .and_then(Value::as_str)
        .map(str::to_owned)
        .ok_or_else(|| invalid_response("Issue 缺少 title"))?;
    let state = obj.get("state").and_then(Value::as_str).unwrap_or("UNKNOWN").to_owned();
    let author = obj
        .get("user")
        .and_then(Value::as_object)
        .and_then(|user| user.get("login"))
        .and_then(Value::as_str)
        .map(str::to_owned);
    let labels = obj
        .get("labels")
        .and_then(Value::as_array)
        .map(|labels| {
            labels
                .iter()
                .filter_map(|label| match label {
                    Value::String(name) => Some(name.clone()),
                    Value::Object(map) => {
                        map.get("name").and_then(Value::as_str).map(str::to_owned)
                    }
                    _ => None,
                })
                .collect()
        })
        .unwrap_or_default();
    let updated_at = obj
        .get("updated_at")
        .and_then(Value::as_str)
        .map(str::to_owned);
    Ok(IssueRow { number, title, state, author, labels, updated_at })
}

fn parse_issue_list_result(result: &Value) -> Result<(Vec<IssueRow>, Option<u64>), GateError> {
    if result.get("isError").and_then(Value::as_bool) == Some(true) {
        let text = content_text(result)
            .unwrap_or_else(|| "GitHub MCP 工具返回错误".to_owned())
            .chars()
            .take(500)
            .collect::<String>();
        return Err(GateError::new("transport_error", format!("GitHub MCP 工具返回错误：{text}")));
    }
    let payload = if let Some(structured) = result.get("structuredContent") {
        structured.clone()
    } else if let Some(text) = content_text(result) {
        serde_json::from_str(&text)
            .map_err(|e| invalid_response(format!("GitHub MCP text 内容不是 JSON：{e}")))?
    } else {
        return Err(invalid_response("GitHub MCP 响应缺少 structuredContent 或 text 内容"));
    };
    let Some(items) = payload.get("issues").and_then(Value::as_array) else {
        return Err(invalid_response("GitHub MCP list_issues 响应缺少 issues 数组"));
    };
    let mut issues = Vec::with_capacity(items.len());
    for item in items {
        issues.push(parse_issue_row(item)?);
    }
    Ok((issues, payload.get("totalCount").and_then(Value::as_u64)))
}

fn parse_issue_list_response(
    response: &Value,
) -> Result<(Vec<IssueRow>, Option<u64>), GateError> {
    if let Some(error) = response.get("error") {
        let message = error.get("message").and_then(Value::as_str).unwrap_or("未知错误");
        return Err(GateError::new("transport_error", format!("GitHub MCP 返回错误：{message}")));
    }
    let result = response
        .get("result")
        .ok_or_else(|| invalid_response("GitHub MCP 响应缺少 result"))?;
    parse_issue_list_result(result)
}

/// Local verification path: authorize first, then use only the synthetic fixture
/// response. This function makes no network request and reads no credentials.
pub fn call_local_fixture_list_issues(
    store: &Store,
    request: &ToolCallRequest,
) -> Result<IssueListResult, GateError> {
    with_authorized_call(store, request, |call| {
        let response = local_fixture_response(call)?;
        let (issues, total_count) = parse_issue_list_response(&response)?;
        Ok(IssueListResult {
            source: LOCAL_FIXTURE_SOURCE,
            live: false,
            notice: LOCAL_FIXTURE_NOTICE,
            repository: call.repository.clone(),
            endpoint: call.endpoint,
            issues,
            total_count,
        })
    })
}

fn github_cli_token() -> Result<String, GateError> {
    let output = std::process::Command::new("gh")
        .args(["auth", "token", "--hostname", "github.com"])
        .output()
        .map_err(|_| {
            GateError::new(
                "github_auth_unavailable",
                "未找到可用的 GitHub CLI 登录（请先执行 gh auth login）。",
            )
        })?;
    if !output.status.success() {
        return Err(GateError::new(
            "github_auth_unavailable",
            "GitHub CLI 尚未登录，请先执行 gh auth login。",
        ));
    }
    let token = String::from_utf8(output.stdout)
        .map_err(|_| GateError::new("github_auth_unavailable", "GitHub CLI 登录输出无法读取。"))?;
    let token = token.trim();
    if token.is_empty() || token.len() > 4096 || token.chars().any(char::is_whitespace) {
        return Err(GateError::new(
            "github_auth_unavailable",
            "GitHub CLI 未返回可用的登录令牌。",
        ));
    }
    Ok(token.to_owned())
}

struct McpHttpReply {
    session_id: Option<String>,
    messages: Vec<Value>,
}

fn github_mcp_network_error(error: &reqwest::Error) -> GateError {
    let message = if error.is_timeout() {
        "访问 GitHub MCP 超时"
    } else if error.is_connect() {
        "无法连接 GitHub MCP 远程端点"
    } else {
        "访问 GitHub MCP 远程端点失败"
    };
    GateError::new("github_mcp_network_error", message)
}

fn parse_mcp_messages(
    content_type: Option<&str>,
    body: &str,
) -> Result<Vec<Value>, GateError> {
    let trimmed = body.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let is_sse = content_type
        .map(|value| value.to_ascii_lowercase().contains("text/event-stream"))
        .unwrap_or(false)
        || trimmed.starts_with("event:")
        || trimmed.starts_with("data:");
    if !is_sse {
        let value: Value = serde_json::from_str(trimmed)
            .map_err(|_| invalid_response("GitHub MCP 响应不是合法 JSON"))?;
        return if let Some(array) = value.as_array() {
            Ok(array.clone())
        } else {
            Ok(vec![value])
        };
    }

    fn flush(messages: &mut Vec<Value>, data: &mut Vec<String>) {
        if data.is_empty() {
            return;
        }
        let joined = data.join("\n");
        data.clear();
        if let Ok(value) = serde_json::from_str::<Value>(&joined) {
            messages.push(value);
        }
    }

    let mut messages = Vec::new();
    let mut data: Vec<String> = Vec::new();
    for raw in body.split('\n') {
        let line = raw.trim_end_matches('\r');
        if line.is_empty() {
            flush(&mut messages, &mut data);
        } else if let Some(rest) = line.strip_prefix("data:") {
            data.push(rest.strip_prefix(' ').unwrap_or(rest).to_owned());
        }
    }
    flush(&mut messages, &mut data);
    if messages.is_empty() {
        return Err(invalid_response("GitHub MCP SSE 响应不含 JSON-RPC 消息"));
    }
    Ok(messages)
}

fn rpc_result_for_id(messages: &[Value], id: i64) -> Result<Value, GateError> {
    let Some(message) = messages
        .iter()
        .find(|message| message.get("id").and_then(Value::as_i64) == Some(id))
    else {
        return Err(invalid_response("GitHub MCP 响应缺少本次请求的 id"));
    };
    if let Some(error) = message.get("error") {
        let detail = error
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("未知错误")
            .chars()
            .take(300)
            .collect::<String>();
        return Err(GateError::new("transport_error", format!("GitHub MCP 返回错误：{detail}")));
    }
    message
        .get("result")
        .cloned()
        .ok_or_else(|| invalid_response("GitHub MCP 响应缺少 result"))
}

fn mcp_post_blocking(
    client: &reqwest::blocking::Client,
    endpoint: &str,
    token: &str,
    session_id: Option<&str>,
    protocol_version: Option<&str>,
    payload: &Value,
    read_messages: bool,
) -> Result<McpHttpReply, GateError> {
    let mut request = client
        .post(endpoint)
        .bearer_auth(token)
        .header(reqwest::header::ACCEPT, "application/json, text/event-stream")
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .json(payload);
    if let Some(session_id) = session_id {
        request = request.header("mcp-session-id", session_id);
    }
    if let Some(protocol_version) = protocol_version {
        request = request.header("mcp-protocol-version", protocol_version);
    }
    let response = request.send().map_err(|e| github_mcp_network_error(&e))?;
    let status = response.status();
    let session_id = response
        .headers()
        .get("mcp-session-id")
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned);
    let content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned);
    let body = response.text().map_err(|e| github_mcp_network_error(&e))?;
    if !status.is_success() {
        return Err(GateError::new(
            "github_mcp_http_error",
            format!("GitHub MCP 远程端点返回 HTTP {}。", status.as_u16()),
        ));
    }
    let messages = if read_messages {
        parse_mcp_messages(content_type.as_deref(), &body)?
    } else {
        Vec::new()
    };
    Ok(McpHttpReply { session_id, messages })
}

/// Live read-only path. The caller must have passed `authorize_call` first.
/// The GitHub CLI token is read into memory for one request and never appears in
/// an error, a log line, the WebView or the database.
pub fn call_live_list_issues_authorized(
    call: &AuthorizedCall,
) -> Result<IssueListResult, GateError> {
    if call.endpoint != OFFICIAL_ISSUES_READONLY_ENDPOINT {
        return Err(invalid_response("GitHub MCP 端点不在本任务授权范围内"));
    }
    let token = github_cli_token()?;
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(30))
        .connect_timeout(Duration::from_secs(10))
        .user_agent(concat!("Libravion/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|_| GateError::new("github_mcp_network_error", "无法初始化 GitHub MCP 客户端"))?;

    let init = mcp_post_blocking(
        &client,
        call.endpoint,
        &token,
        None,
        None,
        &json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "protocolVersion": MCP_PROTOCOL_VERSION,
                "capabilities": {},
                "clientInfo": {
                    "name": "libravion-github-mcp",
                    "version": env!("CARGO_PKG_VERSION")
                }
            }
        }),
        true,
    )?;
    let init_result = rpc_result_for_id(&init.messages, 1)?;
    let protocol_version = init_result
        .get("protocolVersion")
        .and_then(Value::as_str)
        .unwrap_or(MCP_PROTOCOL_VERSION)
        .to_owned();
    let session_id = init.session_id.as_deref();
    mcp_post_blocking(
        &client,
        call.endpoint,
        &token,
        session_id,
        Some(&protocol_version),
        &json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }),
        false,
    )?;

    let mut tool_payload = call.payload.clone();
    tool_payload["id"] = json!(2);
    let tool_reply = mcp_post_blocking(
        &client,
        call.endpoint,
        &token,
        session_id,
        Some(&protocol_version),
        &tool_payload,
        true,
    )?;
    let tool_result = rpc_result_for_id(&tool_reply.messages, 2)?;
    let (issues, total_count) = parse_issue_list_result(&tool_result)?;
    Ok(IssueListResult {
        source: LIVE_SOURCE,
        live: true,
        notice: LIVE_NOTICE,
        repository: call.repository.clone(),
        endpoint: call.endpoint,
        issues,
        total_count,
    })
}

/// Live list path with the same call-time gate as the local fixture path.
pub fn call_live_list_issues(
    store: &Store,
    request: &ToolCallRequest,
) -> Result<IssueListResult, GateError> {
    let call = authorize_call(store, request)?;
    call_live_list_issues_authorized(&call)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::{Edit, Store};
    use std::cell::Cell;
    use std::path::Path;

    fn store() -> Store {
        let mut store = Store::open(Path::new(":memory:")).unwrap();
        for name in ["Alpha", "Beta"] {
            store.edit(Edit::Project { name: name.into() }).unwrap();
        }
        store.edit(Edit::Select { project: Some(1), session: None }).unwrap();
        store
    }

    fn select_project(store: &mut Store, project_id: i64) {
        store.edit(Edit::Select { project: Some(project_id), session: None }).unwrap();
    }

    fn request(project_id: i64, repository: &str, tool: &str) -> ToolCallRequest {
        let (owner, repo) = repository.split_once('/').unwrap_or((repository, ""));
        ToolCallRequest {
            project_id,
            repository: repository.into(),
            tool: tool.into(),
            arguments: json!({ "owner": owner, "repo": repo }),
        }
    }

    fn enable(store: &mut Store, project_id: i64, repository: &str) {
        let saved = save_project_github_repository(store, project_id, repository).unwrap();
        assert!(!saved.read_only_enabled, "new binding must default to disabled");
        let enabled = set_project_github_mcp_enabled(store, project_id, repository, true).unwrap();
        assert!(enabled.read_only_enabled);
    }

    fn rejected_without_transport(store: &Store, request: &ToolCallRequest) -> GateError {
        let calls = Cell::new(0);
        let outcome: Result<(), GateError> = with_authorized_call(store, request, |_call| {
            calls.set(calls.get() + 1);
            Ok(())
        });
        let error = outcome.expect_err("request must be rejected");
        assert_eq!(calls.get(), 0, "transport must not run after a gate rejection");
        error
    }

    #[test]
    fn repository_normalization_is_strict_and_canonical() {
        assert_eq!(normalize_repository("  WayneWayne893/Libravion.git ").unwrap(), "waynewayne893/libravion");
        assert_eq!(
            normalize_repository("https://github.com/WayneWayne893/Libravion/").unwrap(),
            "waynewayne893/libravion"
        );
        assert_eq!(
            normalize_repository("git@github.com:WayneWayne893/Libravion.git").unwrap(),
            "waynewayne893/libravion"
        );
        for bad in [
            "",
            "acme",
            "acme/demo/extra",
            "https://gitlab.com/acme/demo",
            "acme?x/demo",
            "acme/demo?x",
            "a b/demo",
            "-acme/demo",
            "acme-/demo",
            "acme/..",
            "acme/",
            "/demo",
        ] {
            assert!(normalize_repository(bad).is_err(), "expected invalid repository: {bad:?}");
        }
    }

    #[test]
    fn unbound_and_unknown_projects_are_rejected_before_transport() {
        let store = store();
        let error = rejected_without_transport(&store, &request(1, "acme/demo", "list_issues"));
        assert_eq!(error.code, "not_bound");
        let error = rejected_without_transport(&store, &request(99, "acme/demo", "list_issues"));
        assert_eq!(error.code, "project_not_found");
    }

    #[test]
    fn binding_defaults_to_disabled_and_manual_enable_is_reversible() {
        let mut store = store();
        let saved = save_project_github_repository(&mut store, 1, "acme/demo").unwrap();
        assert!(!saved.read_only_enabled);
        let error = rejected_without_transport(&store, &request(1, "acme/demo", "list_issues"));
        assert_eq!(error.code, "not_enabled");

        let enabled = set_project_github_mcp_enabled(&mut store, 1, "acme/demo", true).unwrap();
        assert!(enabled.read_only_enabled);
        let calls = Cell::new(0);
        let payload = with_authorized_call(&store, &request(1, "acme/demo", "list_issues"), |call| {
            calls.set(calls.get() + 1);
            Ok(call.payload.clone())
        })
        .unwrap();
        assert_eq!(calls.get(), 1);
        assert_eq!(payload.pointer("/params/name").and_then(Value::as_str), Some("list_issues"));

        let resaved = save_project_github_repository(&mut store, 1, "acme/demo").unwrap();
        assert!(resaved.read_only_enabled, "saving the same repository keeps the existing manual opt-in");

        let disabled = set_project_github_mcp_enabled(&mut store, 1, "acme/demo", false).unwrap();
        assert!(!disabled.read_only_enabled);
        let error = rejected_without_transport(&store, &request(1, "acme/demo", "list_issues"));
        assert_eq!(error.code, "not_enabled");
    }

    #[test]
    fn repository_mismatch_is_rejected_in_both_request_and_tool_arguments() {
        let mut store = store();
        enable(&mut store, 1, "acme/demo");

        let other_repo = request(1, "acme/other", "list_issues");
        assert_eq!(rejected_without_transport(&store, &other_repo).code, "repository_mismatch");

        let wrong_arguments = ToolCallRequest {
            project_id: 1,
            repository: "acme/demo".into(),
            tool: "list_issues".into(),
            arguments: json!({ "owner": "acme", "repo": "other" }),
        };
        assert_eq!(rejected_without_transport(&store, &wrong_arguments).code, "repository_mismatch");
    }

    #[test]
    fn switching_project_or_repository_never_reuses_another_opt_in() {
        let mut store = store();
        enable(&mut store, 1, "acme/demo");

        // Project 2 has no binding even for the same repository, and the active
        // selection fence rejects an old-project call while project 2 is selected.
        let project_two = request(2, "acme/demo", "list_issues");
        select_project(&mut store, 2);
        assert_eq!(
            rejected_without_transport(&store, &request(1, "acme/demo", "list_issues")).code,
            "project_not_selected"
        );
        assert_eq!(rejected_without_transport(&store, &project_two).code, "not_bound");

        // Binds on project 2 are separate and start disabled.
        let saved = save_project_github_repository(&mut store, 2, "acme/demo").unwrap();
        assert!(!saved.read_only_enabled);
        assert_eq!(rejected_without_transport(&store, &project_two).code, "not_enabled");
        set_project_github_mcp_enabled(&mut store, 2, "acme/demo", true).unwrap();
        let calls = Cell::new(0);
        with_authorized_call(&store, &project_two, |_call| {
            calls.set(calls.get() + 1);
            Ok(())
        })
        .unwrap();
        assert_eq!(calls.get(), 1);

        // Back on project 1, changing its repository turns its old opt-in off.
        select_project(&mut store, 1);
        assert_eq!(rejected_without_transport(&store, &project_two).code, "project_not_selected");
        let changed = save_project_github_repository(&mut store, 1, "acme/other").unwrap();
        assert_eq!(changed.repository, "acme/other");
        assert!(!changed.read_only_enabled);
        assert_eq!(
            rejected_without_transport(&store, &request(1, "acme/demo", "list_issues")).code,
            "repository_mismatch"
        );
        assert_eq!(
            rejected_without_transport(&store, &request(1, "acme/other", "list_issues")).code,
            "not_enabled"
        );
        enable(&mut store, 1, "acme/other");
        with_authorized_call(&store, &request(1, "acme/other", "list_issues"), |_call| Ok(())).unwrap();

        // Project 2's independent opt-in remains untouched by project 1's change.
        select_project(&mut store, 2);
        with_authorized_call(&store, &project_two, |_call| Ok(())).unwrap();
    }

    #[test]
    fn write_and_non_allowlisted_tools_are_rejected_before_transport() {
        let mut store = store();
        enable(&mut store, 1, "acme/demo");
        for tool in ["create_issue", "update_issue", "add_issue_comment", "issue_read", "get_issue"] {
            let error = rejected_without_transport(&store, &request(1, "acme/demo", tool));
            assert_eq!(error.code, "tool_not_allowed", "tool={tool}");
        }
    }

    #[test]
    fn unauthorized_arguments_are_rejected_before_transport() {
        let mut store = store();
        enable(&mut store, 1, "acme/demo");
        let mut request_with_write_argument = request(1, "acme/demo", "list_issues");
        request_with_write_argument.arguments["title"] = json!("not allowed");
        assert_eq!(
            rejected_without_transport(&store, &request_with_write_argument).code,
            "invalid_arguments"
        );

        let mut request_with_bad_page = request(1, "acme/demo", "list_issues");
        request_with_bad_page.arguments["perPage"] = json!(1000);
        assert_eq!(
            rejected_without_transport(&store, &request_with_bad_page).code,
            "invalid_arguments"
        );
    }

    #[test]
    fn authorized_call_builds_the_official_readonly_list_issues_envelope() {
        let mut store = store();
        enable(&mut store, 1, "acme/demo");
        let request = ToolCallRequest {
            project_id: 1,
            repository: "https://github.com/ACME/DEMO".into(),
            tool: "list_issues".into(),
            arguments: json!({
                "owner": "ACME", "repo": "DEMO", "state": "open",
                "perPage": 40, "after": "cursor-1"
            }),
        };
        let calls = Cell::new(0);
        let payload = with_authorized_call(&store, &request, |call| {
            calls.set(calls.get() + 1);
            assert_eq!(call.endpoint, OFFICIAL_ISSUES_READONLY_ENDPOINT);
            assert_eq!(call.endpoint, "https://api.githubcopilot.com/mcp/x/issues/readonly");
            assert_eq!(call.repository, "acme/demo");
            assert_eq!(call.payload["jsonrpc"], "2.0");
            assert_eq!(call.payload["method"], "tools/call");
            assert_eq!(call.payload["params"]["name"], "list_issues");
            let args = &call.payload["params"]["arguments"];
            assert_eq!(args["owner"], "acme");
            assert_eq!(args["repo"], "demo");
            assert_eq!(args["state"], "OPEN");
            assert_eq!(args["perPage"], 40);
            assert_eq!(args["after"], "cursor-1");
            assert_eq!(args["fields"], json!(["number", "title", "state", "user", "labels", "updated_at"]));
            assert!(args.get("title").is_none());
            Ok(call.payload.clone())
        })
        .unwrap();
        assert_eq!(calls.get(), 1);
        assert_eq!(payload["params"]["arguments"]["owner"], "acme");
    }

    #[test]
    fn local_fixture_list_is_explicitly_non_live_and_filters_state() {
        let mut store = store();
        enable(&mut store, 1, "acme/demo");
        let all = call_local_fixture_list_issues(&store, &request(1, "acme/demo", "list_issues")).unwrap();
        assert_eq!(all.source, LOCAL_FIXTURE_SOURCE);
        assert!(!all.live);
        assert_eq!(all.repository, "acme/demo");
        assert_eq!(all.endpoint, OFFICIAL_ISSUES_READONLY_ENDPOINT);
        assert_eq!(all.issues.len(), 3);
        assert_eq!(all.total_count, Some(3));
        assert!(all.notice.contains("本地合成样例"));
        assert_eq!(all.issues[0].author.as_deref(), Some("local-fixture"));
        assert!(all.issues.iter().all(|issue| !issue.title.is_empty()));

        let mut closed = request(1, "acme/demo", "list_issues");
        closed.arguments["state"] = json!("CLOSED");
        let closed_result = call_local_fixture_list_issues(&store, &closed).unwrap();
        assert_eq!(closed_result.issues.len(), 1);
        assert_eq!(closed_result.issues[0].number, 103);
        assert_eq!(closed_result.issues[0].state, "CLOSED");
    }

    #[test]
    fn binding_persists_and_a_v8_workspace_migrates_to_v9_disabled() {
        let file = std::env::temp_dir().join(format!(
            "libravion-github-mcp-{}-{}.db",
            std::process::id(),
            SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()
        ));
        {
            let mut store = Store::open(&file).unwrap();
            store.edit(Edit::Project { name: "Alpha".into() }).unwrap();
            save_project_github_repository(&mut store, 1, "acme/demo").unwrap();
            set_project_github_mcp_enabled(&mut store, 1, "acme/demo", true).unwrap();
        }
        {
            let mut store = Store::open(&file).unwrap();
            let binding = read_project_github_mcp(&store, 1).unwrap().unwrap();
            assert_eq!(binding.repository, "acme/demo");
            assert!(binding.read_only_enabled);
            assert_eq!(store.edit(Edit::Project { name: "Beta".into() }).unwrap()["projects"].as_array().unwrap().len(), 2);
            store.0.execute_batch("DROP TABLE project_github_mcp; PRAGMA user_version=8;").unwrap();
        }
        {
            let mut store = Store::open(&file).unwrap();
            let version: i64 = store.0.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
            assert_eq!(version, 9);
            store.require_project(1).unwrap();
            assert!(read_project_github_mcp(&store, 1).unwrap().is_none());
            let saved = save_project_github_repository(&mut store, 1, "acme/demo").unwrap();
            assert!(!saved.read_only_enabled, "migrated workspace has no pre-enabled binding");
        }
        let _ = std::fs::remove_file(&file);
    }

    #[test]
    fn streamable_http_mcp_responses_accept_sse_and_json_and_expose_rpc_errors() {
        let sse = "event: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{\"protocolVersion\":\"2025-06-18\"}}\n\n";
        let messages = parse_mcp_messages(Some("text/event-stream"), sse).unwrap();
        assert_eq!(messages.len(), 1);
        assert_eq!(rpc_result_for_id(&messages, 1).unwrap()["protocolVersion"], "2025-06-18");
        let json = "{\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{\"ok\":true}}";
        let messages = parse_mcp_messages(Some("application/json"), json).unwrap();
        assert_eq!(rpc_result_for_id(&messages, 2).unwrap()["ok"], true);
        let error = json!({"jsonrpc":"2.0","id":2,"error":{"message":"denied"}});
        let error = rpc_result_for_id(&[error], 2).unwrap_err();
        assert_eq!(error.code, "transport_error");
        assert!(error.message.contains("denied"));
    }

    #[test]
    #[ignore = "requires a local gh auth login and network access to the official GitHub MCP endpoint"]
    fn live_github_mcp_list_issues_reads_bound_repository() {
        let mut store = store();
        enable(&mut store, 1, "waynewayne893/Libravion");
        let result = call_live_list_issues(
            &store,
            &request(1, "waynewayne893/Libravion", "list_issues"),
        )
        .unwrap();
        assert_eq!(result.source, LIVE_SOURCE);
        assert!(result.live);
        assert_eq!(result.repository, "waynewayne893/libravion");
        assert_eq!(result.endpoint, OFFICIAL_ISSUES_READONLY_ENDPOINT);
        assert!(!result.issues.is_empty(), "live repository should have issues");
        assert!(result.total_count.unwrap_or(0) >= result.issues.len() as u64);
        assert!(result.issues.iter().all(|issue| issue.number > 0 && !issue.title.is_empty()));
    }
}
