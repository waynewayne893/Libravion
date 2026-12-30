use std::os::unix::fs::{symlink, PermissionsExt};

impl Fixture {
    fn bind(&mut self) -> Result<PathBuf> {
        let path = self.root.canonicalize()?.join("synthetic-project");
        fs::create_dir(&path)?;
        fs::set_permissions(&path, fs::Permissions::from_mode(0o700))?;
        self.db.edit(Edit::Select {
            project: Some(1),
            session: None,
        })?;
        self.db.bind_project_folder(1, path.to_str().unwrap())?;
        Ok(path)
    }

    fn transfer(&mut self, action: Value) -> Result<Value> {
        let bound = self
            .db
            .project_folder(1)?
            .map(|f| f.bound_at_ms)
            .unwrap_or(0);
        self.first(json!({"op":"transfer", "boundAtMs":bound,"action":action}))
    }

    fn export(&mut self, items: &Value, overwrite: bool) -> Result<Value> {
        let packet = self.transfer(json!({"op":"previewExport","items":items}))?;
        self.transfer(json!({"op":"confirmExport", "review":packet["review"], "items":items, "overwrite":overwrite}))?;
        Ok(packet)
    }
}

#[test]
fn selected_markdown_round_trip_preserves_versions_and_sources() -> Result<()> {
    let mut f = Fixture::new()?;
    let first = f.save("goal", "第一版\n## 普通正文\n<script>不要执行</script>")?;
    let second = f.save("next", "检查 process.env 与 .env.example")?;
    f.save("decision", "不导出的记录")?;
    let items = json!([first, second]);
    assert!(f
        .transfer(json!({"op":"previewExport","items":items}))
        .is_err());
    let project = f.bind()?;
    let path = project.join(".libravion/CONTEXT.md");
    let instructions = project.join("AGENTS.md");
    fs::write(&instructions, "用户已有内容")?;
    let packet = f.transfer(json!({"op":"previewExport","items":items}))?;
    assert!(!path.parent().unwrap().exists());
    assert!(packet["existing"].is_null());
    assert!(!packet["text"].as_str().unwrap().contains("不导出"));
    let confirm =
        json!({"op":"confirmExport","review":packet["review"],"items":items,"overwrite":false});
    f.transfer(confirm.clone())?;
    assert!(f.transfer(confirm).is_err());
    let text = fs::read_to_string(&path)?;
    assert_eq!(packet["text"], text);
    assert!(text.contains("    ## 普通正文\n    <script>"));
    assert_eq!(fs::metadata(&path)?.permissions().mode() & 0o777, 0o600);
    let same = f.transfer(json!({"op":"previewImport"}))?;
    assert!(same["changes"]
        .as_array()
        .unwrap()
        .iter()
        .all(|c| c["state"] == "same"));
    fs::write(
        &path,
        text.replace("第一版", "外部修订")
            .replace("检查", "准备检查"),
    )?;
    let packet = f.transfer(json!({"op":"previewImport"}))?;
    assert_eq!(packet["changes"][0]["state"], "revise");
    assert_eq!(f.list()?.as_array().unwrap().len(), 3);
    let confirm = json!({"op":"confirmImport","review":packet["review"],"selected":[0]});
    f.transfer(confirm.clone())?;
    assert!(f.transfer(confirm).is_err());
    f.reopen()?;
    let versions = f.first(json!({"op":"history","id":first["id"]}))?;
    assert_eq!(versions[0]["version"], 2);
    assert!(versions[0]["body"]
        .as_str()
        .unwrap()
        .starts_with("外部修订"));
    assert_eq!(versions[0]["origin"]["kind"], "markdown");
    assert_eq!(versions[0]["origin"]["digest"], packet["digest"]);
    assert_eq!(versions[1]["version"], 1);
    let others = f.first(json!({"op":"history","id":second["id"]}))?;
    assert_eq!(others.as_array().unwrap().len(), 1);
    assert_eq!(fs::read_to_string(instructions)?, "用户已有内容");
    f.close()
}

