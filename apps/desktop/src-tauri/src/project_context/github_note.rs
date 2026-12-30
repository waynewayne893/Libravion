//! A local human record of a task or its review. This does not call MCP,
//! confirm a GitHub fact, create workflow evidence or grant an Agent access.
use super::*;
use crate::github_mcp::{normalize_repository, read_project_github_mcp};

const STAGE: &str = "github-note";
const REBIND: &str = "仓库绑定已改变或不可用，请重新打开项目并核对仓库。";
const INVALID: &str = "请核对 Issue 编号、同库引用、Agent 和记录内容。";

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct GithubNote {
    repository: String,
    updated_at_ms: i64,
    issue: i64,
    kind: Kind,
    agent_id: String,
    text: String,
    pull: Option<i64>,
    commit: Option<String>,
    run: Option<i64>,
    comment: Option<i64>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
enum Kind {
    Task,
    Result,
    Review,
    Decision,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Confirmation {
    ticket: String,
    preview: String,
}

impl GithubNote {
    fn render(&self, db: &Store, project: i64) -> Result<(&'static str, String)> {
        let binding = read_project_github_mcp(db, project)
            .map_err(|_| REBIND)?
            .ok_or(REBIND)?;
        if binding.project_id != project
            || self.repository != binding.repository
            || normalize_repository(&self.repository).as_ref().ok() != Some(&self.repository)
            || self.updated_at_ms != binding.updated_at_ms
            || !(1..=MAX_SAFE).contains(&self.updated_at_ms)
        {
            return Err(REBIND.into());
        }
        if [Some(self.issue), self.pull, self.comment, self.run]
            .into_iter()
            .flatten()
            .any(|n| !(1..=MAX_SAFE).contains(&n))
            || self.pull == Some(self.issue)
        {
            return Err(INVALID.into());
        }

        // These labels describe an intended collaborator only. In particular
        // they never choose or start a local account, executable or session.
        let agent = match self.agent_id.as_str() {
            "codex" => "Codex",
            "antigravity" => "Antigravity",
            "deepseek-harness" => "DeepSeek Harness",
            "minimax-code" => "MiniMax Code",
            "grok-build" => "Grok Build",
            "human" => "Human",
            _ => return Err(INVALID.into()),
        };
        let (category, purpose) = match self.kind {
            Kind::Task => ("todo", "任务"),
            Kind::Result => ("result", "成果记录"),
            Kind::Review => ("reference", "审阅意见"),
            Kind::Decision => ("decision", "人工决策"),
        };
        let base = format!("https://github.com/{}", self.repository);
        let issue = format!("{base}/issues/{}", self.issue);
        let mut lines = vec![
            format!(
                "GitHub {purpose} · {} #{} · 关联对象 {agent}",
                self.repository, self.issue
            ),
            "本地人工记录 · 链接和状态未经核验 · 不授予执行权限".into(),
            format!("Issue {issue}"),
        ];
        if let Some(n) = self.comment {
            lines.push(format!("Issue 评论 {issue}#issuecomment-{n}"));
        }
        if let Some(n) = self.pull {
            lines.push(format!("PR {base}/pull/{n}"));
        }
        if let Some(sha) = &self.commit {
            if sha.len() != 40
                || !sha.bytes().all(|b| b.is_ascii_hexdigit())
                || sha.bytes().all(|b| b == b'0')
            {
                return Err(INVALID.into());
            }
            lines.push(format!("提交 {base}/commit/{}", sha.to_ascii_lowercase()));
        }
        if let Some(n) = self.run {
            lines.push(format!("CI {base}/actions/runs/{n}"));
        }
        safe_text(&self.text, 3000)?;
        lines.push(format!("\n{}", self.text.trim()));
        let preview = lines.join("\n");
        safe_text(&preview, MAX_ENTRY)?;
        Ok((category, preview))
    }
}

pub(super) fn record(
    db: &mut Store,
    host: &Host,
    project: i64,
    note: GithubNote,
    confirmation: Option<Confirmation>,
) -> Result<Value> {
    let (category, preview) = note.render(db, project)?;
    let proof = fingerprint(&(project, &note, category, &preview))?;
    if let Some(confirmation) = confirmation {
        spend(&db.0, project, STAGE, Some(&confirmation.ticket), &proof)?;
        if confirmation.preview != preview {
            return Err(STALE.into());
        }
        // Preserve the same append-only record format as an explicit manual
        // note. Future rebindings never retarget these historical references.
        append(db, host, project, None, category, &preview, Origin::Manual)
    } else {
        let ticket = issue(&db.0, project, STAGE, &proof)?;
        Ok(json!({"ticket":ticket, "preview":preview}))
    }
}
