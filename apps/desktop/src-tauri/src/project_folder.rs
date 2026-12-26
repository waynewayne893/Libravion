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

#[cfg(target_os = "macos")]
mod macos {
    use super::{Path, PathBuf};
    use std::ffi::{c_char, c_ulong, c_void, CStr};
    use std::fs::{File, OpenOptions};
    use std::os::fd::AsRawFd;
    use std::os::unix::fs::{MetadataExt, OpenOptionsExt};

    const ATTR_BIT_MAP_COUNT: u16 = 5;
    const ATTR_VOL_UUID: u32 = 0x0004_0000;
    const O_NOFOLLOW: i32 = 0x0000_0100;
    const O_DIRECTORY: i32 = 0x0010_0000;
    const O_CLOEXEC: i32 = 0x0100_0000;

    type Object = *mut c_void;
    type Selector = *const c_void;

    #[link(name = "objc")]
    extern "C" {
        fn objc_getClass(name: *const c_char) -> Object;
        fn sel_registerName(name: *const c_char) -> Selector;
        fn objc_msgSend();
        fn objc_autoreleasePoolPush() -> *mut c_void;
        fn objc_autoreleasePoolPop(pool: *mut c_void);
    }

    #[repr(C)]
    struct AttrList {
        bitmapcount: u16,
        reserved: u16,
        commonattr: u32,
        volattr: u32,
        dirattr: u32,
        fileattr: u32,
        forkattr: u32,
    }

    extern "C" {
        fn fgetattrlist(
            fd: i32,
            attr_list: *mut AttrList,
            attr_buf: *mut c_void,
            attr_buf_size: usize,
            options: c_ulong,
        ) -> i32;
    }

    #[derive(Debug, Clone, PartialEq, Eq)]
    pub(crate) struct DarwinDirectoryIdentity {
        pub canonical_path: PathBuf,
        pub volume_uuid: String,
        pub inode: u64,
    }

    fn selector(name: &'static [u8]) -> Selector {
        debug_assert_eq!(name.last(), Some(&0));
        unsafe { sel_registerName(name.as_ptr().cast()) }
    }

    unsafe fn message<R>(object: Object, selector: Selector) -> R {
        let send: unsafe extern "C" fn(Object, Selector) -> R =
            unsafe { std::mem::transmute(objc_msgSend as *const ()) };
        unsafe { send(object, selector) }
    }

    unsafe fn message1<A, R>(object: Object, selector: Selector, argument: A) -> R {
        let send: unsafe extern "C" fn(Object, Selector, A) -> R =
            unsafe { std::mem::transmute(objc_msgSend as *const ()) };
        unsafe { send(object, selector, argument) }
    }

    fn pick_folder_inner() -> Result<Option<PathBuf>, String> {
        unsafe {
            let class = objc_getClass(b"NSOpenPanel\0".as_ptr().cast());
            if class.is_null() {
                return Err("无法创建 macOS 文件夹选择器".into());
            }
            let panel: Object = message(class, selector(b"openPanel\0"));
            if panel.is_null() {
                return Err("无法创建 macOS 文件夹选择器".into());
            }
            let _: () = message1(panel, selector(b"setCanChooseFiles:\0"), 0i8);
            let _: () = message1(panel, selector(b"setCanChooseDirectories:\0"), 1i8);
            let _: () = message1(panel, selector(b"setAllowsMultipleSelection:\0"), 0i8);
            let _: () = message1(panel, selector(b"setCanCreateDirectories:\0"), 1i8);
            let response: i64 = message(panel, selector(b"runModal\0"));
            if response == 0 {
                return Ok(None);
            }
            if response != 1 {
                return Err("文件夹选择器未能完成".into());
            }
            let url: Object = message(panel, selector(b"URL\0"));
            if url.is_null() {
                return Err("没有可访问的本地目录".into());
            }
            let path: Object = message(url, selector(b"path\0"));
            if path.is_null() {
                return Err("没有可访问的本地目录".into());
            }
            let utf8: *const c_char = message(path, selector(b"UTF8String\0"));
            if utf8.is_null() {
                return Err("没有可访问的本地目录".into());
            }
            let chosen = CStr::from_ptr(utf8)
                .to_str()
                .map_err(|_| "没有可访问的本地目录".to_string())?;
            Ok(Some(PathBuf::from(chosen)))
        }
    }

