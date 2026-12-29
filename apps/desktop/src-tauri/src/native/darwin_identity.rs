//! Read-only Darwin identity primitives. Protocols own their separate record
//! formats, admission policy, cleanup authority and recovery requirements.
use super::darwin_session::{read_bsd_info, PinnedIdentity};
use serde::{Deserialize, Serialize};
use std::{fs::Metadata, io, os::unix::fs::MetadataExt, path::Path, time::UNIX_EPOCH};

const UNKNOWN: &str = "unsettled";
pub(crate) const LIMIT: u64 = 2048;
type Check<T> = Result<T, &'static str>;

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct FileId {
    dev: u64,
    pub(crate) ino: u64,
    pub(crate) created: u128,
}

pub(crate) fn identity(meta: &Metadata) -> Check<FileId> {
    let created = meta
        .created()
        .map_err(|_| UNKNOWN)?
        .duration_since(UNIX_EPOCH)
        .map_err(|_| UNKNOWN)?
        .as_nanos();
    if meta.ino() == 0 || created == 0 || meta.uid() != unsafe { libc::geteuid() } {
        return Err(UNKNOWN);
    }
    Ok(FileId {
        dev: meta.dev(),
        ino: meta.ino(),
        created,
    })
}

pub(crate) fn directory(root: &Path) -> Check<FileId> {
    let meta = root.symlink_metadata().map_err(|_| UNKNOWN)?;
    if !meta.is_dir()
        || meta.mode() & 0o022 != 0
        || root.canonicalize().map_err(|_| UNKNOWN)? != root
    {
        return Err(UNKNOWN);
    }
    identity(&meta)
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Stamp {
    pub(crate) file: FileId,
    pub(crate) size: u64,
    changed: (i64, i64),
    modified: (i64, i64),
}

pub(crate) fn stamp(meta: &Metadata) -> Check<Stamp> {
    if !meta.is_file() || meta.nlink() != 1 || meta.mode() & 0o7777 != 0o600 || meta.len() > LIMIT {
        return Err(UNKNOWN);
    }
    Ok(Stamp {
        file: identity(meta)?,
        size: meta.len(),
        changed: (meta.ctime(), meta.ctime_nsec()),
        modified: (meta.mtime(), meta.mtime_nsec()),
    })
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Process {
    pub(crate) pid: i32,
    pub(crate) start: (u64, u64),
}

impl Process {
    pub(crate) fn from(pinned: PinnedIdentity) -> Check<Self> {
        let p = Self {
            pid: pinned.pid,
            start: pinned.start,
        };
        if pinned.uid != unsafe { libc::geteuid() } || !p.valid() {
            return Err(UNKNOWN);
        }
        Ok(p)
    }
    pub(crate) fn current() -> Check<Self> {
        Self::from(read_bsd_info(std::process::id() as i32).map_err(|_| UNKNOWN)?)
    }
    pub(crate) fn valid(self) -> bool {
        self.pid > 1 && self.start.0 > 0 && self.start.1 < 1_000_000
    }
}

// ESRCH is the only affirmative evidence. A reused pid, EPERM or a failed
// group probe stays blocked. Signal zero cannot terminate any process.
pub(crate) fn absent(pid: i32) -> bool {
    pid > 1
        && unsafe { libc::kill(pid, 0) } == -1
        && io::Error::last_os_error().raw_os_error() == Some(libc::ESRCH)
}
