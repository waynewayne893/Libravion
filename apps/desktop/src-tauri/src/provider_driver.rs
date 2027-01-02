//! One closed, asynchronous product boundary for local providers. The
//! transports own their protocols and persistence, including Windows process
//! containment. An IPC request never supplies a command, endpoint or RPC name.
use crate::{
    agent_account, agent_auth, dsh_live, native_preview, only_main_window, provider_stats, runtime,
    stop, Core, Ipc,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{ipc::Channel, AppHandle, Manager, WebviewWindow};

mod acp;
mod codex;
mod installation;
pub(crate) mod dsh_catalog;
#[cfg(test)]
mod tests;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum Provider {
    Codex,
    #[serde(rename = "deepseek-harness")]
    DeepSeekHarness,
    Antigravity,
    #[serde(rename = "minimax-code")]
    MiniMaxCode,
    GrokBuild,
    // Read historical workflow identities without rewriting the original key
    // or making either alias an addressable provider.
    #[serde(rename = "cursor")]
    LegacyCursor,
    #[serde(rename = "cursor-agent")]
    LegacyCursorAgent,
}

impl Provider {
    fn auth(self) -> Ipc<agent_auth::AuthAgent> {
        use agent_auth::AuthAgent as Auth;
        match self {
            Self::Codex => Ok(Auth::Codex),
            Self::DeepSeekHarness => Ok(Auth::DeepSeekHarness),
            Self::Antigravity => Ok(Auth::Antigravity),
            Self::MiniMaxCode => Ok(Auth::MiniMaxCode),
            Self::LegacyCursor | Self::LegacyCursorAgent | Self::GrokBuild => Err(UNSUPPORTED.into()),
        }
    }
    pub(crate) fn acp(self) -> Ipc<native_preview::PreviewAgent> {
        use native_preview::PreviewAgent as Agent;
        match self {
            Self::DeepSeekHarness => Ok(Agent::Dsh),
            Self::Antigravity => Ok(Agent::Antigravity),
            Self::MiniMaxCode => Ok(Agent::MiniMaxCode),
            // Also used by workflow admission. Never expose the historical
            // ledger as an executable workflow destination.
            Self::Codex | Self::GrokBuild | Self::LegacyCursor | Self::LegacyCursorAgent => {
                Err(UNSUPPORTED.into())
            }
        }
    }
}

const UNSUPPORTED: &str = "此 Agent 尚不支持这项操作。";
const INVALID: &str = "操作与所选 Agent 或会话不匹配。";
type Reply = std::result::Result<Value, Value>;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Request {
    provider: Option<Provider>,
    action: Operation,
}

#[derive(Deserialize)]
#[serde(
    tag = "op",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum Operation {
    Access {},
    Discover {},
    AuthStatus {},
    OpenInstallGuide {},
    Probe {},
    StartLogin {},
    CancelLogin {},
    ClearFlow {},
    ReadAccount {
        request: agent_account::Request,
    },
    Status { known_history: Option<Vec<String>>, #[serde(default)] recent: bool },
    HistoryPage { tag: String, before: usize },
    ReconnectLost {},
    AutoStart { #[serde(default)] recent: bool },
    Connect {},
    Disconnect {
        runtime_id: Option<String>,
    },
    #[cfg(target_os = "macos")]
    ReconcileExit { ticket: String },
    New {},
    NewInProject {
        project_id: i64,
    },
    List {},
    Resume {
        id: String,
    },
    Select {
        id: String,
        key: String,
        value: String,
    },
    RecheckConfig {
        id: String,
    },
    RenameLocalSession { edit: native_preview::LocalRename },
    SessionLifecycle {
        id: String,
        action: native_preview::LifecycleAction,
        #[serde(deserialize_with = "Option::deserialize")]
        expected_project_id: Option<i64>,
        #[serde(deserialize_with = "Option::deserialize")]
        project_id: Option<i64>,
        expected_turns: usize,
        expected_revision: u64,
    },
    Send {
        turn: Turn,
        workflow: Option<crate::workflow::Binding>,
    },
    Cancel {
        binding: Cancellation,
    },
    Reconcile {
        target: Recovery,
    },
    Quota { expected_runtime: Option<String> },
    // Retain the separately contained Windows DSH transport until its native
    // persistence and cancellation proofs can be migrated without loss.
    WindowsDsh {
        request: dsh_live::Request,
    },
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
enum Turn {
    AppServer {
        input: runtime::Request,
    },
    Acp {
        id: String,
        request: String,
        text: String,
        selection: native_preview::ExpectedSelection,
    },
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
enum Cancellation {
    AppServer { target: stop::Binding },
    Acp { id: String, request: String },
}

#[derive(Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum Recovery {
    AppServer { runtime_id: String, session: i64 },
    Acp { id: String, request: String },
}

enum Route {
    Access,
    ReconnectLost,
    Auth(agent_auth::Request),
    InstallGuide(installation::Guide),
    Codex(codex::Command),
    Acp(Option<Provider>, native_preview::Request),
    WorkflowAcp(Provider, native_preview::Request, crate::workflow::Binding),
    WindowsDsh(dsh_live::Request),
}

impl Request {
    fn route(self) -> Ipc<Route> {
        use agent_auth::Request as Auth;
        use codex::Command as Native;
        use native_preview::Request as Acp;
        use Operation as Op;
        use Provider::*;
        let route = match (self.provider, self.action) {
            (None, Op::Access {}) => Route::Access,
            (Some(id), Op::OpenInstallGuide {}) => Route::InstallGuide(installation::guide(id).ok_or(INVALID)?),
            (None, Op::AuthStatus {}) => Route::Auth(Auth::Status {}),
            (Some(id), Op::Probe {}) => Route::Auth(Auth::Probe { agent: id.auth()? }),
            (Some(id), Op::StartLogin {}) => Route::Auth(Auth::StartLogin { agent: id.auth()? }),
            (Some(id), Op::CancelLogin {}) => Route::Auth(Auth::CancelLogin { agent: id.auth()? }),
            (Some(id), Op::ClearFlow {}) => Route::Auth(Auth::ClearFlow { agent: id.auth()? }),
            (Some(Codex), Op::Discover {}) => Route::Codex(Native::Discover),
            (Some(Codex), Op::Connect {}) => Route::Codex(Native::Connect),
            (
                Some(Codex),
                Op::ReadAccount {
                    request: agent_account::Request::Read {},
                },
            ) => Route::Codex(Native::ReadAccount),
            (
                Some(Codex),
                Op::Disconnect {
                    runtime_id: Some(id),
                },
            ) => Route::Codex(Native::Disconnect(id)),
            (
                Some(Codex),
                Op::Send {
                    turn: Turn::AppServer { input },
                    workflow,
                },
            ) => Route::Codex(Native::Send(input, workflow)),
            (
                Some(Codex),
                Op::Cancel {
                    binding: Cancellation::AppServer { target },
                },
            ) => Route::Codex(Native::Cancel(target)),
            (
                Some(Codex),
                Op::Reconcile {
                    target:
                        Recovery::AppServer {
                            runtime_id,
                            session,
                        },
                },
            ) => Route::Codex(Native::Reconcile(runtime_id, session)),
            (None, Op::Status { known_history: None, recent: false }) => Route::Acp(None, Acp::Status {}),
            (None, Op::Status { known_history, recent }) => {
                let tags = known_history.unwrap_or_default();
                // A hint about already displayed rows, never a session or dispatch grant.
                if tags.len() > 2048 || tags.iter().any(|tag|
                    tag.len() != 64 || !tag.bytes().all(|b| b.is_ascii_hexdigit())) {
                    return Err(INVALID.into());
                }
                Route::Acp(None, Acp::Poll { known: tags.into_iter().collect(), recent })
            }
            (None, Op::HistoryPage { tag, before }) => {
                if before == 0 || tag.len() != 64 || !tag.bytes().all(|b| b.is_ascii_hexdigit()) {
                    return Err(INVALID.into());
                }
                Route::Acp(None, Acp::HistoryPage { tag, before })
            }
            (None, Op::ReconnectLost {}) => Route::ReconnectLost,
            (None, Op::AutoStart { recent }) =>
                Route::Acp(None, if recent { Acp::RecentStart {} } else { Acp::AutoStart {} }),
            (Some(DeepSeekHarness), Op::WindowsDsh { request }) => Route::WindowsDsh(request),
            (Some(id), op) => {
                let agent = if id == GrokBuild {
                    // The Mac host still requires explicit opt-in and the pinned
                    // CLI. A handshake grants no login, catalog or turn rights.
                    let personal = match &op {
                        #[cfg(target_os = "macos")]
                        Op::Connect {} | Op::ReconcileExit { .. } => true,
                        _ => false,
                    };
                    if !personal && !matches!(
                        op,
                        Op::SessionLifecycle { .. } | Op::RenameLocalSession { .. }
                        | Op::Disconnect { .. } | Op::Cancel { .. }
                    ) {
                        return Err(UNSUPPORTED.into());
                    }
                    native_preview::PreviewAgent::CursorAgent
                } else {
                    id.acp()?
                };
                let provider_owner = id;
                let request = match op {
                    Op::Connect {} => Acp::Connect { agent },
                    Op::Disconnect { runtime_id: None } => Acp::Disconnect { agent },
                    #[cfg(target_os = "macos")]
                    Op::ReconcileExit { ticket } if ticket.len() == 64 && ticket.bytes().all(|b| b.is_ascii_hexdigit()) =>
                        Acp::ReconcileExit { agent, ticket },
                    Op::New {} => Acp::New { agent },
                    Op::NewInProject { project_id } => Acp::NewInProject { agent, project_id },
                    Op::List {} => Acp::List { agent },
                    Op::Resume { id } => Acp::Resume { agent, id },
                    Op::Select { id, key, value } => Acp::Select {
                        agent,
                        id,
                        key,
                        value,
                    },
                    Op::RecheckConfig { id } => Acp::RecheckConfig { agent, id },
                    Op::Quota { expected_runtime } => Acp::Quota { agent, expected_runtime },
                    Op::RenameLocalSession { edit } => Acp::RenameLocalSession { agent, edit },
                    Op::SessionLifecycle {
                        id,
                        action,
                        expected_project_id,
                        project_id,
                        expected_turns,
                        expected_revision,
                    } => Acp::SessionLifecycle {
                        agent,
                        id,
                        action,
                        expected_project_id,
                        project_id,
                        expected_turns,
                        expected_revision,
                    },
                    Op::Send {
                        turn:
                            Turn::Acp {
                                id,
                                request,
                                text,
                                selection,
                            },
                        workflow,
                    } => {
                        let cmd = Acp::Send {
                            agent,
                            id,
                            request,
                            text,
                            selection,
                        };
                        if let Some(binding) = workflow {
                            return Ok(Route::WorkflowAcp(provider_owner, cmd, binding));
                        }
                        cmd
                    }
                    Op::Cancel {
                        binding: Cancellation::Acp { id, request },
                    } => Acp::Cancel { agent, id, request },
                    Op::Reconcile {
                        target: Recovery::Acp { id, request },
                    } => Acp::Reconcile { agent, id, request },
                    _ => return Err(INVALID.into()),
                };
                Route::Acp(Some(id), request)
            }
            _ => return Err(INVALID.into()),
        };
        Ok(route)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Frame {
    provider: Provider,
    // WS02 payloads remain byte-for-byte domain events. Routing metadata
    // must not rewrite runtime/turn IDs, epochs, sequence or stop evidence.
    event: Value,
}

struct Stream {
    owner: Option<Provider>,
    target: Channel<Frame>,
}
impl Stream {
    fn emit(&self, event: Value) {
        if let Some(provider) = self.owner {
            let _ = self.target.send(Frame { provider, event });
        }
    }
}

trait ProviderDriver {
    type Command;
    async fn execute(app: AppHandle, command: Self::Command, events: Option<Stream>) -> Reply;
}

impl Route {
    fn stream_owner(&self) -> Option<Option<Provider>> {
        match self {
            Self::Codex(codex::Command::Connect) => Some(Some(Provider::Codex)),
            Self::Acp(id, _) => Some(*id),
            Self::WorkflowAcp(id, ..) => Some(Some(*id)),
            Self::WindowsDsh(_) => Some(Some(Provider::DeepSeekHarness)),
            _ => None,
        }
    }
    async fn execute(self, window: WebviewWindow, events: Option<Channel<Frame>>) -> Reply {
        let stream = match (self.stream_owner(), events) {
            (Some(owner), Some(target)) => Some(Stream { owner, target }),
            (None, None) => None,
            _ => return Err(json!(INVALID)),
        };
        let app = window.app_handle().clone();
        match self {
            Self::Access => Ok(json!({"noProvider":provider_stats::no_provider_mode()})),
            Self::InstallGuide(guide) => installation::open(app, guide).await,
            Self::Auth(request) => agent_auth::dispatch(window, app.state(), app.state(), request)
                .await
                .map_err(Value::String),
            Self::Codex(command) => codex::AppServer::execute(app, command, stream).await,
            Self::ReconnectLost => acp::reconnect_lost(app).await,
            Self::Acp(_, command) => acp::Acp::execute(app, command, stream).await,
            Self::WorkflowAcp(_, command, binding) => {
                acp::send_workflow(app, command, stream, binding).await
            }
            Self::WindowsDsh(command) => acp::WindowsDsh::execute(app, command, stream).await,
        }
    }
}

#[tauri::command]
pub(crate) async fn provider_request(window: WebviewWindow, request: Request) -> Reply {
    only_main_window(&window).map_err(Value::String)?;
    request
        .route()
        .map_err(Value::String)?
        .execute(window, None)
        .await
}

#[tauri::command]
pub(crate) async fn provider_stream(
    window: WebviewWindow,
    request: Request,
    events: Channel<Frame>,
) -> Reply {
    only_main_window(&window).map_err(Value::String)?;
    request
        .route()
        .map_err(Value::String)?
        .execute(window, Some(events))
        .await
}
