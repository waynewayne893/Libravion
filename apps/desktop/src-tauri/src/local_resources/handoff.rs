//! An explicit one-message selection, separate from discovery and project
//! bookmarks. Re-read only the exact approved projection. The final guard
//! stores the recipient, opaque IDs and a digest, never file or config contents.
use super::{preview, resolve_selection, Binding, Preview};
use crate::{project_context::safe_text, Core, Ipc, Result};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
};
use tauri::{Manager, WebviewWindow};

const CHANGED: &str = "项目资源已移除或版本已变，请在本地资源中核对并更新。";
const PRIVATE: &str =
    "所选 Skill 来自其他 Agent 的专属目录。请使用当前 Agent 或共享目录中的 Skill。";
const UNSAFE: &str =
    "无法安全读取所选内容。正文须为 16 KiB 内的普通 Markdown，请核对来源或仅选说明。";
const LIMIT: &str = "每条消息最多附加 4 项资源，资源合计不超过 24 KiB。";
const MAX_BYTES: usize = 24 * 1024;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
enum Portion {
    Description,
    Markdown,
    Declaration,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Choice {
    item: Binding,
    portion: Portion,
}

// Source comes from a fresh native lookup, never from the webview. A
// project binding is a bookmark, not permission to send a private Skill
// to another provider. A selected MCP declaration contains public names only.
#[derive(Clone, Copy, Serialize, Deserialize)]
enum Recipient {
    Codex,
    DeepSeek,
    Antigravity,
    MiniMax,
}

impl Recipient {
    fn from_agent(agent: &str) -> std::result::Result<Self, &'static str> {
        match agent {
            "codex" => Ok(Self::Codex),
            "deepseek-harness" | "dsh" => Ok(Self::DeepSeek),
            "antigravity" => Ok(Self::Antigravity),
            "minimax-code" => Ok(Self::MiniMax),
            _ => Err("当前接入不支持附加项目资源。"),
        }
    }

    fn label(self) -> &'static str {
        match self {
            Self::Codex => "Codex",
            Self::DeepSeek => "DeepSeek Harness",
            Self::Antigravity => "Antigravity",
            Self::MiniMax => "MiniMax Code",
        }
    }

    fn allows_skill(self, source: &str) -> bool {
        source == "shared"
            || matches!(
                (self, source),
                (Self::Codex, "codex")
                    | (Self::DeepSeek, "deepseek")
                    | (Self::Antigravity, "antigravity")
            )
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Proof {
    recipient: Recipient,
    choices: Vec<Choice>,
    digest: [u8; 32],
}

#[cfg(test)]
thread_local! {
    // A test can only inspect its own explicitly supplied synthetic root.
    static TEST_ROOT: std::cell::RefCell<Option<PathBuf>> = const { std::cell::RefCell::new(None) };
}

fn home() -> Result<PathBuf> {
    #[cfg(not(test))]
    let root = std::env::home_dir();
    #[cfg(test)]
    let root = TEST_ROOT.with_borrow(Clone::clone);
    root.filter(|p| p.is_absolute())
        .ok_or_else(|| CHANGED.into())
}

fn validate(choices: &[Choice]) -> Result<()> {
    if !(1..=4).contains(&choices.len()) {
        return Err(LIMIT.into());
    }
    let mut seen = HashSet::new();
    for choice in choices {
        let b = &choice.item;
        if !super::digest(&b.id)
            || !super::digest(&b.revision)
            || !b.server_id.as_deref().is_none_or(super::digest)
            || b.server_id.is_some() != (choice.portion == Portion::Declaration)
            || !seen.insert((&b.id, &b.server_id))
        {
            return Err(CHANGED.into());
        }
    }
    Ok(())
}

fn bound(db: &Connection, project: i64, choices: &[Choice]) -> Result<()> {
    validate(choices)?;
    for choice in choices {
        let b = &choice.item;
        if !db.query_row(
            "SELECT EXISTS(SELECT 1 FROM project_local_resources
                WHERE project_id=?1 AND resource_id=?2 AND revision=?3 AND server_id=?4)",
            params![
                project,
                b.id,
                b.revision,
                b.server_id.as_deref().unwrap_or("")
            ],
            |row| row.get::<_, bool>(0),
        )? {
            return Err(CHANGED.into());
        }
    }
    Ok(())
}

fn selection(
    root: &Path,
    recipient: Recipient,
    choice: &Choice,
) -> std::result::Result<super::Selection, &'static str> {
    let b = &choice.item;
    let selected = resolve_selection(root, &b.id, &b.revision).ok_or(CHANGED)?;
    if (selected.item.kind == "mcp") != b.server_id.is_some() {
        return Err(CHANGED);
    }
    if selected.item.kind == "skill" && !recipient.allows_skill(selected.item.source) {
        return Err(PRIVATE);
    }
    Ok(selected)
}

