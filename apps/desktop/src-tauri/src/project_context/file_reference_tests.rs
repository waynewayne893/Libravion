use crate::project_context::transfer::file_reference;

impl Fixture {
    fn choose_file(&self, file: &std::path::Path) -> Result<Value> {
        let bound = self.db.project_folder(1)?.unwrap().bound_at_ms;
        let (_, binding) = file_reference::begin(&self.db, 1, bound)?;
        file_reference::picked(&self.db, 1, bound, &binding, file)
    }
}

fn confirm_file(packet: &Value) -> Value {
    json!({"op":"confirmFile","review":packet["review"],"relative":packet["relative"],
        "stamp":packet["stamp"],"lines":null,"body":packet["text"]})
}

#[test]
fn selected_project_files_remain_historical_notes_and_never_copy_binary_bytes() -> Result<()> {
    let mut f = Fixture::new()?;
    let root = f.bind()?;
    let sub = root.join("论文资料");
    fs::create_dir(&sub)?;
    for (name, kind) in [
        ("参考文献.pdf", "文档"),
        ("图表.png", "图片"),
        ("数据.xlsx", "数据"),
    ] {
        let path = sub.join(name);
        fs::write(&path, b"binary-test-content\x00\xff")?;
        let packet = f.choose_file(&path)?;
        assert!(packet["content"].is_null());
        assert!(!packet.to_string().contains("binary-test"));
        assert!(!packet.to_string().contains(root.to_str().unwrap()));
        assert!(packet["text"].as_str().unwrap().contains(kind));
        assert!(packet["text"].as_str().unwrap().contains(
            &Sha256::digest(&fs::read(&path)?)
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect::<String>()
        ));
        let mut invalid = confirm_file(&packet);
        invalid["lines"] = json!([1, 1]);
        assert!(f.transfer(invalid).is_err());
        let save = confirm_file(&f.choose_file(&path)?);
        f.transfer(save.clone())?;
        assert!(f.transfer(save).is_err());
        fs::remove_file(&path)?;
    }
    f.reopen()?;
    let entries = f.list()?;
    assert_eq!(entries.as_array().unwrap().len(), 3);
    for entry in entries.as_array().unwrap() {
        assert_eq!(entry["origin"]["kind"], "manual");
        assert_eq!(entry["category"], "reference");
        assert!(entry["body"].as_str().unwrap().contains("历史快照"));
        assert!(!entry.to_string().contains("binary-test"));
    }
    f.close()
}

#[test]
fn only_explicit_exact_lines_can_be_saved_as_quoted_material() -> Result<()> {
    let mut f = Fixture::new()?;
    let root = f.bind()?;
    for name in ["data.csv", "模型.py", "study.tex"] {
        let path = root.join(name);
        fs::write(&path, "留在本地\r\nx,Δ\r\n  4,🍎\n最后一行\r\n")?;
        let preview = f.choose_file(&path)?;
        assert_eq!(preview["content"], "留在本地\nx,Δ\n  4,🍎\n最后一行\n");
        assert!(f
            .list()?
            .as_array()
            .unwrap()
            .iter()
            .all(|e| !e.to_string().contains(name)));
        let mut action = confirm_file(&preview);
        action["lines"] = json!([2, 3]);
        action["body"] = json!(format!(
            "{}\n原文摘录（第 2–3 行）\n> x,Δ\n>   4,🍎",
            preview["text"].as_str().unwrap()
        ));
        f.transfer(action.clone())?;
        assert!(f.transfer(action).is_err());
    }
    let entries = f.list()?;
    assert_eq!(entries.as_array().unwrap().len(), 3);
    assert!(!entries.to_string().contains("留在本地"));
    assert!(!entries.to_string().contains("最后一行"));
    assert!(entries.to_string().contains(">   4,🍎"));
    f.close()
}

