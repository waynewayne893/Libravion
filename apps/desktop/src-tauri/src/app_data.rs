//! Stable per-user application data.
//!
//! An installed application is replaced in place by the updater, so durable
//! state must not live next to the executable. The first post-installer start
//! imports a legacy portable `workspace-v1/` directory by copy only: the old
//! files are never modified or deleted. WebView2's profile (including local UI
//! preferences) moves the same way.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub const DATA_DIR_NAME: &str = "com.libravion.desktop";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AppData {
    pub data_root: PathBuf,
    pub workspace_dir: PathBuf,
    pub webview_data_dir: PathBuf,
    pub legacy_imported: bool,
}

fn now_millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}

/// Resolve the durable root from the real environment.
pub fn resolve_from_env(exe_dir: &Path) -> Result<AppData, String> {
    if let Some(root) = std::env::var_os("LIBRAVION_DATA_ROOT").filter(|v| !v.is_empty()) {
        return prepare(PathBuf::from(root), None).map_err(|e| format!("无法准备应用数据目录：{e}"));
    }
    #[cfg(target_os = "macos")]
    {
        if let Some(root) = crate::mac_desktop::root() {
            return prepare(root.to_path_buf(), None).map_err(|e| format!("无法准备独立工作台：{e}"));
        }
        if let Some(home) = std::env::var_os("HOME").filter(|v| !v.is_empty()) {
            let root = PathBuf::from(home)
                .join("Library")
                .join("Application Support")
                .join(DATA_DIR_NAME);
            return prepare(root, None).map_err(|e| format!("无法准备应用数据目录：{e}"));
        }
    }
    let local = std::env::var_os("LOCALAPPDATA")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .ok_or_else(|| "无法确定本机应用数据目录（LOCALAPPDATA 未设置）".to_owned())?;
    prepare(local.join(DATA_DIR_NAME), Some(exe_dir)).map_err(|e| format!("无法准备应用数据目录：{e}"))
}

/// Pure, testable resolver. `legacy_exe_dir` is `None` when an explicit
/// `LIBRAVION_DATA_ROOT` override was chosen.
#[cfg(test)]
pub fn resolve(
    exe_dir: &Path,
    local_app_data: Option<&Path>,
    override_root: Option<&Path>,
) -> Result<AppData, String> {
    let (root, legacy) = if let Some(root) = override_root {
        (root.to_path_buf(), None)
    } else if let Some(local) = local_app_data {
        (local.join(DATA_DIR_NAME), Some(exe_dir))
    } else {
        return Err("无法确定本机应用数据目录".into());
    };
    prepare(root, legacy)
}

fn prepare(root: PathBuf, legacy_exe_dir: Option<&Path>) -> Result<AppData, String> {
    #[cfg(not(windows))]
    crate::dsh_live::check_workspace(&root.join("workspace-v1"))?;
    fs::create_dir_all(&root).map_err(|e| format!("创建 {} 失败：{e}", root.display()))?;
    let workspace_dir = root.join("workspace-v1");
    let webview_data_dir = root.join("webview2-data");
    let mut legacy_imported = false;

    if let Some(exe_dir) = legacy_exe_dir {
        let legacy_workspace = exe_dir.join("workspace-v1");
        #[cfg(not(windows))]
        crate::dsh_live::check_workspace(&legacy_workspace)?;
        let legacy_db = legacy_workspace.join("workspace.sqlite3");
        let target_db = workspace_dir.join("workspace.sqlite3");
        if !target_db.exists() && legacy_db.is_file() {
            if workspace_dir.exists() {
                return Err(format!(
                    "检测到旧版数据 {}，但新数据目录 {} 已存在且没有数据库；为避免覆盖或漏读，已停止启动。请人工备份并核对这两个目录。",
                    legacy_workspace.display(),
                    workspace_dir.display()
                ));
            }
            import_legacy(&root, exe_dir, &workspace_dir, &webview_data_dir)?;
            legacy_imported = true;
        }
    }

    Ok(AppData {
        data_root: root,
        workspace_dir,
        webview_data_dir,
        legacy_imported,
    })
}

