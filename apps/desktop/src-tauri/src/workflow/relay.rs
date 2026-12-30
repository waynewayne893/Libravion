//! Human-mediated exchange through a project Issue. No transport, provider,
//! execution, account, clipboard or credential API is reachable from here.
#[cfg(test)]
mod legacy_tests;
mod protocol;
mod stop;
mod storage;

use super::{hash, interlock};
use crate::Result;
use protocol::{ensure, Action, Card, Event, State, Topic, CONFLICT};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};
use storage::Local;

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum Request {
    List {},
    Create {
        binding: String,
        topic: Topic,
    },
    Read {
        uid: String,
    },
    Export {
        uid: String,
        version: String,
        revision: usize,
    },
    Inspect {
        packet: String,
    },
    Import {
        packet: String,
        review: String,
        inspected: i64,
    },
    Change {
        uid: String,
        version: String,
        action: Action,
    },
}

struct Desk<'a> {
    db: &'a Connection,
    project: i64,
    now: i64,
    repo: String,
    binding: String,
    open: bool,
}

impl Desk<'_> {
    fn local(&self, uid: &str) -> Result<Option<Local>> {
        storage::load(self.db, self.project, &self.repo, uid, self.now)
    }

    fn version(&self, l: &Local) -> Result<String> {
        hash((&self.binding, &l.actor, l.issuer, l.first, l.card.digest()?))
    }

    fn available(&self, l: &Local, s: &State) -> Vec<&'static str> {
        s.allowed(
            l.issuer,
            l.actor == s.receiver,
            self.open && self.now < s.until,
        )
    }

    fn describe(&self, l: &Local, s: &State) -> Value {
        let c = &l.card;
        json!({"uid":c.uid,"revision":c.revision(),"title":c.topic.title,"issue":c.topic.issue,
            "updatedAt":c.updated(),"actor":l.actor,"issuer":l.issuer,"expired":self.now>=s.until,"status":s})
    }

    fn view(&self, l: &Local, s: &State) -> Result<Value> {
        let c = &l.card;
        Ok(
            json!({"info":self.describe(l,s),"card":c,"version":self.version(l)?,
            "first":l.first,"digest":c.digest()?,"allowed":self.available(l,s),
            "packet":serde_json::to_string(&c.packet()?)?}),
        )
    }

    // Once expiry was observed, moving the clock back must not reopen a lease.
    fn observe_expiry(&self, l: &Local, s: &State) -> Result<()> {
        if self.now >= s.until {
            self.db.execute(
                "UPDATE workflow_relay SET updated=?1 WHERE uid=?2 AND project=?3 AND updated<?1",
                params![s.until, l.card.uid, self.project],
            )?;
        }
        Ok(())
    }
    fn list(&self) -> Result<Value> {
        // Only list this project's active binding. Rebinding never moves cards,
        // and selecting a repository does not require enabling GitHub tools.
        let mut q = self.db.prepare(
            "SELECT uid FROM workflow_relay WHERE project=?1
            AND substr(json_extract(document,'$.card.topic.issue'),1,length(?2))=?2
            ORDER BY updated DESC,uid",
        )?;
        let mut out = vec![];
        let ids = q
            .query_map(
                params![
                    self.project,
                    format!("https://github.com/{}/issues/", self.repo)
                ],
                |r| r.get::<_, String>(0),
            )?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let mut unavailable = 0usize;
        for uid in ids {
            let Some(Some(l)) = super::ledger::readable(self.local(&uid))? else {
                unavailable += 1;
                continue;
            };
            let s = l.card.replay(&self.repo)?;
            self.observe_expiry(&l, &s)?;
            out.push(self.describe(&l, &s));
        }
        Ok(json!({"repository":self.repo,"binding":self.binding,"paused":!self.open,"items":out,"unavailable":unavailable}))
    }

    // Export an already-held revision to repair a missed delivery. There is
    // no action token or state change for an earlier historical revision.
    fn export(&self, uid: &str, version: &str, n: usize) -> Result<Value> {
        let mut l = self.local(uid)?.ok_or(CONFLICT)?;
        ensure(self.version(&l)? == version && (l.first..=l.card.revision()).contains(&n))?;
        l.card.events.truncate(n - 1);
        Ok(
            json!({"revision":n,"digest":l.card.digest()?,"packet":serde_json::to_string(&l.card.packet()?)?}),
        )
    }

    fn receive(&self, packet: &str, review: Option<(&str, i64)>) -> Result<Value> {
        let card = protocol::parse(packet)?;
        // A legacy delivery may be read as pending verification. An old
        // issuer decision alone cannot release it in this application.
        card.check_incoming()?;
        let s = card.replay(&self.repo)?;
        ensure(card.updated() <= self.now)?;
        let local = self.local(&card.uid)?;
        let new = local.is_none();
        let entry = match local {
            Some(mut current) => {
                let last = card.events.last().ok_or(CONFLICT)?;
                // One step at a time: never let an import act for the local
                // side, skip its approval, or silently replace a competing claim.
                if card.revision() != current.card.revision() + 1
                    || last.previous != current.card.digest()?
                    // Former recipients may follow a later recipient's steps so
                    // a subsequent reassignment can come back to them. Replay
                    // checks the exact role at each step. No import may ever
                    // stand in for an action by this device's recorded actor.
                    || last.actor == current.actor
                {
                    return Err(CONFLICT.into());
                }
                current.card = card;
                current
            }
            None => {
                if !matches!(s.state, "offered" | "returned") {
                    return Err("此设备没有原始接续卡。请从发出或退回版本开始按顺序核对。".into());
                }
                storage::unique(self.db, self.project, &card)?;
                Local {
                    first: card.revision(),
                    actor: s.receiver.clone(),
                    issuer: false,
                    card,
                }
            }
        };
        let inspected = review.map_or(self.now, |(_, at)| at);
        let expected = hash((
            "import",
            self.version(&entry)?,
            new,
            self.now >= s.until,
            inspected,
        ))?;
        match review {
            Some((token, at))
                if token == expected
                    && at <= self.now
                    && at >= self.now.saturating_sub(300_000) =>
            {
                self.commit(entry, s, new)
            }
            Some(_) => Err(CONFLICT.into()),
            None => Ok(
                json!({"info":self.describe(&entry,&s),"card":entry.card,"digest":entry.card.digest()?,
                "review":expected,"new":new,"inspected":inspected}),
            ),
        }
    }

    fn commit(&self, l: Local, s: State, new: bool) -> Result<Value> {
        storage::save(self.db, self.project, &l, &s, self.now, new)?;
        self.view(&l, &s)
    }

    fn apply(&self, uid: &str, version: &str, mut action: Action) -> Result<Value> {
        let mut l = self.local(uid)?.ok_or(CONFLICT)?;
        let s = l.card.replay(&self.repo)?;
        if self.version(&l)? != version || !self.available(&l, &s).contains(&action.name()) {
            return Err(CONFLICT.into());
        }
        if self.now >= s.until && matches!(action, Action::Deliver { complete: true, .. }) {
            return Err("任务已到期，请交还并保留核对记录。".into());
        }
        if matches!(action, Action::Deliver { check: None, .. }) {
            return Err("请逐项核对原实例、下游、操作和停止记录。".into());
        }
        if action.grants_turn() {
            interlock::open(self.db)?
        }
        if let Action::Claim { nonce } = &mut action {
            ensure(nonce.is_empty())?;
            *nonce = storage::random(self.db)?;
        }
        l.card.events.push(Event {
            previous: l.card.digest()?,
            at: self.now,
            actor: l.actor.clone(),
            action,
        });
        let s = l.card.replay(&self.repo)?;
        self.commit(l, s, false)
    }
}