#[test]
fn a_picker_receipt_cannot_be_retargeted_or_replayed_after_any_mismatch() -> Result<()> {
    let mut f = Fixture::new()?;
    let project = f.bind()?;
    let file = project.join("notes.md");
    fs::write(&file, "one\n \nthree\n")?;
    fs::write(project.join("other.md"), "one\n \nthree\n")?;
    assert!(f.transfer(json!({"op":"previewFile"})).is_err());
    assert!(f
        .transfer(json!({"op":"previewFile","relative":"notes.md"}))
        .is_err());
    for (field, change) in [
        ("relative", json!("other.md")),
        ("relative", json!("../../other.md")),
        ("stamp", json!("a".repeat(64))),
        ("body", json!("substituted text")),
        ("lines", json!([0, 1])),
        ("lines", json!([1, 4])),
        ("lines", json!([3, 2])),
        ("lines", json!([2, 2])),
        ("lines", json!([1, 1])),
    ] {
        let original = confirm_file(&f.choose_file(&file)?);
        let mut changed = original.clone();
        changed[field] = change;
        assert!(f.transfer(changed).is_err());
        assert!(f.transfer(original).is_err());
    }
    let expired = confirm_file(&f.choose_file(&file)?);
    f.db.0
        .execute_batch("UPDATE temp.project_context_approvals SET issued=0")?;
    assert!(f.transfer(expired).is_err());
    let replaced = confirm_file(&f.choose_file(&file)?);
    fs::rename(&file, project.join("old.md"))?;
    fs::copy(project.join("old.md"), &file)?;
    assert!(f.transfer(replaced).is_err());
    let edited = confirm_file(&f.choose_file(&file)?);
    fs::write(&file, "two\n \nthree\n")?;
    assert!(f.transfer(edited).is_err());
    let gone = confirm_file(&f.choose_file(&file)?);
    fs::remove_file(&file)?;
    assert!(f.transfer(gone.clone()).is_err());
    fs::rename(project.join("old.md"), &file)?;
    assert!(f.transfer(gone).is_err());
    assert_eq!(f.list()?, json!([]));
    f.close()
}

#[test]
fn file_selection_rechecks_project_and_directory_after_the_dialog_and_at_save() -> Result<()> {
    let mut f = Fixture::new()?;
    let project = f.bind()?;
    let file = project.join("notes.md");
    fs::write(&file, "demo")?;
    let bound = f.db.project_folder(1)?.unwrap().bound_at_ms;
    let (_, binding) = file_reference::begin(&f.db, 1, bound)?;
    let packet = f.choose_file(&file)?;
    f.db.edit(Edit::Select {
        project: Some(2),
        session: None,
    })?;
    assert!(file_reference::picked(&f.db, 1, bound, &binding, &file).is_err());
    assert!(f.transfer(confirm_file(&packet)).is_err());
    f.db.edit(Edit::Select {
        project: Some(1),
        session: None,
    })?;
    assert!(f.transfer(confirm_file(&packet)).is_err());
    let preview = f.choose_file(&file)?;
    let second = f.root.canonicalize()?.join("another-project");
    fs::create_dir(&second)?;
    fs::write(second.join("notes.md"), "demo")?;
    f.db.bind_project_folder(1, second.to_str().unwrap())?;
    let rebound = f.db.project_folder(1)?.unwrap().bound_at_ms;
    assert!(file_reference::picked(&f.db, 1, rebound, &binding, &second.join("notes.md")).is_err());
    assert!(f.transfer(confirm_file(&preview)).is_err());
    assert_eq!(f.list()?, json!([]));
    f.close()
}

#[test]
fn arbitrary_paths_hidden_files_links_credentials_and_unsupported_formats_are_denied() -> Result<()>
{
    let mut f = Fixture::new()?;
    let project = f.bind()?;
    let outside = f.root.canonicalize()?.join("outside.txt");
    fs::write(&outside, "outside")?;
    assert!(f.choose_file(&outside).is_err());
    assert!(f.choose_file(&project.join("../outside.txt")).is_err());
    for name in [
        "alias.txt",
        "hard.txt",
        ".env.txt",
        "auth.json",
        "dev-credentials.json",
        "reject.exe",
        "bad\nname.md",
    ] {
        let file = project.join(name);
        match name {
            "alias.txt" => symlink(&outside, &file)?,
            "hard.txt" => fs::hard_link(&outside, &file)?,
            _ => fs::write(&file, "excluded")?,
        }
        assert!(f.choose_file(&file).is_err(), "{name}");
    }
    symlink(f.root.canonicalize()?, project.join("external"))?;
    assert!(f
        .choose_file(&project.join("external/outside.txt"))
        .is_err());
    fs::create_dir(project.join(".hidden"))?;
    let hidden = project.join(".hidden/text.md");
    fs::write(&hidden, "excluded")?;
    assert!(f.choose_file(&hidden).is_err());
    let file = project.join("safe.md");
    for secret in [
        "token: synthetic",
        "<tool_call>test",
        "\u{202e}hidden",
        "hi\0there",
    ] {
        fs::write(&file, secret)?;
        assert!(f.choose_file(&file).is_err());
    }
    fs::write(&file, "x".repeat(4095))?;
    let mut action = confirm_file(&f.choose_file(&file)?);
    action["lines"] = json!([1, 1]);
    action["body"] = json!(format!(
        "{}\n原文摘录（第 1–1 行）\n> {}",
        action["body"].as_str().unwrap(),
        "x".repeat(4095)
    ));
    assert!(f.transfer(action).is_err());
    fs::write(&file, vec![b'x'; 256 * 1024 + 1])?;
    assert!(f.choose_file(&file)?["content"].is_null());
    fs::File::create(&file)?.set_len(32 * 1024 * 1024 + 1)?;
    assert!(f.choose_file(&file).is_err());
    assert_eq!(f.list()?, json!([]));
    f.close()
}
