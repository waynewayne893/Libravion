//! macOS only. Each child is opened by one checked component relative to
//! a verified open directory. Neither preview nor import creates anything.
//! Export never truncates an existing file. Darwin's exclusive rename or
//! atomic exchange keeps the original inode, including changes by an editor.
use super::*;
use std::{
    ffi::{CStr, CString, OsStr},
    fs::{File, Metadata},
    io::{self, Read, Write},
    os::{
        fd::{AsRawFd, FromRawFd},
        unix::{ffi::OsStrExt, fs::MetadataExt},
    },
    path::{Path, PathBuf},
};

#[path = "file_reference.rs"]
pub(in crate::project_context) mod file_reference;

pub(super) const MAX_FILE: usize = 256 * 1024;
const DIR: &CStr = c".libravion";
const FILE: &CStr = c"CONTEXT.md";
const UNSAFE: &str =
    "请核对本地项目目录与 CONTEXT.md 的所有者、权限和链接。仅支持本人的普通文件与目录。";
const NOT_BOUND: &str = "请在项目的「本地文件夹」中选择目录，然后刷新项目记录。";
const WRITE_ERROR: &str = "未能安全确认导出结果，请检查 .libravion 中的原文件和备份，再重新预览。";

pub(super) fn backup_name(ticket: &str) -> Result<String> {
    // A native one-use ticket supplies a collision-resistant name. Never
    // accept a path from a caller, including on confirmation.
    if ticket.len() != 48 || !ticket.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err(CHANGED.into());
    }
    Ok(format!(
        "CONTEXT.{}.bak",
        &hex_digest(ticket.as_bytes())[..16]
    ))
}

pub(super) struct Root {
    pub(super) binding: String,
    file: File,
    path: PathBuf,
}

#[derive(Serialize, PartialEq, Eq)]
struct Contents {
    identity: (u64, i64, i64, u64),
    digest: String,
    text: String,
}

#[derive(Serialize, PartialEq, Eq)]
pub(super) struct Snapshot {
    directory: Option<u64>,
    file: Option<Contents>,
}

impl Snapshot {
    pub(super) fn text(&self) -> Option<&str> {
        self.file.as_ref().map(|f| f.text.as_str())
    }

    pub(super) fn required(&self) -> Result<&str> {
        self.text().ok_or_else(|| {
            "未找到 .libravion/CONTEXT.md。请先导出记录或在项目中准备该文件。".into()
        })
    }

    pub(super) fn digest(&self) -> Result<&str> {
        self.file
            .as_ref()
            .map(|f| f.digest.as_str())
            .ok_or_else(|| CHANGED.into())
    }
}

fn verified(file: &File, path: &Path, dir: bool) -> Result<Metadata> {
    let meta = file.metadata()?;
    // SAFETY: geteuid takes no pointers. F_GETPATH writes at most PATH_MAX
    // bytes and returns zero on success. Avoid reading past the fixed buffer.
    if meta.uid() != unsafe { libc::geteuid() }
        || meta.mode() & 0o022 != 0
        || if dir {
            !meta.is_dir()
        } else {
            !meta.is_file() || meta.nlink() != 1
        }
    {
        return Err(UNSAFE.into());
    }
    let mut buffer = [0u8; libc::PATH_MAX as usize];
    if unsafe { libc::fcntl(file.as_raw_fd(), libc::F_GETPATH, buffer.as_mut_ptr()) } != 0 {
        return Err(UNSAFE.into());
    }
    let bytes = CStr::from_bytes_until_nul(&buffer)
        .map_err(|_| UNSAFE)?
        .to_bytes();
    if OsStr::from_bytes(bytes) != path.as_os_str() {
        return Err(CHANGED.into());
    }
    Ok(meta)
}

