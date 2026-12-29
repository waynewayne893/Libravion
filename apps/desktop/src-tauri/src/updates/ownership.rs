//! Hold an application-level lease across startup, recovery renames and the
//! entire SQLite connection. SQLite's own lock only follows the original file.
use super::{state_path, Service, State, STATE_SCHEMA};
use rusqlite::{Connection, ErrorCode, OpenFlags};
use std::fs::{self, File};
use std::io::ErrorKind;
use std::path::Path;

const BUSY: &str = "工作区正在使用或无法独占打开。请保留数据，切换到已打开的窗口或稍后再试。";
const CHANGED: &str = "工作区或更新状态已变化，已停止启动并保留原有记录。";

pub(crate) struct WorkspaceOwner {
    // Keep this descriptor until AFTER SQLite closes. On Unix, closing even a
    // second descriptor to the inode can release the process's SQLite locks.
    pub(super) database: File,
    _lease: File,
    path: std::path::PathBuf,
}

#[cfg(unix)]
fn same_file(a: &fs::Metadata, b: &fs::Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    (a.dev(), a.ino()) == (b.dev(), b.ino())
}

// Use stat on Unix until the SQLite lock has actually been granted. Dropping
// a second descriptor on BUSY must not unlock an older, same-process writer.
// A Windows handle without FILE_SHARE_DELETE pins the original name.
pub(super) struct DatabaseIdentity {
    #[cfg(unix)]
    before: fs::Metadata,
    #[cfg(windows)]
    pinned: File,
}

impl DatabaseIdentity {
    pub(super) fn capture(path: &Path, fresh: bool) -> Result<Self, String> {
        if regular(path)?.is_none() {
            if !fresh {
                return Err(CHANGED.into());
            }
            fs::OpenOptions::new()
                .create_new(true)
                .write(true)
                .open(path)
                .map_err(|_| CHANGED)?;
        }
        #[cfg(unix)]
        let before = regular(path)?.ok_or(CHANGED)?;
        #[cfg(windows)]
        let pinned = {
            use std::os::windows::fs::OpenOptionsExt;
            use windows_sys::Win32::Storage::FileSystem::*;
            let file = fs::OpenOptions::new()
                .read(true)
                .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
                .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
                .open(path)
                .map_err(|_| CHANGED)?;
            single_file(&file)?;
            file
        };
        Ok(Self {
            #[cfg(unix)]
            before,
            #[cfg(windows)]
            pinned,
        })
    }

    pub(super) fn check(&self, path: &Path) -> Result<(), String> {
        let current = regular(path)?.ok_or(CHANGED)?;
        #[cfg(unix)]
        if !same_file(&self.before, &current) {
            return Err(CHANGED.into());
        }
        #[cfg(windows)]
        {
            let _ = current;
            single_file(&self.pinned)?;
        }
        Ok(())
    }

    pub(super) fn bind(self, path: &Path, lease: File) -> Result<WorkspaceOwner, String> {
        self.check(path)?;
        #[cfg(unix)]
        let database = File::open(path).map_err(|_| CHANGED)?;
        #[cfg(unix)]
        if !same_file(&self.before, &database.metadata().map_err(|_| CHANGED)?) {
            return Err(CHANGED.into());
        }
        #[cfg(windows)]
        let database = self.pinned;
        Ok(WorkspaceOwner {
            database,
            _lease: lease,
            path: path.into(),
        })
    }
}

#[cfg(windows)]
pub(crate) fn single_file(file: &File) -> Result<(u32, u32, u32), String> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::*;
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    // SAFETY: the File owns the live handle and info is writable for this call.
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0
        || info.dwFileAttributes & (FILE_ATTRIBUTE_REPARSE_POINT | FILE_ATTRIBUTE_DIRECTORY) != 0
        || info.nNumberOfLinks != 1
    {
        return Err(CHANGED.into());
    }
    Ok((info.dwVolumeSerialNumber, info.nFileIndexHigh, info.nFileIndexLow))
}

impl WorkspaceOwner {
    pub(crate) fn verify(&self) -> Result<(), String> {
        let dir = self.path.parent().ok_or(CHANGED)?;
        let parent = dir.symlink_metadata().map_err(|_| CHANGED)?;
        if !parent.is_dir() {
            return Err(CHANGED.into());
        }
        let current = regular(&self.path)?.ok_or(CHANGED)?;
        #[cfg(unix)]
        if !same_file(&parent, &self._lease.metadata().map_err(|_| CHANGED)?)
            || !same_file(&current, &self.database.metadata().map_err(|_| CHANGED)?)
        {
            return Err(CHANGED.into());
        }
        #[cfg(windows)]
        {
            let _ = current;
            single_file(&self.database)?;
        }
        Ok(())
    }
}

