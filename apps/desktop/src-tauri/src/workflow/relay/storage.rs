use super::protocol::{ensure, id, Card, State, CONFLICT, LIMIT};
use crate::Result;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

// This wrapper is never accepted from the clipboard or exported in a packet.
// Only a local creation can own the issuer role. New devices are receivers.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Local {
    pub actor: String,
    pub issuer: bool,
    pub first: usize,
    pub card: Card,
}

impl Local {
    // Local identity and repository ownership must not be recoverable by
    // editing only the current JSON wrapper. Never send this seal to peers.
    fn seal(&self, project: i64, card: &Card) -> Result<String> {
        super::hash((
            "relay/local/v1",
            project,
            &self.actor,
            self.issuer,
            self.first,
            card.digest()?,
        ))
    }
}

pub(super) fn random(db: &Connection) -> Result<String> {
    Ok(db.query_row("SELECT lower(hex(randomblob(16)))", [], |r| r.get(0))?)
}

pub(super) fn unique(db: &Connection, project: i64, card: &Card) -> Result<()> {
    if db.query_row(
        "SELECT EXISTS(SELECT 1 FROM workflow_relay WHERE project=?1 AND uid!=?2
        AND state NOT IN ('accepted','closed')
        AND json_extract(document,'$.card.topic.issue')=?3
        AND json_extract(document,'$.card.topic.title')=?4 COLLATE NOCASE)",
        params![project, card.uid, card.topic.issue, card.topic.title],
        |r| r.get::<_, bool>(0),
    )? {
        return Err("该 Issue 下有同名任务未结清，请先核对已有接续卡。".into());
    }
    Ok(())
}

pub(super) fn load(
    db: &Connection,
    project: i64,
    repo: &str,
    uid: &str,
    now: i64,
) -> Result<Option<Local>> {
    ensure(id(uid, 32))?;
    let row: Option<(i64, usize, String, i64, String)> = db
        .query_row(
            "SELECT project,revision,state,updated,document FROM workflow_relay WHERE uid=?",
            [uid],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()?;
    let Some((owner, revision, state, observed, doc)) = row else {
        return Ok(None);
    };
    if owner != project || observed > now || doc.len() > LIMIT {
        return Err(CONFLICT.into());
    }
    let local: Local = serde_json::from_str(&doc)?;
    let c = &local.card;
    let s = c.replay(repo)?;
    ensure(c.uid==uid && revision==c.revision() && s.state==state && c.updated()<=observed
        && local.issuer==(local.actor==c.topic.issuer)
        && (local.issuer || local.actor==c.topic.receiver || c.events.iter().any(|e|
            matches!(&e.action, super::protocol::Action::Return{receiver,..} if receiver==&local.actor))))?;
    // Verify the complete chain of stored snapshots, including the first
    // revision actually received on this device (possibly after reassignment).
    let mut q=db.prepare("SELECT revision,digest,document FROM workflow_relay_history WHERE uid=? ORDER BY revision DESC")?;
    let mut rows = q.query([uid])?;
    let mut expect = revision;
    let mut prefix = c.clone();
    while let Some(row) = rows.next()? {
        let n: usize = row.get(0)?;
        let digest: String = row.get(1)?;
        let doc: String = row.get(2)?;
        ensure(
            n == expect
                && n > 0
                && local.seal(project, &prefix)? == digest
                && serde_json::to_string(&prefix)? == doc,
        )?;
        prefix.events.pop();
        expect -= 1;
    }
    let valid_start = if expect == 0 {
        local.issuer || local.actor == c.topic.receiver
    } else {
        !local.issuer && c.events.get(expect-1).is_some_and(|e|
            matches!(&e.action,super::protocol::Action::Return{receiver,..} if receiver==&local.actor))
    };
    ensure(expect < revision && expect + 1 == local.first && valid_start)?;
    Ok(Some(local))
}

pub(super) fn save(
    db: &Connection,
    project: i64,
    entry: &Local,
    state: &State,
    now: i64,
    new: bool,
) -> Result<()> {
    let c = &entry.card;
    let doc = serde_json::to_string(entry)?;
    ensure(
        doc.len() <= LIMIT
            && serde_json::to_string(&c.packet()?)?.len() <= LIMIT
            && c.updated() <= now,
    )?;
    let n = c.revision();
    let affected = if new {
        unique(db, project, c)?;
        db.execute("INSERT INTO workflow_relay(uid,project,revision,state,updated,document) VALUES(?,?,?,?,?,?)",
            params![c.uid,project,n,state.state,now,doc])?
    } else {
        db.execute(
            "UPDATE workflow_relay SET revision=?,state=?,updated=?,document=?
            WHERE uid=? AND project=? AND revision=? AND updated<=?",
            params![n, state.state, now, doc, c.uid, project, n - 1, now],
        )?
    };
    if affected != 1 {
        return Err(CONFLICT.into());
    }
    db.execute(
        "INSERT INTO workflow_relay_history(uid,revision,digest,document) VALUES(?,?,?,?)",
        params![c.uid, n, entry.seal(project, c)?, serde_json::to_string(c)?],
    )?;
    Ok(())
}