fn import_legacy(
    root: &Path,
    exe_dir: &Path,
    workspace_dir: &Path,
    webview_data_dir: &Path,
) -> Result<(), String> {
    let legacy_workspace = exe_dir.join("workspace-v1");
    let legacy_webview = exe_dir.join("webview2-data");
    let staging = root.join(format!(
        ".legacy-migration-{}-{}",
        now_millis(),
        std::process::id()
    ));
    fs::create_dir_all(&staging)
        .map_err(|e| format!("创建旧数据迁移暂存目录失败：{e}"))?;

    let staged_workspace = staging.join("workspace-v1");
    let staged_webview = staging.join("webview2-data");
    let result = (|| -> Result<bool, String> {
        // `runtime/` is an empty, disposable runtime cwd. All durable files
        // (SQLite, DSH/Preview ledgers, settings and caches) are copied.
        copy_tree(&legacy_workspace, &staged_workspace, Some("runtime"))
            .map_err(|e| format!("复制旧版工作区失败（原数据未改动）：{e}"))?;
        #[cfg(not(windows))]
        {
            crate::dsh_live::check_workspace(&legacy_workspace)?;
            crate::dsh_live::check_workspace(&staged_workspace)?;
            crate::dsh_live::check_workspace(workspace_dir)?;
        }
        let mut copied_webview = false;
        if legacy_webview.is_dir() && !webview_data_dir.exists() {
            copy_tree(&legacy_webview, &staged_webview, None)
                .map_err(|e| format!("复制旧版 WebView 配置失败（原数据未改动）：{e}"))?;
            copied_webview = true;
        }

        if copied_webview {
            fs::rename(&staged_webview, webview_data_dir)
                .map_err(|e| format!("提交旧版 WebView 配置副本失败：{e}"))?;
        }
        // The database directory is committed last, so its presence is the
        // single idempotency marker for a completed legacy import.
        fs::rename(&staged_workspace, workspace_dir)
            .map_err(|e| format!("提交旧版工作区副本失败：{e}"))?;
        Ok(copied_webview)
    })();

    let copied_webview = match result {
        Ok(value) => value,
        Err(error) => {
            // Only the staging copy is removed. The legacy source is untouched.
            let _ = fs::remove_dir_all(&staging);
            return Err(error);
        }
    };
    let _ = fs::remove_dir_all(&staging);

    let receipt = serde_json::json!({
        "schema": 1,
        "kind": "legacy-portable-copy-import",
        "source": exe_dir.to_string_lossy(),
        "importedAtMs": now_millis(),
        "workspaceImported": true,
        "webviewProfileImported": copied_webview,
        "sourceRetained": true,
        "runtimeSkipped": true
    });
    let _ = fs::write(
        root.join("legacy-import-receipt.json"),
        serde_json::to_vec_pretty(&receipt).unwrap_or_default(),
    );
    Ok(())
}

fn copy_tree(src: &Path, dst: &Path, skip_top_level: Option<&str>) -> Result<(), String> {
    fs::create_dir_all(dst).map_err(|e| format!("创建 {} 失败：{e}", dst.display()))?;
    let entries = fs::read_dir(src).map_err(|e| format!("读取 {} 失败：{e}", src.display()))?;
    for entry in entries {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry.file_name();
        if skip_top_level.is_some_and(|skip| name.to_string_lossy() == skip) {
            continue;
        }
        let from = entry.path();
        let to = dst.join(&name);
        let kind = entry.file_type().map_err(|e| e.to_string())?;
        if kind.is_dir() {
            copy_tree(&from, &to, None)?;
        } else if kind.is_file() {
            let copied = fs::copy(&from, &to).map_err(|e| format!("复制 {} 失败：{e}", from.display()))?;
            let expected = entry.metadata().map_err(|e| e.to_string())?.len();
            if copied != expected {
                return Err(format!("{} 的复制字节数不完整", from.display()));
            }
        }
        // Reparse points / symlinks are intentionally not followed: copied
        // application data must not traverse outside the two source trees.
    }
    Ok(())
}

/// Allocate a new private directory. macOS /var and /tmp are symlinks.
/// Never resolve a supplied workspace, database or descendant for NOFOLLOW.
#[cfg(test)]
pub(crate) fn fixture_dir(label: &str) -> PathBuf {
    #[cfg(target_os = "macos")]
    let base = PathBuf::from("/private/tmp");
    #[cfg(not(target_os = "macos"))]
    let base = std::env::temp_dir();
    let path = base.join(format!("libravion-{label}-{:032x}", rand::random::<u128>()));
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(&path).unwrap();
    path
}

