//! Scans are metadata-only. A separate, explicit request may project public
//! fields from one revision of a fixed file. Project choices are bookmarks,
//! never permission for a provider to execute or transmit anything.
pub(crate) mod handoff;
#[cfg(target_os = "macos")]
pub(crate) mod mcp_inspect;
mod preview;
mod projects;

use preview::Preview;
use projects::{Binding, Change};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    ffi::CStr,
    fs::{File, OpenOptions},
    io::{self, ErrorKind},
    os::{
        fd::AsRawFd,
        unix::fs::{MetadataExt, OpenOptionsExt},
    },
    path::Path,
};
use tauri::Manager;

const SKILL_DIRS: [(&str, &str); 6] = [
    ("shared", ".agents/skills"),
    ("codex", ".codex/skills"),
    ("deepseek", ".dsh/skills"),
    ("cursor", ".cursor/skills"),
    ("antigravity", ".gemini/antigravity/skills"),
    ("claude", ".claude/skills"),
];
// A general settings file is a candidate only. Project just mcp_servers
// on explicit preview. Never infer an active server from file presence.
const MCP_CONFIGS: [(&str, &str, &CStr); 4] = [
    ("codex", ".codex", c"config.toml"),
    ("cursor", ".cursor", c"mcp.json"),
    ("claude", ".config/claude", c"mcp.json"),
    ("antigravity", ".gemini/antigravity", c"mcp_config.json"),
];
const MAX_ROWS: usize = 512;
const MAX_ENTRIES: usize = 1024;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LocalResource {
    id: String,
    revision: String,
    kind: &'static str,
    source: &'static str,
    name: String,
    bytes: i64,
    modified_at: Option<i64>,
}

#[derive(Debug, Default, Serialize)]
pub(crate) struct Inventory {
    items: Vec<LocalResource>,
    partial: bool,
}

fn directory(path: &Path) -> io::Result<File> {
    // Darwin rejects links in *any* path component, including a swapped
    // parent. Discovery opens only directories, never the files themselves.
    let dir = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW_ANY | libc::O_NONBLOCK)
        .open(path)?;
    let metadata = dir.metadata()?;
    if metadata.uid() != unsafe { libc::geteuid() } || metadata.mode() & 0o002 != 0 {
        return Err(ErrorKind::PermissionDenied.into());
    }
    Ok(dir)
}

fn file_info(dir: &File, leaf: &CStr) -> io::Result<libc::stat> {
    let mut stat = std::mem::MaybeUninit::<libc::stat>::uninit();
    // leaf is a single, fixed file name. The parent descriptor is pinned.
    if unsafe {
        libc::fstatat(
            dir.as_raw_fd(),
            leaf.as_ptr(),
            stat.as_mut_ptr(),
            libc::AT_SYMLINK_NOFOLLOW,
        )
    } != 0
    {
        return Err(io::Error::last_os_error());
    }
    checked_info(unsafe { stat.assume_init() })
}

fn checked_info(s: libc::stat) -> io::Result<libc::stat> {
    if s.st_mode & libc::S_IFMT != libc::S_IFREG
        || s.st_uid != unsafe { libc::geteuid() }
        || s.st_nlink != 1
        || s.st_mode & 0o002 != 0
        || !(0..=9_007_199_254_740_991).contains(&s.st_size)
    {
        return Err(ErrorKind::InvalidData.into());
    }
    Ok(s)
}

pub(crate) fn has_mcp_config(home: &Path) -> bool {
    MCP_CONFIGS.iter().filter(|(id,_,_)| *id != "codex").any(|(_, relative, file)| {
        directory(&home.join(relative))
            .and_then(|dir| file_info(&dir, file))
            .is_ok()
    })
}