pub(crate) fn confirm_read(
    window: &WebviewWindow,
    project: i64,
    agent: &str,
    choices: &[Choice],
) -> Ipc<()> {
    if choices.is_empty() {
        return Ok(());
    }
    let recipient = Recipient::from_agent(agent)?;
    let core = window.state::<Core>();
    let permitted = || -> Ipc<()> {
        if crate::provider_stats::no_provider_mode()
            || crate::mac_desktop::root().is_none()
            || core.control.requested().unwrap_or(true)
        {
            return Err("当前模式无法附加本地资源。".into());
        }
        Ok(())
    };
    permitted()?;
    let project_name: String = {
        let store = core.db()?;
        bound(&store.0, project, choices).map_err(|_| CHANGED)?;
        store
            .0
            .query_row("SELECT name FROM projects WHERE id=?", [project], |row| {
                row.get(0)
            })
            .map_err(|_| CHANGED)?
    };
    let root = home().map_err(|_| CHANGED)?;
    let label = if project_name.chars().any(char::is_control) {
        "项目"
    } else {
        crate::project_context::source_label(&project_name)
    };
    let mut details = format!(
        "接收方 · {}\n项目 #{project} · {label}\n",
        recipient.label()
    );
    for choice in choices {
        let selected = selection(&root, recipient, choice)?;
        let portion = match choice.portion {
            Portion::Markdown => "Skill 说明和 Markdown 正文",
            Portion::Description => "仅 Skill 名称和说明",
            Portion::Declaration => "仅所选 MCP 服务声明",
        };
        details.push_str(&format!(
            "\n{} · {} · {}",
            match selected.item.source {
                "shared" => "共享目录",
                "codex" => "Codex",
                "deepseek" => "DeepSeek Harness",
                "antigravity" => "Antigravity",
                "cursor" => "Grok Build（旧版）",
                "claude" => "Claude",
                _ => return Err(CHANGED.into()),
            },
            selected.item.name,
            portion
        ));
    }
    details.push_str("\n\n仅预览所选文本。确认附加并发送后，文本会保留在会话中并交给所选服务。不会安装 Skill 或启动 MCP。");
    let (send, receive) = std::sync::mpsc::sync_channel(1);
    window
        .run_on_main_thread(move || {
            let _ = send.send(crate::mac_desktop::dialog(
                "读取本次交接的本地资源？",
                &details,
                Some("读取并预览"),
            ));
        })
        .map_err(|_| "无法打开资源确认。")?;
    if !receive.recv().unwrap_or(false) {
        return Err("已取消，未读取资源正文。".into());
    }
    permitted()
}

fn render(root: &Path, recipient: Recipient, choices: &[Choice]) -> Result<String> {
    validate(choices)?;
    let mut result = String::new();
    for choice in choices {
        let selected = selection(root, recipient, choice)?;
        let source = selected.item.source;
        let preview = preview::inspect_selected(&selected).map_err(|_| UNSAFE)?;
        if !preview.allows(&choice.item) {
            return Err(CHANGED.into());
        }
        let (title, content) = match preview {
            Preview::Skill {
                name, description, ..
            } => {
                if choice.portion == Portion::Markdown {
                    let body = preview::markdown(&selected).map_err(|_| UNSAFE)?;
                    (
                        format!("Skill 正文 · {name}"),
                        format!("{description}\n\n{body}"),
                    )
                } else {
                    (format!("Skill 说明 · {name}"), description)
                }
            }
            Preview::Mcp {
                servers, partial, ..
            } => {
                let server = choice.item.server_id.as_deref().ok_or(CHANGED)?;
                let mut declaration = servers
                    .iter()
                    .find_map(|s| s.declaration(server))
                    .ok_or(CHANGED)?;
                if partial {
                    declaration.push_str("\n仅提供可公开的部分声明。");
                }
                ("MCP 服务资料".into(), declaration)
            }
        };
        // Every resource line is quoted. No command, link, environment,
        // provider-side path or instruction is interpreted by Libravion.
        result.push_str(&format!(
            "\n{title} · {source}\n> {}\n",
            content.replace('\n', "\n> ")
        ));
        if result.len() > MAX_BYTES {
            return Err(LIMIT.into());
        }
    }
    safe_text(&result, MAX_BYTES).map_err(|_| UNSAFE)?;
    Ok(result)
}

pub(crate) fn project(
    db: &Connection,
    project: i64,
    agent: &str,
    choices: &[Choice],
) -> Result<(String, Vec<u8>)> {
    let recipient = Recipient::from_agent(agent)?;
    bound(db, project, choices)?;
    let text = render(&home()?, recipient, choices)?;
    let proof = Proof {
        recipient,
        choices: choices.to_vec(),
        digest: Sha256::digest(text.as_bytes()).into(),
    };
    Ok((text, serde_json::to_vec(&proof)?))
}

// Project changes invalidate both hosts' grants before mutating the DB.
// Check the files again at reservation, after the one-shot grant is spent.
pub(crate) fn verify(bytes: &[u8]) -> Result<()> {
    let proof: Proof = serde_json::from_slice(bytes)?;
    let text = render(&home()?, proof.recipient, &proof.choices)?;
    let digest: [u8; 32] = Sha256::digest(text.as_bytes()).into();
    if proof.digest != digest {
        return Err(CHANGED.into());
    }
    Ok(())
}

#[cfg(test)]
pub(crate) fn fixture_resources(
    root: &Path,
    db: &mut crate::Store,
    project: i64,
) -> Result<(serde_json::Value, serde_json::Value)> {
    use super::projects::{apply, Change};
    let root = root.canonicalize()?;
    TEST_ROOT.with_borrow_mut(|value| *value = Some(root.clone()));
    let mut skill = serde_json::Value::Null;
    let mut mcp = serde_json::Value::Null;
    for item in super::discover(&root).items {
        let server_id = if item.kind == "mcp" {
            let data = serde_json::to_value(preview::inspect(&root, &item.id, &item.revision)?)?;
            Some(
                data["servers"][0]["id"]
                    .as_str()
                    .ok_or("fixture server")?
                    .to_owned(),
            )
        } else {
            None
        };
        let mark = Binding {
            id: item.id,
            revision: item.revision,
            server_id,
        };
        apply(db, project, Some(Change::Select(mark.clone())))?;
        if item.kind == "mcp" {
            mcp = serde_json::to_value(mark)?;
        } else {
            skill = serde_json::to_value(mark)?;
        }
    }
    Ok((skill, mcp))
}
