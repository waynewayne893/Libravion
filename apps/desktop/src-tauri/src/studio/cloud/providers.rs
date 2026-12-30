//! Native CLI launch plan builders matching `apps/desktop/src/studio/model.ts`
//! and `apps/desktop/src-tauri/src/studio.rs`.

use super::github::{validate_branch, validate_env_id, validate_repo, validate_workflow};
use super::model::{CloudError, CloudProvider, StudioLaunchOptions};

pub struct PlannedLaunch {
    pub title: String,
    pub launch: StudioLaunchOptions,
    pub warning: String,
}

/// Builds a launch descriptor compatible with `Studio.tsx`'s `launch(title, options)`.
pub fn build_native_launch_plan(
    provider: CloudProvider,
    repository: &str,
    environment: &str,
    target: Option<&str>,
    branch: Option<&str>,
) -> Result<PlannedLaunch, CloudError> {
    let target_clean = target.map(str::trim).filter(|s| !s.is_empty());
    let branch_clean = branch.map(str::trim).filter(|s| !s.is_empty());
    match provider {
        CloudProvider::CodexCloud => {
            let env = match target_clean {
                Some(t) => Some(validate_env_id(t)?),
                None if !environment.trim().is_empty() && environment.trim() != "default" => {
                    Some(validate_env_id(environment)?)
                }
                None => None,
            };
            Ok(PlannedLaunch {
                title: "Codex Cloud".into(),
                launch: StudioLaunchOptions {
                    tool: "codex-cloud".into(),
                    project: None,
                    target: env,
                    repo: None,
                    branch: None,
                },
                warning: "将通过官方 Codex CLI (`codex --cloud`) 打开云端会话。可能产生费用，请核对原生账户、环境和计费状态后再提交。本工作台不会自动重发。".into(),
            })
        }
        CloudProvider::AntigravityRemote => {
            let remote_project = match target_clean {
                Some(t) => Some(validate_env_id(t)?),
                None if !environment.trim().is_empty() && environment.trim() != "default" => {
                    Some(validate_env_id(environment)?)
                }
                None => None,
            };
            Ok(PlannedLaunch {
                title: "Antigravity Remote".into(),
                launch: StudioLaunchOptions {
                    tool: "remote".into(),
                    project: None,
                    target: remote_project,
                    repo: None,
                    branch: None,
                },
                warning: "将通过官方 Antigravity CLI (`agy --remote-agent`) 打开远程会话。可能消耗额度，请先在原生界面确认项目和权限。".into(),
            })
        }
        CloudProvider::GithubCodespaces => {
            let space = validate_env_id(
                target_clean.unwrap_or(environment),
            )?;
            Ok(PlannedLaunch {
                title: format!("Codespace · {space}"),
                launch: StudioLaunchOptions {
                    tool: "codespace".into(),
                    project: None,
                    target: Some(space),
                    repo: None,
                    branch: None,
                },
                warning: "连接 Codespace (`gh codespace ssh`) 可能唤醒已停止的实例并产生计费，请确认名称和费用后再继续。".into(),
            })
        }
        CloudProvider::GithubActions => {
            let repo = validate_repo(repository)?;
            let wf = validate_workflow(target_clean.unwrap_or(""))?;
            let br = validate_branch(branch_clean.unwrap_or("main"))?;
            Ok(PlannedLaunch {
                title: format!("Actions · {wf}"),
                launch: StudioLaunchOptions {
                    tool: "workflow".into(),
                    project: None,
                    target: Some(wf),
                    repo: Some(repo),
                    branch: Some(br),
                },
                warning: "将通过 `gh workflow run` 向远端仓库提交工作流，可能触发计费与仓库副作用。关闭窗口不会取消已提交任务。".into(),
            })
        }
    }
}
