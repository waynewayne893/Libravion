//! Pure-Rust Git repository/worktree discovery backed by `gix-discover`
//! (MIT OR Apache-2.0, GitoxideLabs/gitoxide) and bounded read-only GitHub CLI
//! (`cli/cli`) JSON projection parsers.
//!
//! Strictly read-only: never runs push/merge/write/auth commands, never reads
//! tokens, and never opens network connections during unit tests.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredRepository {
    pub work_dir: Option<PathBuf>,
    pub git_dir: PathBuf,
    pub is_bare: bool,
}

/// Discover the enclosing Git repository or worktree without spawning a shell.
pub fn discover_repository(start: &Path) -> Option<DiscoveredRepository> {
    let (repo_path, _trust) = gix_discover::upwards(start).ok()?;
    let is_bare = matches!(repo_path, gix_discover::repository::Path::Repository(_));
    let (git_dir, work_dir) = repo_path.into_repository_and_work_tree_directories();
    Some(DiscoveredRepository {
        work_dir,
        git_dir,
        is_bare,
    })
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GhPullRequestSummary {
    pub number: u64,
    pub title: String,
    pub state: String,
    pub head_ref_name: String,
    pub base_ref_name: String,
    #[serde(default)]
    pub is_draft: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GhIssueSummary {
    pub number: u64,
    pub title: String,
    pub state: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GhWorkflowRunSummary {
    pub database_id: u64,
    pub name: String,
    pub status: String,
    #[serde(default)]
    pub conclusion: Option<String>,
    pub head_branch: String,
}

/// Parse read-only JSON emitted by `gh pr list --json number,title,state,headRefName,baseRefName,isDraft`.
pub fn parse_gh_pr_list(raw: &str) -> Result<Vec<GhPullRequestSummary>, String> {
    serde_json::from_str(raw).map_err(|err| format!("invalid gh pr list JSON: {err}"))
}

/// Parse read-only JSON emitted by `gh issue list --json number,title,state`.
pub fn parse_gh_issue_list(raw: &str) -> Result<Vec<GhIssueSummary>, String> {
    serde_json::from_str(raw).map_err(|err| format!("invalid gh issue list JSON: {err}"))
}

/// Parse read-only JSON emitted by `gh run list --json databaseId,name,status,conclusion,headBranch`.
pub fn parse_gh_run_list(raw: &str) -> Result<Vec<GhWorkflowRunSummary>, String> {
    serde_json::from_str(raw).map_err(|err| format!("invalid gh run list JSON: {err}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn gix_discover_finds_repo_root_without_spawning_git() {
        let base = std::env::temp_dir().join(format!("lr-gix-test-{}", rand::random::<u64>()));
        let nested = base.join("apps/desktop");
        fs::create_dir_all(base.join(".git/objects")).unwrap();
        fs::create_dir_all(base.join(".git/refs/heads")).unwrap();
        fs::write(base.join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
        fs::create_dir_all(&nested).unwrap();

        let found = discover_repository(&nested).expect("should discover git repo");
        assert!(!found.is_bare);
        assert!(found.git_dir.ends_with(".git"));
        assert!(found.work_dir.is_some());

        fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn parses_read_only_gh_cli_json_projections() {
        let prs = parse_gh_pr_list(
            r#"[{"number":69,"title":"Personal Alpha","state":"OPEN","headRefName":"integration/personal-alpha-consolidation-49","baseRefName":"integration/personal-mvp-s01-s02","isDraft":true}]"#,
        )
        .unwrap();
        assert_eq!(prs.len(), 1);
        assert_eq!(prs[0].number, 69);
        assert_eq!(prs[0].is_draft, Some(true));

        let tri_state = parse_gh_pr_list(
            r#"[
                {"number":1,"title":"explicit false","state":"OPEN","headRefName":"a","baseRefName":"b","isDraft":false},
                {"number":2,"title":"missing","state":"OPEN","headRefName":"a","baseRefName":"b"},
                {"number":3,"title":"null","state":"OPEN","headRefName":"a","baseRefName":"b","isDraft":null}
            ]"#,
        )
        .unwrap();
        assert_eq!(tri_state[0].is_draft, Some(false));
        assert_eq!(tri_state[1].is_draft, None);
        assert_eq!(tri_state[2].is_draft, None);

        let issues = parse_gh_issue_list(
            r#"[{"number":49,"title":"Personal MVP","state":"OPEN"}]"#,
        )
        .unwrap();
        assert_eq!(issues[0].number, 49);

        let runs = parse_gh_run_list(
            r#"[{"databaseId":12345,"name":"Personal desktop","status":"completed","conclusion":"success","headBranch":"main"}]"#,
        )
        .unwrap();
        assert_eq!(runs[0].conclusion.as_deref(), Some("success"));

        assert!(parse_gh_pr_list("not-json").is_err());
    }
}
