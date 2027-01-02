//! Local organization only. The ACP session, its workspace, and its request
//! history remain bound to the original host. No control frame is sent.
use super::*;
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Write;

// The on-disk format advances lazily. The WS02 snapshot schema stays at v1.
pub(super) const BOOK_SCHEMA: u32 = 2;
const MAX_SAFE_INTEGER: u64 = (1 << 53) - 1;
const STALE: &str = "会话已变更，请刷新后再操作。";
const LOCKED: &str = "会话状态尚未确认，暂时无法更改归属或归档。";
const BACKUP: &str = "无法确认会话备份，原记录未修改。";

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Lifecycle {
    pub(super) archived: bool,
    pub(super) revision: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Action {
    Move,
    Archive,
    Restore,
    // Local-only. The generic lifecycle wire format cannot carry a title.
    #[serde(skip)]
    Rename {
        expected_title: String,
        name: String,
    },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LocalRename {
    id: String,
    name: String,
    expected_title: String,
    #[serde(deserialize_with = "Option::deserialize")]
    expected_project_id: Option<i64>,
    expected_turns: usize,
    expected_revision: u64,
}

pub(super) fn validate_format(book: &Book) -> Result<(), String> {
    if !matches!(book.schema, PREVIEW_SCHEMA | BOOK_SCHEMA) {
        return Err(format!("unsupported preview state schema {}", book.schema));
    }
    // Local ids alone cannot distinguish two records for the same native
    // conversation. Scope the native id to its Agent, never to its project.
    // Older unbound histories have no native id and remain readable.
    let mut origins = BTreeSet::new();
    for session in &book.sessions {
        if PreviewAgent::from_key(&session.agent).is_none()
            || session.project_id.is_some_and(|p| p <= 0 || p as u64 > MAX_SAFE_INTEGER)
            || session.native_session_id.as_deref().is_some_and(|sid| {
                sid.trim().is_empty() || !origins.insert((session.agent.as_str(), sid))
            })
        {
            return Err("原生会话身份或项目归属不明确，请保留原文件并核对备份。".into());
        }
        match (book.schema, session.lifecycle) {
            (PREVIEW_SCHEMA, None) => {}
            (BOOK_SCHEMA, Some(state))
                if state.revision <= MAX_SAFE_INTEGER
                    && (!state.archived || state.revision > 0) => {}
            _ => return Err("不完整的会话归档记录，请保留原文件并核对备份。".into()),
        }
    }
    Ok(())
}

impl SessionRecord {
    pub(super) fn lifecycle(&self) -> Lifecycle {
        self.lifecycle.unwrap_or_default()
    }

    pub(super) fn lifecycle_blocked(&self, inner: &Inner) -> bool {
        let Some(sid) = self
            .native_session_id
            .as_deref()
            .filter(|s| !s.trim().is_empty())
        else {
            return true;
        };
        if inner.closed
            || inner.store_error.is_some()
            || inner.connecting.contains(&self.agent)
            || inner.unconfirmed_exits.contains_key(&self.agent)
            || self.selection_drift.is_some()
            || self.cwd.trim().is_empty()
            || self.turns.iter().any(|turn| {
                !matches!(
                    PreviewTurnState::parse(&turn.state),
                    Some(PreviewTurnState::Completed | PreviewTurnState::NotSent)
                )
            })
        {
            return true;
        }
        let Some(conn) = inner.connections.get(&self.agent) else {
            // A settled, offline history needs no new connection.
            return false;
        };
        if conn.blocked || !normalized_cwd_eq(&conn.cwd, &self.cwd) {
            return true;
        }
        match conn.client.session(sid) {
            Some(binding) => {
                binding.lifecycle == AcpSessionLifecycle::NeedsReconcile
                    || binding.unknown_turn.is_some()
                    || binding.runtime_id != conn.runtime_id
                    || binding.session_id != sid
                    || !normalized_cwd_eq(&binding.cwd, &self.cwd)
            }
            None => conn.open.contains(sid),
        }
    }
}

// Keep a byte-for-byte local v1 snapshot. Retrying after an interrupted
// upgrade may reuse only the exact same, verified file. Never truncate it.
fn backup_v1(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let hash: String = Sha256::digest(bytes)[..12]
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    let backup = path.with_file_name(format!("preview.v1-{hash}.bak"));
    let mut options = fs::OpenOptions::new();
    options.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    match options.open(&backup) {
        Ok(mut file) => {
            file.write_all(bytes)?;
            file.sync_all()?;
        }
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
            let meta = fs::symlink_metadata(&backup)?;
            if is_reparse(&backup) || !meta.is_file() || meta.len() != bytes.len() as u64 {
                return Err(error);
            }
            // A prior write may have failed at sync_all. Re-establish durability
            // even if the buffered bytes already compare equal.
            fs::OpenOptions::new()
                .write(true)
                .open(&backup)?
                .sync_all()?;
        }
        Err(error) => return Err(error),
    }
    if fs::read(&backup)? != bytes {
        return Err(std::io::Error::other(BACKUP));
    }
    sync_parent_dir(&backup)
}

impl Host {
    pub(super) fn change_session(
        &self,
        request: Request,
        core: Option<&crate::Core>,
    ) -> Result<Value, String> {
        let (agent, id, action, expected_project_id, project_id, expected_turns, expected_revision) =
            match request {
                Request::SessionLifecycle {
                    agent,
                    id,
                    action,
                    expected_project_id,
                    project_id,
                    expected_turns,
                    expected_revision,
                } => (
                    agent,
                    id,
                    action,
                    expected_project_id,
                    project_id,
                    expected_turns,
                    expected_revision,
                ),
                Request::RenameLocalSession { agent, edit } => {
                    let project = edit.expected_project_id;
                    let action = Action::Rename {
                        expected_title: edit.expected_title,
                        name: edit.name,
                    };
                    (
                        agent,
                        edit.id,
                        action,
                        project,
                        project,
                        edit.expected_turns,
                        edit.expected_revision,
                    )
                }
                _ => unreachable!(),
            };
        // Never queue a change behind an active prompt. Recheck under the same
        // book lock used by send/resume so the observed ownership cannot race.
        let mut inner = self.inner.try_lock().map_err(|_| LOCKED)?;
        if let Some(core) = core {
            super::workflow_access::ordinary(core, agent, &id)?;
        }
        if self.active.try_lock().map_err(|_| LOCKED)?.is_some() {
            return Err(LOCKED.into());
        }
        let index = inner
            .book
            .sessions
            .iter()
            .position(|s| s.agent == agent.key() && s.id == id)
            .ok_or(STALE)?;
        let row = &inner.book.sessions[index];
        let old = row.lifecycle();
        if row.project_id != expected_project_id
            || old.revision != expected_revision
            || row.turns.len() != expected_turns
            || old.revision >= MAX_SAFE_INTEGER
            || [project_id, expected_project_id]
                .into_iter()
                .flatten()
                .any(|p| p <= 0 || p as u64 > MAX_SAFE_INTEGER)
        {
            return Err(STALE.into());
        }
        // A restart can leave a Mac ownership record with no in-memory
        // connection. Only the existing exit reconciliation may clear it.
        if row.lifecycle_blocked(&inner)
            || self.exit_unconfirmed(&inner, agent.key())
            || inner
                .connections
                .get(agent.key())
                .is_some_and(|c| !matches!(c.active(), Ok(1..)))
            || inner.book.sessions.iter().any(|s| {
                s.agent == row.agent
                    && s.id != row.id
                    && s.native_session_id == row.native_session_id
            })
        {
            return Err(LOCKED.into());
        }
        let mut new_title = None;
        let archived = match action {
            Action::Rename {
                expected_title,
                name,
            } if !old.archived && expected_title == row.title => {
                let name = name.trim();
                if name == row.title
                    || name.chars().any(char::is_control)
                    || crate::project_context::safe_text(name, 240).is_err()
                {
                    return Err("请使用不含敏感信息或控制字符的新名称。".into());
                }
                new_title = Some(name.to_owned());
                false
            }
            Action::Move if !old.archived && project_id != row.project_id => false,
            Action::Archive if !old.archived && project_id == row.project_id => true,
            Action::Restore if old.archived && project_id == row.project_id => false,
            _ => return Err(STALE.into()),
        };

        // A changed or replaced book must never be overwritten by a stale
        // in-memory copy. Check the full book, including unrelated sessions.
        assert_no_reparse_chain(&self.root, &self.book_path).map_err(|_| STALE)?;
        let tmp = self.book_path.with_extension("json.tmp");
        if is_reparse(&tmp) || tmp.try_exists().map_err(|_| STALE)? {
            return Err("有未确认的暂存记录，请先核对会话存储。".into());
        }
        if !self.book_current() {
            return Err(STALE.into());
        }
        let bytes = book_store::read(&self.book_path).map_err(|_| STALE)?.ok_or(STALE)?;
        let disk = parse_book(&bytes).map_err(|_| STALE)?;
        if disk != inner.book {
            return Err(STALE.into());
        }
        // The source of an approved handoff may be this session, with a
        // pending dispatch in either host. Invalidate before the first write.
        if let Some(owner) = row.project_id {
            if let Some(core) = core {
                let db = core.db()?;
                crate::project_context::revoke_for_binding(&db, self, owner)
                    .map_err(|_| LOCKED)?;
            } else {
                self.revoke_project_context(owner)?;
            }
        }
        let mut next = disk;
        if next.schema == PREVIEW_SCHEMA {
            backup_v1(&self.book_path, &bytes).map_err(|_| BACKUP)?;
            next.schema = BOOK_SCHEMA;
            for session in &mut next.sessions {
                session.lifecycle = Some(Lifecycle::default());
            }
        }
        drop(bytes);
        if let Some(title) = new_title {
            next.sessions[index].title = title;
        }
        next.sessions[index].project_id = project_id;
        next.sessions[index].lifecycle = Some(Lifecycle {
            archived,
            revision: old.revision + 1,
        });
        if let Err(error) = self.persist_book(&next) {
            if error.is_post_rename() {
                // The new bytes are already visible, but durability is unknown.
                inner.book = next;
                let reason = "会话记录已替换，目录同步未确认。";
                inner.store_error = Some(reason.into());
                if let Some(conn) = inner.connections.get_mut(agent.key()) {
                    conn.blocked = true;
                    conn.block_reason = Some(reason.into());
                }
                return Err("会话保存结果待核对，请重新打开工作台。".into());
            }
            return Err("会话保存失败，原记录未修改。".into());
        }
        inner.book = next;
        Ok(self.snapshot(&inner))
    }
}