pub(super) fn execute(db: &Connection, project: i64, now: i64, request: Request) -> Result<Value> {
    let binding: Option<(String, i64)> = db
        .query_row(
            "SELECT repository,updated_at_ms FROM project_github_mcp WHERE project_id=?",
            [project],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((repo, updated)) = binding else {
        if matches!(request, Request::List {}) {
            return Ok(json!({"repository":null,"binding":null,"paused":true,"items":[]}));
        }
        return Err("请先在项目中关联 GitHub 仓库，无需开启联网。".into());
    };
    ensure(crate::github_mcp::normalize_repository(&repo).as_ref().ok() == Some(&repo))?;
    let epoch: i64 = db.query_row(
        "SELECT revision FROM workflow_interlock WHERE id=1",
        [],
        |r| r.get(0),
    )?;
    let desk = Desk {
        db,
        project,
        now,
        binding: hash((project, &repo, updated, epoch))?,
        repo,
        open: interlock::open(db).is_ok(),
    };
    match request {
        Request::List {} => desk.list(),
        Request::Create { binding, topic } => {
            interlock::open(db)?;
            if binding != desk.binding {
                return Err(CONFLICT.into());
            }
            let card = Card {
                uid: storage::random(db)?,
                created: now,
                topic,
                events: vec![],
            };
            let s = card.replay(&desk.repo)?;
            desk.commit(
                Local {
                    first: 1,
                    actor: card.topic.issuer.clone(),
                    issuer: true,
                    card,
                },
                s,
                true,
            )
        }
        Request::Read { uid } => {
            let l = desk.local(&uid)?.ok_or(CONFLICT)?;
            let state = l.card.replay(&desk.repo)?;
            desk.observe_expiry(&l, &state)?;
            desk.view(&l, &state)
        }
        Request::Inspect { packet } => desk.receive(&packet, None),
        Request::Import {
            packet,
            review,
            inspected,
        } => desk.receive(&packet, Some((&review, inspected))),
        Request::Export {
            uid,
            version,
            revision,
        } => desk.export(&uid, &version, revision),
        Request::Change {
            uid,
            version,
            action,
        } => desk.apply(&uid, &version, action),
    }
}