pub(super) fn compare_state(dir: &Path, expected: &State) -> Result<bool, String> {
    let disk = read_state(&state_path(dir))?;
    let exists = disk.is_some();
    if disk.unwrap_or_default() != *expected {
        return Err(CHANGED.into());
    }
    Ok(exists)
}

pub(crate) fn regular(path: &Path) -> Result<Option<fs::Metadata>, String> {
    match path.symlink_metadata() {
        Ok(meta) if meta.is_file() => {
            #[cfg(windows)]
            {
                use std::os::windows::fs::MetadataExt;
                if meta.file_attributes()
                    & windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT
                    != 0
                {
                    return Err(CHANGED.into());
                }
            }
            #[cfg(unix)]
            {
                use std::os::unix::fs::MetadataExt;
                if meta.nlink() != 1 {
                    return Err(CHANGED.into());
                }
            }
            Ok(Some(meta))
        }
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
        _ => Err(CHANGED.into()),
    }
}

pub(super) fn read_state(path: &Path) -> Result<Option<State>, String> {
    if regular(path)?.is_none() {
        return Ok(None);
    }
    let raw = fs::read(path).map_err(|_| CHANGED)?;
    let state = serde_json::from_slice::<State>(&raw)
        .ok()
        .filter(|s| s.schema == STATE_SCHEMA)
        .ok_or("更新状态损坏或无法识别，请保留原文件和备份。")?;
    Ok(Some(state))
}

impl Service {
    pub(super) fn check_startup_state(&self) -> Result<bool, String> {
        let loaded = self.inner.lock().map_err(|_| BUSY)?;
        compare_state(&self.updater_dir, &loaded.state)
    }

    pub(super) fn claim_workspace(&self, path: &Path) -> Result<(File, bool), String> {
        if path != self.workspace_dir.join("workspace.sqlite3")
            || self.workspace_dir != self.data_root.join("workspace-v1")
            || !self
                .workspace_dir
                .symlink_metadata()
                .is_ok_and(|m| m.is_dir())
        {
            return Err(CHANGED.into());
        }
        #[cfg(unix)]
        let lease = File::open(&self.workspace_dir).map_err(|_| BUSY)?;
        #[cfg(windows)]
        let lease = {
            use std::os::windows::fs::OpenOptionsExt;
            // Outside the durable payload. Never delete or replace a lock
            // file while contending with a previous process.
            let lock = self.workspace_dir.join("workspace.sqlite3-owner");
            regular(&lock)?;
            fs::OpenOptions::new()
                .read(true)
                .write(true)
                .create(true)
                .truncate(false)
                .share_mode(0)
                .custom_flags(windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT)
                .open(lock)
                .map_err(|_| BUSY)?
        };
        lease.try_lock().map_err(|_| BUSY)?;
        let recorded = self.check_startup_state()?;
        let file = regular(path)?;
        let mut sidecar = false;
        for suffix in ["-wal", "-shm", "-journal"] {
            sidecar |=
                regular(&path.with_file_name(format!("workspace.sqlite3{suffix}")))?.is_some();
        }
        if file.as_ref().is_none_or(|m| m.len() == 0)
            && self.pending_install()?.is_none()
            && (recorded
                || sidecar
                || self
                    .updater_dir
                    .join("snapshots")
                    .try_exists()
                    .map_err(|_| CHANGED)?
                || self.recovery_dir().try_exists().map_err(|_| CHANGED)?)
        {
            return Err(
                "已有工作区的数据库为空或缺失，已停止创建新库。请保留现场并核对备份。".into(),
            );
        }
        Ok((lease, file.is_none() && !recorded))
    }
}

pub(super) fn corruption(error: &rusqlite::Error) -> bool {
    matches!(
        error.sqlite_error_code(),
        Some(ErrorCode::DatabaseCorrupt | ErrorCode::NotADatabase)
    )
}

pub(super) fn missing_or_short(path: &Path) -> Result<bool, String> {
    Ok(regular(path)?.is_none_or(|m| m.len() < 100))
}

/// Check the old inode too, including a retry with a restore marker. An older
/// client may hold only SQLite's lock. Neither BUSY nor I/O errors are damage.
pub(super) fn intact_database(path: &Path) -> Result<bool, String> {
    let Some(meta) = regular(path)? else {
        return Ok(false);
    };
    let probe = || -> rusqlite::Result<()> {
        let db = Connection::open_with_flags(
            path,
            OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NOFOLLOW,
        )?;
        db.busy_timeout(std::time::Duration::ZERO)?;
        db.execute_batch("BEGIN EXCLUSIVE;")?;
        db.query_row("SELECT count(*) FROM sqlite_schema", [], |_| Ok(()))?;
        db.execute_batch("ROLLBACK")
    };
    match probe() {
        Ok(()) => Ok(meta.len() != 0),
        Err(error) if corruption(&error) => Ok(false),
        Err(_) => Err(BUSY.into()),
    }
}
