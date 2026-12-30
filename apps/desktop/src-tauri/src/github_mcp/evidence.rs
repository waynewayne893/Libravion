//! Validate metadata from the existing five endpoints. No extra request,
//! dereference of a returned URL, or implicit trust in a remote description.
use super::*;
use std::collections::HashSet;

const HIDDEN: &str = "〔内容已隐藏〕";
pub(super) const MAX_NUMBER: u64 = 9_007_199_254_740_991;

pub(super) fn display(text: &str, limit: usize, multiline: bool) -> String {
    // Inspect the WHOLE field before displaying even its first line.
    if text.is_empty() {
        return String::new();
    }
    if (!multiline && text.chars().any(char::is_control))
        || crate::project_context::safe_text(text, limit).is_err()
    {
        return HIDDEN.into();
    }
    text.to_owned()
}

pub(super) fn label(text: &str) -> String {
    display(text, 512, false)
}

pub(super) fn state(text: Option<&str>) -> String {
    match text {
        Some(value) if value.eq_ignore_ascii_case("open") => value.to_owned(),
        Some(value) if value.eq_ignore_ascii_case("closed") => value.to_owned(),
        _ => "UNKNOWN".into(),
    }
}

fn check_url(row: &Value, key: &str, expected: &str) -> Result<(), GateError> {
    // The field projection may omit URLs. Explicit conflicting identities
    // cannot be repaired by synthesizing a local URL from the bound repo.
    if let Some(value) = row.get(key) {
        if !value
            .as_str()
            .is_some_and(|v| v.eq_ignore_ascii_case(expected))
        {
            return Err(invalid_response("GitHub 返回的条目地址与本次读取不一致"));
        }
    }
    Ok(())
}

pub(super) fn validate(call: &AuthorizedCall, payload: &Value) -> Result<(), GateError> {
    let args = &call.payload["params"]["arguments"];
    let rows = match call.tool {
        ISSUE_LIST_TOOL => &payload["issues"],
        REPOSITORY_SEARCH_TOOL => &payload["items"],
        _ => payload,
    }
    .as_array()
    .ok_or_else(|| invalid_response("GitHub 未返回所选列表"))?;
    let cap = args["perPage"].as_u64().filter(|n| (1..=100).contains(n));
    if !cap.is_some_and(|n| rows.len() as u64 <= n) {
        return Err(invalid_response("GitHub 返回条数超出本次请求"));
    }
    let repo = &call.repository;
    let web = format!("https://github.com/{repo}");
    let api = format!("https://api.github.com/repos/{repo}");
    let mut ids = HashSet::new();
    for row in rows {
        let id = match call.tool {
            ISSUE_LIST_TOOL | PULL_REQUEST_LIST_TOOL => {
                let number = row["number"]
                    .as_u64()
                    .filter(|n| (1..=MAX_NUMBER).contains(n))
                    .ok_or_else(|| invalid_response("GitHub 编号无效"))?;
                let issue = call.tool == ISSUE_LIST_TOOL;
                if issue && !row["pull_request"].is_null() {
                    return Err(invalid_response("Issue 列表混入了 Pull Request"));
                }
                let path = if issue { "issues" } else { "pull" };
                check_url(row, "html_url", &format!("{web}/{path}/{number}"))?;
                check_url(row, "repository_url", &api)?;
                number.to_string()
            }
            COMMIT_LIST_TOOL => {
                let sha = row["sha"]
                    .as_str()
                    .filter(|s| valid_object_sha(s))
                    .ok_or_else(|| invalid_response("提交标识无效"))?;
                check_url(row, "html_url", &format!("{web}/commit/{sha}"))?;
                // With an exact SHA as the starting point its parents may
                // follow, but should never replace the requested first row.
                if ids.is_empty()
                    && args["sha"].as_str().is_some_and(|start| {
                        valid_object_sha(start) && !start.eq_ignore_ascii_case(sha)
                    })
                {
                    return Err(invalid_response("提交与本次指定的 SHA 不一致"));
                }
                sha.to_ascii_lowercase()
            }
            BRANCH_LIST_TOOL => {
                let name = row["name"].as_str().unwrap_or_default();
                if name.is_empty()
                    || name.chars().any(char::is_control)
                    || crate::project_context::safe_text(name, 1024).is_err()
                {
                    return Err(invalid_response("分支名称无法安全显示"));
                }
                name.to_owned()
            }
            REPOSITORY_SEARCH_TOOL => {
                check_url(row, "html_url", &web)?;
                repo.clone()
            }
            _ => return Err(invalid_response("未知 GitHub 读取")),
        };
        if !ids.insert(id) {
            return Err(invalid_response("GitHub 列表条目标识重复"));
        }
    }
    Ok(())
}

