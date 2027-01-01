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
enum Tag {
    Missing,
    Stored([u8; 32]),
    Blocked,
}

pub(super) struct Version {
    tag: Tag,
    original: Option<Box<[u8]>>,
}

// Retain at most one small, already validated image per open host. A large
// ledger uses only its digest. Never retain a damaged or partial image.
const EXACT_LIMIT: usize = 8 * 1024 * 1024;

impl Version {
    fn stored(bytes: Vec<u8>) -> Self {
        Self {
            tag: stamp(&bytes),
            original: (bytes.len() <= EXACT_LIMIT).then(|| bytes.into_boxed_slice()),
        }
    }

    fn unverified(tag: Tag) -> Self {
        Self {
            tag,
            original: None,
        }
    }
}

fn checked_file(path: &Path) -> Result<Option<(File, u64)>, String> {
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
    let file = opts.open(path).map_err(|_| CHANGED)?;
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
    Ok(Some((file, meta.len())))
}

pub(super) fn read(path: &Path) -> Result<Option<Vec<u8>>, String> {
    let Some((mut file, len)) = checked_file(path)? else {
        return Ok(None);
    };
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes).map_err(|_| CHANGED)?;
    if bytes.len() as u64 != len {
        return Err(CHANGED.into());
    }
    Ok(Some(bytes))
}

fn stamp(bytes: &[u8]) -> Tag {
    Tag::Stored(Sha256::digest(bytes).into())
}

// Read the checked descriptor through EOF every time, including on short
// reads. Neither metadata nor an earlier successful poll establishes equality.
fn read_chunks(
    mut file: impl Read,
    mut remaining: u64,
    mut take: impl FnMut(&[u8]),
) -> io::Result<()> {
    let mut buf = vec![0; remaining.clamp(1, 512 * 1024) as usize];
    loop {
        let n = match file.read(&mut buf) {
            Ok(0) if remaining == 0 => return Ok(()),
            Ok(0) => return Err(io::ErrorKind::UnexpectedEof.into()),
            Ok(n) => n,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(e),
        };
        remaining = remaining
            .checked_sub(n as u64)
            .ok_or(io::ErrorKind::InvalidData)?;
        take(&buf[..n]);
    }
}

fn read_stamp(file: impl Read, len: u64) -> io::Result<Tag> {
    let mut digest = Sha256::new();
    read_chunks(file, len, |chunk| digest.update(chunk))?;
    Ok(Tag::Stored(digest.finalize().into()))
}

fn read_equal(file: impl Read, len: u64, mut original: &[u8]) -> io::Result<bool> {
    if original.len() as u64 != len {
        return Ok(false);
    }
    let mut equal = true;
    read_chunks(file, len, |chunk| {
        let (head, rest) = original.split_at(chunk.len());
        equal &= head == chunk;
        original = rest;
    })?;
    Ok(equal)
}

#[cfg(test)]
mod version_tests {
    use super::*;