// Limit names to ordinary, short slugs. Don't reproduce paths, invisible
// characters, token-shaped strings or arbitrary config keys as UI labels.
pub(super) fn valid_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    (1..=48).contains(&name.chars().count())
        && !name.starts_with(['.', '-', '_'])
        && !name.contains("..")
        && crate::project_context::safe_text(name, 192).is_ok()
        && name.chars().all(|c| {
            c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '\u{4e00}'..='\u{9fff}')
        })
        && name
            .split(['.', '-', '_'])
            .all(|part| part.chars().count() <= 24)
        && ![
            "sk-",
            "ghp_",
            "github_pat_",
            "xox",
            "eyj",
            "akia",
            "bearer",
            "token",
            "secret",
            "password",
            "credential",
            "api-key",
            "api_key",
            "apikey",
            "glpat-",
            "hf_",
            "密码",
            "密钥",
            "令牌",
            "凭据",
        ]
        .iter()
        .any(|s| lower.contains(s))
}

fn skill_names(folder: File) -> io::Result<(Vec<String>, bool)> {
    let mut names = Vec::new();
    let mut partial = false;
    let complete = crate::mac_directory::scan(folder, MAX_ENTRIES, |name, kind| {
        if matches!(kind, libc::DT_DIR | libc::DT_UNKNOWN) {
            match name.to_str() {
                Ok(value) if value.starts_with('.') => {}
                Ok(value) if valid_name(value) => names.push(value.to_owned()),
                _ => partial = true,
            }
        }
        true
    })?;
    Ok((names, partial || !complete))
}

/// Keep the startup count subject to the same metadata-only policy as the
/// catalog. Incomplete scans must not be presented as an exact count.
pub(crate) fn skill_count(root: &Path) -> Option<usize> {
    let (names, partial) = skill_names(directory(root).ok()?).ok()?;
    if partial {
        return None;
    }
    let mut count = 0;
    for name in names {
        match directory(&root.join(name)).and_then(|dir| file_info(&dir, c"SKILL.md")) {
            Ok(_) => count += 1,
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(_) => return None,
        }
    }
    Some(count)
}

