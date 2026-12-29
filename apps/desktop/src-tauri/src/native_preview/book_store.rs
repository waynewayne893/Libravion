//! The SQLite workspace lease serializes application instances. Also bind
//! each ACP writer to the exact bytes it opened (including a missing file).
//! A crash may leave a staging file or a normalized UNKNOWN in memory. Neither
//! is permission to truncate, reconstruct or silently replace the ledger.
use super::*;
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Seek, Write};

pub(super) const CHANGED: &str =
    "本机会话记录已变化或未写完。请保留原文件和暂存记录，核对后重新打开。";
const DAMAGED: &str = "部分本机会话记录无法核验。仅可查看可辨认的历史，请保留原文件并核对备份。";

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Version {
    Missing,
    Stored([u8; 32]),
    Blocked,
}

pub(super) fn read(path: &Path) -> Result<Option<Vec<u8>>, String> {
    if path.parent().is_some_and(is_reparse) {
        return Err(CHANGED.into());
    }
    let Some(meta) = crate::updates::regular(path).map_err(|_| CHANGED)? else {
        return Ok(None);
    };
    let mut opts = OpenOptions::new();
    opts.read(true);
    #[cfg(target_os = "macos")]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::*;
        opts.share_mode(FILE_SHARE_READ)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    }
    let mut file = opts.open(path).map_err(|_| CHANGED)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let opened = file.metadata().map_err(|_| CHANGED)?;
        if !opened.is_file()
            || opened.nlink() != 1
            || (meta.dev(), meta.ino()) != (opened.dev(), opened.ino())
        {
            return Err(CHANGED.into());
        }
    }
    #[cfg(windows)]
    crate::updates::single_file(&file).map_err(|_| CHANGED)?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes).map_err(|_| CHANGED)?;
    if bytes.len() as u64 != meta.len() {
        return Err(CHANGED.into());
    }
    Ok(Some(bytes))
}

fn stamp(bytes: &[u8]) -> Version {
    Version::Stored(Sha256::digest(bytes).into())
}

impl Version {
    fn matches(self, path: &Path) -> bool {
        self != Self::Blocked
            && read(path).is_ok_and(|b| b.as_deref().map_or(Self::Missing, stamp) == self)
    }

    fn current(self, path: &Path) -> bool {
        matches!(path.with_extension("json.tmp").symlink_metadata(),
            Err(e) if e.kind() == io::ErrorKind::NotFound)
            && self.matches(path)
    }
}

pub(super) fn open(path: &Path) -> (Book, Version, Option<String>) {
    match read(path) {
        Ok(None) => (Book::default(), Version::Missing, None),
        Ok(Some(bytes)) => match parse_book(&bytes) {
            Ok(book) => (book, stamp(&bytes), None),
            Err(_) => (
                history(&bytes).unwrap_or_default(),
                Version::Blocked,
                Some(DAMAGED.into()),
            ),
        },
        Err(_) => (Book::default(), Version::Blocked, Some(CHANGED.into())),
    }
}

