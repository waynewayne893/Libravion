//! These are human attestations, not a process oracle. The receiving
//! application never changes a native attempt, budget or execution grant.
use super::protocol::{comment_of, ensure, Action, Card};
use crate::Result;
use serde::{Deserialize, Serialize};

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Instance {
    Exited,
    NeverStarted,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Downstream {
    Exited,
    None,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Effects {
    Recorded,
    None,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Evidence {
    HostExit,
    ExternalExit,
    NoLaunch,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Check {
    claim: String,
    instance: Instance,
    downstream: Downstream,
    effects: Effects,
    source: Evidence,
    pub(super) comment: String,
}

// Explicit status fields are the gate. Also reject obvious placeholders and
// contradictions, without claiming to infer truth from the prose.
fn unresolved(input: &str) -> bool {
    let compact: String = input
        .to_lowercase()
        .chars()
        .filter(|c| c.is_alphanumeric())
        .collect();
    compact.is_empty()
        || [
            "tbd",
            "todo",
            "unknown",
            "unverified",
            "pending",
            "uncertain",
            "unconfirmed",
            "stillrunning",
            "notstopped",
            "notconfirmed",
            "未退出",
            "未停止",
            "未结束",
            "未核对",
            "未核清",
            "未确认",
            "不确定",
            "不明",
            "未知",
            "待核",
            "待定",
            "待确认",
            "待查",
            "仍在运行",
            "尚在运行",
            "无法确认",
            "还在运行",
        ]
        .iter()
        .any(|v| compact.contains(v))
}

impl Check {
    pub(super) fn launched(&self) -> bool {
        matches!(self.instance, Instance::Exited)
    }
    pub(super) fn verify(&self, before: &Card, stopped: &str, effects: &str) -> Result<()> {
        let nonce = before.events.iter().rev().find_map(|e| match &e.action {
            Action::Claim { nonce } => Some(nonce),
            _ => None,
        });
        ensure(
            nonce == Some(&self.claim)
                && comment_of(&self.comment, &before.topic.issue)
                && !before.used_comment(&self.comment)
                && !before.events.iter().any(|e| match &e.action {
                    Action::Deliver { evidence, .. } => evidence.contains(&self.comment),
                    _ => false,
                }),
        )?;
        if unresolved(stopped) || unresolved(effects) {
            return Err("原实例、下游或已发生的操作仍未核清，请先保留占用。".into());
        }
        match (
            &self.instance,
            &self.source,
            &self.downstream,
            &self.effects,
        ) {
            (Instance::Exited, Evidence::HostExit | Evidence::ExternalExit, _, _)
            | (Instance::NeverStarted, Evidence::NoLaunch, Downstream::None, Effects::None) => {
                Ok(())
            }
            _ => Err("停止结论与依据不一致，请重新核对原实例、下游和已发生的操作。".into()),
        }
    }
}
