//! Restore no authority from a former process. A stale record can only be
//! retired on explicit request, after read-only exit evidence or a new boot.
//! No resource name, file path, tool data or arguments go into the record.
use super::{Check, ACTIVE};
use crate::native::darwin_identity::{
    absent, directory, identity, stamp, FileId, Process, Stamp, LIMIT,
};
use crate::native::darwin_session::{
    boot_session_uuid, probe_pgrp_empty, read_bsd_info, valid_boot_uuid, PinnedIdentity,
};
use crate::native_preview::sync_parent_dir;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    ffi::CString,
    fs::{self, File, OpenOptions},
    io::{self, Write},
    os::unix::{
        ffi::OsStrExt,
        fs::{FileExt, OpenOptionsExt},
    },
    path::{Path, PathBuf},
};

const UNKNOWN: &str = "unsettled";
const LEGACY: &str = ".mcp-inspection-reboot-witness";

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
enum Evidence {
    // The child is a session and process-group leader, verified at the
    // exec barrier. The restricted MCP profile forbids forking.
    Leader(Process),
    // Build 442 wrote an empty file. Do not infer its boot or owner from
    // timestamps. Pin the exact file now and require a subsequent reboot.
    Legacy(Stamp),
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Record {
    version: u8,
    root: FileId,
    file: FileId,
    boot: String,
    uid: u32,
    owner: Process,
    evidence: Evidence,
}

impl Record {
    fn bytes(&self) -> Check<Vec<u8>> {
        let mut bytes = serde_json::to_vec(self).map_err(|_| UNKNOWN)?;
        let digest = Sha256::digest(&bytes);
        bytes.extend_from_slice(&digest);
        if bytes.len() as u64 > LIMIT {
            return Err(UNKNOWN);
        }
        Ok(bytes)
    }

    fn read(raw: &[u8], root: FileId, file: FileId) -> Check<Self> {
        let payload = raw
            .get(..raw.len().checked_sub(32).ok_or(UNKNOWN)?)
            .ok_or(UNKNOWN)?;
        let record: Self = serde_json::from_slice(payload).map_err(|_| UNKNOWN)?;
        if record.version != 1
            || record.root != root
            || record.file != file
            || record.uid != unsafe { libc::geteuid() }
            || !valid_boot_uuid(&record.boot)
            || record.boot != record.boot.to_ascii_lowercase()
            || !record.owner.valid()
            || record.bytes()? != raw
        {
            return Err(UNKNOWN);
        }
        if let Evidence::Leader(p) = record.evidence {
            if !p.valid() || p.pid == record.owner.pid {
                return Err(UNKNOWN);
            }
        }
        Ok(record)
    }
}

// Keep the open inode exclusively locked from publication to normal cleanup,
// or from recovery inspection until archival. Never follow a replacement.
pub(super) struct Marker {
    file: File,
    path: PathBuf,
    stamp: Stamp,
}

impl Marker {
    pub(super) fn arm(root: &Path, child: PinnedIdentity) -> Check<Self> {
        if child.ppid != std::process::id() as i32
            || child.pgid != child.pid
            || read_bsd_info(child.pid).map_err(|_| UNKNOWN)? != child
        {
            return Err(UNKNOWN);
        }
        Self::write(root, ACTIVE, Evidence::Leader(Process::from(child)?))
    }

    fn write(root: &Path, name: &str, evidence: Evidence) -> Check<Self> {
        let dir = directory(root)?;
        let path = root.join(name);
        let mut tmp = tempfile::Builder::new()
            .prefix(".mcp-")
            .tempfile_in(root)
            .map_err(|_| UNKNOWN)?;
        tmp.as_file().try_lock().map_err(|_| UNKNOWN)?;
        let record = Record {
            version: 1,
            root: dir,
            file: identity(&tmp.as_file().metadata().map_err(|_| UNKNOWN)?)?,
            boot: boot_session_uuid().map_err(|_| UNKNOWN)?,
            uid: unsafe { libc::geteuid() },
            owner: Process::current()?,
            evidence,
        };
        tmp.write_all(&record.bytes()?).map_err(|_| UNKNOWN)?;
        tmp.as_file().sync_all().map_err(|_| UNKNOWN)?;
        let file = tmp.persist_noclobber(&path).map_err(|_| UNKNOWN)?;
        sync_parent_dir(&path).map_err(|_| UNKNOWN)?;
        let marker = Self::locked(file, path)?;
        if marker.stamp.file != record.file
            || directory(root)? != dir
            || marker.record(dir)?.bytes()? != record.bytes()?
        {
            return Err(UNKNOWN);
        }
        Ok(marker)
    }