// A bookmark (id) survives ordinary edits, a reveal request (revision) must
// refer to the exact metadata seen by the user. Neither contains a pathname.
fn file_revision(id: &str, info: &libc::stat) -> String {
    let mut hash = Sha256::new();
    hash.update(id.as_bytes());
    hash.update(info.st_dev.to_le_bytes());
    hash.update(info.st_ino.to_le_bytes());
    hash.update(info.st_size.to_le_bytes());
    hash.update(info.st_ctime.to_le_bytes());
    hash.update(info.st_ctime_nsec.to_le_bytes());
    hash.update(info.st_mtime.to_le_bytes());
    hash.update(info.st_mtime_nsec.to_le_bytes());
    hash.finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

impl Inventory {
    fn checked<T>(&mut self, result: io::Result<T>) -> Option<T> {
        match result {
            Ok(value) => Some(value),
            Err(e) => {
                self.partial |= e.kind() != ErrorKind::NotFound;
                None
            }
        }
    }

    fn add(&mut self, kind: &'static str, source: &'static str, name: &str, info: libc::stat) {
        let digest =
            Sha256::digest(format!("libravion-local-v1:{kind}:{source}:{name}").as_bytes());
        let id = digest
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>();
        self.items.push(LocalResource {
            revision: file_revision(&id, &info),
            id,
            kind,
            source,
            name: name.to_owned(),
            bytes: info.st_size,
            modified_at: (1..=253_402_300_799)
                .contains(&info.st_mtime)
                .then_some(info.st_mtime),
        });
    }
}

fn discover(home: &Path) -> Inventory {
    let mut report = Inventory::default();
    for (source, relative, file) in MCP_CONFIGS {
        if let Some(info) =
            report.checked(directory(&home.join(relative)).and_then(|dir| file_info(&dir, file)))
        {
            report.add(
                "mcp",
                source,
                file.to_str().expect("fixed ASCII name"),
                info,
            );
        }
    }
    for (source, relative) in SKILL_DIRS {
        let root = home.join(relative);
        let Some((mut names, partial)) = report.checked(directory(&root).and_then(skill_names))
        else {
            continue;
        };
        report.partial |= partial;
        names.sort_unstable();
        for name in names {
            if report.items.len() >= MAX_ROWS {
                report.partial = true;
                return report;
            }
            if let Some(info) = report
                .checked(directory(&root.join(&name)).and_then(|dir| file_info(&dir, c"SKILL.md")))
            {
                report.add("skill", source, &name, info);
            }
        }
    }
    report
}

struct Selection {
    folder: std::path::PathBuf,
    leaf: &'static CStr,
    item: LocalResource,
}

impl Selection {
    // Recheck just this item on the main thread. A stale list, a changed
    // symlink or an inaccessible directory must never choose a substitute.
    fn path(&self) -> Option<std::path::PathBuf> {
        let dir = directory(&self.folder).ok()?;
        let info = file_info(&dir, self.leaf).ok()?;
        let path = self.folder.join(self.leaf.to_str().ok()?);
        (file_revision(&self.item.id, &info) == self.item.revision).then_some(path)
    }
}

fn resolve_selection(home: &Path, id: &str, revision: &str) -> Option<Selection> {
    if !digest(id) || !digest(revision) {
        return None;
    }
    let item = discover(home)
        .items
        .into_iter()
        .find(|v| v.id == id && v.revision == revision)?;
    let (folder, leaf) = match item.kind {
        "skill" if valid_name(&item.name) => {
            let (_, base) = SKILL_DIRS
                .into_iter()
                .find(|(key, _)| *key == item.source)?;
            (home.join(base).join(&item.name), c"SKILL.md")
        }
        "mcp" => {
            let (_, base, file) = MCP_CONFIGS.into_iter().find(|(key, _, file)| {
                *key == item.source && file.to_bytes() == item.name.as_bytes()
            })?;
            (home.join(base), file)
        }
        _ => return None,
    };
    Some(Selection { folder, leaf, item })
}

fn digest(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
}

#[derive(Deserialize)]
#[serde(
    tag = "op",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(crate) enum Request {
    Preview { id: String, revision: String },
    List { project_id: i64 },
    Select { project_id: i64, item: Binding },
    ImportMcp {
        project_id: i64,
        id: String,
        revision: String,
        server_ids: Vec<String>,
    },
    Update {
        project_id: i64,
        item: Binding,
        expected_revision: String,
    },
    Remove { project_id: i64, item: Binding },
}

#[derive(Serialize)]
#[serde(untagged)]
pub(crate) enum Reply {
    Preview(Preview),
    Project {
        #[serde(rename = "projectId")]
        project_id: i64,
        items: Vec<Binding>,
    },
}

#[tauri::command]
pub(crate) async fn local_resource_request(
    window: tauri::WebviewWindow,
    request: Request,
) -> crate::Ipc<Reply> {
    crate::only_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let core = window.state::<crate::Core>();
        let _guard = core.updates.begin_agent_operation().map_err(|_| "busy")?;
        let permitted = || {
            !crate::provider_stats::no_provider_mode()
                && crate::mac_desktop::root().is_some()
                && !core.control.requested().unwrap_or(true)
        };
        if !permitted() {
            return Err("restricted".into());
        }
        // No path from the webview and no home lookup for list/removal. Do not
        // hold the workspace lock while scanning the filesystem.
        let inspect = |id: &str, revision: &str| {
            let home = std::env::home_dir()
                .filter(|p| p.is_absolute())
                .ok_or("missing")?;
            preview::inspect(&home, id, revision)
        };
        let checked = |item: Binding| {
            if !inspect(&item.id, &item.revision)?.allows(&item) {
                return Err("unavailable");
            }
            Ok(item)
        };
        let (project_id, changes) = match request {
            Request::Preview { id, revision } => {
                let preview = inspect(&id, &revision)?;
                if !permitted() {
                    return Err("restricted".into());
                }
                return Ok(Reply::Preview(preview));
            }
            Request::List { project_id } => (project_id, Vec::new()),
            Request::Select { project_id, item } => (project_id, vec![Change::Select(checked(item)?)]),
            Request::ImportMcp { project_id, id, revision, server_ids } => {
                let selected = inspect(&id, &revision)?.mcp_references(server_ids)?;
                (project_id, selected.into_iter().map(Change::Select).collect())
            }
            Request::Update { project_id, item, expected_revision } => {
                (project_id, vec![Change::Update { item: checked(item)?, expected_revision }])
            }
            Request::Remove { project_id, item } => (project_id, vec![Change::Remove(item)]),
        };
        let mut store = core.db().map_err(|_| "busy")?;
        if !permitted() {
            return Err("restricted".into());
        }
        if !changes.is_empty() {
            // Revoke before mutation. A removal followed by selecting the same
            // revision must not resurrect an earlier grant, on either host.
            crate::project_context::revoke_for_binding(
                &store,
                &window.state::<crate::native_preview::Host>(),
                project_id,
            )
            .map_err(|_| "busy")?;
        }
        let items = projects::apply(&mut store, project_id, changes).map_err(|_| "project")?;
        Ok(Reply::Project { project_id, items })
    })
    .await
    .map_err(|_| "failed")?
}