fn child(parent: &File, name: &CStr, dir: bool) -> Result<Option<File>> {
    // Inspect the leaf without opening a device or FIFO. Recheck the opened
    // object's identity, type, owner, links and actual path before any read.
    let mut info = std::mem::MaybeUninit::<libc::stat>::uninit();
    if unsafe {
        libc::fstatat(
            parent.as_raw_fd(),
            name.as_ptr(),
            info.as_mut_ptr(),
            libc::AT_SYMLINK_NOFOLLOW,
        )
    } != 0
    {
        return if io::Error::last_os_error().kind() == io::ErrorKind::NotFound {
            Ok(None)
        } else {
            Err(UNSAFE.into())
        };
    }
    // SAFETY: the successful fstatat call initialized the entire stat value.
    let info = unsafe { info.assume_init() };
    if info.st_mode & libc::S_IFMT != if dir { libc::S_IFDIR } else { libc::S_IFREG }
        || info.st_dev as u64 != parent.metadata()?.dev()
        || (!dir && info.st_nlink != 1)
    {
        return Err(UNSAFE.into());
    }
    let flags = libc::O_RDONLY
        | libc::O_NOFOLLOW
        | libc::O_CLOEXEC
        | libc::O_NONBLOCK
        | if dir { libc::O_DIRECTORY } else { 0 };
    // SAFETY: the parent descriptor and NUL-terminated name outlive the call.
    let fd = unsafe { libc::openat(parent.as_raw_fd(), name.as_ptr(), flags) };
    if fd < 0 {
        return Err(UNSAFE.into());
    }
    // SAFETY: openat returned an owned descriptor.
    let file = unsafe { File::from_raw_fd(fd) };
    let metadata = file.metadata()?;
    if metadata.dev() != info.st_dev as u64 || metadata.ino() != info.st_ino {
        return Err(UNSAFE.into());
    }
    Ok(Some(file))
}

fn identity(meta: &Metadata) -> (u64, i64, i64, u64) {
    (meta.ino(), meta.mtime(), meta.mtime_nsec(), meta.len())
}

fn read_file(file: &File, path: &Path) -> Result<Contents> {
    let before = verified(file, path, false)?;
    if before.len() > MAX_FILE as u64 {
        return Err("CONTEXT.md 超过 256 KiB，请拆分后重试。".into());
    }
    let mut text = String::new();
    file.take(MAX_FILE as u64 + 1)
        .read_to_string(&mut text)
        .map_err(|_| "无法读取 CONTEXT.md，请确认它是 UTF-8 文本。")?;
    if identity(&before) != identity(&verified(file, path, false)?)
        || text.len() as u64 != before.len()
    {
        return Err(CHANGED.into());
    }
    // Empty files still exist and require an explicit overwrite and backup.
    if !text.is_empty() {
        crate::project_context::safety::sectioned(&text, MAX_FILE)?;
    }
    Ok(Contents {
        identity: identity(&before),
        digest: hex_digest(text.as_bytes()),
        text,
    })
}

impl Root {
    pub(super) fn open(db: &Store, project: i64, bound: Option<i64>) -> Result<Self> {
        let folder = db.project_folder(project)?.ok_or(NOT_BOUND)?;
        if bound.is_some_and(|v| v != folder.bound_at_ms) {
            return Err(CHANGED.into());
        }
        safe_text(&folder.canonical_path, 32767)?;
        let path = PathBuf::from(&folder.canonical_path);
        if path.parent().is_none()
            || std::env::var_os("HOME").is_some_and(|h| Path::new(&h) == path)
            || path.iter().any(|part| {
                matches!(
                    part.to_string_lossy().to_ascii_lowercase().as_str(),
                    ".git"
                        | ".ssh"
                        | ".aws"
                        | ".gnupg"
                        | ".codex"
                        | ".libravion"
                        | ".env"
                        | ".claude"
                        | ".cursor"
                        | ".gemini"
                        | ".kube"
                        | ".docker"
                        | "keychains"
                )
            })
        {
            return Err(UNSAFE.into());
        }
        let file = crate::project_folder::pinned_directory(db, &folder).map_err(|_| CHANGED)?;
        let meta = verified(&file, &path, true)?;
        let mut volume = std::mem::MaybeUninit::<libc::statfs>::uninit();
        // SAFETY: fstatfs initializes the supplied buffer on success only.
        if unsafe { libc::fstatfs(file.as_raw_fd(), volume.as_mut_ptr()) } != 0
            || unsafe { volume.assume_init() }.f_flags & libc::MNT_LOCAL as u32 == 0
        {
            return Err(UNSAFE.into());
        }
        let binding = digest(&(
            project,
            folder.bound_at_ms,
            &path,
            meta.ino(),
            crate::project_folder::volume_uuid_from_file(&file)?,
        ))?;
        Ok(Self {
            binding,
            file,
            path,
        })
    }

    pub(super) fn recheck(&self) -> Result<()> {
        verified(&self.file, &self.path, true)?;
        Ok(())
    }

    fn directory(&self) -> Result<Option<File>> {
        self.recheck()?;
        let dir = child(&self.file, DIR, true)?;
        if let Some(file) = &dir {
            verified(file, &self.path.join(".libravion"), true)?;
        }
        Ok(dir)
    }

