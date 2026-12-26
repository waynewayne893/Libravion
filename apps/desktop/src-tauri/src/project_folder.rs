use std::path::{Path, PathBuf};

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectFolder {
    pub project_id: i64,
    pub canonical_path: String,
    pub bound_at_ms: i64,
    pub git: Option<crate::project_folder_git::GitMetadata>,
}

impl ProjectFolder {
    pub fn inspect_git(mut self) -> Self {
        self.git = Some(crate::project_folder_git::inspect(Path::new(&self.canonical_path)));
        self
    }
}

pub fn validated_folder(path: &Path) -> Result<String, String> {
    let path = path.canonicalize().map_err(|_| "所选目录不存在或无法访问")?;
    if !path.is_dir() {
        return Err("请选择可访问的本地目录".into());
    }
    #[cfg(windows)]
    if !matches!(
        path.components().next(),
        Some(std::path::Component::Prefix(ref p))
        if matches!(p.kind(), std::path::Prefix::Disk(_) | std::path::Prefix::VerbatimDisk(_))
    ) {
        return Err("当前仅支持本地磁盘目录".into());
    }
    let path = path.to_str().ok_or("所选目录名称无法安全保存")?;
    if path.len() > 32767 || path.chars().any(char::is_control) {
        return Err("所选目录名称无法安全保存".into());
    }
    Ok(path.to_owned())
}