#[cfg(test)]
mod tests {
    use super::*;
    use super::fixture_dir as temp_dir;

    // Exercise byte-preserving copy with inert archives where a live ledger
    // must veto migration. Windows retains its original live paths.
    fn ledger_path(file: &str) -> PathBuf {
        let directory = if cfg!(windows) { "dsh-live" } else { "archive/dsh-live" };
        Path::new(directory).join(file)
    }

    #[cfg(not(windows))]
    #[test]
    fn disabled_live_blocks_legacy_and_target_before_copy() {
        let base = temp_dir("migration-gate");
        let exe = base.join("legacy");
        let local = base.join("local");
        let target = local.join(DATA_DIR_NAME);
        let file = exe.join("workspace-v1/dsh-live/chat.sqlite3");
        write(&exe.join("workspace-v1/workspace.sqlite3"), "synthetic");
        write(&file, "unverifiable");
        assert!(resolve(&exe, Some(&local), None).unwrap_err().contains("UNKNOWN"));
        assert!(!target.join("workspace-v1").exists());
        assert!(!target.join("legacy-import-receipt.json").exists());
        assert_eq!(fs::read_to_string(file).unwrap(), "unverifiable");
        write(&target.join("workspace-v1/dsh-live/owner.lock"), "owner");
        assert!(resolve(&exe, None, Some(&target)).unwrap_err().contains("UNKNOWN"));
    }

    fn write(path: &Path, body: &str) {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(path, body).unwrap();
    }

    #[test]
    fn fresh_install_uses_stable_local_app_data_path() {
        let base = temp_dir("fresh");
        let exe = base.join("portable");
        fs::create_dir_all(&exe).unwrap();
        let local = base.join("local");
        let data = resolve(&exe, Some(&local), None).unwrap();
        assert_eq!(data.data_root, local.join(DATA_DIR_NAME));
        assert_eq!(data.workspace_dir, local.join(DATA_DIR_NAME).join("workspace-v1"));
        assert_eq!(data.webview_data_dir, local.join(DATA_DIR_NAME).join("webview2-data"));
        assert!(!data.legacy_imported);
        assert!(data.data_root.is_dir());
    }

    #[test]
    fn legacy_portable_data_and_webview_profile_are_copied_not_moved() {
        let base = temp_dir("legacy");
        let exe = base.join("old-portable");
        write(&exe.join("workspace-v1/workspace.sqlite3"), "synthetic-db");
        write(&exe.join("workspace-v1").join(ledger_path("book.json")), "{\"session\":\"kept\"}");
        write(&exe.join("workspace-v1/runtime/transient.txt"), "do-not-copy");
        write(&exe.join("webview2-data/Local Storage/leveldb/theme"), "dark");
        let local = base.join("local");

        let data = resolve(&exe, Some(&local), None).unwrap();
        assert!(data.legacy_imported);
        assert_eq!(fs::read_to_string(data.workspace_dir.join("workspace.sqlite3")).unwrap(), "synthetic-db");
        assert_eq!(
            fs::read_to_string(data.workspace_dir.join(ledger_path("book.json"))).unwrap(),
            "{\"session\":\"kept\"}"
        );
        assert!(!data.workspace_dir.join("runtime/transient.txt").exists());
        assert_eq!(
            fs::read_to_string(data.webview_data_dir.join("Local Storage/leveldb/theme")).unwrap(),
            "dark"
        );
        // The legacy source is intact byte for byte.
        assert_eq!(fs::read_to_string(exe.join("workspace-v1/workspace.sqlite3")).unwrap(), "synthetic-db");
        assert!(exe.join("workspace-v1/runtime/transient.txt").is_file());
        assert!(data.data_root.join("legacy-import-receipt.json").is_file());

        // A later boot uses the managed copy and never overwrites it from the
        // legacy tree, even if legacy changes afterwards.
        write(&exe.join("workspace-v1/workspace.sqlite3"), "newer-legacy");
        let again = resolve(&exe, Some(&local), None).unwrap();
        assert!(!again.legacy_imported);
        assert_eq!(fs::read_to_string(again.workspace_dir.join("workspace.sqlite3")).unwrap(), "synthetic-db");
    }

