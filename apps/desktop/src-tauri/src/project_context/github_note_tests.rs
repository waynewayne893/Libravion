use crate::github_mcp::{read_project_github_mcp, save_project_github_repository};

fn bound(f: &mut Fixture) -> Value {
    let binding = save_project_github_repository(&mut f.db, 1, "OWNER/Repo").unwrap();
    json!({
        "repository":"owner/repo", "updatedAtMs":binding.updated_at_ms, "issue":49,
        "kind":"task", "agentId":"grok-build", "text":"仅审阅变更，列出仍需确认的风险。",
        "pull":71, "commit":"A".repeat(40), "comment":12345, "run":9876543210_i64,
    })
}

fn proposal(f: &mut Fixture, note: &Value) -> Result<Value> {
    let confirm = f.first(json!({"op":"githubNote","note":note}))?;
    Ok(json!({"op":"confirmGithubNote","note":note,"confirmation":confirm}))
}

#[test]
fn local_github_note_is_manual_durable_and_never_retargeted() -> Result<()> {
    let mut f = Fixture::new()?;
    let note = bound(&mut f);
    let packet = proposal(&mut f, &note)?;
    assert_eq!(f.list()?, json!([]));
    let text = packet["confirmation"]["preview"]
        .as_str()
        .unwrap()
        .to_owned();
    for expected in [
        "任务",
        "关联对象 Grok Build",
        "链接和状态未经核验",
        "不授予执行权限",
        "https://github.com/owner/repo/issues/49#issuecomment-12345",
        "https://github.com/owner/repo/pull/71",
        "https://github.com/owner/repo/actions/runs/9876543210",
    ] {
        assert!(text.contains(expected));
    }
    assert!(text.contains(&format!(
        "https://github.com/owner/repo/commit/{}",
        "a".repeat(40)
    )));
    let saved = f.first(packet.clone())?;
    assert!(f.first(packet).is_err());
    assert!(
        !read_project_github_mcp(&f.db, 1)
            .unwrap()
            .unwrap()
            .read_only_enabled
    );
    save_project_github_repository(&mut f.db, 1, "owner/other").unwrap();
    f.reopen()?;
    let entries = f.list()?;
    assert_eq!(entries.as_array().unwrap().len(), 1);
    assert_eq!(entries[0]["category"], "todo");
    assert_eq!(entries[0]["id"], saved["id"]);
    assert_eq!(entries[0]["body"], text);
    assert_eq!(entries[0]["origin"]["kind"], "manual");
    assert_eq!(f.call(2, json!({"op":"list"}))?["entries"], json!([]));
    f.close()
}

#[test]
fn github_confirmation_is_bound_to_the_exact_project_note_binding_and_review() -> Result<()> {
    let mut f = Fixture::new()?;
    let note = bound(&mut f);
    let first = proposal(&mut f, &note)?;
    assert!(f.call(2, first.clone()).is_err());
    let mut changed = proposal(&mut f, &note)?;
    assert!(f.first(first).is_err());
    changed["note"]["kind"] = json!("decision");
    assert!(f.first(changed).is_err());
    let mut changed = proposal(&mut f, &note)?;
    changed["confirmation"]["preview"] = json!("different");
    assert!(f.first(changed).is_err());
    let pending = proposal(&mut f, &note)?;
    save_project_github_repository(&mut f.db, 1, "owner/other").unwrap();
    assert!(f.first(pending.clone()).is_err());
    let next = bound(&mut f);
    assert!(f.first(pending).is_err());
    assert!(proposal(&mut f, &note).is_err());
    let expired = proposal(&mut f, &next)?;
    f.db.0
        .execute("UPDATE temp.project_context_approvals SET issued=1", [])?;
    assert!(f.first(expired).is_err());
    let pending = proposal(&mut f, &next)?;
    f.reopen()?;
    assert!(f.first(pending).is_err());
    assert_eq!(f.list()?, json!([]));
    f.close()
}

#[test]
fn github_review_accepts_only_current_binding_safe_ids_and_public_notes() -> Result<()> {
    let mut f = Fixture::new()?;
    let mut note = bound(&mut f);
    for (key, value) in [
        ("repository", json!("owner/repo/../other")),
        ("issue", json!(0)),
        ("issue", json!("01")),
        ("comment", json!(MAX_SAFE + 1)),
        ("run", json!(-1)),
        ("pull", json!(49)),
        ("agentId", json!("cursor-agent")),
        ("kind", json!("approve")),
        ("approve", json!(true)),
        ("commit", json!("0".repeat(40))),
        ("commit", json!("A".repeat(39))),
        ("commit", json!("Z".repeat(40))),
        ("text", json!("TOKEN=sample")),
        ("text", json!(" \n")),
        ("text", json!("值".repeat(1001))),
    ] {
        let mut bad = note.clone();
        bad[key] = value;
        assert!(proposal(&mut f, &bad).is_err(), "{key}");
    }
    note.as_object_mut()
        .unwrap()
        .retain(|k, _| !matches!(k.as_str(), "comment" | "run" | "commit" | "pull"));
    for (kind, category) in [
        ("result", "result"),
        ("review", "reference"),
        ("decision", "decision"),
    ] {
        note["kind"] = json!(kind);
        let packet = proposal(&mut f, &note)?;
        let id = f.first(packet)?["id"].clone();
        assert!(f
            .list()?
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v["id"] == id && v["category"] == category));
    }
    f.close()
}