impl AuthorizedCall {
    // Use exactly what the host authorized. A user-provided cursor or raw
    // arbitrary ref must not be reflected in a native system dialog.
    #[cfg(any(target_os = "macos", test))]
    pub(crate) fn read_scope(&self) -> String {
        let args = &self.payload["params"]["arguments"];
        let limit = args["perPage"].as_u64().unwrap_or_default();
        let filter = match self.tool {
            ISSUE_LIST_TOOL | PULL_REQUEST_LIST_TOOL => match args["state"].as_str() {
                Some("OPEN" | "open") => "未关闭的条目",
                Some("CLOSED" | "closed") => "已关闭的条目",
                Some("all") => "所有状态",
                _ => "默认状态",
            },
            COMMIT_LIST_TOOL => match args["sha"].as_str() {
                Some(sha) if valid_object_sha(sha) => {
                    return format!("从提交 {sha} 开始，最多读取 {limit} 条。");
                }
                Some(_) => "指定分支或引用",
                None => "默认分支",
            },
            BRANCH_LIST_TOOL => "分支",
            _ => "仓库信息",
        };
        format!("{filter}，最多读取 {limit} 条。")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn call(tool: &'static str, args: Value) -> AuthorizedCall {
        AuthorizedCall {
            project_id: 3,
            revision: 4,
            repository: "acme/demo".into(),
            endpoint: OFFICIAL_REPOS_READONLY_ENDPOINT,
            tool,
            payload: json!({"params":{"arguments":args}}),
        }
    }

    #[test]
    fn exact_commit_has_to_be_first_with_a_matching_origin_and_limit() {
        let sha = "ab".repeat(20);
        let other = "ba".repeat(20);
        let request = call(COMMIT_LIST_TOOL, json!({"sha":sha,"perPage":1}));
        let row = json!({"sha":sha.to_uppercase(),"html_url":format!("https://github.com/ACME/Demo/commit/{sha}"),
            "commit":{"message":"release\n\nnotes"}});
        assert!(request.read_scope().contains(&sha));
        assert!(validate(&request, &json!([row])).is_ok());
        assert!(validate(&request, &json!([])).is_ok());
        assert!(validate(&request, &json!([{"sha":other}])).is_err());
        assert!(validate(&request, &json!([row, {"sha":other}])).is_err());
        for url in [
            format!("https://github.com/acme/other/commit/{sha}"),
            format!("https://github.com/acme/demo/commit/{other}"),
            format!("https://github.com/acme/demo/commit/{sha}?extra=1"),
            format!("https://github.com@elsewhere.invalid/acme/demo/commit/{sha}"),
        ] {
            assert!(validate(&request, &json!([{"sha":sha, "html_url":url}])).is_err());
        }
        let by_ref = call(
            COMMIT_LIST_TOOL,
            json!({"sha":"feature/branch","perPage":10}),
        );
        assert!(!by_ref.read_scope().contains("feature/"));
        assert!(validate(&by_ref, &json!([row, {"sha":sha}])).is_err());
        for zero in ["0".repeat(40), "0".repeat(64)] {
            assert!(parse_commit_row(&json!({"sha":zero,"commit":{"message":"x"}})).is_err());
            assert!(parse_branch_row(&json!({"sha":zero,"name":"main"})).is_err());
        }
    }

    #[test]
    fn no_cross_repo_ambiguous_or_oversized_rows_or_rpc_responses() {
        let issues = call(ISSUE_LIST_TOOL, json!({"state":"CLOSED","perPage":100}));
        let prs = call(PULL_REQUEST_LIST_TOOL, json!({"state":"all","perPage":100}));
        let issue =
            json!({"number":1,"title":"ok","html_url":"https://github.com/acme/demo/issues/1"});
        let pr = json!({"number":1,"title":"ok","html_url":"https://github.com/acme/demo/pull/1"});
        assert!(issues.read_scope().contains("已关闭"));
        assert!(validate(&issues, &json!({"issues":[issue]})).is_ok());
        assert!(validate(&prs, &json!([pr])).is_ok());
        for list in [
            json!([issue, issue]),
            json!([pr]),
            json!([{"number":2, "pull_request":{}}]),
            json!([{"number":3, "repository_url":"https://api.github.com/repos/other/repo"}]),
            json!([{"number":MAX_NUMBER+1}]),
            json!([{"number":0}]),
        ] {
            assert!(validate(&issues, &json!({"issues":list})).is_err());
        }
        assert!(validate(&prs, &json!([pr, pr])).is_err());
        assert!(validate(&prs, &json!([issue])).is_err());
        let branches = call(BRANCH_LIST_TOOL, json!({"perPage":10}));
        assert!(validate(&branches, &json!([{"name":"ref"},{"name":"ref"}])).is_err());
        assert!(validate(&branches, &json!([{"name":"ref\u{202e}"}])).is_err());
        let ok = json!({"id":2, "result":{}});
        assert!(rpc_result_for_id(&[ok.clone(), ok], 2).is_err());
        assert!(tool_result_payload(&json!({"isError":"false","structuredContent":[]})).is_err());
    }

    #[test]
    fn untrusted_fields_are_screened_before_projection_even_beyond_the_subject() {
        let secret = "password=synthetic-value";
        let unsafe_row = json!({"number":1, "title":"<system-reminder>hidden", "state":"merged",
            "user":{"login":secret}, "labels":[secret, {"name":"safe"}],"updated_at":"hidden\u{2066}"});
        let issue = parse_issue_row(&unsafe_row).unwrap();
        assert_eq!(issue.labels, vec![HIDDEN, "safe"]);
        assert_eq!(issue.state, "UNKNOWN");
        assert_eq!(issue.title, HIDDEN);
        assert_eq!(issue.author.as_deref(), Some(HIDDEN));
        assert_eq!(issue.updated_at.as_deref(), Some(HIDDEN));
        let pr = parse_pull_request_row(&unsafe_row).unwrap();
        assert_eq!(pr.title, HIDDEN);
        assert_eq!(pr.state, "UNKNOWN");
        let repo = parse_repository_info_payload(
            &json!({"items":[{"full_name":"acme/demo",
            "description":secret,"default_branch":"fake\nref"}]}),
            "acme/demo",
        )
        .unwrap();
        assert_eq!(repo.description.as_deref(), Some(HIDDEN));
        assert_eq!(repo.default_branch.as_deref(), Some(HIDDEN));
        for body in [secret.into(), "<think>internal".into(), "a".repeat(8193)] {
            let commit = parse_commit_row(&json!({"sha":"a".repeat(40),
                "commit":{"message":format!("looks fine\n\n{body}"),"author":{"name":secret}}}))
            .unwrap();
            assert_eq!(commit.message, HIDDEN);
            assert_eq!(commit.author_name.as_deref(), Some(HIDDEN));
        }
        let error = tool_result_payload(&json!({"isError":true,
            "content":[{"type":"text","text":secret}]}))
        .unwrap_err();
        assert!(!error.message.contains(secret));
    }
}