    pub(crate) fn pick_folder() -> Result<Option<PathBuf>, String> {
        unsafe {
            let pool = objc_autoreleasePoolPush();
            let result = pick_folder_inner();
            objc_autoreleasePoolPop(pool);
            result
        }
    }

    fn parse_volume_uuid(buffer: &[u8]) -> Result<String, String> {
        if buffer.len() < 20 {
            return Err("无法确认卷标识".into());
        }
        let length = u32::from_le_bytes(buffer[..4].try_into().unwrap()) as usize;
        if length != 20 || buffer[4..20].iter().all(|byte| *byte == 0) {
            return Err("无法确认卷标识".into());
        }
        let mut uuid = String::with_capacity(36);
        for (index, byte) in buffer[4..20].iter().enumerate() {
            if matches!(index, 4 | 6 | 8 | 10) {
                uuid.push('-');
            }
            uuid.push_str(&format!("{byte:02X}"));
        }
        Ok(uuid)
    }

    fn volume_uuid_from_file(file: &File) -> Result<String, String> {
        let mut list = AttrList {
            bitmapcount: ATTR_BIT_MAP_COUNT,
            reserved: 0,
            commonattr: 0,
            volattr: ATTR_VOL_UUID,
            dirattr: 0,
            fileattr: 0,
            forkattr: 0,
        };
        let mut buffer = [0u8; 64];
        let rc = unsafe {
            fgetattrlist(
                file.as_raw_fd(),
                &mut list,
                buffer.as_mut_ptr().cast(),
                buffer.len(),
                0,
            )
        };
        if rc != 0 {
            return Err("无法确认卷标识".into());
        }
        parse_volume_uuid(&buffer)
    }

    pub(crate) fn directory_identity(path: &Path) -> Result<DarwinDirectoryIdentity, String> {
        let leaf = std::fs::symlink_metadata(path)
            .map_err(|_| "所选目录不存在或无法访问".to_string())?;
        if leaf.file_type().is_symlink() || !leaf.is_dir() {
            return Err("所选目录不能是符号链接，且必须是目录".into());
        }
        let canonical = path
            .canonicalize()
            .map_err(|_| "所选目录不存在或无法访问".to_string())?;
        let directory = OpenOptions::new()
            .read(true)
            .custom_flags(O_NOFOLLOW | O_DIRECTORY | O_CLOEXEC)
            .open(&canonical)
            .map_err(|_| "无法以无链接方式打开目录".to_string())?;
        let metadata = directory
            .metadata()
            .map_err(|_| "无法读取目录元数据".to_string())?;
        if !metadata.is_dir() {
            return Err("所选目录不是目录".into());
        }
        Ok(DarwinDirectoryIdentity {
            canonical_path: canonical,
            volume_uuid: volume_uuid_from_file(&directory)?,
            inode: metadata.ino(),
        })
    }
}

#[cfg(target_os = "macos")]
pub(crate) use macos::DarwinDirectoryIdentity;

#[cfg(target_os = "macos")]
pub(crate) fn darwin_directory_identity(
    path: &Path,
) -> Result<DarwinDirectoryIdentity, String> {
    macos::directory_identity(path)
}

