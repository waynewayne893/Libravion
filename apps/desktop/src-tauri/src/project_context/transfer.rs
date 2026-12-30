//! Explicit project-local interchange. Only the native picker selects a
//! file. A UI echo must match that ticket before looking up any component.
//! The UI cannot supply Git options or file bytes to write. A one-use
//! review covers both sides of a transfer. Import choices are indices
//! into a recomputed, identical plan.
use super::*;

#[cfg(target_os = "macos")]
#[path = "document.rs"]
mod document;
#[cfg(target_os = "macos")]
pub(super) use document::file_reference;
#[cfg(target_os = "macos")]
#[path = "markdown.rs"]
mod markdown;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(crate) struct Review {
    ticket: String,
    proof: String,
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(crate) enum Action {
    PreviewFile {},
    ConfirmFile {
        review: Review,
        relative: String,
        stamp: String,
        lines: Option<[usize; 2]>,
        body: String,
    },
    PreviewImport {},
    ConfirmImport {
        review: Review,
        selected: Vec<usize>,
    },
    PreviewExport {
        items: Vec<Reference>,
    },
    ConfirmExport {
        review: Review,
        items: Vec<Reference>,
        overwrite: bool,
    },
    PreviewGitExcerpt {
        selection: crate::project_git::SourceSelection,
    },
    ConfirmGitExcerpt {
        selection: crate::project_git::SourceSelection,
        review: Review,
    },
    PreviewGit {},
    ConfirmGit {
        review: Review,
    },
}

pub(super) fn label(db: &Store, project: i64) -> Result<Value> {
    // List is local SQL only. No automatic filesystem, Git or provider reads.
    if !cfg!(target_os = "macos") {
        return Ok(Value::Null);
    }
    let Some(folder) = db.project_folder(project)? else {
        return Ok(Value::Null);
    };
    if safe_text(&folder.canonical_path, 32767).is_err() {
        return Ok(Value::Null);
    }
    Ok(
        json!({"path":folder.canonical_path,"boundAtMs":folder.bound_at_ms,"current":current_project(db,project)?}),
    )
}

fn current_project(db: &Store, project: i64) -> Result<bool> {
    Ok(db.0.query_row(
        "SELECT project IS ? FROM selection WHERE id=1",
        [project],
        |row| row.get(0),
    )?)
}

#[cfg(target_os = "macos")]
const CHANGED: &str = "项目文件夹、工作树或内容已改变，请刷新后重新预览。";

#[cfg(not(target_os = "macos"))]
pub(super) fn handle(_: &mut Store, _: &Host, _: i64, _: i64, _: Action) -> Result<Value> {
    Err("此系统暂不支持项目 Markdown 和 Git 引用。".into())
}

pub(super) fn check_snapshot(db: &Store, project: i64, binding: &str, entry: &Entry) -> Result<()> {
    check_binding(db, project, binding)?;
    if matches!(entry.origin, Origin::Git { .. }) {
        let current = crate::project_git::context_reference(db, project)?;
        let stamp = current.lines().find_map(|s| s.strip_prefix("差异引用 "));
        let excerpt = entry.body.lines().nth(1).and_then(|s| s.strip_prefix("快照 "));
        if current != entry.body && !(entry.body.starts_with("工作树摘录 · ")
            && stamp.is_some_and(|s| s.len() == 64 && Some(s) == excerpt)) {
            return Err("Git 工作树与保存的快照不一致，请重新预览。".into());
        }
    }
    Ok(())
}

pub(super) fn check_binding(db: &Store, project: i64, expected: &str) -> Result<()> {
    #[cfg(target_os = "macos")]
    if document::Root::open(db, project, None)?.binding == expected {
        return Ok(());
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (db, project, expected);
    Err("这条快照来自先前的目录绑定。请重新导入，或核对后手动修订。".into())
}

#[cfg(target_os = "macos")]
fn digest(value: &impl Serialize) -> Result<String> {
    Ok(hex_digest(&serde_json::to_vec(value)?))
}

#[cfg(target_os = "macos")]
fn hex_digest(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

#[cfg(target_os = "macos")]
fn preview(db: &Store, project: i64, proof: String, mut view: Value) -> Result<Value> {
    let ticket = issue(&db.0, project, "transfer", proof.as_bytes())?;
    view["review"] = json!({"ticket":ticket,"proof":proof});
    Ok(view)
}

#[cfg(target_os = "macos")]
fn git(db: &Store, project: i64, root: &document::Root) -> Result<(String, String)> {
    let text = crate::project_git::context_reference(db, project)?;
    safe_text(&text, MAX_ENTRY)?;
    root.recheck()?;
    Ok((digest(&("git", &root.binding, &text))?, text))
}

#[cfg(target_os = "macos")]
fn git_excerpt(
    db: &Store,
    project: i64,
    root: &document::Root,
    selection: &crate::project_git::SourceSelection,
) -> Result<(String, String)> {
    let text = crate::project_git::context_excerpt(db, project, selection)?;
    safe_text(&text, MAX_ENTRY)?;
    root.recheck()?;
    let proof = digest(&("git-excerpt", &root.binding, selection, &text))?;
    Ok((proof, text))
}

#[cfg(target_os = "macos")]
fn require_current(db: &Store, project: i64) -> Result<()> {
    if !current_project(db, project)? {
        return Err("请先在侧栏打开此项目，再使用项目文件和 Git。".into());
    }
    crate::engineering::check_rebind(db, project)?;
    Ok(())
}

#[cfg(target_os = "macos")]
fn export_plan(
    db: &Store,
    host: &Host,
    project: i64,
    root: &document::Root,
    items: &[Reference],
) -> Result<(String, document::Snapshot, String)> {
    let text = markdown::render(&selected(db, host, project, items, false)?)?;
    let snapshot = root.read()?;
    let proof = digest(&("export", &root.binding, &snapshot, items, &text))?;
    Ok((text, snapshot, proof))
}

#[cfg(target_os = "macos")]
fn reviewed_export(
    db: &Store,
    host: &Host,
    project: i64,
    root: &document::Root,
    review: &Review,
    items: &[Reference],
    overwrite: bool,
) -> Result<(String, document::Snapshot)> {
    if db.unsettled_turn_count()? != 0 {
        return Err("请先核对未结束的任务，再导出项目文件。".into());
    }
    let (text, snapshot, proof) = export_plan(db, host, project, root, items)?;
    if review.proof != proof
        || overwrite != snapshot.text().is_some()
        || snapshot.text() == Some(text.as_str())
    {
        return Err(CHANGED.into());
    }
    Ok((text, snapshot))
}

// Ask the native owner before any project write. No store, registry or file
// lock is held while the dialog is open. The write path independently spends
// the ticket and recomputes the same reviewed plan after the human returns.
#[cfg(target_os = "macos")]
pub(super) fn confirm_write(
    window: &WebviewWindow,
    project: i64,
    bound: i64,
    action: &Action,
) -> Ipc<()> {
    let Action::ConfirmExport {
        review,
        items,
        overwrite,
    } = action
    else {
        return Ok(());
    };
    static PROMPT: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _prompt = PROMPT
        .try_lock()
        .map_err(|_| "请先处理已打开的文件确认窗口。")?;
    let core = window.state::<Core>();
    let details = (|| -> Result<String> {
        let db = core.db()?;
        require_current(&db, project)?;
        let valid: bool = db.0.query_row(
            "SELECT EXISTS(SELECT 1 FROM temp.project_context_approvals WHERE project_id=? AND stage='transfer'
             AND ticket=? AND digest=? AND ?-issued BETWEEN 0 AND ?)",
            params![project,review.ticket,review.proof.as_bytes(),now()?,TTL_MS], |row| row.get(0))?;
        if !valid { return Err(CHANGED.into()); }
        let root = document::Root::open(&db, project, Some(bound))?;
        let (text, _) = reviewed_export(&db, &window.state::<Host>(), project, &root, review, items, *overwrite)?;
        let path = db.project_folder(project)?.ok_or(CHANGED)?.canonical_path;
        let note = if *overwrite {
            format!("将替换整个文件，原件保留在同目录的 {}。", document::backup_name(&review.ticket)?)
        } else {
            "将创建文件，必要时创建 .libravion 目录。".to_owned()
        };
        Ok(format!("{path}/.libravion/CONTEXT.md\n\n共 {} 条，{} 字节。{note}\n仅在刚刚核对过本次导出时允许。", items.len(), text.len()))
    })().map_err(super::public_error)?;
    let (sender, receiver) = std::sync::mpsc::sync_channel(1);
    let (title, button) = if *overwrite {
        ("备份并覆盖项目上下文？", "备份并覆盖")
    } else {
        ("创建项目上下文文件？", "创建文件")
    };
    window
        .run_on_main_thread(move || {
            let _ = sender.send(crate::mac_desktop::dialog(title, &details, Some(button)));
        })
        .map_err(|_| "无法打开文件确认窗口，请重新预览。")?;
    if !receiver.recv().unwrap_or(false) {
        core.db()?.0.execute("DELETE FROM temp.project_context_approvals WHERE ticket=? AND project_id=? AND stage='transfer'",
            params![review.ticket,project]).map_err(|_| "请重新预览。")?;
        return Err("已取消导出，文件未更改。".into());
    }
    Ok(())
}

#[cfg(target_os = "macos")]
pub(super) fn handle(
    db: &mut Store,
    host: &Host,
    project: i64,
    bound: i64,
    action: Action,
) -> Result<Value> {
    use Action::*;
    // Burn the ticket even if the binding/file vanished or a recheck fails.
    if let ConfirmFile { review, .. }
    | ConfirmImport { review, .. }
    | ConfirmExport { review, .. }
    | ConfirmGitExcerpt { review, .. }
    | ConfirmGit { review } = &action
    {
        spend(
            &db.0,
            project,
            "transfer",
            Some(&review.ticket),
            review.proof.as_bytes(),
        )
        .map_err(|_| "预览已过期或已使用，请返回项目记录重新预览。")?;
    }
    require_current(db, project)?;
    let root = document::Root::open(db, project, Some(bound))?;
    match action {
        PreviewFile {} => Err("请从系统文件选择器选择项目文件。".into()),
        ConfirmFile {
            review,
            relative,
            stamp,
            lines,
            body,
        } => {
            let text = file_reference::confirm(&root, &review, &relative, &stamp, lines, &body)?;
            // A durable human note, never an access grant or current file attestation.
            append(db, host, project, None, "reference", &text, Origin::Manual)
        }
        PreviewGitExcerpt { selection } => {
            let (proof, text) = git_excerpt(db, project, &root, &selection)?;
            preview(db, project, proof, json!({"text":text}))
        }
        ConfirmGitExcerpt { selection, review } => {
            let (proof, text) = git_excerpt(db, project, &root, &selection)?;
            if proof != review.proof {
                return Err(CHANGED.into());
            }
            append(
                db,
                host,
                project,
                None,
                "reference",
                &text,
                Origin::Git {
                    binding: root.binding,
                },
            )
        }
        PreviewGit {} => {
            let (proof, text) = git(db, project, &root)?;
            preview(db, project, proof, json!({"text":text}))
        }
        ConfirmGit { review } => {
            let (proof, text) = git(db, project, &root)?;
            if proof != review.proof {
                return Err(CHANGED.into());
            }
            append(
                db,
                host,
                project,
                None,
                "reference",
                &text,
                Origin::Git {
                    binding: root.binding,
                },
            )
        }
        PreviewImport {} => {
            let snapshot = root.read()?;
            let changes = markdown::plan(&db.0, project, &root.binding, snapshot.required()?)?;
            let proof = digest(&("import", &root.binding, &snapshot, &changes))?;
            preview(
                db,
                project,
                proof,
                json!({
                    "text":snapshot.required()?, "changes":changes, "digest":snapshot.digest()?
                }),
            )
        }
        ConfirmImport { review, selected } => {
            let snapshot = root.read()?;
            let tx =
                db.0.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            let changes = markdown::plan(&tx, project, &root.binding, snapshot.required()?)?;
            if review.proof != digest(&("import", &root.binding, &snapshot, &changes))? {
                return Err(CHANGED.into());
            }
            if selected.is_empty() || selected.len() > MAX_SELECTED {
                return Err("请勾选要导入的记录。".into());
            }
            let mut unique = HashSet::new();
            let mut saved = Vec::new();
            for index in selected {
                let change = changes
                    .get(index)
                    .filter(|c| c.importable() && unique.insert(index))
                    .ok_or(CHANGED)?;
                saved.push(append_revision(
                    &tx,
                    project,
                    change.previous(),
                    &change.category,
                    &change.body,
                    Origin::Markdown {
                        binding: root.binding.clone(),
                        digest: snapshot.digest()?.to_owned(),
                    },
                )?);
            }
            if root.read()? != snapshot {
                return Err(CHANGED.into());
            }
            revoke(&tx, host, project)?;
            tx.commit()?;
            Ok(json!({"saved":saved}))
        }
        PreviewExport { items } => {
            let (text, snapshot, proof) = export_plan(db, host, project, &root, &items)?;
            let mut view = preview(
                db,
                project,
                proof,
                json!({
                    "text":text, "existing":snapshot.text()
                }),
            )?;
            if snapshot.text().is_some() {
                view["backup"] = json!(document::backup_name(
                    view["review"]["ticket"].as_str().ok_or(CHANGED)?
                )?);
            }
            Ok(view)
        }
        ConfirmExport {
            review,
            items,
            overwrite,
        } => {
            let (text, snapshot) =
                reviewed_export(db, host, project, &root, &review, &items, overwrite)?;
            let backup = document::backup_name(&review.ticket)?;
            root.write(&snapshot, &text, &backup)?;
            Ok(json!({"backup":overwrite.then_some(backup)}))
        }
    }
}
