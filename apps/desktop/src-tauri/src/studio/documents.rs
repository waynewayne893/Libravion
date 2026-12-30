use super::*;
use sha2::{Digest, Sha256};
use std::{
    fs::{File, OpenOptions},
    os::unix::fs::{MetadataExt, OpenOptionsExt},
    path::Component,
};
fn resolve(root: &Path, relative: &str) -> Ipc<PathBuf> {
    if relative.len() > 2048
        || relative.chars().any(char::is_control)
        || relative.split('/').any(|n| {
            n.starts_with('.') || n == "node_modules" || n.ends_with(".pem") || n.ends_with(".key")
        })
        || Path::new(relative)
            .components()
            .any(|p| !matches!(p, Component::Normal(_)))
    {
        return Err("不支持此路径".into());
    }
    let p = root.join(relative);
    if p.canonicalize().ok().as_deref() != Some(p.as_path()) {
        return Err("文件已移动或路径含链接".into());
    }
    Ok(p)
}
// A file that no longer carries the digest the editor read is reported
// instead of being overwritten.
fn conflict(expected: Option<&str>, current: &str) -> bool {
    expected != Some(current)
}
fn open_file(p: &Path, write: bool) -> Ipc<(File, String, String)> {
    let mut f = OpenOptions::new()
        .read(true)
        .write(write)
        .custom_flags(libc::O_NOFOLLOW_ANY | libc::O_NONBLOCK)
        .open(p)
        .map_err(|_| "无法打开此文件")?;
    let m = f.metadata().map_err(|_| "无法读取属性")?;
    if !m.is_file()
        || m.nlink() != 1
        || m.len() > 1_048_576
        || !crate::project_folder::pinned_path_is(&f, p)
        || (write
            && (m.uid() != unsafe { libc::geteuid() }
                || m.mode() & 0o6022 != 0
                || f.try_lock().is_err()))
    {
        return Err("只支持未锁定、1 MiB 以内的普通文本文件".into());
    }
    let mut text = String::new();
    (&mut f)
        .take(1_048_577)
        .read_to_string(&mut text)
        .map_err(|_| "请打开 UTF-8 文本文件")?;
    if text.len() > 1_048_576 || text.contains('\0') {
        return Err("文件过大或含二进制内容".into());
    }
    let digest = Sha256::digest(text.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<String>();
    Ok((f, text, digest))
}
#[tauri::command]
pub(crate) async fn document_request(
    window: WebviewWindow,
    project: i64,
    path: String,
    bound: Option<i64>,
    original: Option<String>,
    content: Option<String>,
) -> Ipc<Value> {
    crate::only_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        document(window, project, path, bound, original, content)
    })
    .await
    .map_err(|_| "文件操作结果未知")?
}
fn document(
    window: WebviewWindow,
    project: i64,
    path: String,
    bound: Option<i64>,
    original: Option<String>,
    content: Option<String>,
) -> Ipc<Value> {
    let core = window.state::<Core>();
    available(&core)?;
    let _hold = core.updates.begin_agent_operation()?;
    let root = directory(&core, project, bound)?;
    let p = resolve(&root.path, &path)?;
    if p.is_dir() && content.is_none() {
        let mut entries = vec![];
        let f = OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW_ANY)
            .open(&p)
            .map_err(|_| "无法打开目录")?;
        if !crate::project_folder::pinned_path_is(&f, &p) {
            return Err("目录已更改".into());
        }
        let full = crate::mac_directory::scan(f, 4000, |n, t| {
            if let Ok(name) = n.to_str() {
                if !name.starts_with('.')
                    && name != "node_modules"
                    && !name.chars().any(char::is_control)
                    && (t == libc::DT_DIR || t == libc::DT_REG)
                {
                    entries.push(json!({"name":name,"folder":t==libc::DT_DIR}));
                }
            }
            entries.len() < 500
        })
        .map_err(|_| "无法读取目录")?;
        return Ok(json!({"entries":entries,"full":full,"bound":root.bound}));
    }
    if let Some(text) = content {
        if bound.is_none() || text.len() > 1_048_576 || text.contains('\0') {
            return Err("请检查文件与大小".into());
        }
        // The digest is compared before the confirmation, so the user is
        // never asked to approve an overwrite that cannot happen.
        let (_, _, seen) = open_file(&p, false)?;
        if conflict(original.as_deref(), &seen) {
            return Ok(json!({"conflict":true,"digest":seen,"bound":root.bound}));
        }
        confirm(
            &window,
            "保存项目文件？",
            format!("{}\n将保留一份原文备份。", p.display()),
            "保存",
        )?;
        let bench = window.state::<crate::engineering::Workbench>();
        let _pin = bench.binding_guard(project)?;
        {
            let db = core.db()?;
            root.recheck(&db, &core.data_root)
                .map_err(|_| "目录已变更")?;
        }
        let (file, before, hash) = open_file(&p, true)?;
        if hash != seen {
            return Ok(json!({"conflict":true,"digest":hash,"bound":root.bound}));
        }
        let mut backup = tempfile::Builder::new()
            .prefix("editor-backup-")
            .tempfile_in(&core.data_root)
            .map_err(|_| "无法建立备份")?;
        backup
            .write_all(before.as_bytes())
            .and_then(|_| backup.as_file().sync_all())
            .map_err(|_| "备份未完成")?;
        let (_, saved) = backup.keep().map_err(|_| "备份未完成")?;
        let mut tmp = tempfile::NamedTempFile::new_in(p.parent().ok_or("目录无效")?)
            .map_err(|_| "无法创建暂存文件")?;
        tmp.write_all(text.as_bytes())
            .and_then(|_| {
                tmp.as_file()
                    .set_permissions(file.metadata()?.permissions())
            })
            .and_then(|_| tmp.as_file().sync_all())
            .map_err(|_| "暂存失败")?;
        let (current, _, latest) = open_file(&p, false)?;
        if latest != hash
            || current.metadata().ok().map(|m| m.ino()) != file.metadata().ok().map(|m| m.ino())
            || !root.valid()
        {
            return Err("磁盘文件已变更，未覆盖".into());
        }
        tmp.persist(&p).map_err(|_| "保存失败")?;
        return Ok(
            json!({"digest":Sha256::digest(text.as_bytes()).iter().map(|b|format!("{b:02x}")).collect::<String>(),"backup":saved,"bound":root.bound}),
        );
    }
    let (file, text, hash) = open_file(&p, false)?;
    let meta = file.metadata().ok();
    Ok(json!({
        "text": text,
        "digest": hash,
        "bound": root.bound,
        "size": meta.as_ref().map(|m| m.len()).unwrap_or(0),
        "modified": meta.as_ref().map(|m| m.mtime()).unwrap_or(0),
    }))
}
#[test]
fn a_changed_file_is_reported_instead_of_overwritten() {
    assert!(conflict(None, "abc"));
    assert!(conflict(Some("abc"), "def"));
    assert!(!conflict(Some("abc"), "abc"));
}
#[test]
fn documents_stay_in_selected_directory() {
    let d = tempfile::tempdir_in("/private/tmp").unwrap();
    let path = d.path().join("a.txt");
    std::fs::write(&path, "测试").unwrap();
    std::os::unix::fs::symlink(&path, d.path().join("b")).unwrap();
    for bad in ["../a", ".git/config", "/tmp", "b", ".env", "a.key"] {
        assert!(resolve(d.path(), bad).is_err())
    }
    assert_eq!(
        open_file(&resolve(d.path(), "a.txt").unwrap(), false)
            .unwrap()
            .1,
        "测试"
    )
}
