//! Independent SQLite sidecar, one writer for the lifetime of the runtime.
//! The schema-2 snapshot and local history always commit in one transaction.
use super::*;
use rusqlite::Connection;
use std::{
    fs::{File, OpenOptions},
    os::windows::fs::OpenOptionsExt,
};

pub(super) const WRITE: &str = "DSH 账本写入失败，请断开后重新对账";
const INVALID: &str = "DSH 账本身份或恢复记录不一致，保留原件";
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Turn {
    pub local_id: String,
    pub session_id: String,
    pub request_id: String,
    pub transport: String,
    pub rpc: u64,
    pub prompt: String,
    pub model: String,
    pub effort: Option<String>,
    pub authorization: String,
    // Old rows without transport evidence must never be refunded.
    #[serde(default)]
    pub not_sent: bool,
    pub cancel_registered: bool,
    pub outcome: Option<AcpPromptOutcome>,
    // Only the original client can populate this before settlement.
    pub receipt: Option<AcpPromptOutcome>,
}
#[derive(Clone, Serialize, Deserialize, Default)]
pub(super) struct Book {
    pub provenance: String,
    pub recovery: Option<AcpRecoveryState>,
    pub ids: BTreeMap<String, String>,
    pub turns: Vec<Turn>,
}
impl Turn {
    pub fn pending(&self) -> bool { !self.not_sent && self.outcome.is_none() }
    pub fn state(&self) -> &'static str {
        if self.not_sent { "notSent" } else if self.outcome.is_some() { "confirmed" }
        else if self.receipt.is_some() { "receipt" } else { "unknown" }
    }
}
impl Book {
    pub fn validate(&self, cwd: &str) -> Result<(), String> {
        let Some(s) = &self.recovery else {
            return if self.ids.is_empty() && self.turns.is_empty() {
                Ok(())
            } else {
                Err(INVALID.into())
            };
        };
        if s.schema != ACP_RECOVERY_SCHEMA
            || s.sessions.len() != self.ids.len()
            || s.runtime_id.is_empty()
            || s.stream_id.is_empty()
            || self.ids.values().collect::<BTreeSet<_>>().len() != self.ids.len()
        {
            return Err(INVALID.into());
        }
        let mut sessions = BTreeSet::new();
        for b in &s.sessions {
            if !sessions.insert(&b.session_id) { return Err(INVALID.into()); }
            if b.cwd != cwd || b.runtime_id != s.runtime_id || !self.ids.contains_key(&b.session_id)
            {
                return Err(INVALID.into());
            }
            let config = account(b.config.as_ref().ok_or(INVALID)?)?;
            if config.current_model.as_ref() != Some(&b.selected_model)
                || config.current_effort != b.selected_effort
            {
                return Err(INVALID.into());
            }
            let pending: Vec<_> = self
                .turns
                .iter()
                .filter(|t| t.session_id == b.session_id && t.pending())
                .collect();
            match (&b.unknown_turn, &pending[..]) {
                (None, []) => {}
                (Some(u), [t])
                    if u.request_id == t.request_id
                        && u.json_rpc_id == t.rpc
                        && !b.closed_request_ids.contains(&t.request_id) => {}
                _ => return Err(INVALID.into()),
            }
        }
        let mut seen = BTreeSet::new();
        let mut rpcs = BTreeSet::new();
        for t in &self.turns {
            if (t.outcome.is_some() && t.receipt.is_some())
                || (t.not_sent && (t.outcome.is_some() || t.receipt.is_some() || t.cancel_registered))
                || t.rpc >= s.next_jsonrpc_id || !rpcs.insert(t.rpc)
                || t.authorization.trim().is_empty() || t.request_id.trim().is_empty()
            { return Err(INVALID.into()); }
            if !seen.insert(&t.request_id)
                || self.ids.get(&t.session_id) != Some(&t.local_id)
                || t.transport.is_empty()
                || t.rpc == 0
            {
                return Err(INVALID.into());
            }
            if let Some(o) = t.outcome.as_ref().or(t.receipt.as_ref()) {
                if o.session_id != t.session_id
                    || o.runtime_id != s.runtime_id
                    || o.request_id != t.request_id
                    || o.json_rpc_id != t.rpc
                    || o.stop_confirmed
                {
                    return Err(INVALID.into());
                }
            }
            if !t.pending()
                && !s.sessions.iter().any(|b| {
                    b.session_id == t.session_id && b.closed_request_ids.contains(&t.request_id)
                })
            {
                return Err(INVALID.into());
            }
        }
        Ok(())
    }
    pub fn resolve(&self, local: &str) -> Result<String, String> {
        self.ids
            .iter()
            .find(|(_, id)| *id == local)
            .map(|(sid, _)| sid.clone())
            .ok_or_else(|| "会话不属于当前 DSH Runtime".into())
    }
}
pub(super) struct Ledger {
    pub db: Connection,
    pub committed: Book,
    #[cfg(test)]
    pub fail_read: bool,
    _owner: File,
    cwd: String,
    #[cfg(test)]
    pub fail_at: Option<usize>,
}
impl Ledger {
    pub fn open(g: &Gate) -> Result<(Self, Book), String> {
        gate::plain(&g.root)?;
        let lock = g.root.join("owner.lock");
        let prior_owner = lock.try_exists().map_err(|_| INVALID)?;
        if prior_owner {
            gate::plain(&lock)?
        }
        let owner = OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(false)
            .custom_flags(0x00200000)
            .share_mode(0)
            .open(lock)
            .map_err(|_| "另一个宿主占用 DSH 账本或权限不足")?;
        let path = g.root.join("chat.sqlite3");
        let exists = path.try_exists().map_err(|_| INVALID)?;
        if prior_owner && !exists {
            return Err(INVALID.into());
        }
        if exists {
            gate::plain(&path)?
        }
        for suffix in ["-journal", "-wal", "-shm"] {
            let aux = g.root.join(format!("chat.sqlite3{suffix}"));
            match aux.symlink_metadata() {
                Ok(_) => gate::plain(&aux)?,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
                _ => return Err(INVALID.into()),
            }
        }
        let db = Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE
            | rusqlite::OpenFlags::SQLITE_OPEN_NOFOLLOW
            | if exists { rusqlite::OpenFlags::empty() } else { rusqlite::OpenFlags::SQLITE_OPEN_CREATE }).map_err(|_| INVALID)?;
        db.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA locking_mode=EXCLUSIVE; PRAGMA synchronous=FULL;
            BEGIN EXCLUSIVE; COMMIT;")
            .map_err(|_| WRITE)?;
        if !exists {
            let initial = serde_json::to_string(&Book {
                provenance: g.provenance().into(),
                ..Default::default()
            })
            .map_err(|_| WRITE)?;
            db.execute_batch(
                "BEGIN IMMEDIATE;
                CREATE TABLE live(id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL);
                PRAGMA user_version=1;",
            )
            .map_err(|_| WRITE)?;
            db.execute("INSERT INTO live VALUES(1,?1)", [initial])
                .map_err(|_| WRITE)?;
            db.execute_batch("COMMIT;").map_err(|_| WRITE)?;
        }
        let version: i64 = db
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .map_err(|_| INVALID)?;
        if version != 1 {
            return Err(INVALID.into());
        }
        let mut ledger = Self {
            committed: Book::default(),
            #[cfg(test)]
            fail_read: false,
            db,
            _owner: owner,
            cwd: g.cwd(),
            #[cfg(test)]
            fail_at: None,
        };
        let book = ledger.read()?;
        if book.provenance != g.provenance() {
            return Err(INVALID.into());
        }
        ledger.committed = book.clone();
        Ok((ledger, book))
    }
    pub fn read(&self) -> Result<Book, String> {
        #[cfg(test)]
        if self.fail_read { return Err(INVALID.into()); }
        let data: String = self
            .db
            .query_row("SELECT data FROM live WHERE id=1", [], |r| r.get(0))
            .map_err(|_| INVALID)?;
        let book: Book = serde_json::from_str(&data).map_err(|_| INVALID)?;
        book.validate(&self.cwd)?;
        Ok(book)
    }
    pub fn save(&mut self, b: &Book) -> Result<(), String> {
        b.validate(&self.cwd)?;
        if b.provenance != self.committed.provenance { return Err(INVALID.into()); }
        #[cfg(test)]
        if let Some(n) = &mut self.fail_at {
            if *n == 0 {
                return Err(WRITE.into());
            }
            *n -= 1;
        }
        let data = serde_json::to_string(b).map_err(|_| WRITE)?;
        let tx = self.db.transaction().map_err(|_| WRITE)?;
        if tx.execute("UPDATE live SET data=?1 WHERE id=1", [&data])
            .map_err(|_| WRITE)?
            != 1
        {
            return Err(WRITE.into());
        }
        let stored: String = tx.query_row("SELECT data FROM live WHERE id=1", [], |row| row.get(0)).map_err(|_| WRITE)?;
        if stored != data { return Err(WRITE.into()); }
        tx.commit().map_err(|_| WRITE)?;
        self.committed = b.clone();
        Ok(())
    }
}