    pub(super) fn read(&self) -> Result<Snapshot> {
        let Some(dir) = self.directory()? else {
            return Ok(Snapshot {
                directory: None,
                file: None,
            });
        };
        let file = child(&dir, FILE, false)?
            .map(|f| read_file(&f, &self.path.join(".libravion/CONTEXT.md")))
            .transpose()?;
        let directory = Some(verified(&dir, &self.path.join(".libravion"), true)?.ino());
        Ok(Snapshot { directory, file })
    }

    pub(super) fn write(&self, expected: &Snapshot, text: &str, backup: &str) -> Result<()> {
        self.recheck()?;
        if expected.directory.is_none() {
            // SAFETY: exclusive mkdirat fails if any child took this name.
            if unsafe { libc::mkdirat(self.file.as_raw_fd(), DIR.as_ptr(), 0o700) } != 0 {
                return Err(CHANGED.into());
            }
            self.file.sync_all().map_err(|_| WRITE_ERROR)?;
        }
        let dir = self.directory()?.ok_or(CHANGED)?;
        let path = self.path.join(".libravion");
        let inode = dir.metadata()?.ino();
        if expected.directory.is_some_and(|id| id != inode) {
            return Err(CHANGED.into());
        }
        let old = child(&dir, FILE, false)?;
        if old.is_some() != expected.file.is_some() {
            return Err(CHANGED.into());
        }
        if let Some(old) = &old {
            let metadata = verified(old, &path.join("CONTEXT.md"), false)?;
            // Honor read-only documents even if directory permissions would
            // permit replacing them. Do not wait on an editor's exclusive lock.
            if metadata.mode() & 0o200 == 0
                || unsafe { libc::flock(old.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } != 0
            {
                return Err("原文件只读或正在使用，请先检查文件状态。".into());
            }
        }
        let check = || -> Result<()> {
            self.recheck()?;
            if verified(&dir, &path, true)?.ino() != inode {
                return Err(CHANGED.into());
            }
            let current = child(&dir, FILE, false)?
                .map(|f| read_file(&f, &path.join("CONTEXT.md")))
                .transpose()?;
            if current != expected.file {
                return Err(CHANGED.into());
            }
            Ok(())
        };
        check()?;
        let name = CString::new(backup).map_err(|_| CHANGED)?;
        let flags =
            libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL | libc::O_CLOEXEC | libc::O_NOFOLLOW;
        // SAFETY: name is generated by backup_name; never a caller's path.
        let fd =
            unsafe { libc::openat(dir.as_raw_fd(), name.as_ptr(), flags, 0o600 as libc::c_int) };
        if fd < 0 {
            return Err(WRITE_ERROR.into());
        }
        // SAFETY: openat created this new descriptor exclusively.
        let mut staged = unsafe { File::from_raw_fd(fd) };
        verified(&staged, &path.join(backup), false)?;
        staged.write_all(text.as_bytes()).map_err(|_| WRITE_ERROR)?;
        staged.sync_all().map_err(|_| WRITE_ERROR)?;
        let fresh = child(&dir, &name, false)?.ok_or(WRITE_ERROR)?;
        if read_file(&fresh, &path.join(backup))?.text != text {
            return Err(WRITE_ERROR.into());
        }
        check()?;
        verified(&staged, &path.join(backup), false)?;
        let flags = if expected.file.is_some() {
            libc::RENAME_SWAP
        } else {
            libc::RENAME_EXCL
        };
        // SAFETY: both names are single components on the same pinned fd.
        // Never fall back to replacing rename, truncation or an unlink. If a
        // race is detected, retain both inodes for recovery and report it.
        if unsafe {
            libc::renameatx_np(
                dir.as_raw_fd(),
                name.as_ptr(),
                dir.as_raw_fd(),
                FILE.as_ptr(),
                flags,
            )
        } != 0
        {
            return Err(WRITE_ERROR.into());
        }
        let verify = || -> Result<()> {
            dir.sync_all()?;
            verified(&staged, &path.join("CONTEXT.md"), false)?;
            let result = self.read()?;
            if result.directory != Some(inode) || result.text() != Some(text) {
                return Err(CHANGED.into());
            }
            let original = child(&dir, &name, false)?
                .map(|f| read_file(&f, &path.join(backup)))
                .transpose()?;
            if original != expected.file {
                return Err(CHANGED.into());
            }
            Ok(())
        };
        verify().map_err(|_| WRITE_ERROR.into())
    }
}
