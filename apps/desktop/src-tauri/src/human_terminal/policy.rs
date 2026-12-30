//! All process and directory choices originate in the host. A project pin
//! confines initial cwd selection, not the powers of an interactive shell.
use super::*;
use crate::{mac_desktop, project_context::safe_text, project_folder, provider_stats};
use security_framework::os::macos::code_signing::{Flags, SecRequirement, SecStaticCode};
use std::{
    fs::{File, OpenOptions},
    os::{
        fd::AsRawFd,
        unix::fs::{MetadataExt, OpenOptionsExt},
    },
    path::{Path, PathBuf},
};
use system_configuration::core_foundation::url::CFURL;

pub(super) const SHELL: &str = "/bin/bash";

// Human PTY is a distinct macOS release decision. Neither a chat consent,
// a diagnostic build, an IPC argument nor an environment variable grants it.
// Until the execution and residual-process policy is explicitly reviewed and
// admitted, do not produce a launch permit, even after a native click.
const REVIEWED_HUMAN_PTY: bool = false;

pub(super) fn restriction(core: &Core) -> Option<&'static str> {
    if provider_stats::no_provider_mode() || mac_desktop::temporary_webview() {
        Some("offline")
    } else if !REVIEWED_HUMAN_PTY
        || cfg!(any(
            test,
            debug_assertions,
            b4_tier1a_probe,
            h1_handshake_probe,
            b1_ui_fixture
        ))
        || mac_desktop::root() != Some(core.data_root.as_path())
        || !ordinary_identity()
    {
        Some("restricted")
    } else {
        None
    }
}

pub(super) fn require(core: &Core) -> Ipc<()> {
    match restriction(core) {
        Some(reason) => Err(reason.into()),
        None => Ok(()),
    }
}

pub(crate) fn ordinary_identity() -> bool {
    // SAFETY: these queries take no arguments or pointers.
    unsafe {
        libc::geteuid() != 0
            && libc::getuid() == libc::geteuid()
            && libc::getgid() == libc::getegid()
    }
}

fn local(file: &File, flags: u32) -> bool {
    let mut volume = std::mem::MaybeUninit::<libc::statfs>::uninit();
    let required = libc::MNT_LOCAL as u32 | flags;
    // SAFETY: fstatfs initializes the output structure on success.
    unsafe {
        libc::fstatfs(file.as_raw_fd(), volume.as_mut_ptr()) == 0
            && volume.assume_init().f_flags & required == required
    }
}

pub(crate) fn verify_shell() -> Result<(u64, u64)> {
    let path = Path::new(SHELL);
    let shell = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW_ANY | libc::O_NONBLOCK)
        .open(path)?;
    let meta = shell.metadata()?;
    if !meta.is_file()
        || meta.uid() != 0
        || meta.mode() & 0o6022 != 0
        || meta.mode() & 0o001 == 0
        || !local(&shell, libc::MNT_RDONLY as u32)
        || !project_folder::pinned_path_is(&shell, path)
    {
        return Err("系统终端身份无法核验".into());
    }
    let url = CFURL::from_path(path, false).ok_or("无效系统路径")?;
    let code = SecStaticCode::from_path(&url, Flags::NONE)?;
    let requirement: SecRequirement = "anchor apple".parse()?;
    code.check_validity(
        Flags::NO_NETWORK_ACCESS | Flags::STRICT_VALIDATE,
        &requirement,
    )?;
    Ok((meta.dev(), meta.ino()))
}

pub(crate) struct Directory {
    pub file: File,
    pub path: PathBuf,
    pub project: i64,
    pub bound: i64,
}

impl Directory {
    pub fn open(db: &Store, project: i64, bound: Option<i64>, data_root: &Path) -> Result<Self> {
        selected(db, project)?;
        let folder = db.project_folder(project)?.ok_or("目录未绑定")?;
        let path = PathBuf::from(&folder.canonical_path);
        safe_text(&folder.canonical_path, libc::PATH_MAX as usize)?;
        if !valid_id(project)
            || !(0..=MAX_SAFE).contains(&folder.bound_at_ms)
            || bound.is_some_and(|expected| expected != folder.bound_at_ms)
            || !path.is_absolute()
            || path.parent().is_none()
            || path.starts_with(data_root)
            || data_root.starts_with(&path)
            || std::env::var_os("HOME").is_some_and(|home| Path::new(&home) == path)
            || path.iter().any(|part| {
                matches!(
                    part.to_string_lossy().to_ascii_lowercase().as_str(),
                    ".git"
                        | ".ssh"
                        | ".aws"
                        | ".gnupg"
                        | ".config"
                        | ".kube"
                        | ".codex"
                        | ".libravion"
                        | ".env"
                        | ".claude"
                        | ".gemini"
                        | ".cursor"
                        | ".docker"
                        | ".azure"
                        | ".gcloud"
                        | "keychains"
                        | "keychain"
                )
            })
        {
            return Err("请核对项目目录".into());
        }
        let file = project_folder::pinned_directory(db, &folder)?;
        let dir = Self {
            file,
            path,
            project,
            bound: folder.bound_at_ms,
        };
        if !dir.valid() {
            return Err("请检查本地目录所有者和权限".into());
        }
        Ok(dir)
    }

    pub fn valid(&self) -> bool {
        let Ok(meta) = self.file.metadata() else {
            return false;
        };
        meta.is_dir()
            && meta.uid() == unsafe { libc::geteuid() }
            && meta.mode() & 0o022 == 0
            && local(&self.file, 0)
            && project_folder::pinned_path_is(&self.file, &self.path)
    }

    pub fn recheck(&self, db: &Store, data_root: &Path) -> Result<()> {
        let fresh = Self::open(db, self.project, Some(self.bound), data_root)?;
        let (a, b) = (self.file.metadata()?, fresh.file.metadata()?);
        if self.path != fresh.path || (a.dev(), a.ino()) != (b.dev(), b.ino()) || !self.valid() {
            return Err("项目目录身份已改变".into());
        }
        Ok(())
    }
}

pub(super) fn selected(db: &Store, project: i64) -> Result<()> {
    db.0.query_row(
        "SELECT 1 FROM selection WHERE id=1 AND project=?1",
        [project],
        |_| Ok(()),
    )?;
    Ok(())
}

pub(super) fn line(text: &str) -> Ipc<()> {
    if text.len() > 2048
        || text
            .chars()
            .any(|c| c.is_control() || matches!(c, '\u{200c}' | '\u{200d}'))
        || (!text.is_empty() && safe_text(text, 2048).is_err())
    {
        return Err("invalidInput".into());
    }
    Ok(())
}
