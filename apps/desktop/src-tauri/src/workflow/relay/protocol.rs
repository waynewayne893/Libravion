//! A packet describes work reported by people. A digest detects changes, not
//! the identity of the writer. Neither the packet nor a lease grants access.
use super::super::{
    hash,
    validation::{deliverable, text, valid_link},
};
use crate::Result;
use serde::{Deserialize, Serialize};

const BAD: &str = "接续记录无效，请从原 Issue 核对版本、领取人、截止时间和证据。";
pub(super) const CONFLICT: &str =
    "接续卡已变更或出现分歧。请保留两个版本，先在原 Issue 核对，不能覆盖旧记录。";
pub(super) const LIMIT: usize = 65_536;
const PROTOCOL: &str = "libravion.task.v1";
const CHECKED: &str = "libravion.task.v2";
const MAX_ATTEMPTS: usize = 3;
const LAST_TIME: i64 = 8_640_000_000_000_000;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Topic {
    pub(super) issue: String,
    pub(super) title: String,
    input_sha: String,
    goal: String,
    criteria: String,
    limits: String,
    next: String,
    pub(super) issuer: String,
    pub(super) receiver: String,
    pub(super) ttl_minutes: u32,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Card {
    pub uid: String,
    pub created: i64,
    pub topic: Topic,
    pub events: Vec<Event>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Packet {
    protocol: String,
    pub card: Card,
    pub digest: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Event {
    pub previous: String,
    pub at: i64,
    pub actor: String,
    pub action: Action,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum Action {
    Claim {
        nonce: String,
    },
    Confirm {
        comment: String,
    },
    Uncertain {
        detail: String,
    },
    Deliver {
        complete: bool,
        summary: String,
        effects: String,
        stopped: String,
        evidence: Vec<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        check: Option<super::stop::Check>,
    },
    VerifyStop {
        effects: String,
        stopped: String,
        check: super::stop::Check,
    },
    Return {
        receiver: String,
        next: String,
    },
    Accept {
        comment: String,
    },
    Close {
        reason: String,
    },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct State {
    pub state: &'static str,
    pub receiver: String,
    pub attempt: usize,
    pub until: i64,
    pub confirmed: bool,
    pub uncertain: bool,
    pub complete: bool,
}

pub(super) fn ensure(ok: bool) -> Result<()> {
    if ok {
        Ok(())
    } else {
        Err(BAD.into())
    }
}

pub(super) fn id(value: &str, len: usize) -> bool {
    value.len() == len
        && value
            .bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}

// A normalized GitHub handle, never a login assertion or a local profile.
fn actor(value: &str) -> bool {
    text(value, 39, false).is_ok()
        && value.len() <= 39
        && !value.starts_with('-')
        && !value.ends_with('-')
        && !value.contains("--")
        && value
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
}

pub(super) fn comment_of(url: &str, issue: &str) -> bool {
    url.strip_prefix(issue)
        .and_then(|s| s.strip_prefix("#issuecomment-"))
        .is_some_and(|s| {
            !s.starts_with('0') && s.bytes().all(|b| b.is_ascii_digit()) && s.parse::<u64>().is_ok()
        })
}

fn evidence_of(value: &str, repo: &str, issue: &str) -> bool {
    text(value, 224, false).is_ok()
        && (comment_of(value, issue)
            || valid_link(value) && value.starts_with(&format!("https://github.com/{repo}/")))
}

impl Topic {
    fn validate(&self, repo: &str) -> Result<()> {
        ensure(
            actor(&self.issuer)
                && actor(&self.receiver)
                && self.issuer != self.receiver
                && (5..=10080).contains(&self.ttl_minutes)
                && valid_link(&self.issue)
                && self
                    .issue
                    .starts_with(&format!("https://github.com/{repo}/issues/"))
                && id(&self.input_sha, 40)
                && !self.input_sha.bytes().all(|c| c == b'0'),
        )?;
        text(&self.issue, 224, false)?;
        ensure(self.title.trim() == self.title && !self.title.contains(['\n', '\t', '\r']))?;
        for (s, max) in [
            (&self.title, 80),
            (&self.goal, 512),
            (&self.criteria, 512),
            (&self.limits, 512),
            (&self.next, 256),
        ] {
            text(s, max, false)?;
        }
        Ok(())
    }
}

impl State {
    pub fn allowed(&self, issuer: bool, receiver: bool, live: bool) -> Vec<&'static str> {
        let mut out = vec![];
        match self.state {
            "returned" | "claimed" if self.uncertain && !self.confirmed => {}
            "delivered" if self.uncertain => {
                if receiver && !issuer {
                    out.push("verifyStop")
                }
            }
            "offered" | "returned" if issuer => out.push("close"),
            "offered" | "returned" if receiver && live => out.push("claim"),
            "claimed" if issuer && !self.confirmed => {
                if live {
                    out.push("confirm")
                }
                out.push("close");
            }
            "claimed" if receiver && self.confirmed => {
                if !self.uncertain {
                    out.push("uncertain")
                }
                // Late evidence reconciles an existing attempt. It never renews the lease.
                out.push("deliver");
            }
            "delivered" if issuer => {
                if self.complete && live {
                    out.push("accept")
                }
                if self.attempt < MAX_ATTEMPTS && live {
                    out.push("return")
                }
                out.push("close");
            }
            _ => {}
        }
        out
    }
}

impl Action {
    pub(super) fn name(&self) -> &'static str {
        match self {
            Self::Claim { .. } => "claim",
            Self::Confirm { .. } => "confirm",
            Self::Uncertain { .. } => "uncertain",
            Self::Deliver { .. } => "deliver",
            Self::VerifyStop { .. } => "verifyStop",
            Self::Return { .. } => "return",
            Self::Accept { .. } => "accept",
            Self::Close { .. } => "close",
        }
    }
    pub(super) fn grants_turn(&self) -> bool {
        matches!(
            self,
            Self::Claim { .. } | Self::Confirm { .. } | Self::Return { .. }
        )
    }
}

impl Card {
    pub fn updated(&self) -> i64 {
        self.events.last().map_or(self.created, |e| e.at)
    }
    pub fn revision(&self) -> usize {
        self.events.len() + 1
    }
    fn protocol(&self) -> &'static str {
        if self.events.iter().any(|e| {
            matches!(
                e.action,
                Action::Deliver { check: Some(_), .. } | Action::VerifyStop { .. }
            )
        }) {
            CHECKED
        } else {
            PROTOCOL
        }
    }
    pub(super) fn used_comment(&self, url: &str) -> bool {
        self.events.iter().any(|e| match &e.action {
            Action::Confirm { comment } | Action::Accept { comment } => comment == url,
            Action::Deliver {
                evidence, check, ..
            } => {
                evidence.iter().any(|v| v == url)
                    || check.as_ref().is_some_and(|c| c.comment == url)
            }
            Action::VerifyStop { check, .. } => check.comment == url,
            _ => false,
        })
    }
    fn legacy_delivery(&self) -> bool {
        matches!(
            self.events.last().map(|e| &e.action),
            Some(Action::Deliver { check: None, .. })
        )
    }
    fn follows_unchecked_delivery(&self) -> bool {
        matches!(
            self.events.as_slice(),
            [
                ..,
                Event {
                    action: Action::Deliver { check: None, .. },
                    ..
                },
                Event {
                    action: Action::Return { .. } | Action::Accept { .. } | Action::Close { .. },
                    ..
                }
            ]
        )
    }
    fn unchecked_attempt(&self) -> bool {
        self.events
            .iter()
            .rev()
            .find_map(|e| match &e.action {
                Action::Deliver { check, .. } => Some(check.is_none()),
                Action::VerifyStop { .. } => Some(false),
                _ => None,
            })
            .unwrap_or(false)
    }
    pub(super) fn check_incoming(&self) -> Result<()> {
        if self.follows_unchecked_delivery()
            || self.unchecked_attempt()
                && self.events.last().is_some_and(|e| e.action.grants_turn())
        {
            return Err("旧版交付没有停止核对，请让原接收人先补传核对记录。".into());
        }
        Ok(())
    }
    pub fn digest(&self) -> Result<String> {
        hash((self.protocol(), self))
    }
    pub fn packet(&self) -> Result<Packet> {
        Ok(Packet {
            protocol: self.protocol().into(),
            card: self.clone(),
            digest: self.digest()?,
        })
    }

    // Replay from the immutable topic. State, attempt, assignee and time limit
    // are derived; a peer may not declare "free", grant budget or change scope.
    pub fn replay(&self, repo: &str) -> Result<State> {
        let t = &self.topic;
        t.validate(repo)?;
        ensure(
            id(&self.uid, 32)
                && self.created > 0
                && self.created <= LAST_TIME - 604_800_000
                && self.events.len() <= MAX_ATTEMPTS * 5 + 1,
        )?;
        let mut s = State {
            state: "offered",
            receiver: t.receiver.clone(),
            attempt: 1,
            until: self.created + i64::from(t.ttl_minutes) * 60_000,
            confirmed: false,
            uncertain: false,
            complete: false,
        };
        let mut prefix = Self {
            uid: self.uid.clone(),
            created: self.created,
            topic: t.clone(),
            events: vec![],
        };
        for e in &self.events {
            let issuer = e.actor == t.issuer;
            ensure(
                e.at >= prefix.updated()
                    && e.at <= LAST_TIME
                    && (issuer || e.actor == s.receiver)
                    && e.previous == prefix.digest()?
                    && (s
                        .allowed(issuer, e.actor == s.receiver, e.at < s.until)
                        .contains(&e.action.name())
                        || (prefix.legacy_delivery()
                            && e.actor == s.receiver
                            && matches!(e.action, Action::VerifyStop { .. }))),
            )?;
            match &e.action {
                Action::Claim { nonce } => {
                    ensure(
                        id(nonce, 32)
                            && !prefix.events.iter().any(
                                |v| matches!(&v.action,Action::Claim{nonce:old} if nonce==old),
                            ),
                    )?;
                    s.state = "claimed";
                }
                Action::Confirm { comment } => {
                    ensure(comment_of(comment, &t.issue) && !prefix.used_comment(comment))?;
                    s.confirmed = true;
                }
                Action::Uncertain { detail } => {
                    text(detail, 256, false)?;
                    s.uncertain = true;
                }
                Action::Deliver {
                    complete,
                    summary,
                    effects,
                    stopped,
                    evidence,
                    check,
                } => {
                    if let Some(check) = check {
                        check.verify(&prefix, stopped, effects)?;
                        ensure(!*complete || check.launched())?;
                        ensure(!evidence.contains(&check.comment))?;
                    } else {
                        ensure(prefix.protocol() == PROTOCOL)?;
                    }
                    text(summary, 512, false)?;
                    text(effects, 256, false)?;
                    text(stopped, 256, false)?;
                    ensure(
                        (1..=4).contains(&evidence.len())
                            && evidence.iter().enumerate().all(|(i, v)| {
                                evidence_of(v, repo, &t.issue)
                                    && v != &t.issue
                                    && !evidence[..i].contains(v)
                            }),
                    )?;
                    if *complete {
                        deliverable(summary, 512)?;
                        // The handoff, stop check and review each need their own
                        // evidence. An unchanged input or previous attempt alone
                        // cannot prove this delivery. Late records never renew TTL.
                        let input = format!("https://github.com/{repo}/commit/{}", t.input_sha);
                        ensure(evidence.iter().all(|v| !comment_of(v, &t.issue) || !prefix.used_comment(v))
                            && evidence.iter().any(|v| !v.eq_ignore_ascii_case(&input)
                                && !prefix.events.iter().any(|e| matches!(&e.action,
                                    Action::Deliver { evidence: old, .. } if old.iter().any(|o|o.eq_ignore_ascii_case(v))))))?;
                    }
                    s.complete = *complete && e.at < s.until;
                    s.uncertain = false;
                    s.state = "delivered";
                }
                Action::VerifyStop {
                    check,
                    stopped,
                    effects,
                } => {
                    text(stopped, 256, false)?;
                    text(effects, 256, false)?;
                    check.verify(&prefix, stopped, effects)?;
                    s.complete &= check.launched();
                    ensure(matches!(prefix.events.last().map(|e|&e.action),
                        Some(Action::Deliver{check:None,evidence,..}) if !evidence.contains(&check.comment)))?;
                }
                Action::Accept { comment } => {
                    ensure(comment_of(comment, &t.issue) && !prefix.used_comment(comment))?;
                    s.state = "accepted";
                }
                Action::Return { receiver, next } => {
                    ensure(actor(receiver) && receiver != &t.issuer)?;
                    text(next, 256, false)?;
                    s.receiver = receiver.clone();
                    s.attempt += 1;
                    s.state = "returned";
                    s.confirmed = false;
                    s.uncertain = false;
                    s.complete = false;
                }
                Action::Close { reason } => {
                    text(reason, 256, false)?;
                    s.state = "closed";
                }
            }
            prefix.events.push(e.clone());
        }
        // Historical v1 chains still replay for local inspection. At the
        // current head an unverified delivery cannot release any authority.
        if self.legacy_delivery()
            || (!s.confirmed
                && self.unchecked_attempt()
                && matches!(s.state, "returned" | "claimed"))
        {
            s.uncertain = true;
        }
        Ok(s)
    }
}

pub(super) fn parse(raw: &str) -> Result<Card> {
    ensure(raw.len() <= LIMIT)?;
    let p: Packet = serde_json::from_str(raw).map_err(|_| BAD)?;
    ensure(p.protocol == p.card.protocol() && p.card.digest()? == p.digest)?;
    Ok(p.card)
}
