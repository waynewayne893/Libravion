use super::{safe_text, Destination, Reference, Result, MAX_ENTRY};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(super) enum Purpose {
    Review,
    Independent,
}

// Entered by the user for a single handoff. These fields are not project
// records, approved facts, program arguments, or permission grants.
#[derive(Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Brief {
    goal: String,
    constraints: String,
    completed: String,
    pending: String,
    decisions: String,
    references: String,
    evidence: String,
}

impl Brief {
    fn append(&self, message: &mut String) -> Result<()> {
        let start = message.len();
        for (title, value) in [
            ("目标与背景", &self.goal),
            ("关键约束", &self.constraints),
            ("已完成事项", &self.completed),
            ("未完成事项", &self.pending),
            ("已确认决策", &self.decisions),
            ("文件、成果与研究状态", &self.references),
            ("GitHub 引用与核验依据", &self.evidence),
        ] {
            if value.is_empty() {
                continue;
            }
            safe_text(value, MAX_ENTRY)?;
            let body = value.trim().replace("\r\n", "\n").replace('\r', "\n");
            message.push_str(&format!(
                "\n{title} · 本次人工填写\n> {}\n",
                body.replace('\n', "\n> ")
            ));
        }
        if message.len() == start {
            return Err("本次交接说明为空。请填写内容或移除说明。".into());
        }
        Ok(())
    }
}

impl Destination {
    pub(super) fn check_material(&self, items: &[Reference]) -> Result<()> {
        if !matches!(
            self.agent_id.as_str(),
            "codex" | "deepseek-harness" | "antigravity" | "minimax-code"
        ) {
            return Err("当前 Agent 未获准接收项目交接。".into());
        }
        let empty = items.is_empty() && !self.has_resources() && self.brief.is_none();
        match self.purpose {
            Some(Purpose::Independent) if !empty => {
                Err("独立重新分析只接受本次问题，不能附带旧记录、说明或资源。".into())
            }
            Some(Purpose::Independent) => Ok(()),
            _ if empty => Err("请先选择要交接的记录、资源或填写本次说明。".into()),
            _ => Ok(()),
        }
    }

    pub(super) fn append_context(&self, message: &mut String) -> Result<()> {
        match self.purpose {
            Some(Purpose::Review) => message.push_str(
                "审阅已有成果。逐项检查所选材料的依据、限制和待验证问题，区分已有结论与可复核事实。审阅不代表已独立复现。\n",
            ),
            Some(Purpose::Independent) => message.push_str(
                "独立重新分析。仅依据本次问题，从头说明假设、方法、依据和局限。不要沿用其他会话的结论或权限。\n",
            ),
            None => {}
        }
        if let Some(brief) = &self.brief {
            brief.append(message)?;
        }
        Ok(())
    }
}
