//! A pinned read capability for synthetic worktrees. No execution or writes.
use crate::Result;
use std::{
    ffi::OsString,
    fs::{File, OpenOptions},
    io::{Read, Seek},
    os::windows::{ffi::OsStringExt, fs::OpenOptionsExt, io::AsRawHandle},
    path::{Component, Path, PathBuf},
};
use windows_sys::Win32::Storage::FileSystem::*;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Workspace {
    pub root_id: (u32, u64),
    pub repository: String,
    pub sha: String,
    pub worktree: String,
    pub root: PathBuf,
    pub cwd: PathBuf,
    pub allow: Vec<PathBuf>,
    pub deny: Vec<PathBuf>,
}
pub(crate) fn relative(p: &Path) -> bool {
    let Some(s) = p.to_str() else { return false };
    !s.is_empty()
        && s.split(['\\', '/']).all(|x| {
            !x.is_empty()
                && x != "."
                && x != ".."
                && !x.ends_with(['.', ' '])
                && !x.contains([':', '*', '?', '"', '<', '>', '|'])
                && !x.eq_ignore_ascii_case(".git")
                && !x.chars().any(char::is_control)
        })
}
fn open_checked(p: &Path, dir: bool) -> Result<File> {
    // Never follow a final reparse point. Omit share-delete and share-write.
    let f = OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS)
        .open(p)?;
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    let mut name = vec![0u16; 32768];
    unsafe {
        if GetFileInformationByHandle(f.as_raw_handle(), &mut info) == 0
            || info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0
            || (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY != 0) != dir
            || (!dir
                && (info.nNumberOfLinks != 1 || GetFileType(f.as_raw_handle()) != FILE_TYPE_DISK))
        {
            return Err("untrusted file identity".into());
        }
        let n =
            GetFinalPathNameByHandleW(f.as_raw_handle(), name.as_mut_ptr(), name.len() as u32, 0)
                as usize;
        if n == 0 || n >= name.len() {
            return Err("unresolved handle".into());
        }
        let final_name = PathBuf::from(OsString::from_wide(&name[..n]));
        if final_name != p.canonicalize()? {
            return Err("path changed".into());
        }
    }
    Ok(f)
}
pub(crate) fn pin_root(root: &Path) -> Result<Vec<File>> {
    let mut parents = Vec::new();
    let mut cur = PathBuf::new();
    for c in root.components() {
        cur.push(c);
        match c {
            Component::Normal(x) if relative(Path::new(x)) => parents.push(open_checked(&cur, true)?),
            Component::RootDir | Component::Prefix(_) => {}
            _ => return Err("invalid root".into()),
        }
    }
    if parents.is_empty() || !root.is_absolute() {
        return Err("dedicated worktree root required".into());
    }
    Ok(parents)
}
pub struct PinnedRead {
    pub(super) workspace: Workspace,
    pub(super) target: PathBuf,
    _parents: Vec<File>,
    file: File,
}
pub(crate) fn directory_id(path: &Path) -> Result<(u32, u64)> {
    let handle = open_checked(path, true)?;
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    if unsafe { GetFileInformationByHandle(handle.as_raw_handle(), &mut info) } == 0 {
        return Err(std::io::Error::last_os_error().into());
    }
    Ok((
        info.dwVolumeSerialNumber,
        (u64::from(info.nFileIndexHigh) << 32) | u64::from(info.nFileIndexLow),
    ))
}
impl Workspace {
    pub(super) fn pin(&self, path: &Path) -> Result<PinnedRead> {
        if self.repository.trim().is_empty()
            || self.worktree.trim().is_empty()
            || self.sha.len() != 40
            || !self.sha.bytes().all(|b| b.is_ascii_hexdigit())
            || !self.root.is_absolute()
            || !matches!(self.root.components().next(),Some(Component::Prefix(x)) if matches!(x.kind(),std::path::Prefix::Disk(_)))
            || !relative(path)
            || !self.allow.iter().chain(&self.deny).all(|v| relative(v))
            || !self.allow.iter().any(|a| path.starts_with(a))
            || self.deny.iter().any(|d| {
                path.to_string_lossy()
                    .to_lowercase()
                    .replace('/', "\\")
                    .starts_with(&d.to_string_lossy().to_lowercase().replace('/', "\\"))
            })
        {
            return Err("workspace scope denied".into());
        }
        let mut parents = pin_root(&self.root)?;
        let mut cur = self.root.clone();
        if parents.is_empty() || self.cwd != self.root || directory_id(&self.root)? != self.root_id
        {
            return Err("dedicated worktree root required".into());
        }
        let root = self.root.canonicalize()?;
        let mut components = path.components().peekable();
        while let Some(c) = components.next() {
            cur.push(c);
            if components.peek().is_some() {
                parents.push(open_checked(&cur, true)?)
            }
        }
        let file = open_checked(&cur, false)?;
        if cur.canonicalize()? != root.join(path) {
            return Err("unexpected resolved path".into());
        }
        Ok(PinnedRead {
            workspace: self.clone(),
            target: path.into(),
            _parents: parents,
            file,
        })
    }
}
impl PinnedRead {
    pub(super) fn bytes(&mut self) -> Result<Vec<u8>> {
        self.file.rewind()?;
        let mut data = vec![];
        (&mut self.file).take(65537).read_to_end(&mut data)?;
        if data.len() > 65536 {
            return Err("fixture too large".into());
        }
        Ok(data)
    }
}
