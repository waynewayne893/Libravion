//! Carry only a bound protocol outcome. RPC errors, timeouts and a dropped
//! transport never produce this evidence. Process release is a separate step.
use super::{json, Result, Server, Value};
use crate::stop::Binding;

#[derive(Debug)]
pub(crate) struct Unsuccessful {
    pub(crate) binding: Binding,
    pub(crate) outcome: &'static str,
}

impl std::fmt::Display for Unsuccessful {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self.outcome {
            "interrupted" => "原生轮次已中断",
            "empty" => "轮次结束但未收到完整的文本消息",
            _ => "原生轮次失败",
        })
    }
}

impl std::error::Error for Unsuccessful {}

pub(super) fn verify(frame: &Value, thread: &str, turn: &str, request: &str) -> Result<()> {
    let details = &frame["turn"];
    let conflict = |source: &Value, name: &str, expected: &str| {
        source
            .get(name)
            .is_some_and(|v| !v.is_null() && v != expected)
    };
    if [thread, turn, request]
        .iter()
        .any(|v| v.trim().is_empty() || v.len() > 256 || v.chars().any(char::is_control))
        || details["id"] != turn
        || [frame, details].iter().any(|v| {
            conflict(v, "threadId", thread)
                || conflict(v, "turnId", turn)
                || conflict(v, "clientUserMessageId", request)
        })
        || (details["status"] == "completed" && !details["error"].is_null())
    {
        return Err("轮次回执的标识或结果冲突".into());
    }
    if !details["items"].is_null() {
        let items = details["items"].as_array().ok_or("无效轮次回执")?;
        let mut user = items.iter().filter(|item| item["type"] == "userMessage");
        if user
            .next()
            .is_some_and(|item| conflict(item, "clientId", request))
            || user.next().is_some()
        {
            return Err("原生用户消息标识冲突".into());
        }
    }
    Ok(())
}

impl Server {
    pub(super) fn unsuccessful(
        &mut self,
        outcome: &'static str,
    ) -> Box<dyn std::error::Error + Send + Sync> {
        self.events.data(
            "turn.failed",
            json!({"status": if outcome == "empty" { "failed" } else { outcome }}),
        );
        if let Some(binding) = self.events.binding().filter(|_| self.job.is_none()) {
            return Box::new(Unsuccessful { binding, outcome });
        }
        "Codex 未成功完成本轮".into()
    }
}