#[tauri::command]
pub(crate) async fn reveal_local_resource(
    window: tauri::WebviewWindow,
    id: String,
    revision: String,
) -> crate::Ipc<bool> {
    use objc2_app_kit::NSWorkspace;
    use objc2_foundation::NSString;
    crate::only_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let core = window.state::<crate::Core>();
        let _guard = core.updates.begin_agent_operation().map_err(|_| "busy")?;
        if crate::provider_stats::no_provider_mode()
            || crate::mac_desktop::root().is_none()
            || core.control.requested().unwrap_or(true)
        {
            return Err("restricted".into());
        }
        let home = std::env::home_dir()
            .filter(|p| p.is_absolute())
            .ok_or("missing")?;
        let selected = resolve_selection(&home, &id, &revision).ok_or("changed")?;
        let (sender, receiver) = std::sync::mpsc::sync_channel(1);
        window
            .run_on_main_thread(move || {
                let revealed = !crate::provider_stats::no_provider_mode()
                    && selected
                        .path()
                        .and_then(|file| file.to_str().map(NSString::from_str))
                        .is_some_and(|file| {
                            NSWorkspace::sharedWorkspace().selectFile_inFileViewerRootedAtPath(
                                Some(&file),
                                &NSString::from_str(""),
                            )
                        });
                let _ = sender.send(revealed);
            })
            .map_err(|_| "unavailable")?;
        receiver.recv().map_err(|_| "unavailable".into())
    })
    .await
    .map_err(|_| "failed")?
}