    #[test]
    fn explicit_data_root_is_used_without_touching_legacy_data() {
        let base = temp_dir("override");
        let exe = base.join("old");
        write(&exe.join("workspace-v1/workspace.sqlite3"), "legacy");
        let root = base.join("isolated");
        let data = resolve(&exe, None, Some(&root)).unwrap();
        assert_eq!(data.data_root, root);
        assert!(!data.legacy_imported);
        assert!(!data.workspace_dir.exists());
    }

    #[test]
    fn existing_target_without_database_refuses_to_hide_legacy_data() {
        let base = temp_dir("conflict");
        let exe = base.join("old");
        write(&exe.join("workspace-v1/workspace.sqlite3"), "legacy");
        let local = base.join("local");
        let target = local.join(DATA_DIR_NAME).join("workspace-v1");
        write(&target.join("some-unrelated-file"), "occupied");
        let error = resolve(&exe, Some(&local), None).unwrap_err();
        assert!(error.contains("已停止启动"));
        assert_eq!(fs::read_to_string(exe.join("workspace-v1/workspace.sqlite3")).unwrap(), "legacy");
        assert_eq!(fs::read_to_string(target.join("some-unrelated-file")).unwrap(), "occupied");
    }

    #[test]
    fn legacy_migration_preserves_sqlite_and_other_persistent_formats() {
        use crate::store::{Edit, Store};

        let base = temp_dir("legacy-formats");
        let exe = base.join("old-portable");
        let legacy_workspace = exe.join("workspace-v1");
        fs::create_dir_all(&legacy_workspace).unwrap();
        {
            let mut store = Store::open(&legacy_workspace.join("workspace.sqlite3")).unwrap();
            store.edit(Edit::Project { name: "迁移项目".into() }).unwrap();
            store
                .edit(Edit::Session { project: Some(1), name: "迁移会话 A".into() })
                .unwrap();
            store
                .edit(Edit::Session { project: Some(1), name: "迁移会话 B".into() })
                .unwrap();
        }
        let preview = br#"{"schema":1,"sessions":[{"id":"preview-1","agent":"dsh","title":"kept","cwd":"C:/synthetic","createdAt":1,"turns":[]}]}"#;
        let dsh_chat = br#"{"schema":1,"nextRequest":1,"sessions":[]}"#;
        let ledger = b"synthetic-dsh-live-ledger-bytes";
        write(&legacy_workspace.join("native-preview/preview.json"), std::str::from_utf8(preview).unwrap());
        write(&legacy_workspace.join("dsh-native-chat.json"), std::str::from_utf8(dsh_chat).unwrap());
        write(&legacy_workspace.join(ledger_path("chat.sqlite3")), std::str::from_utf8(ledger).unwrap());
        write(&legacy_workspace.join("runtime/transient.txt"), "not copied");

        let local = base.join("local");
        let data = resolve(&exe, Some(&local), None).unwrap();
        assert!(data.legacy_imported);
        let store = Store::open(&data.workspace_dir.join("workspace.sqlite3")).unwrap();
        let snap = store.snapshot().unwrap();
        let names = |key: &str| {
            snap[key]
                .as_array()
                .unwrap()
                .iter()
                .filter_map(|row| row.get("name").and_then(serde_json::Value::as_str).map(str::to_owned))
                .collect::<Vec<_>>()
        };
        assert_eq!(names("projects"), vec!["迁移项目"]);
        assert_eq!(names("sessions"), vec!["迁移会话 B", "迁移会话 A"]);
        assert_eq!(fs::read(data.workspace_dir.join("native-preview/preview.json")).unwrap(), preview);
        assert_eq!(fs::read(data.workspace_dir.join("dsh-native-chat.json")).unwrap(), dsh_chat);
        assert_eq!(fs::read(data.workspace_dir.join(ledger_path("chat.sqlite3"))).unwrap(), ledger);
        assert!(!data.workspace_dir.join("runtime/transient.txt").exists());
        // Legacy sources stay byte-identical and the managed DB remains readable.
        assert_eq!(fs::read(legacy_workspace.join("native-preview/preview.json")).unwrap(), preview);
        assert_eq!(fs::read(legacy_workspace.join(ledger_path("chat.sqlite3"))).unwrap(), ledger);
        assert!(legacy_workspace.join("workspace.sqlite3").is_file());
    }
}