#[cfg(target_os = "macos")]
pub fn pick_folder(_owner: isize) -> Result<Option<PathBuf>, String> {
    macos::pick_folder()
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

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_identity_uses_volume_uuid_and_inode() {
        let root = unique("identity");
        let sibling = unique("identity-sibling");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::create_dir_all(&sibling).unwrap();
        let canonical = std::fs::canonicalize(&root).unwrap();
        let first = darwin_directory_identity(&canonical).unwrap();
        let second = darwin_directory_identity(&canonical).unwrap();
        assert_eq!(first, second);
        assert_eq!(first.canonical_path, canonical);
        assert_eq!(first.volume_uuid.len(), 36);
        assert!(first
            .volume_uuid
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit() || byte == b'-'));
        assert!(first.inode > 0);

        let other = darwin_directory_identity(&std::fs::canonicalize(&sibling).unwrap()).unwrap();
        assert_eq!(first.volume_uuid, other.volume_uuid);
        assert_ne!(first.inode, other.inode);

        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&sibling);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_binding_persists_volume_uuid_and_inode_across_reopen() {
        let db = unique("macos-binding.db");
        let folder = unique("macos-bound");
        std::fs::create_dir_all(&folder).unwrap();
        let canonical = validated_folder(&folder).unwrap();
        let expected = darwin_directory_identity(Path::new(&canonical)).unwrap();
        let expected_inode = expected.inode.to_string();
        let (bound_at_ms, stored) = {
            let mut store = Store::open(&db).unwrap();
            store.edit(Edit::Project { name: "Mac".into() }).unwrap();
            let bound = store.bind_project_folder(1, &canonical).unwrap();
            crate::engineering::verify_directory(
                &store,
                1,
                bound.bound_at_ms,
                Path::new(&canonical),
            )
            .unwrap();
            let stored: (Option<String>, Option<String>) = store
                .0
                .query_row(
                    "SELECT volume_id, directory_id FROM project_folders WHERE project_id=1",
                    [],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .unwrap();
            (bound.bound_at_ms, stored)
        };
        assert_eq!(stored.0.as_deref(), Some(expected.volume_uuid.as_str()));
        assert_eq!(stored.1.as_deref(), Some(expected_inode.as_str()));
        {
            let store = Store::open(&db).unwrap();
            let reopened: (Option<String>, Option<String>) = store
                .0
                .query_row(
                    "SELECT volume_id, directory_id FROM project_folders WHERE project_id=1",
                    [],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .unwrap();
            assert_eq!(reopened, stored);
            crate::engineering::verify_directory(&store, 1, bound_at_ms, Path::new(&canonical))
                .unwrap();
        }
        let _ = std::fs::remove_file(&db);
        let _ = std::fs::remove_dir_all(&folder);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_verify_directory_rejects_symlink_and_replaced_directory() {
        let db = unique("macos-verify.db");
        let root = unique("macos-verify");
        let moved = unique("macos-verify-moved");
        let alias = unique("macos-verify-alias");
        std::fs::create_dir_all(&root).unwrap();
        let canonical = std::fs::canonicalize(&root).unwrap();
        let canonical_text = canonical.to_str().unwrap().to_owned();
        std::os::unix::fs::symlink(&canonical, &alias).unwrap();
        assert!(darwin_directory_identity(&alias).is_err());

        let mut store = Store::open(&db).unwrap();
        store.edit(Edit::Project { name: "Mac".into() }).unwrap();
        let bound = store.bind_project_folder(1, &canonical_text).unwrap();
        crate::engineering::verify_directory(&store, 1, bound.bound_at_ms, &canonical).unwrap();

        store
            .0
            .execute(
                "UPDATE project_folders SET volume_id=NULL,directory_id=NULL WHERE project_id=1",
                [],
            )
            .unwrap();
        assert!(
            crate::engineering::verify_directory(&store, 1, bound.bound_at_ms, &canonical).is_err()
        );

        let via_link = store
            .bind_project_folder(1, alias.to_str().unwrap())
            .unwrap();
        let stored: (Option<String>, Option<String>) = store
            .0
            .query_row(
                "SELECT volume_id, directory_id FROM project_folders WHERE project_id=1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(stored, (None, None));
        assert!(crate::engineering::verify_directory(
            &store,
            1,
            via_link.bound_at_ms,
            &alias
        )
        .is_err());

        let bound = store.bind_project_folder(1, &canonical_text).unwrap();
        crate::engineering::verify_directory(&store, 1, bound.bound_at_ms, &canonical).unwrap();
        std::fs::rename(&canonical, &moved).unwrap();
        assert!(
            crate::engineering::verify_directory(&store, 1, bound.bound_at_ms, &canonical).is_err()
        );
        assert!(
            crate::engineering::verify_directory(&store, 1, bound.bound_at_ms, &moved).is_err()
        );
        std::os::unix::fs::symlink(&moved, &canonical).unwrap();
        assert!(
            crate::engineering::verify_directory(&store, 1, bound.bound_at_ms, &canonical).is_err()
        );
        std::fs::remove_file(&canonical).unwrap();
        std::fs::create_dir(&canonical).unwrap();
        assert!(
            crate::engineering::verify_directory(&store, 1, bound.bound_at_ms, &canonical).is_err()
        );

        drop(store);
        let _ = std::fs::remove_dir_all(&canonical);
        let _ = std::fs::remove_dir_all(&moved);
        let _ = std::fs::remove_file(&alias);
        let _ = std::fs::remove_file(&db);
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