#[tauri::command]
pub(crate) async fn local_resources_snapshot(
    window: tauri::WebviewWindow,
) -> crate::Ipc<Inventory> {
    crate::only_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let core = window.state::<crate::Core>();
        let _guard = core.updates.begin_agent_operation().map_err(|_| "busy")?;
        if crate::provider_stats::no_provider_mode() {
            return Err("restricted".into());
        }
        let home = std::env::home_dir()
            .filter(|p| p.is_absolute())
            .ok_or("missing")?;
        Ok(discover(&home))
    })
    .await
    .map_err(|_| "failed")?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::os::unix::fs::{symlink, PermissionsExt};

    struct Fixture(std::path::PathBuf);

    impl Fixture {
        fn new() -> Self {
            let root = std::env::temp_dir()
                .canonicalize()
                .unwrap()
                .join(format!("resources-{:016x}", rand::random::<u64>()));
            fs::create_dir(&root).unwrap();
            Self(root)
        }
        fn file(&self, relative: &str) -> std::path::PathBuf {
            let path = self.0.join(relative);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, "private-config-do-not-open").unwrap();
            fs::set_permissions(&path, fs::Permissions::from_mode(0)).unwrap();
            path
        }

        fn write(&self, relative: &str, content: impl AsRef<[u8]>) -> std::path::PathBuf {
            let path = self.0.join(relative);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, content).unwrap();
            fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();
            path
        }

        fn single(&self) -> LocalResource {
            let mut inventory = discover(&self.0);
            assert_eq!(inventory.items.len(), 1);
            inventory.items.pop().unwrap()
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            fs::remove_dir_all(&self.0).unwrap();
        }
    }

    #[test]
    fn finder_selection_is_fixed_metadata_only_and_rechecks_replacements() {
        let home = Fixture::new();
        let skill = home.file(".agents/skills/example/SKILL.md");
        let mcp = home.file(".cursor/mcp.json");
        let report = discover(&home.0);
        let find = |kind| report.items.iter().find(|v| v.kind == kind).unwrap();
        let item = find("skill");
        let settings = find("mcp");
        let select = |item: &LocalResource| resolve_selection(&home.0, &item.id, &item.revision);
        assert_eq!(select(settings).unwrap().path().unwrap(), mcp);
        let before = select(item).unwrap();
        assert_eq!(before.path().unwrap(), skill);
        assert!(resolve_selection(&home.0, &item.id, &settings.revision).is_none());
        assert!(resolve_selection(&home.0, "../unrelated", &settings.revision).is_none());
        let saved = skill.with_extension("old");
        fs::rename(&skill, &saved).unwrap();
        home.file(".agents/skills/example/SKILL.md");
        assert!(select(item).is_none());
        assert!(before.path().is_none());
        let fresh = discover(&home.0)
            .items
            .into_iter()
            .find(|v| v.id == item.id)
            .unwrap();
        let live = select(&fresh).unwrap();
        assert_eq!(live.path().unwrap(), skill);
        fs::remove_file(&skill).unwrap();
        symlink(&saved, &skill).unwrap();
        assert!(live.path().is_none());
        assert!(select(&fresh).is_none());
    }

    #[test]
    fn metadata_works_without_content_read_access_or_an_agent_process() {
        let home = Fixture::new();
        home.file(".cursor/mcp.json");
        home.file(".gemini/antigravity/mcp_config.json");
        home.file(".codex/skills/review/SKILL.md");
        home.file(".agents/skills/review/SKILL.md");
        home.file(".agents/skills/代码整理/SKILL.md");
        home.file(".codex/config.toml");
        assert!(has_mcp_config(&home.0));
        let report = discover(&home.0);
        assert!(!report.partial);
        assert_eq!(report.items.len(), 6);
        assert_eq!(
            report
                .items
                .iter()
                .filter(|item| item.kind == "mcp")
                .count(),
            3
        );
        assert!(report
            .items
            .iter()
            .all(|item| item.bytes > 0 && item.id.len() == 64));
        let ids: std::collections::BTreeSet<_> = report.items.iter().map(|item| &item.id).collect();
        assert_eq!(ids.len(), 6);
        let projection = serde_json::to_string(&report).unwrap();
        assert!(!projection.contains("private-config"));
        assert!(!projection.contains(home.0.to_str().unwrap()));
        assert!(!projection.contains('/'));
        assert_eq!(
            projection,
            serde_json::to_string(&discover(&home.0)).unwrap()
        );
    }

    #[test]
    fn linked_roots_children_and_files_do_not_leak_metadata() {
        let home = Fixture::new();
        let outside = Fixture::new();
        let private = outside.file("skills/other/SKILL.md");
        symlink(&outside.0, home.0.join(".codex")).unwrap();
        fs::create_dir_all(home.0.join(".agents/skills/linked")).unwrap();
        symlink(
            private.parent().unwrap(),
            home.0.join(".agents/skills/other"),
        )
        .unwrap();
        symlink(&private, home.0.join(".agents/skills/linked/SKILL.md")).unwrap();
        fs::create_dir_all(home.0.join(".cursor")).unwrap();
        symlink(&private, home.0.join(".cursor/mcp.json")).unwrap();
        fs::create_dir_all(home.0.join(".config/claude")).unwrap();
        fs::hard_link(&private, home.0.join(".config/claude/mcp.json")).unwrap();
        let report = discover(&home.0);
        assert!(report.items.is_empty());
        assert!(report.partial);
        assert!(!has_mcp_config(&home.0));
    }

    #[test]
    fn sensitive_ambiguous_and_unbounded_labels_are_omitted() {
        let home = Fixture::new();
        for name in [
            "sk-fake",
            "ghp_fake",
            "AKIA123",
            "token-abc",
            "abc@example.com",
            "bad\nname",
            "abc\u{202e}name",
            "longunbrokenlabel1234567890",
        ] {
            assert!(!valid_name(name));
            home.file(&format!(".agents/skills/{name}/SKILL.md"));
        }
        home.file(".agents/skills/make-docs/SKILL.md");
        let report = discover(&home.0);
        assert!(report.partial);
        assert_eq!(report.items.len(), 1);
        assert_eq!(report.items[0].name, "make-docs");
    }

    #[test]
    fn resource_budget_reports_incomplete_instead_of_overclaiming_a_count() {
        let home = Fixture::new();
        for i in 0..=MAX_ROWS {
            home.file(&format!(".agents/skills/test-{i}/SKILL.md"));
        }
        let report = discover(&home.0);
        assert_eq!(report.items.len(), MAX_ROWS);
        assert!(report.partial);
    }

    #[test]
    fn preview_projects_just_the_public_skill_fields_on_explicit_request() {
        let home = Fixture::new();
        home.write(".agents/skills/docs/SKILL.md",
            "---\r\nname: 'write-docs'\r\ndescription: >-\r\n  整理项目记录，\r\n  编写文档。\r\nmetadata:\r\n  description: private-metadata\r\n---\r\n# private-body\n![x](file:///private/never)\n");
        let item = home.single();
        let metadata = serde_json::to_string(&item).unwrap();
        assert!(!metadata.contains("整理"));
        let projected = preview::inspect(&home.0, &item.id, &item.revision).unwrap();
        assert_eq!(
            serde_json::to_value(&projected).unwrap(),
            serde_json::json!({
                "kind":"skill", "id":item.id, "revision":item.revision,
                "name":"write-docs", "description":"整理项目记录， 编写文档。"
            })
        );
        let mut mark = Binding {
            id: item.id,
            revision: item.revision,
            server_id: None,
        };
        assert!(projected.allows(&mark));
        mark.server_id = Some("d".repeat(64));
        assert!(!projected.allows(&mark));
    }

    #[test]
    fn unsafe_or_ambiguous_headers_never_fall_back_to_the_body() {
        let home = Fixture::new();
        for fields in [
            "description: token: fixture",
            "description: ghp_fixture",
            "description: /Users/synthetic/private",
            "description: https://example.invalid/abc",
            "description: x\u{202e}y",
            "description: x\u{200d}y",
            "description: \"\\u003ctool_call\\u003e\"",
            "description: plain\ndescription: duplicate",
            "description: !!include /never",
            "description:\n  note: private-value",
            "description:\n  - private-value",
            "description: glpat-fake",
            "metadata:\n  description: nested",
            "description: |\n  system-reminder",
            "description: ok\nname: duplicate",
            "description: abcdefghijklmnopqrstuvwxyz123456",
        ] {
            home.write(
                ".codex/skills/docs/SKILL.md",
                format!("---\nname: docs\n{fields}\n---\nprivate-body"),
            );
            let item = home.single();
            assert_eq!(
                preview::inspect(&home.0, &item.id, &item.revision).unwrap_err(),
                "private"
            );
        }
        home.write(
            ".codex/skills/docs/SKILL.md",
            format!(
                "---\nname: docs\nmetadata: {}\ndescription: public\n---\nbody",
                "x".repeat(17_000)
            ),
        );
        let item = home.single();
        assert_eq!(
            preview::inspect(&home.0, &item.id, &item.revision).unwrap_err(),
            "private"
        );
    }

    #[test]
    fn swapped_changed_linked_and_writable_files_are_not_previewable() {
        let home = Fixture::new();
        let outside = Fixture::new();
        let text = "---\nname: docs\ndescription: original\n---";
        let path = home.write(".agents/skills/docs/SKILL.md", text);
        let private = outside.write("private", text);
        let item = home.single();
        assert!(preview::inspect(&home.0, "../private", &item.revision).is_err());
        fs::write(&path, format!("{text}\nnew body")).unwrap();
        assert_eq!(
            preview::inspect(&home.0, &item.id, &item.revision).unwrap_err(),
            "changed"
        );
        fs::set_permissions(&path, fs::Permissions::from_mode(0o660)).unwrap();
        let item = home.single();
        assert_eq!(
            preview::inspect(&home.0, &item.id, &item.revision).unwrap_err(),
            "unavailable"
        );
        fs::remove_file(&path).unwrap();
        symlink(&private, &path).unwrap();
        assert!(preview::inspect(&home.0, &item.id, &item.revision).is_err());
        fs::remove_file(&path).unwrap();
        fs::hard_link(&private, &path).unwrap();
        assert!(preview::inspect(&home.0, &item.id, &item.revision).is_err());
    }

    #[test]
    fn dedicated_mcp_json_never_projects_environment_commands_credentials_or_endpoint() {
        let home = Fixture::new();
        home.write(
            ".cursor/mcp.json",
            r#"{
          "mcpServers": {
             "docs": {"command":"/private/nonexistent", "args":["private-args"],
                  "env":{"TOKEN":"fixture-only"},"disabled":false, "connected":true,
                  "enabledTools":["read_notes", "edit_notes", "ghs_fake"],
                  "disabledTools":["edit_notes"]},
             "hosted": {"serverUrl":"https://example.invalid/private", "enabled":false,
                  "headers":{"Authorization":"Bearer synthetic-only"}},
             "unverified": {"status":"connected"},
             "api_key": {"url":"private-url"}
          }
        }"#,
        );
        let item = home.single();
        let preview = preview::inspect(&home.0, &item.id, &item.revision).unwrap();
        let result = serde_json::to_value(&preview).unwrap();
        assert_eq!(result["kind"], "mcp");
        assert_eq!(result["partial"], true);
        let servers = result["servers"].as_array().unwrap();
        assert_eq!(servers.len(), 3);
        for (n, (name, transport, disabled, allowed)) in [
            ("docs", "command", Some(false), true),
            ("hosted", "endpoint", Some(true), false),
            ("unverified", "unknown", None, false),
        ]
        .iter()
        .enumerate()
        {
            let row = &servers[n];
            assert_eq!(row["name"], *name);
            assert_eq!(row["transport"], *transport);
            assert_eq!(row["disabled"], serde_json::json!(disabled));
            let id = row["id"].as_str().unwrap();
            assert!(digest(id));
            let mut choice = Binding {
                id: item.id.clone(),
                revision: item.revision.clone(),
                server_id: Some(id.to_owned()),
            };
            assert_eq!(preview.allows(&choice), *allowed);
            choice.revision = "a".repeat(64);
            assert!(!preview.allows(&choice));
        }
        assert_eq!(servers[0]["tools"], serde_json::json!(["read_notes"]));
        assert_eq!(
            servers[0]["excludedTools"],
            serde_json::json!(["edit_notes"])
        );
        let json = result.to_string();
        for denied in [
            "private",
            "fixture-only",
            "example.invalid",
            "ghs_fake",
            "Bearer",
            "connected",
            "api_key",
        ] {
            assert!(!json.contains(denied));
        }
    }

    #[test]
    fn ambiguous_mcp_or_excessive_input_is_rejected_without_raw_error_details() {
        let home = Fixture::new();
        for data in [
            r#"{"mcpServers":{"foo":{},"foo":{}}}"#,
            r#"{"mcpServers":{},"mcpServers":{}}"#,
            r#"{"mcpServers":{"foo":{"url":"never","url":"ambiguous"}}}"#,
            r#"{"unknown":"private"}"#,
            "private-config",
        ] {
            home.write(".cursor/mcp.json", data);
            let item = home.single();
            assert_eq!(
                preview::inspect(&home.0, &item.id, &item.revision).unwrap_err(),
                "unsupported"
            );
        }
        home.write(".cursor/mcp.json", vec![b' '; 256 * 1024 + 1]);
        let item = home.single();
        assert_eq!(
            preview::inspect(&home.0, &item.id, &item.revision).unwrap_err(),
            "limit"
        );
    }

    #[test]
    fn migrate_only_reviewed_declarations_from_one_complete_codex_config() -> crate::Result<()> {
        use crate::store::Edit;
        use serde_json::{json, to_value};
        let home = Fixture::new();
        let content = r#"
            model = "not-exported"
            [mcp_servers.docs]
            command = "not-an-executable"
            enabled_tools = ["list", "save"]
            disabled_tools = ["save"]
            [mcp_servers.docs.env]
            LOCAL = "PRIVATE_VALUE"
            [mcp_servers.research]
            url = "https://example.invalid/PRIVATE"
            [mcp_servers.pause]
            enabled = false
            command = "disabled"
        "#;
        let file = home.write(".codex/config.toml", content);
        let item = home.single();
        let preview = preview::inspect(&home.0, &item.id, &item.revision)?;
        let visible = to_value(&preview)?;
        assert_eq!(visible["partial"], false);
        let key = |name: &str| {
            visible["servers"].as_array().unwrap().iter()
                .find(|row| row["name"] == name).unwrap()["id"].as_str().unwrap().to_string()
        };
        let docs = key("docs");
        let research = key("research");
        let chosen = vec![docs.clone(), research.clone()];
        let payload = json!({"op":"importMcp","projectId":1,"id":item.id,"revision":item.revision,
            "serverIds":chosen});
        assert!(serde_json::from_value::<Request>(payload.clone()).is_ok());
        for name in ["path", "env", "headers", "command", "execute", "authorization", "sourceProject"] {
            let mut forged = payload.clone();
            forged[name] = json!("unreviewed");
            assert!(serde_json::from_value::<Request>(forged).is_err());
        }
        for ids in [vec![], vec![key("pause")], vec![docs.clone(), docs.clone()],
            vec![docs.clone(), "1".repeat(64)], vec!["research".into()]] {
            assert!(preview.mcp_references(ids).is_err());
        }
        let marks = preview.mcp_references(chosen.clone())?;
        let bytes = fs::read(&file)?;
        let mut store = crate::Store::open(&home.0.join("offline.sqlite"))?;
        for name in ["One", "Two"] {
            store.edit(Edit::Project { name: name.into() })?;
        }
        let batch = || marks.clone().into_iter().map(Change::Select);
        let selected = projects::apply(&mut store, 1, batch())?;
        assert_eq!(selected.len(), 2);
        assert!(marks.iter().all(|item| selected.contains(item)));
        assert!(projects::apply(&mut store, 1, batch()).is_err());
        assert!(projects::apply(&mut store, 2, None)?.is_empty());
        // The second insert collides. The first one must also roll back.
        let previous = projects::apply(&mut store, 2, Some(Change::Select(marks[1].clone())))?;
        assert!(projects::apply(&mut store, 2, batch()).is_err());
        assert_eq!(projects::apply(&mut store, 2, None)?, previous);
        let stored = to_value(&selected)?.to_string();
        for secret in ["PRIVATE", "not-exported", "not-an-executable", "example.invalid", "research", "docs"] {
            assert!(!visible.to_string().contains(secret) || ["docs", "research"].contains(&secret));
            assert!(!stored.contains(secret));
        }
        assert_eq!(bytes, fs::read(&file)?);
        home.write(".codex/config.toml", format!("{content}\n[mcp_servers.api_key]\ncommand = 'x'\n"));
        assert!(preview::inspect(&home.0, &item.id, &item.revision).is_err());
        let new = home.single();
        let partial = preview::inspect(&home.0, &new.id, &new.revision)?;
        assert_eq!(to_value(&partial)?["partial"], true);
        assert!(partial.mcp_references(chosen).is_err());
        assert_eq!(projects::apply(&mut store, 1, None)?, selected);
        Ok(())
    }

    #[test]
    fn no_arbitrary_path_request_tool_dispatch_or_unreviewed_binding_fields() {
        use serde_json::{from_value, json};
        assert!(from_value::<Request>(json!({"op":"list", "projectId":1})).is_ok());
        for invalid in [
            json!({"op":"preview","id":"x","revision":"y","path":"../unsafe"}),
            json!({"op":"list","projectId":1,"tools":true}),
            json!({"op":"update","projectId":1,"item":{"id":"x","revision":"y"}}),
            json!({"op":"update","projectId":1,"expectedRevision":"r","item":{"id":"x","revision":"y","args":[]}}),
            json!({"op":"call","projectId":1,"tool":"list"}),
            json!({"op":"select","projectId":1,"item":{"id":"x","revision":"y","command":"no"}}),
        ] {
            assert!(from_value::<Request>(invalid).is_err());
        }
    }
}