    fn open(root: &Path, name: &str) -> Check<Self> {
        let path = root.join(name);
        stamp(&path.symlink_metadata().map_err(|_| UNKNOWN)?)?;
        let file = OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW_ANY | libc::O_NONBLOCK | libc::O_CLOEXEC)
            .open(&path)
            .map_err(|_| UNKNOWN)?;
        file.try_lock().map_err(|_| UNKNOWN)?;
        Self::locked(file, path)
    }

    fn locked(file: File, path: PathBuf) -> Check<Self> {
        let stamp = stamp(&file.metadata().map_err(|_| UNKNOWN)?)?;
        let marker = Self { file, path, stamp };
        marker.same()?;
        Ok(marker)
    }

    fn same(&self) -> Check<()> {
        if stamp(&self.path.symlink_metadata().map_err(|_| UNKNOWN)?)? != self.stamp
            || stamp(&self.file.metadata().map_err(|_| UNKNOWN)?)? != self.stamp
        {
            return Err(UNKNOWN);
        }
        Ok(())
    }

    fn record(&self, dir: FileId) -> Check<Record> {
        // Stamp creation already capped the size. A newly persisted file
        // is positioned at EOF, so always verify from byte zero.
        let mut bytes = vec![0; self.stamp.size as usize];
        self.file
            .read_exact_at(&mut bytes, 0)
            .map_err(|_| UNKNOWN)?;
        self.same()?;
        Record::read(&bytes, dir, self.stamp.file)
    }

    // Called only after close_and_observe has confirmed the root and group.
    pub(super) fn finish(self) -> Check<()> {
        self.same()?;
        fs::remove_file(&self.path)
            .and_then(|_| sync_parent_dir(&self.path))
            .map_err(|_| UNKNOWN)
    }