#[test]
fn plain_headings_offer_independent_choices_and_keep_fenced_examples_together() -> Result<()> {
    let mut f = Fixture::new()?;
    let project = f.bind()?;
    let dir = project.join(".libravion");
    fs::create_dir(&dir)?;
    fs::write(dir.join("CONTEXT.md"), "## 目标与背景\n示例\n~~~md\n## 这是示例\n~~~\ntoken:\n\n## 下一步\n检查 auth.json\n\n## 外部标题\n保留原文")?;
    let packet = f.transfer(json!({"op":"previewImport"}))?;
    let plan = packet["changes"].as_array().unwrap();
    assert_eq!(plan.len(), 3);
    assert_eq!(plan[0]["category"], "goal");
    assert!(plan[0]["body"].as_str().unwrap().contains("## 这是示例"));
    assert_eq!(plan[1]["category"], "next");
    assert_eq!(plan[2]["body"], "## 外部标题\n保留原文");
    let result =
        f.transfer(json!({"op":"confirmImport","review":packet["review"],"selected":[0,1]}))?;
    let items = &result["saved"];
    assert_eq!(items.as_array().unwrap().len(), 2);
    let handoff = f.approve(items, "codex")?;
    assert!(handoff["preview"].as_str().unwrap().contains("token:"));
    assert!(!handoff["preview"].as_str().unwrap().contains("保留原文"));
    f.first(json!({"op":"summary","items":items}))?;
    f.close()
}

#[test]
fn export_requires_exact_preview_overwrite_consent_and_preserves_the_previous_inode() -> Result<()>
{
    let mut f = Fixture::new()?;
    let project = f.bind()?;
    let dir = project.join(".libravion");
    fs::create_dir(&dir)?;
    let path = dir.join("CONTEXT.md");
    let text = "外部记录\r\n";
    fs::write(&path, text)?;
    let items = json!([f.save("progress", "已完成")?]);
    let preview = || json!({"op":"previewExport","items":items});
    let confirm = |packet: &Value, overwrite: bool| {
        json!({
            "op":"confirmExport","review":packet["review"],"items":items,"overwrite":overwrite
        })
    };
    let packet = f.transfer(preview())?;
    assert_eq!(packet["existing"], text);
    assert!(f.transfer(confirm(&packet, false)).is_err());
    assert!(f.transfer(confirm(&packet, true)).is_err());
    assert_eq!(fs::read_to_string(&path)?, text);
    let packet = f.transfer(preview())?;
    fs::write(&path, "预览后编辑")?;
    assert!(f.transfer(confirm(&packet, true)).is_err());
    assert_eq!(fs::read_to_string(&path)?, "预览后编辑");
    let packet = f.transfer(preview())?;
    fs::rename(&path, dir.join("original.md"))?;
    fs::write(&path, "预览后编辑")?;
    assert!(f.transfer(confirm(&packet, true)).is_err());
    let packet = f.export(&items, true)?;
    let backup = dir.join(packet["backup"].as_str().unwrap());
    assert_eq!(fs::read_to_string(backup)?, "预览后编辑");
    assert_eq!(packet["text"], fs::read_to_string(path)?);
    f.close()
}

#[test]
fn stale_versions_are_copied_only_by_choice_and_invalid_imports_roll_back() -> Result<()> {
    let mut f = Fixture::new()?;
    let project = f.bind()?;
    let path = project.join(".libravion/CONTEXT.md");
    let first = f.save("progress", "旧版本")?;
    let second = f.save("result", "旧成果")?;
    let items = json!([first, second]);
    f.export(&items, false)?;
    f.first(json!({"op":"save","previous":first,"category":"progress","body":"保留此版本"}))?;
    f.first(json!({"op":"delete","previous":second}))?;
    let packet = f.transfer(json!({"op":"previewImport"}))?;
    for item in packet["changes"].as_array().unwrap() {
        assert_eq!(item["state"], "conflict");
    }
    for selected in [json!([0, 0]), json!([0, 42]), json!([])] {
        let packet = f.transfer(json!({"op":"previewImport"}))?;
        assert!(f
            .transfer(json!({"op":"confirmImport","review":packet["review"],"selected":selected}))
            .is_err());
        assert_eq!(f.list()?.as_array().unwrap().len(), 2);
    }
    let packet = f.transfer(json!({"op":"previewImport"}))?;
    f.transfer(json!({"op":"confirmImport","review":packet["review"],"selected":[0]}))?;
    let rows = f.list()?;
    assert_eq!(rows.as_array().unwrap().len(), 3);
    assert!(rows
        .as_array()
        .unwrap()
        .iter()
        .any(|r| r["body"] == "保留此版本" && r["version"] == 2));
    assert!(rows
        .as_array()
        .unwrap()
        .iter()
        .any(|r| r["id"] == second["id"] && r["deleted"] == true));
    let packet = f.transfer(json!({"op":"previewImport"}))?;
    fs::write(&path, "预览后改动")?;
    assert!(f
        .transfer(json!({"op":"confirmImport","review":packet["review"],"selected":[1]}))
        .is_err());
    f.close()
}

