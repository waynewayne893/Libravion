//! The trusted test driver owns the ledger. Provider JSON has no authority.
use super::{json, Events, Profile, Value, PERMISSIONS};
use crate::Result;
use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
};

#[path = "workspace_guard.rs"]
pub(crate) mod workspace_guard;
use workspace_guard::{PinnedRead, Workspace};

#[derive(Clone, Debug, PartialEq, Eq)]
enum Action {
    Read,
    Write,
    Command,
    Unknown,
}
#[derive(Clone, Debug, PartialEq, Eq)]
struct Scope {
    request: String,
    runtime: String,
    session: i64,
    thread: String,
    turn: String,
    workspace: Workspace,
    environment: String,
    profile: Profile,
    action: Action,
    target: PathBuf,
}
impl Scope {
    fn valid(&self) -> bool {
        self.environment == "offline-fixture"
            && self.profile == Profile::EngineeringReadOnly
            && self.action == Action::Read
            && self.session > 0
            && [&self.request, &self.runtime, &self.thread, &self.turn]
                .iter()
                .all(|id| !id.trim().is_empty())
    }
}
#[derive(PartialEq, Clone, Debug)]
enum Actor {
    Human(String),
    Agent,
}
#[derive(Debug, Clone, PartialEq)]
struct Grant {
    reference: String,
    issuer: Actor,
    scope: Scope,
    issued: u64,
    expires: u64,
}
#[derive(Default)]
struct Guard {
    grants: HashMap<String, Grant>,
    revoked: HashSet<String>,
    seen: HashSet<(String, Value)>,
    items: HashSet<(String, String, String, String)>,
    used: HashSet<String>,
    reserved: HashSet<String>,
    clock: u64,
}
#[derive(Debug, PartialEq, Clone)]
struct ApprovalRequest {
    scope: Scope,
    rpc: Value,
    item: String,
    expires: u64,
    grant: String,
    requested_at: u64,
}
#[derive(Clone, Copy, Debug, PartialEq)]
enum Decision {
    Allow,
    Deny,
    Cancel,
}
struct ApprovalDecision {
    request: ApprovalRequest,
    actor: Actor,
    decision: Decision,
    at: u64,
}
struct Pending {
    request: ApprovalRequest,
    seq: u64,
    file: PinnedRead,
}
struct Outcome {
    response: Value,
    bytes: Option<Vec<u8>>,
    scope: Scope,
}
impl Guard {
    fn tick(&mut self, now: u64) -> Result<()> {
        if now < self.clock {
            return Err("clock rollback".into());
        }
        self.clock = now;
        Ok(())
    }
    fn issue(&mut self, g: Grant, now: u64) -> Result<()> {
        self.tick(now)?;
        if !matches!(&g.issuer,Actor::Human(name) if !name.trim().is_empty())
            || !g.scope.valid()
            || g.issued > now
            || g.expires <= now
            || g.reference.trim().is_empty()
            || self.revoked.contains(&g.reference)
            || self.grants.contains_key(&g.reference)
        {
            return Err("grant rejected".into());
        }
        self.grants.insert(g.reference.clone(), g);
        Ok(())
    }
    fn revoke(&mut self, reference: &str) {
        self.revoked.insert(reference.into());
    }
    fn check(&self, reference: &str, s: &Scope, now: u64) -> Result<&Grant> {
        let g = self.grants.get(reference).ok_or("missing grant")?;
        if self.revoked.contains(reference)
            || self.used.contains(reference)
            || g.scope != *s
            || now < g.issued
            || now >= g.expires
        {
            return Err("not authorized".into());
        }
        Ok(g)
    }
    fn request(
        &mut self,
        reference: &str,
        s: &Scope,
        v: &Value,
        now: u64,
        events: &mut Events,
    ) -> Result<Pending> {
        self.tick(now)?;
        let grant = self.check(reference, s, now)?;
        let start = v["params"]["startedAtMs"]
            .as_u64()
            .ok_or("missing timestamp")?;
        let expiry = grant.expires.min(start.saturating_add(30000));
        if start < grant.issued || start > now || now >= expiry {
            return Err("stale approval".into());
        }
        if !events.matches(&s.runtime, s.session, &s.request, &s.thread, &s.turn) {
            return Err("journal mismatch".into());
        }
        let id = &v["id"];
        let p = &v["params"];
        let item = p["itemId"]
            .as_str()
            .filter(|x| !x.trim().is_empty())
            .ok_or("missing item")?;
        // Exact match on the only supported protocol subset. Even a second
        // read path or an additional permission field invalidates the request.
        let expected = json!({"threadId":s.thread,"turnId":s.turn,"itemId":item,"cwd":s.workspace.cwd,
            "environmentId":null,"reason":null,"startedAtMs":p["startedAtMs"],
            "permissions":{"network":null,"fileSystem":{"read":[s.workspace.root.join(&s.target)],"write":null}}});
        if v["method"] != PERMISSIONS
            || !(id.is_i64() || id.as_str().is_some_and(|x| !x.is_empty()))
            || p != &expected
            || !p["startedAtMs"].is_u64()
            || !self.seen.insert((s.runtime.clone(), id.clone()))
            || !self.items.insert((
                s.runtime.clone(),
                s.thread.clone(),
                s.turn.clone(),
                item.into(),
            ))
        {
            return Err("unsupported or duplicate request".into());
        }
        let file = s.workspace.pin(&s.target)?;
        if !self.reserved.insert(reference.into()) {
            return Err("grant already reserved".into());
        }
        events.data(
            "engineering.requested",
            json!({"action":"read","source":"fixture"}),
        );
        let seq = events.approval(json!({"action":"read","source":"fixture","expires":expiry}));
        Ok(Pending {
            request: ApprovalRequest {
                scope: s.clone(),
                rpc: id.clone(),
                item: item.into(),
                expires: expiry,
                grant: reference.into(),
                requested_at: now,
            },
            file,
            seq,
        })
    }
    fn resolve(
        &mut self,
        mut pending: Pending,
        d: Option<ApprovalDecision>,
        now: u64,
        events: &mut Events,
    ) -> Result<Outcome> {
        self.tick(now)?;
        let r = pending.request;
        let s = &r.scope;
        if !events.matches(&s.runtime, s.session, &s.request, &s.thread, &s.turn) {
            return Err("journal mismatch".into());
        }
        let grant = self.check(&r.grant, s, now);
        let verdict = match d {
            _ if now >= r.expires => "expired",
            None => "cancelled",
            Some(d)
                if d.request == r
                    && d.at >= r.requested_at
                    && d.at <= now
                    && grant.is_ok_and(|g| g.issuer == d.actor) =>
            {
                match d.decision {
                    Decision::Allow => "allowed",
                    Decision::Deny => "denied",
                    Decision::Cancel => "cancelled",
                }
            }
            _ => "denied",
        };
        self.used.insert(r.grant);
        events.data(
            "approval.resolved",
            json!({"requestSeq":pending.seq,"decision":verdict,"source":"fixture"}),
        );
        let mut permissions = json!({});
        let mut bytes = None;
        if verdict == "allowed" {
            if pending.file.workspace != s.workspace || pending.file.target != s.target {
                return Err("pin mismatch".into());
            }
            let content = pending.file.bytes()?;
            permissions =
                json!({"fileSystem":{"read":[s.workspace.root.join(&s.target)],"write":null}});
            events.data(
                "file.read",
                json!({"bytes":content.len(),"source":"fixture"}),
            );
            events.data(
                "evidence.linked",
                json!({"requestSeq":pending.seq,"source":"fixture","sha256":<sha2::Sha256 as sha2::Digest>::digest(&content).iter().map(|b|format!("{b:02x}")).collect::<String>()}),
            );
            bytes = Some(content)
        }
        Ok(Outcome {
            scope: r.scope,
            response: json!({"id":r.rpc,"result":{"permissions":permissions,"scope":"turn"}}),
            bytes,
        })
    }
}

#[cfg(test)]
#[path = "policy_tests.rs"]
mod tests;