    fn archive(self) -> Check<()> {
        let retired = self.path.with_file_name(format!(
            ".mcp-inspection-retired-{}-{}",
            self.stamp.file.ino, self.stamp.file.created
        ));
        let from = CString::new(self.path.as_os_str().as_bytes()).map_err(|_| UNKNOWN)?;
        let to = CString::new(retired.as_os_str().as_bytes()).map_err(|_| UNKNOWN)?;
        self.same()?;
        // SAFETY: both paths are owned, NUL-terminated and within the same
        // verified directory. EXCL never overwrites another recovery record.
        if unsafe { libc::renamex_np(from.as_ptr(), to.as_ptr(), libc::RENAME_EXCL) } != 0 {
            return Err(UNKNOWN);
        }
        if identity(&retired.symlink_metadata().map_err(|_| UNKNOWN)?)? != self.stamp.file {
            return Err(UNKNOWN);
        }
        sync_parent_dir(&retired).map_err(|_| UNKNOWN)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Outcome {
    Clear,
    Exited,
    Rebooted,
    NeedsReboot,
}

pub(super) fn reconcile(root: &Path) -> Check<Outcome> {
    let boot = boot_session_uuid().map_err(|_| UNKNOWN)?;
    reconcile_with(root, &boot, absent, probe_pgrp_empty)
}

fn reconcile_with(
    root: &Path,
    boot: &str,
    gone: impl Fn(i32) -> bool,
    empty: impl Fn(i32) -> Option<bool>,
) -> Check<Outcome> {
    let dir = directory(root)?;
    if !valid_boot_uuid(boot) || boot != boot.to_ascii_lowercase() {
        return Err(UNKNOWN);
    }
    if !super::blocks_update(root) {
        return Ok(Outcome::Clear);
    }
    let marker = Marker::open(root, ACTIVE)?;
    let witness = if marker.stamp.size == 0 {
        if matches!(root.join(LEGACY).symlink_metadata(), Err(e) if e.kind() == io::ErrorKind::NotFound)
        {
            marker.same()?;
            Marker::write(root, LEGACY, Evidence::Legacy(marker.stamp))?;
            return Ok(Outcome::NeedsReboot);
        }
        Some(Marker::open(root, LEGACY)?)
    } else {
        None
    };
    let record = witness.as_ref().unwrap_or(&marker).record(dir)?;
    let result = match (&record.evidence, witness.as_ref()) {
        (Evidence::Legacy(original), Some(w)) if *original == marker.stamp => {
            if record.boot == boot {
                return Ok(Outcome::NeedsReboot);
            }
            marker.same()?;
            w.same()?;
            Outcome::Rebooted
        }
        (Evidence::Leader(_), None) if record.boot != boot => Outcome::Rebooted,
        (Evidence::Leader(child), None) => {
            if (record.owner != Process::current()? && !gone(record.owner.pid))
                || !gone(child.pid)
                || empty(child.pid) != Some(true)
            {
                return Err(UNKNOWN);
            }
            Outcome::Exited
        }
        _ => return Err(UNKNOWN),
    };
    if directory(root)? != dir {
        return Err(UNKNOWN);
    }
    if let Some(w) = witness {
        w.archive()?;
    }
    marker.archive()?;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::local_resources::mcp_inspect::blocks_update;
    use std::os::unix::fs::symlink;

    fn scratch() -> tempfile::TempDir {
        tempfile::tempdir_in("/private/tmp").unwrap()
    }
    fn arm(dir: &Path) -> Check<Marker> {
        let mut p = Process::current()?;
        p.pid += 1;
        Marker::write(dir, ACTIVE, Evidence::Leader(p))
    }
    fn other_boot() -> String {
        let mut boot = boot_session_uuid().unwrap();
        boot.replace_range(0..1, if boot.starts_with('a') { "b" } else { "a" });
        boot
    }

    #[test]
    fn unconfirmed_process_or_replaced_marker_stops_a_second_probe_and_update() {
        let dir = scratch();
        let root = dir.path();
        assert!(!blocks_update(root));
        let owner = arm(root).unwrap();
        assert!(blocks_update(root));
        assert!(arm(root).is_err());
        assert_eq!(reconcile(root), Err(UNKNOWN));
        owner.finish().unwrap();
        assert!(!blocks_update(root));

        // Losing the owner without a confirmed verdict never retires the marker.
        drop(arm(root).unwrap());
        assert!(blocks_update(root));
        assert!(arm(root).is_err());
        let other = scratch();
        let file = other.path().join(ACTIVE);
        let owner = arm(other.path()).unwrap();
        fs::rename(&file, other.path().join("held")).unwrap();
        fs::write(&file, "replacement").unwrap();
        assert_eq!(owner.finish(), Err(UNKNOWN));
        assert_eq!(fs::read(&file).unwrap(), b"replacement");
        assert!(blocks_update(other.path()));
    }

    #[test]
    fn an_aborted_owner_leaves_real_pinned_evidence_for_a_new_process() {
        use crate::native::darwin_session::ObserveOnlySession;
        use std::{process::Command, time::Duration};
        // Only the test binary can enter this case. No application flag,
        // profile or service is involved. Exit after the child has been
        // observed, but before the normal owner's cleanup can run.
        const WORKER: &str = "LIBRAVION_TEST_MCP_MARKER_WORKER";
        if std::env::var_os(WORKER).is_some() {
            let root = std::env::current_dir().unwrap();
            assert_eq!(root.parent(), Some(Path::new("/private/tmp")));
            assert!(root
                .file_name()
                .unwrap()
                .as_bytes()
                .starts_with(b"lv-owner-test-"));
            let mut marker = None;
            let (child, input, output, errors) = ObserveOnlySession::spawn_guarded(
                Path::new("/usr/bin/true"),
                &[],
                &[],
                &root,
                |identity| {
                    marker = Some(Marker::arm(&root, identity)?);
                    Ok(())
                },
            )
            .unwrap();
            drop((input, output, errors));
            let report =
                child.close_and_observe(Duration::from_secs(1), Duration::from_secs(1), false);
            assert!(report.exit_confirmed && report.pgrp_empty_after_reap == Some(true));
            assert!(marker.is_some());
            std::process::exit(73);
        }
        let dir = tempfile::Builder::new()
            .prefix("lv-owner-test-")
            .tempdir_in("/private/tmp")
            .unwrap();
        let root = dir.path();
        let test = format!(
            "{}::an_aborted_owner_leaves_real_pinned_evidence_for_a_new_process",
            module_path!().split_once("::").unwrap().1
        );
        let status = Command::new(std::env::current_exe().unwrap())
            .args(["--exact", &test, "--test-threads=1"])
            .env_clear()
            .env(WORKER, "1")
            .current_dir(root)
            .status()
            .unwrap();
        assert_eq!(status.code(), Some(73));
        assert!(blocks_update(root));
        assert!(arm(root).is_err());
        // The kernel checks use real boot, pid and group queries.
        assert_eq!(reconcile(root), Ok(Outcome::Exited));
        assert!(!blocks_update(root));
        assert_eq!(reconcile(root), Ok(Outcome::Clear));
    }

    #[test]
    fn a_reused_owner_pid_never_counts_as_this_owner() {
        let dir = scratch();
        let root = dir.path();
        let marker = arm(root).unwrap();
        let mut record = marker.record(directory(root).unwrap()).unwrap();
        record.owner.start.0 += 1;
        drop(marker);
        fs::write(root.join(ACTIVE), record.bytes().unwrap()).unwrap();
        let boot = boot_session_uuid().unwrap();
        assert_eq!(
            reconcile_with(root, &boot, |p| p != record.owner.pid, |_| Some(true)),
            Err(UNKNOWN)
        );
        assert!(blocks_update(root));
    }

    #[test]
    fn same_boot_requires_gone_leader_and_confirmed_empty_group() {
        let dir = scratch();
        let root = dir.path();
        let boot = boot_session_uuid().unwrap();
        drop(arm(root).unwrap());
        let path = root.join(ACTIVE);
        let original = fs::read(&path).unwrap();
        for (gone, empty) in [(false, Some(true)), (true, Some(false)), (true, None)] {
            assert_eq!(
                reconcile_with(root, &boot, |_| gone, |_| empty),
                Err(UNKNOWN)
            );
            assert_eq!(fs::read(&path).unwrap(), original);
            assert!(blocks_update(root));
        }
        assert_eq!(
            reconcile_with(root, &boot, |_| true, |_| Some(true)),
            Ok(Outcome::Exited)
        );
        assert_eq!(reconcile(root), Ok(Outcome::Clear));
        assert!(!blocks_update(root));
        let archived = fs::read_dir(root).unwrap().next().unwrap().unwrap().path();
        assert_eq!(fs::read(archived).unwrap(), original);
    }

    #[test]
    fn moved_corrupt_or_untrusted_proof_cannot_be_retired_even_on_another_boot() {
        let dir = scratch();
        let root = dir.path();
        let path = root.join(ACTIVE);
        drop(arm(root).unwrap());
        let initial = fs::read(&path).unwrap();
        let other = scratch();
        let copy = other.path().join(ACTIVE);
        fs::copy(&path, &copy).unwrap();
        for _ in 0..2 {
            assert_eq!(
                reconcile_with(other.path(), &other_boot(), |_| true, |_| Some(true)),
                Err(UNKNOWN)
            );
            assert!(blocks_update(other.path()));
            fs::remove_file(&copy).unwrap();
            symlink(&path, &copy).unwrap();
        }
        let mut corrupt = initial.clone();
        corrupt[15] ^= 1;
        fs::write(&path, &corrupt).unwrap();
        assert_eq!(
            reconcile_with(root, &other_boot(), |_| true, |_| Some(true)),
            Err(UNKNOWN)
        );
        assert_eq!(fs::read(&path).unwrap(), corrupt);
        fs::write(&path, &initial).unwrap();
        assert_eq!(
            reconcile_with(root, "unknown", |_| true, |_| Some(true)),
            Err(UNKNOWN)
        );
        assert_eq!(
            reconcile_with(root, &other_boot(), |_| false, |_| None),
            Ok(Outcome::Rebooted)
        );
        assert!(!blocks_update(root));
    }

    #[test]
    fn an_empty_legacy_file_needs_an_unchanged_witness_across_a_real_boot_boundary() {
        for swap in [false, true] {
            let dir = scratch();
            let root = dir.path();
            let path = root.join(ACTIVE);
            let create = || {
                OpenOptions::new()
                    .create_new(true)
                    .write(true)
                    .mode(0o600)
                    .open(&path)
                    .unwrap();
            };
            create();
            assert_eq!(reconcile(root), Ok(Outcome::NeedsReboot));
            assert_eq!(reconcile(root), Ok(Outcome::NeedsReboot));
            assert!(blocks_update(root));
            assert_eq!(fs::metadata(&path).unwrap().len(), 0);
            if swap {
                fs::rename(&path, root.join("legacy")).unwrap();
                create();
            }
            let outcome = reconcile_with(root, &other_boot(), |_| true, |_| Some(true));
            assert_eq!(
                outcome,
                if swap {
                    Err(UNKNOWN)
                } else {
                    Ok(Outcome::Rebooted)
                }
            );
            assert_eq!(blocks_update(root), swap);
        }
    }
}