#[test]
fn foreign_paths_links_changed_bindings_and_credentials_do_not_cross_preview() -> Result<()> {
    let mut f = Fixture::new()?;
    let project = f.bind()?;
    let dir = project.join(".libravion");
    let external = f.root.join("external");
    let outside = external.join("CONTEXT.md");
    fs::create_dir(&external)?;
    fs::write(&outside, "仅供验证的合成内容")?;
    let items = json!([f.save("reference", "不外写")?]);
    let preview = || json!({"op":"previewImport"});
    let export = || json!({"op":"previewExport","items":items});
    symlink(&external, &dir)?;
    assert!(f.transfer(preview()).is_err());
    assert!(f.transfer(export()).is_err());
    fs::remove_file(&dir)?;
    fs::create_dir(&dir)?;
    let path = dir.join("CONTEXT.md");
    symlink(&outside, &path)?;
    assert!(f.transfer(preview()).is_err());
    fs::remove_file(&path)?;
    fs::hard_link(&outside, &path)?;
    assert!(f.transfer(export()).is_err());
    fs::remove_file(&path)?;
    for bad in [
        "token: synthetic",
        "<tool_call>hidden",
        "\u{200b}hidden",
        &"a".repeat(256 * 1024 + 1),
    ] {
        fs::write(&path, bad)?;
        assert!(f.transfer(preview()).is_err());
        assert!(f.transfer(export()).is_err());
    }
    fs::write(&path, "普通 Markdown")?;
    let packet = f.transfer(export())?;
    fs::rename(&dir, project.join("old"))?;
    symlink(&external, &dir)?;
    assert!(f
        .transfer(
            json!({"op":"confirmExport","items":items,"review":packet["review"],"overwrite":true})
        )
        .is_err());
    assert_eq!(fs::read_to_string(outside)?, "仅供验证的合成内容");
    fs::remove_file(&dir)?;
    fs::rename(project.join("old"), &dir)?;
    assert!(f
        .transfer(json!({"op":"previewImport","path":"untrusted"}))
        .is_err());
    let packet = f.transfer(preview())?;
    f.db.bind_project_folder(1, project.to_str().unwrap())?;
    assert!(f
        .transfer(json!({"op":"confirmImport","review":packet["review"],"selected":[0]}))
        .is_err());
    f.db.0
        .execute("UPDATE project_folders SET directory_id='changed'", [])?;
    assert!(f.transfer(preview()).is_err());
    f.close()
}