// Read-only salvage. Do not deserialize via Value, which would collapse
// duplicate keys. Account for aliases even on rows whose payload is broken.
// Unknown schema, unreadable identities or an ambiguous envelope fail closed.
fn history(bytes: &[u8]) -> Option<Book> {
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Envelope {
        schema: u32,
        sessions: Vec<Row>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Identity {
        id: String,
        agent: String,
        native_session_id: Option<String>,
    }
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Row {
        Record(Box<SessionRecord>),
        Damaged(Identity),
    }
    let Envelope { schema, sessions } = serde_json::from_slice(bytes).ok()?;
    let mut book = Book {
        schema,
        sessions: vec![],
    };
    session_lifecycle::validate_format(&book).ok()?;
    let mut ids = BTreeMap::new();
    let mut origins = BTreeMap::new();
    for row in &sessions {
        let (id, agent, sid) = match row {
            Row::Record(r) => (&r.id, &r.agent, &r.native_session_id),
            Row::Damaged(r) => (&r.id, &r.agent, &r.native_session_id),
        };
        *ids.entry(id.clone()).or_insert(0usize) += 1;
        if let Some(sid) = sid {
            *origins
                .entry((agent.clone(), sid.clone()))
                .or_insert(0usize) += 1;
        }
    }
    for item in sessions {
        let Row::Record(row) = item else { continue };
        let Some(sid) = &row.native_session_id else {
            continue;
        };
        if ids.get(&row.id) != Some(&1)
            || sid.trim().is_empty()
            || origins.get(&(row.agent.clone(), sid.clone())) != Some(&1)
            || PreviewAgent::from_key(&row.agent).is_none()
            || row
                .project_id
                .is_some_and(|p| p <= 0 || p > (1i64 << 53) - 1)
        {
            continue;
        }
        if let Ok(single) = validate_book(Book {
            schema,
            sessions: vec![*row],
        }) {
            book.sessions.extend(single.sessions);
        }
    }
    Some(book)
}

fn pre(error: impl ToString) -> PersistError {
    PersistError::PreRename(error.to_string())
}

// Verify via our open descriptor, without following a replaced pathname.
fn read_stage(file: &mut File, bytes: &[u8]) -> bool {
    let mut observed = Vec::new();
    file.rewind().is_ok()
        && file
            .take(bytes.len() as u64 + 1)
            .read_to_end(&mut observed)
            .is_ok()
        && observed == bytes
}

// Never delete or publish a different file substituted at the staging name.
fn same_stage(file: &File, tmp: &Path) -> bool {
    if !matches!(crate::updates::regular(tmp), Ok(Some(_))) {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let (Ok(a), Ok(b)) = (file.metadata(), tmp.symlink_metadata()) else {
            return false;
        };
        (a.dev(), a.ino()) == (b.dev(), b.ino()) && a.nlink() == 1
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT;
        let Ok(opened) = OpenOptions::new()
            .read(true)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
            .open(tmp)
        else {
            return false;
        };
        crate::updates::single_file(&opened)
            .is_ok_and(|id| crate::updates::single_file(file) == Ok(id))
    }
}

fn publish(
    path: &Path,
    bytes: &[u8],
    write: impl FnOnce(&mut File, &Path, &[u8]) -> io::Result<()>,
    rename: impl FnOnce(&Path, &Path) -> io::Result<()>,
    sync: impl FnOnce(&Path) -> io::Result<()>,
) -> Result<(), PersistError> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(pre)?;
        if is_reparse(parent) {
            return Err(pre(CHANGED));
        }
    }
    let tmp = path.with_extension("json.tmp");
    let mut options = OpenOptions::new();
    options.read(true).write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    // No cleanup on open failure. An existing name belongs to someone else.
    let mut file = options.open(&tmp).map_err(pre)?;
    let written = write(&mut file, &tmp, bytes);
    if !same_stage(&file, &tmp) {
        return Err(pre(CHANGED));
    }
    // A failed write may leave our own partial bytes. Once writing succeeded
    // a new payload at the same name must be kept for manual inspection.
    let failed_write = written.is_err();
    if !failed_write && !read_stage(&mut file, bytes) {
        return Err(pre(CHANGED));
    }
    if let Err(e) = written.and_then(|()| rename(&tmp, path)) {
        if same_stage(&file, &tmp) && (failed_write || read_stage(&mut file, bytes)) {
            let _ = fs::remove_file(&tmp);
        }
        return Err(pre(e));
    }
    drop(file);
    sync(path)
        .map_err(|e| PersistError::PostRenameDirSync(format!("sync preview state directory: {e}")))
}

fn replace(path: &Path, bytes: &[u8], version: Version) -> Result<(), PersistError> {
    publish(
        path,
        bytes,
        |file, _, bytes| {
            file.write_all(bytes)?;
            file.sync_all()
        },
        |tmp, dest| {
            // Holding the exclusive staging name excludes other cooperative
            // writers. A host that passed preflight earlier can still be stale.
            if !version.matches(dest) {
                return Err(io::Error::other(CHANGED));
            }
            fs::rename(tmp, dest)
        },
        sync_parent_dir,
    )
}

impl Host {
    pub(super) fn book_current(&self) -> bool {
        self.book_version
            .lock()
            .is_ok_and(|v| v.current(&self.book_path))
    }

    pub(super) fn persist_book(&self, book: &Book) -> Result<(), PersistError> {
        let mut version = self.book_version.lock().map_err(|_| pre(CHANGED))?;
        if !version.current(&self.book_path) {
            return Err(pre(CHANGED));
        }
        let bytes = serde_json::to_vec_pretty(book).map_err(pre)?;
        let save = || {
            #[cfg(test)]
            if let Some(hook) = &self.persist_hook {
                return hook(&self.book_path, book);
            }
            replace(&self.book_path, &bytes, *version)
        };
        let result = save();
        if result.is_ok() || result.as_ref().is_err_and(|e| e.is_post_rename()) {
            *version = stamp(&bytes);
        }
        result
    }
}

#[cfg(test)]
pub(super) fn persist_book(path: &Path, book: &Book) -> Result<(), PersistError> {
    let current = read(path).map_err(pre)?;
    replace(
        path,
        &serde_json::to_vec_pretty(book).map_err(pre)?,
        current.as_deref().map_or(Version::Missing, stamp),
    )
}

#[cfg(test)]
pub(super) fn persist_book_with(
    path: &Path,
    book: &Book,
    write: impl FnOnce(&Path, &[u8]) -> io::Result<()>,
    rename: impl FnOnce(&Path, &Path) -> io::Result<()>,
    sync: impl FnOnce(&Path) -> io::Result<()>,
) -> Result<(), PersistError> {
    publish(
        path,
        &serde_json::to_vec_pretty(book).map_err(pre)?,
        |_, p, b| write(p, b),
        rename,
        sync,
    )
}