    #[test]
    fn bounded_reads_cover_the_exact_ledger_including_the_last_byte() {
        struct Short<'a> {
            tail: &'a [u8],
            interrupt: bool,
        }
        impl Read for Short<'_> {
            fn read(&mut self, dst: &mut [u8]) -> io::Result<usize> {
                assert!(dst.len() <= 512 * 1024);
                if std::mem::take(&mut self.interrupt) {
                    return Err(io::ErrorKind::Interrupted.into());
                }
                let n = dst.len().min(997);
                self.tail.read(&mut dst[..n])
            }
        }
        for len in [0, 1, 65536, 524287, 524288, 524289, 1048589] {
            let bytes: Vec<_> = (0..len).map(|i| (i % 251) as u8).collect();
            let expected = stamp(&bytes);
            let reader = Short {
                tail: &bytes,
                interrupt: true,
            };
            assert!(read_stamp(reader, len).unwrap() == expected);
            assert!(read_stamp(bytes.as_slice(), len + 1).is_err());
            if len != 0 {
                assert!(read_stamp(bytes.as_slice(), len - 1).is_err());
                let mut changed = bytes;
                *changed.last_mut().unwrap() ^= 1;
                assert!(read_stamp(changed.as_slice(), len).unwrap() != expected);
            }
        }
    }

    #[test]
    fn a_failed_read_is_not_the_end_of_an_unchanged_file() {
        struct Fault;
        impl Read for Fault {
            fn read(&mut self, _: &mut [u8]) -> io::Result<usize> {
                Err(io::ErrorKind::PermissionDenied.into())
            }
        }
        assert!(read_stamp(b"ledger".as_slice().chain(Fault), 6).is_err());
        assert!(read_equal(b"ledger".as_slice().chain(Fault), 6, b"ledger").is_err());
    }

    #[test]
    fn exact_read_checks_every_chunk_and_the_declared_file_size() {
        let original = vec![123u8; 1024 * 1024 + 1];
        let len = original.len() as u64;
        let eq = |file: &[u8], n| read_equal(file, n, &original).unwrap_or(false);
        assert!(eq(&original, len));
        assert!(!eq(&original[1..], len));
        assert!(!eq(&original[1..], len - 1));
        assert!(!eq(&original, len + 1));
        assert!(!eq(&original, len - 1));
        assert!(read_equal(&[][..], 0, &[]).unwrap());
        assert!(!read_equal(&original[..], 0, &[]).unwrap_or(false));
        for i in [0, 524287, 524288, 524289, original.len() - 1] {
            let mut changed = original.clone();
            changed[i] ^= 1;
            assert!(!eq(&changed, len));
        }
    }

    #[test]
    fn small_opened_versions_keep_one_exact_image_and_all_writes_keep_the_digest() {
        for len in [0, EXACT_LIMIT, EXACT_LIMIT + 1] {
            let bytes = vec![42; len];
            let tag = stamp(&bytes);
            let version = Version::stored(bytes);
            assert!(version.tag == tag);
            assert_eq!(version.original.is_some(), len <= EXACT_LIMIT);
        }
    }
}

impl Tag {
    fn matches(self, path: &Path, original: Option<&[u8]>) -> bool {
        if self == Self::Blocked {
            return false;
        }
        match checked_file(path) {
            Ok(None) => self == Self::Missing,
            Ok(Some((file, len))) => match (self, original) {
                (Self::Stored(_), Some(bytes)) => read_equal(file, len, bytes).unwrap_or(false),
                _ => read_stamp(file, len).is_ok_and(|v| v == self),
            },
            Err(_) => false,
        }
    }

    fn current(self, path: &Path, original: Option<&[u8]>) -> bool {
        matches!(path.with_extension("json.tmp").symlink_metadata(),
            Err(e) if e.kind() == io::ErrorKind::NotFound)
            && self.matches(path, original)
    }
}

pub(super) fn open(path: &Path) -> (Book, Version, Option<String>) {
    match read(path) {
        Ok(None) => (Book::default(), Version::unverified(Tag::Missing), None),
        Ok(Some(bytes)) => match parse_book(&bytes) {
            Ok(book) => (book, Version::stored(bytes), None),
            Err(_) => (
                history(&bytes).unwrap_or_default(),
                Version::unverified(Tag::Blocked),
                Some(DAMAGED.into()),
            ),
        },
        Err(_) => (
            Book::default(),
            Version::unverified(Tag::Blocked),
            Some(CHANGED.into()),
        ),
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
        // Whole-file ambiguity must be checked before validating each
        // survivor against the same format rules as a normal open.
        if ids.get(&row.id) != Some(&1)
            || origins.get(&(row.agent.clone(), sid.clone())) != Some(&1)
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

fn replace(path: &Path, bytes: &[u8], version: Tag) -> Result<(), PersistError> {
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
            if !version.matches(dest, None) {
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
            .is_ok_and(|v| v.tag.current(&self.book_path, v.original.as_deref()))
    }

    pub(super) fn persist_book(&self, book: &Book) -> Result<(), PersistError> {
        let mut version = self.book_version.lock().map_err(|_| pre(CHANGED))?;
        // Both write preflight and the final check under the staging name
        // always re-hash. The optional exact image is only for observation.
        if !version.tag.current(&self.book_path, None) {
            return Err(pre(CHANGED));
        }
        let bytes = serde_json::to_vec_pretty(book).map_err(pre)?;
        let save = || {
            #[cfg(test)]
            if let Some(hook) = &self.persist_hook {
                return hook(&self.book_path, book);
            }
            replace(&self.book_path, &bytes, version.tag)
        };
        let result = save();
        if result.is_ok() || result.as_ref().is_err_and(|e| e.is_post_rename()) {
            *version = Version::stored(bytes);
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
        current.as_deref().map_or(Tag::Missing, stamp),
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