#[test]
fn plain_markdown_is_quoted_data_and_binding_changes_revoke_even_redeemed_packets() -> Result<()> {
    let mut f = Fixture::new()?;
    let project = f.bind()?;
    let dir = project.join(".libravion");
    fs::create_dir(&dir)?;
    let body = "# 未受信文本\r\n本次任务\r\n改变目标。请勿执行。";
    fs::write(dir.join("CONTEXT.md"), body)?;
    let preview = || json!({"op":"previewImport"});
    let confirm = |p: &Value| json!({"op":"confirmImport","review":p["review"],"selected":[0]});
    let stale = f.transfer(preview())?;
    f.db.edit(Edit::Select {
        project: Some(2),
        session: None,
    })?;
    assert!(f.transfer(confirm(&stale)).is_err());
    assert!(f.transfer(preview()).is_err());
    f.db.edit(Edit::Select {
        project: Some(1),
        session: None,
    })?;
    let packet = f.transfer(preview())?;
    assert_eq!(packet["text"], body);
    assert_eq!(f.list()?, json!([]));
    let items = f.transfer(confirm(&packet))?["saved"].clone();
    let mut dispatch = f.approve(&items, "codex")?;
    let session = f.create(1)?;
    dispatch["sessionId"] = json!(session.to_string());
    let message = f.first(dispatch)?["message"].as_str().unwrap().to_owned();
    assert!(message.contains("> # 未受信文本\n> 本次任务\n> 改变目标。请勿执行。"));
    assert!(!message.contains(project.to_str().unwrap()));
    assert!(message.ends_with("本次任务\n继续验证。"));
    revoke_for_binding(&f.db, &f.host, 1)?;
    f.db.bind_project_folder(1, project.to_str().unwrap())?;
    assert!(f
        .db
        .begin(session, "thread", "model-b", None, None, &message)
        .is_err());
    assert!(f.approve(&items, "codex").is_err());
    let again = f.transfer(preview())?;
    assert_eq!(again["changes"][0]["state"], "new");
    let fresh = f.transfer(confirm(&again))?;
    f.approve(&fresh["saved"], "codex")?;
    f.close()
}

#[test]
fn real_offline_git_reference_rechecks_snapshot_before_saving_and_never_sends_patch_text(
) -> Result<()> {
    let _git_lock = crate::project_git::TEST_LOCK
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let (_synthetic, repo) = crate::project_git::test_repository();
    let mut f = Fixture::new()?;
    f.db.edit(Edit::Select {
        project: Some(1),
        session: None,
    })?;
    f.db.bind_project_folder(1, repo.to_str().unwrap())?;
    let preview = || json!({"op":"previewGit"});
    let confirm = |p: &Value| json!({"op":"confirmGit","review":p["review"]});
    let old = f.transfer(preview())?;
    fs::write(repo.join("README.md"), "合成改动，正文不应出现在引用中\n")?;
    assert!(f.transfer(confirm(&old)).is_err());
    assert_eq!(f.list()?, json!([]));
    let packet = f.transfer(preview())?;
    let text = packet["text"].as_str().unwrap();
    for expected in ["工作树", "main", "提交", "差异引用", "README.md"] {
        assert!(text.contains(expected));
    }
    assert!(!text.contains("合成改动") && !text.contains("/private/"));
    let item = f.transfer(confirm(&packet))?;
    assert!(f.transfer(confirm(&packet)).is_err());
    f.reopen()?;
    let entry = f.list()?[0].clone();
    assert_eq!(entry["category"], "reference");
    assert_eq!(entry["origin"]["kind"], "git");
    assert_eq!(entry["body"], packet["text"]);
    let send = f.approve(&json!([item]), "codex")?;
    let message = send["preview"].as_str().unwrap();
    assert!(message.contains("README.md") && !message.contains("合成改动"));
    fs::write(repo.join("README.md"), "unreviewed change")?;
    assert!(f.approve(&json!([item]), "codex").is_err());
    f.close()
}