#[cfg(windows)]
pub fn pick_folder(owner: isize) -> Result<Option<PathBuf>, String> {
    use std::{ffi::c_void, os::windows::ffi::OsStringExt};
    use windows::Win32::{Foundation::HWND, System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize,
        CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
    }, UI::Shell::{
        FileOpenDialog, IFileOpenDialog, FOS_DONTADDTORECENT, FOS_FORCEFILESYSTEM, FOS_PATHMUSTEXIST,
        FOS_PICKFOLDERS, SIGDN_FILESYSPATH,
    }};
    use windows::core::{HRESULT, PWSTR};
    struct ComApartment;
    impl Drop for ComApartment {
        fn drop(&mut self) { unsafe { CoUninitialize() }; }
    }
    struct ShellString(PWSTR);
    impl Drop for ShellString {
        fn drop(&mut self) { unsafe { CoTaskMemFree(Some(self.0.0.cast::<c_void>())) }; }
    }
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE)
            .ok().map_err(|_| "无法启动 Windows 文件夹选择器")?;
        let _apartment = ComApartment;
        let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)
            .map_err(|_| "无法创建 Windows 文件夹选择器")?;
        let options = dialog.GetOptions().map_err(|_| "无法配置文件夹选择器")?;
        dialog.SetOptions(options | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST | FOS_DONTADDTORECENT)
            .map_err(|_| "无法配置文件夹选择器")?;
        match dialog.Show(Some(HWND(owner as *mut c_void))) {
            Ok(()) => {}
            Err(e) if e.code() == HRESULT(0x800704C7u32 as i32) => return Ok(None),
            Err(_) => return Err("文件夹选择器未能完成".into()),
        }
        let item = dialog.GetResult().map_err(|_| "没有可访问的本地目录")?;
        let path = ShellString(item.GetDisplayName(SIGDN_FILESYSPATH).map_err(|_| "没有可访问的本地目录")?);
        if path.0.is_null() { return Err("没有可访问的本地目录".into()); }
        Ok(Some(PathBuf::from(std::ffi::OsString::from_wide(path.0.as_wide()))))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::{Edit, Store};
    use std::time::{SystemTime, UNIX_EPOCH};

    fn unique(label: &str) -> PathBuf {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        std::env::temp_dir().join(format!("libravion-folder-{label}-{}-{nanos}", std::process::id()))
    }

    #[test]
    fn validates_existing_directories_and_rejects_files_or_missing_paths() {
        let root = unique("validate");
        std::fs::create_dir_all(&root).unwrap();
        let file = root.join("not-a-directory.txt");
        std::fs::write(&file, "x").unwrap();

        let canonical = validated_folder(&root).unwrap();
        assert!(Path::new(&canonical).is_dir());
        assert!(canonical.ends_with(root.file_name().unwrap().to_str().unwrap()));
        assert!(validated_folder(&file).is_err());
        assert!(validated_folder(&root.join("missing")).is_err());

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn folder_bindings_are_project_scoped_and_survive_reopen() {
        let db = unique("binding.db");
        let folder = unique("bound");
        std::fs::create_dir_all(&folder).unwrap();
        let canonical = validated_folder(&folder).unwrap();
        {
            let mut store = Store::open(&db).unwrap();
            store.edit(Edit::Project { name: "Alpha".into() }).unwrap();
            store.edit(Edit::Project { name: "Beta".into() }).unwrap();
            let bound = store.bind_project_folder(1, &canonical).unwrap();
            assert_eq!(bound.project_id, 1);
            assert_eq!(bound.canonical_path, canonical);
            assert!(bound.git.is_none(), "store layer does not inspect the filesystem");
            assert!(store.project_folder(2).unwrap().is_none());
            assert!(store.bind_project_folder(999, &canonical).is_err());
            store.unbind_project_folder(1).unwrap();
            assert!(store.project_folder(1).unwrap().is_none());
            store.bind_project_folder(1, &canonical).unwrap();
        }
        {
            let mut store = Store::open(&db).unwrap();
            let restored = store.project_folder(1).unwrap().expect("binding is durable");
            assert_eq!(restored.canonical_path, canonical);
            assert!(store.project_folder(2).unwrap().is_none());
            let version: i64 = store.0.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
            assert_eq!(version, i64::from(crate::store::WORKSPACE_SCHEMA_VERSION));
            store.unbind_project_folder(999).unwrap_err();
        }
        let _ = std::fs::remove_file(&db);
        let _ = std::fs::remove_dir_all(&folder);
    }

    #[cfg(windows)]
    #[test]
    fn git_inspection_reads_branch_from_direct_metadata_and_redacts_remote_credentials() {
        let root = unique("git");
        std::fs::create_dir_all(&root).unwrap();
        let canonical = validated_folder(&root).unwrap();
        let git = Path::new(&canonical).join(".git");
        std::fs::create_dir_all(git.join("refs").join("heads").join("feature")).unwrap();
        let sha = "af5a5a738cf0db379467b4fbf583ada062b6633c";
        std::fs::write(git.join("HEAD"), "ref: refs/heads/feature/demo\n").unwrap();
        std::fs::write(git.join("refs").join("heads").join("feature").join("demo"), format!("{sha}\n")).unwrap();
        std::fs::write(
            git.join("config"),
            format!("[remote \"origin\"]\n\turl = https://user:secret@github.com/acme/demo.git?token=x\n"),
        ).unwrap();

        let inspected = ProjectFolder { project_id: 1, canonical_path: canonical, bound_at_ms: 1, git: None }.inspect_git();
        let metadata = inspected.git.expect("git metadata is attached on demand");
        assert_eq!(metadata.state, "branch");
        assert_eq!(metadata.branch.as_deref(), Some("feature/demo"));
        assert_eq!(metadata.head.as_deref(), Some(sha));
        assert_eq!(metadata.remote.as_deref(), Some("github.com/acme/demo.git"));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(windows)]
    #[test]
    fn gitfile_worktree_layout_stays_explicitly_unsupported() {
        let root = unique("gitfile");
        std::fs::create_dir_all(&root).unwrap();
        let canonical = validated_folder(&root).unwrap();
        std::fs::write(Path::new(&canonical).join(".git"), "gitdir: C:/elsewhere/.git/worktrees/demo\n").unwrap();
        let inspected = ProjectFolder { project_id: 1, canonical_path: canonical, bound_at_ms: 1, git: None }.inspect_git();
        assert_eq!(inspected.git.unwrap().state, "unsupported_gitdir");
        let _ = std::fs::remove_dir_all(&root);
    }
}
