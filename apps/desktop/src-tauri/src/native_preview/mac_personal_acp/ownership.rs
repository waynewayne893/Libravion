//! Mac personal ACP ownership. Session handles never come from persisted
//! data. Only the original observed child owner may stop or reap a child.
//! An older, empty marker has no identity and requires a witnessed reboot.
use super::{marker_path, PreviewAgent};
use crate::native::{
    darwin_identity::{absent, directory, identity, stamp, FileId, Process, Stamp, LIMIT},
    darwin_session::{
        boot_session_uuid, probe_pgrp_empty, read_bsd_info, valid_boot_uuid, PinnedIdentity,
    },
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

type Check<T> = Result<T, &'static str>;
const UNKNOWN: &str = "无法核对本机进程退出记录。已保留现场，未授权再次启动。";

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
enum Proof {
    SessionLeader(Process),
    LegacyFile(Stamp),
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Record {
    format: String,
    agent: String,
    boot: String,
    owner: Process,
    folder: FileId,
    file: FileId,
    proof: Proof,
}

fn encode(record: &Record) -> Check<Vec<u8>> {
    let mut data = serde_json::to_vec(record).map_err(|_| UNKNOWN)?;
    let hash = Sha256::digest(&data);
    data.extend_from_slice(&hash);
    if data.len() as u64 > LIMIT {
        return Err(UNKNOWN);
    }
    Ok(data)
}

pub(in crate::native_preview) struct Claim {
    file: File,
    path: PathBuf,
    folder: FileId,
    stamp: Stamp,
}

impl Drop for Claim {
    fn drop(&mut self) {
        // Release our BSD flock on the open file description before closing
        // the fd so a concurrent fork() in another thread cannot briefly keep
        // an expired owner lock alive before the child finishes closing fds.
        let _ = self.file.unlock();
    }
}

impl Claim {
    pub(in crate::native_preview) fn arm(
        root: &Path,
        agent: PreviewAgent,
        child: PinnedIdentity,
    ) -> Check<Self> {
        if blocked(root, agent)
            || child.ppid != std::process::id() as i32
            || child.pgid != child.pid
            || read_bsd_info(child.pid).map_err(|_| UNKNOWN)? != child
        {
            return Err(UNKNOWN);
        }
        Self::write(
            root,
            agent,
            marker_path(root, agent),
            Proof::SessionLeader(Process::from(child)?),
        )
    }

    fn write(root: &Path, agent: PreviewAgent, path: PathBuf, proof: Proof) -> Check<Self> {
        let folder = directory(root)?;
        let mut tmp = tempfile::Builder::new()
            .prefix(".acp-owner-")
            .tempfile_in(root)
            .map_err(|_| UNKNOWN)?;
        tmp.as_file().try_lock().map_err(|_| UNKNOWN)?;
        let record = Record {
            format: "personal-acp-v1".into(),
            agent: agent.key().into(),
            boot: boot_session_uuid().map_err(|_| UNKNOWN)?,
            owner: Process::current()?,
            folder,
            file: identity(&tmp.as_file().metadata().map_err(|_| UNKNOWN)?)?,
            proof,
        };
        let bytes = encode(&record)?;
        tmp.write_all(&bytes).map_err(|_| UNKNOWN)?;
        tmp.as_file().sync_all().map_err(|_| UNKNOWN)?;
        let file = tmp.persist_noclobber(&path).map_err(|_| UNKNOWN)?;
        sync_parent_dir(&path).map_err(|_| UNKNOWN)?;
        let claim = Self::locked(file, path, folder)?;
        if encode(&claim.read(agent)?)? != bytes {
            return Err(UNKNOWN);
        }
        Ok(claim)
    }

    fn open(root: &Path, path: PathBuf) -> Check<Self> {
        let folder = directory(root)?;
        stamp(&path.symlink_metadata().map_err(|_| UNKNOWN)?)?;
        let file = OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW_ANY | libc::O_NONBLOCK | libc::O_CLOEXEC)
            .open(&path)
            .map_err(|_| UNKNOWN)?;
        file.try_lock().map_err(|_| UNKNOWN)?;
        Self::locked(file, path, folder)
    }

    fn locked(file: File, path: PathBuf, folder: FileId) -> Check<Self> {
        let stamp = stamp(&file.metadata().map_err(|_| UNKNOWN)?)?;
        let claim = Self {
            file,
            path,
            folder,
            stamp,
        };
        claim.validate()?;
        Ok(claim)
    }

    fn validate(&self) -> Check<()> {
        if directory(self.path.parent().ok_or(UNKNOWN)?)? != self.folder
            || stamp(&self.path.symlink_metadata().map_err(|_| UNKNOWN)?)? != self.stamp
            || stamp(&self.file.metadata().map_err(|_| UNKNOWN)?)? != self.stamp
        {
            return Err(UNKNOWN);
        }
        Ok(())
    }

    fn read(&self, agent: PreviewAgent) -> Check<Record> {
        let mut raw = vec![0; self.stamp.size as usize];
        self.file.read_exact_at(&mut raw, 0).map_err(|_| UNKNOWN)?;
        self.validate()?;
        let data = raw
            .get(..raw.len().checked_sub(32).ok_or(UNKNOWN)?)
            .ok_or(UNKNOWN)?;
        let record: Record = serde_json::from_slice(data).map_err(|_| UNKNOWN)?;
        if record.format != "personal-acp-v1"
            || record.agent != agent.key()
            || record.folder != self.folder
            || record.file != self.stamp.file
            || !valid_boot_uuid(&record.boot)
            || record.boot != record.boot.to_ascii_lowercase()
            || !record.owner.valid()
            || encode(&record)? != raw
        {
            return Err(UNKNOWN);
        }
        if let Proof::SessionLeader(child) = record.proof {
            if !child.valid() || child.pid == record.owner.pid {
                return Err(UNKNOWN);
            }
        }
        Ok(record)
    }

    /// Called only by the original owner with a confirmed stop observation.
    pub(in crate::native_preview) fn finish(&self, root: &Path, agent: PreviewAgent) -> Check<()> {
        let record = self.read(agent)?;
        if self.path != marker_path(root, agent)
            || record.owner != Process::current()?
            || record.boot != boot_session_uuid().map_err(|_| UNKNOWN)?
            || !matches!(record.proof, Proof::SessionLeader(_))
        {
            return Err(UNKNOWN);
        }
        self.validate()?;
        fs::remove_file(&self.path)
            .and_then(|_| sync_parent_dir(&self.path))
            .map_err(|_| UNKNOWN)
    }

    fn archive(self) -> Check<()> {
        let retired = self.path.with_file_name(format!(
            ".mac-acp-retired-{}-{}",
            self.stamp.file.ino, self.stamp.file.created
        ));
        let from = CString::new(self.path.as_os_str().as_bytes()).map_err(|_| UNKNOWN)?;
        let to = CString::new(retired.as_os_str().as_bytes()).map_err(|_| UNKNOWN)?;
        self.validate()?;
        // SAFETY: the two NUL-terminated paths are in the same checked directory.
        if unsafe { libc::renamex_np(from.as_ptr(), to.as_ptr(), libc::RENAME_EXCL) } != 0
            || identity(&retired.symlink_metadata().map_err(|_| UNKNOWN)?)? != self.stamp.file
        {
            return Err(UNKNOWN);
        }
        sync_parent_dir(&retired).map_err(|_| UNKNOWN)
    }
}

fn witness_path(root: &Path, agent: PreviewAgent) -> PathBuf {
    root.join(format!(".mac-acp-reboot-{}", agent.key()))
}

fn present(path: &Path) -> bool {
    !matches!(path.symlink_metadata(), Err(e) if e.kind() == io::ErrorKind::NotFound)
}

pub(in crate::native_preview) fn blocked(root: &Path, agent: PreviewAgent) -> bool {
    present(&marker_path(root, agent)) || present(&witness_path(root, agent))
}

// Only these public fields are returned. The ticket binds a specific read
// to its scope, object identities and boot. It grants no process authority.
#[derive(Serialize)]
pub(in crate::native_preview) struct Review {
    phase: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    ticket: Option<String>,
}

struct Snapshot {
    view: Review,
    marker: Claim,
    witness: Option<Claim>,
}

fn snapshot(root: &Path, agent: PreviewAgent, boot: &str) -> Check<Snapshot> {
    if !valid_boot_uuid(boot) || boot != boot.to_ascii_lowercase() {
        return Err(UNKNOWN);
    }
    let marker = Claim::open(root, marker_path(root, agent))?;
    let path = witness_path(root, agent);
    let witness = if present(&path) {
        Some(Claim::open(root, path)?)
    } else {
        None
    };
    let phase = if marker.stamp.size == 0 {
        if let Some(w) = &witness {
            let rec = w.read(agent)?;
            if !matches!(rec.proof, Proof::LegacyFile(old) if old == marker.stamp) {
                return Err(UNKNOWN);
            }
            if rec.boot == boot {
                "reboot"
            } else {
                "ready"
            }
        } else {
            "witness"
        }
    } else {
        if witness.is_some() {
            return Err(UNKNOWN);
        }
        let rec = marker.read(agent)?;
        let Proof::SessionLeader(child) = rec.proof else {
            return Err(UNKNOWN);
        };
        if rec.boot != boot {
            "ready"
        } else if absent(rec.owner.pid)
            && absent(child.pid)
            && probe_pgrp_empty(child.pid) == Some(true)
        {
            // This ACP runtime may have forked. With no retained handle we
            // cannot reconstruct the observer's residual set from a dead group.
            "reboot"
        } else if read_bsd_info(child.pid)
            .ok()
            .is_some_and(|p| p.pgid == child.pid && Process::from(p).ok() == Some(child))
        {
            "orphan"
        } else {
            "unknown"
        }
    };
    marker.validate()?;
    if let Some(w) = &witness {
        w.validate()?;
    }
    let ticket = if matches!(phase, "ready" | "witness") {
        let binding = serde_json::to_vec(&(
            "personal-acp-review-v1",
            agent.key(),
            phase,
            boot,
            marker.folder,
            marker.stamp,
            witness.as_ref().map(|w| w.stamp),
        ))
        .map_err(|_| UNKNOWN)?;
        Some(
            Sha256::digest(binding)
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect(),
        )
    } else {
        None
    };
    Ok(Snapshot {
        view: Review { phase, ticket },
        marker,
        witness,
    })
}

/// Status never writes a witness, archives a record or sends a signal.
pub(in crate::native_preview) fn review(root: &Path, agent: PreviewAgent) -> Review {
    boot_session_uuid()
        .ok()
        .and_then(|boot| snapshot(root, agent, &boot).ok())
        .map(|s| s.view)
        .unwrap_or(Review {
            phase: "unknown",
            ticket: None,
        })
}

pub(in crate::native_preview) fn reconcile(
    root: &Path,
    agent: PreviewAgent,
    ticket: &str,
) -> Check<()> {
    apply(
        root,
        agent,
        ticket,
        &boot_session_uuid().map_err(|_| UNKNOWN)?,
    )
}

fn apply(root: &Path, agent: PreviewAgent, ticket: &str, boot: &str) -> Check<()> {
    if ticket.len() != 64 {
        return Err(UNKNOWN);
    }
    let Snapshot {
        marker,
        witness,
        view,
    } = snapshot(root, agent, boot)?;
    if view.ticket.as_deref() != Some(ticket) {
        return Err(UNKNOWN);
    }
    match view.phase {
        "witness" => {
            marker.validate()?;
            let w = Claim::write(
                root,
                agent,
                witness_path(root, agent),
                Proof::LegacyFile(marker.stamp),
            )?;
            marker.validate()?;
            w.validate()
        }
        "ready" => {
            marker.validate()?;
            if let Some(w) = witness {
                w.archive()?;
            }
            marker.archive()
        }
        _ => Err(UNKNOWN),
    }
}

#[cfg(test)]
mod tests {
    use super::super::acquire_marker;
    use super::*;
    use crate::native::darwin_session::ObserveOnlySession;
    use std::{os::unix::fs::symlink, time::Duration};

    const AGENT: PreviewAgent = PreviewAgent::Antigravity;

    fn dir() -> tempfile::TempDir {
        tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap()
    }

    fn next_boot() -> String {
        let mut v = boot_session_uuid().unwrap();
        v.replace_range(..1, if v.starts_with('a') { "b" } else { "a" });
        v
    }

    #[test]
    fn legacy_requires_explicit_witness_subsequent_reboot_and_fresh_review() {
        let data = dir();
        let root = data.path();
        let marker = marker_path(root, AGENT);
        let witness = witness_path(root, AGENT);
        drop(acquire_marker(root, AGENT).unwrap());
        let first = review(root, AGENT);
        assert_eq!(first.phase, "witness");
        assert!(!witness.exists());
        let ticket = first.ticket.unwrap();
        assert!(reconcile(root, AGENT, &"a".repeat(64)).is_err());
        assert!(reconcile(root, PreviewAgent::Dsh, &ticket).is_err());
        assert!(!witness.exists());
        reconcile(root, AGENT, &ticket).unwrap();
        assert_eq!(review(root, AGENT).phase, "reboot");
        assert!(review(root, AGENT).ticket.is_none());
        let bytes = fs::read(&witness).unwrap();
        assert!(reconcile(root, AGENT, &ticket).is_err());
        assert!(apply(root, AGENT, &ticket, &next_boot()).is_err());
        assert_eq!(fs::read(&witness).unwrap(), bytes);
        assert!(fs::read(&marker).unwrap().is_empty());
        let ready = snapshot(root, AGENT, &next_boot()).unwrap().view;
        assert_eq!(ready.phase, "ready");
        let done = ready.ticket.unwrap();
        assert!(reconcile(root, AGENT, &done).is_err());
        apply(root, AGENT, &done, &next_boot()).unwrap();
        assert!(!blocked(root, AGENT));
        assert!(apply(root, AGENT, &done, &next_boot()).is_err());
        let retired = fs::read_dir(root)
            .unwrap()
            .map(|e| fs::read(e.unwrap().path()).unwrap())
            .collect::<Vec<_>>();
        assert_eq!(retired.len(), 2);
        assert!(retired.contains(&bytes) && retired.contains(&Vec::new()));
    }

    #[test]
    fn changed_locked_linked_or_corrupt_files_cannot_be_recovered_as_the_same_launch() {
        let data = dir();
        let root = data.path();
        let marker = marker_path(root, AGENT);
        let prior = root.join("prior");
        let witness = witness_path(root, AGENT);
        let handle = acquire_marker(root, AGENT).unwrap();
        let first = review(root, AGENT).ticket.unwrap();
        handle.try_lock().unwrap();
        assert_eq!(review(root, AGENT).phase, "unknown");
        assert!(reconcile(root, AGENT, &first).is_err());
        drop(handle);
        fs::rename(&marker, &prior).unwrap();
        drop(acquire_marker(root, AGENT).unwrap());
        assert!(reconcile(root, AGENT, &first).is_err());
        let second = review(root, AGENT).ticket.unwrap();
        reconcile(root, AGENT, &second).unwrap();
        let done = snapshot(root, AGENT, &next_boot())
            .unwrap()
            .view
            .ticket
            .unwrap();
        fs::rename(&prior, &marker).unwrap();
        assert!(apply(root, AGENT, &done, &next_boot()).is_err());
        assert!(witness.exists());
        let backup = fs::read(&witness).unwrap();
        fs::write(&witness, &backup[..backup.len() - 1]).unwrap();
        assert!(snapshot(root, AGENT, &next_boot()).is_err());
        fs::rename(&marker, &prior).unwrap();
        assert!(blocked(root, AGENT));
        symlink(&prior, &marker).unwrap();
        assert_eq!(review(root, AGENT).phase, "unknown");
        assert!(apply(root, AGENT, &done, &next_boot()).is_err());
        assert!(fs::read(&prior).unwrap().is_empty());
        assert_eq!(fs::read(&witness).unwrap(), &backup[..backup.len() - 1]);
    }

    #[test]
    fn pre_exec_claim_locks_exact_child_and_foreign_handle_cannot_release_it() {
        let dir = dir();
        let root = dir.path();
        let mut claim = None;
        let (session, input, _out, _err) = ObserveOnlySession::spawn_guarded(
            Path::new("/bin/sh"),
            &["-c", "read line"],
            &[],
            root,
            |child| {
                claim = Some(Claim::arm(root, AGENT, child)?);
                assert!(Claim::arm(root, AGENT, child).is_err());
                Ok(())
            },
        )
        .unwrap();
        let path = marker_path(root, AGENT);
        let guard = claim.unwrap();
        assert_eq!(review(root, AGENT).phase, "unknown");
        assert!(guard.finish(root, PreviewAgent::Dsh).is_err());
        let original = fs::read(&path).unwrap();
        drop(guard);
        assert_eq!(review(root, AGENT).phase, "orphan");
        assert!(review(root, AGENT).ticket.is_none());
        assert_eq!(session.running(), Some(true));
        drop(input);
        let report =
            session.close_and_observe(Duration::from_secs(1), Duration::from_secs(1), false);
        assert!(report.exit_confirmed);
        // The original observer was lost. A dead PID does not release it.
        assert!(review(root, AGENT).ticket.is_none());
        let next = snapshot(root, AGENT, &next_boot())
            .unwrap()
            .view
            .ticket
            .unwrap();
        let mut wrong = original.clone();
        wrong[1] ^= 1;
        fs::write(&path, &wrong).unwrap();
        assert!(apply(root, AGENT, &next, &next_boot()).is_err());
        assert_eq!(fs::read(&path).unwrap(), wrong);
        fs::write(&path, &original).unwrap();
        assert!(apply(root, AGENT, &next, &next_boot()).is_err());
        let fresh = snapshot(root, AGENT, &next_boot())
            .unwrap()
            .view
            .ticket
            .unwrap();
        apply(root, AGENT, &fresh, &next_boot()).unwrap();
        assert!(!blocked(root, AGENT));
    }

    #[test]
    fn old_marker_prevents_exec_and_remains_byte_exact() {
        let dir = dir();
        let root = dir.path();
        drop(acquire_marker(root, AGENT).unwrap());
        let result = ObserveOnlySession::spawn_guarded(
            Path::new("/bin/sh"),
            &["-c", "printf x > attempted"],
            &[],
            root,
            |child| {
                let _ = Claim::arm(root, AGENT, child)?;
                Ok(())
            },
        );
        assert!(result.is_err());
        assert!(!root.join("attempted").exists());
        assert!(fs::read(marker_path(root, AGENT)).unwrap().is_empty());
    }

    #[test]
    fn drop_unlock_preserves_cross_process_mutual_exclusion() {
        let dir = dir();
        let root = dir.path();
        let marker = marker_path(root, AGENT);
        let (session, input, _out, _err) = ObserveOnlySession::spawn_guarded(
            Path::new("/bin/sh"),
            &["-c", "read line"],
            &[],
            root,
            |_| Ok(()),
        )
        .unwrap();
        let mut owner = None;
        let _ = session;
        drop(input);
        let (s2, i2, _o2, _e2) = ObserveOnlySession::spawn_guarded(
            Path::new("/bin/sh"),
            &["-c", "read line"],
            &[],
            root,
            |child| {
                owner = Some(Claim::arm(root, AGENT, child)?);
                Ok(())
            },
        )
        .unwrap();
        let guard = owner.unwrap();
        // A failed second Claim::open() must NOT release the true owner's lock on Drop.
        assert!(Claim::open(root, marker.clone()).is_err());
        // Independent OS process must observe EWOULDBLOCK while `guard` is alive.
        let status = std::process::Command::new("/usr/bin/python3")
            .args([
                "-c",
                "import fcntl, os, sys; fd=os.open(sys.argv[1], os.O_RDONLY); fcntl.flock(fd, fcntl.LOCK_EX|fcntl.LOCK_NB)",
                marker.to_str().unwrap(),
            ])
            .status()
            .unwrap();
        assert!(!status.success(), "foreign process must not acquire flock while Claim is held");
        // Dropping the true owner releases the lock so a fresh open succeeds.
        drop(guard);
        drop(i2);
        let _ = s2.close_and_observe(Duration::from_secs(1), Duration::from_secs(1), false);
        let reopened = Claim::open(root, marker);
        assert!(reopened.is_ok(), "fresh Claim::open() must succeed after true owner drops");
    }
}