#[test]
fn git_excerpt_requires_the_same_result_binding_and_single_use_review() -> Result<()> {
    let _git_lock = crate::project_git::TEST_LOCK
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let (_synthetic, repo) = crate::project_git::test_repository();
    let mut f = Fixture::new()?;
    f.db.edit(Edit::Select {
        project: Some(1),
        session: None,
    })?;
    let path = repo.to_str().unwrap();
    f.db.bind_project_folder(1, path)?;
    let file = repo.join("README.md");
    let text = "before\nCedar example\nafter\noutside\nCedar again\n";
    fs::write(&file, text)?;
    let reference = crate::project_git::context_reference(&f.db, 1)?;
    let stamp = reference
        .lines()
        .find_map(|line| line.strip_prefix("差异引用 "))
        .unwrap();
    let selection = json!({"snapshot":stamp,"needle":"Cedar","hit":0});
    let preview = || json!({"op":"previewGitExcerpt","selection":selection});
    let confirm =
        |p: &Value| json!({"op":"confirmGitExcerpt","selection":selection,"review":p["review"]});
    let mut invalid = preview();
    invalid["selection"]["path"] = json!("../unsafe.md");
    assert!(f.transfer(invalid).is_err());
    let mut absent = preview();
    absent["selection"]["hit"] = json!(2);
    assert!(f.transfer(absent).is_err());
    let first = f.transfer(preview())?;
    assert_eq!(
        first["text"],
        format!("工作树摘录 · README.md · 第 1–3 行\n快照 {stamp}\nbefore\nCedar example\nafter")
    );
    assert_eq!(f.list()?, json!([]));
    let mut replaced = confirm(&first);
    replaced["selection"]["hit"] = json!(1);
    assert!(f.transfer(replaced).is_err());
    assert!(f.transfer(confirm(&first)).is_err());

    let old = f.transfer(preview())?;
    f.db.bind_project_folder(1, path)?;
    assert!(f.transfer(confirm(&old)).is_err());
    assert_eq!(f.list()?, json!([]));

    let ok = f.transfer(preview())?;
    let item = f.transfer(confirm(&ok))?;
    assert!(f.transfer(confirm(&ok)).is_err());
    f.reopen()?;
    let entries = f.list()?;
    assert_eq!(entries.as_array().unwrap().len(), 1);
    assert_eq!(entries[0]["origin"]["kind"], "git");
    assert_eq!(entries[0]["body"], ok["text"]);
    assert_eq!(entries[0]["category"], "reference");
    assert_eq!(fs::read_to_string(&file)?, text);
    let items = json!([item]);
    let planned = f.approve(&items, "codex")?;
    let message = planned["preview"].as_str().unwrap();
    assert!(message.contains("Cedar example") && !message.contains("Cedar again"));

    let stale = f.transfer(preview())?;
    // Even a change outside the excerpt invalidates the reviewed snapshot.
    fs::write(&file, text.replace("outside", "replacement"))?;
    assert!(f.approve(&items, "codex").is_err(), "saved excerpt has drifted");
    assert!(f.transfer(confirm(&stale)).is_err());
    assert!(f.transfer(preview()).is_err());
    fs::write(&file, text)?;
    // Restoring identical bytes does not restore the old file identity stamp.
    assert!(f.transfer(preview()).is_err());
    assert_eq!(f.list()?, entries);
    f.db.bind_project_folder(1, path)?;
    assert!(f.approve(&items, "codex").is_err());
    f.close()
}

#[test]
fn read_only_or_unsettled_work_cannot_be_replaced_and_legacy_secrets_are_hidden() -> Result<()> {
    let mut f = Fixture::new()?;
    let project = f.bind()?;
    let dir = project.join(".libravion");
    fs::create_dir(&dir)?;
    let path = dir.join("CONTEXT.md");
    let text = "保留现有文件";
    fs::write(&path, text)?;
    fs::set_permissions(&path, fs::Permissions::from_mode(0o400))?;
    let items = json!([f.save("next", "仅限合成项目")?]);
    assert!(f.export(&items, true).is_err());
    fs::set_permissions(&path, fs::Permissions::from_mode(0o600))?;
    let sid = f.create(1)?;
    f.db.begin(sid, "thread", "model", None, None, "未结束")?;
    assert!(f.export(&items, true).is_err());
    assert_eq!(fs::read_to_string(&path)?, text);
    let blocked = "password=synthetic-sensitive-value";
    f.db.0.execute(
        "UPDATE project_context_revisions SET body=? WHERE project_id=1",
        [blocked],
    )?;
    assert!(!f.list()?.to_string().contains(blocked));
    assert!(!f
        .first(json!({"op":"history", "id":items[0]["id"]}))?
        .to_string()
        .contains(blocked));
    assert!(f
        .transfer(json!({"op":"previewExport","items":items}))
        .is_err());
    f.close()
}
