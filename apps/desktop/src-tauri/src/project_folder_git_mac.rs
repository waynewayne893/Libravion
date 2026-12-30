//! Read only the selected directory's own metadata. Never run git, load
//! config includes, follow gitfiles or walk up to an unrelated repository.
use super::*;
use std::{
    ffi::CString,
    io::{self, ErrorKind},
    os::{
        fd::{AsRawFd, FromRawFd},
        unix::fs::MetadataExt,
    },
};

fn denied() -> io::Error {
    io::Error::new(ErrorKind::PermissionDenied, "untrusted Git metadata")
}

// Each open is relative to an already pinned directory. O_NONBLOCK avoids
// hanging on a substituted FIFO. Reject cross-volume or multiply linked files.
pub(crate) fn entry(parent: &File, name: &str, dir: bool) -> io::Result<Option<File>> {
    if name.is_empty() || name == "." || name == ".." || name.contains('/') {
        return Err(denied());
    }
    let name = CString::new(name).map_err(|_| denied())?;
    let flags = libc::O_RDONLY
        | libc::O_CLOEXEC
        | libc::O_NOFOLLOW
        | libc::O_NONBLOCK
        | if dir { libc::O_DIRECTORY } else { 0 };
    // SAFETY: both borrowed arguments live for the call. We own a successful fd.
    let fd = unsafe { libc::openat(parent.as_raw_fd(), name.as_ptr(), flags) };
    if fd < 0 {
        let err = io::Error::last_os_error();
        return if err.kind() == ErrorKind::NotFound {
            Ok(None)
        } else {
            Err(err)
        };
    }
    let file = unsafe { File::from_raw_fd(fd) };
    let meta = file.metadata()?;
    if meta.dev() != parent.metadata()?.dev()
        || if dir {
            !meta.is_dir()
        } else {
            !meta.is_file() || meta.nlink() != 1
        }
    {
        return Err(denied());
    }
    Ok(Some(file))
}

pub(crate) fn read(parent: &File, name: &str, limit: u64) -> io::Result<Option<String>> {
    let Some(file) = entry(parent, name, false)? else {
        return Ok(None);
    };
    if file.metadata()?.len() > limit {
        return Err(denied());
    }
    let mut value = String::new();
    file.take(limit + 1).read_to_string(&mut value)?;
    if value.len() as u64 > limit {
        return Err(denied());
    }
    Ok(Some(value))
}

pub(crate) fn lookup(git: &File, reference: &str) -> io::Result<Option<String>> {
    let (path, leaf) = reference.rsplit_once('/').ok_or_else(denied)?;
    let mut parent = git.try_clone()?;
    for part in path.split('/') {
        let Some(next) = entry(&parent, part, true)? else {
            return Ok(None);
        };
        parent = next;
    }
    read(&parent, leaf, 1024)?
        .map(|s| {
            let oid = s.trim_end_matches(['\r', '\n']);
            is_oid(oid)
                .then(|| oid.to_ascii_lowercase())
                .ok_or_else(denied)
        })
        .transpose()
}

#[derive(Clone, Debug, serde::Serialize)]
pub(super) struct LocalStatus {
    markers: Vec<&'static str>,
    linked: Vec<LinkedHead>,
    partial: bool,
}

#[derive(Clone, Debug, serde::Serialize)]
struct LinkedHead {
    branch: Option<String>,
    detached: Option<String>,
}

// Observe only the main repository's own administrative records. Never
// follow "gitdir", "commondir", the other worktree or any of its files.
// A stored HEAD is a registration, not evidence of a live checkout.
fn local_status(git: &File) -> LocalStatus {
    let mut status = LocalStatus {
        markers: Vec::new(),
        linked: Vec::new(),
        partial: false,
    };
    for (name, dir, label) in [
        ("MERGE_HEAD", false, "merge"),
        ("REBASE_HEAD", false, "rebase"),
        ("rebase-apply", true, "apply"),
        ("rebase-merge", true, "rebase"),
        ("CHERRY_PICK_HEAD", false, "cherryPick"),
        ("REVERT_HEAD", false, "revert"),
        ("BISECT_START", false, "bisect"),
        ("index.lock", false, "indexLock"),
    ] {
        match entry(git, name, dir) {
            Ok(Some(_)) if !status.markers.contains(&label) => status.markers.push(label),
            Err(_) => status.partial = true,
            _ => (),
        }
    }
    let listing = match entry(git, "worktrees", true) {
        Ok(Some(root)) => root,
        Ok(None) => return status,
        Err(_) => {
            status.partial = true;
            return status;
        }
    };
    let Ok(stream) = listing.try_clone() else {
        status.partial = true;
        return status;
    };
    let complete = crate::mac_directory::scan(stream, 128, |item, kind| {
        if status.linked.len() >= 32 {
            return false;
        }
        let head = (|| {
            if !matches!(kind, libc::DT_DIR | libc::DT_UNKNOWN) {
                return None;
            }
            let name = item.to_str().ok().filter(|value| safe_component(value))?;
            let directory = entry(&listing, name, true).ok()??;
            parse_head(&read(&directory, "HEAD", 1024).ok()??)
        })();
        match head {
            Some(id) if is_oid(&id) => status.linked.push(LinkedHead {
                branch: None,
                detached: Some(id),
            }),
            Some(reference) => status.linked.push(LinkedHead {
                branch: reference.strip_prefix("refs/heads/").map(str::to_owned),
                detached: None,
            }),
            None => status.partial = true,
        }
        true
    });
    if !matches!(complete, Ok(true)) {
        status.partial = true;
    }
    status
        .linked
        .sort_by(|a, b| (&a.branch, &a.detached).cmp(&(&b.branch, &b.detached)));
    status
}

#[cfg(test)]
pub(super) fn inspect(path: &Path) -> io::Result<GitMetadata> {
    use std::{fs::OpenOptions, os::unix::fs::OpenOptionsExt};
    if !path.is_absolute()
        || path
            .components()
            .any(|p| matches!(p, std::path::Component::ParentDir))
    {
        return Err(denied());
    }
    // O_NOFOLLOW_ANY on Darwin rejects symlinks in every component.
    let root = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NONBLOCK | libc::O_NOFOLLOW_ANY)
        .open(path)?;
    inspect_open(&root)
}

pub(super) fn inspect_open(root: &File) -> io::Result<GitMetadata> {
    let git = match entry(root, ".git", true) {
        Ok(Some(file)) => file,
        Ok(None) => return Ok(GitMetadata::new("not_git")),
        Err(e)
            if e.raw_os_error() == Some(libc::ENOTDIR)
                && entry(root, ".git", false)?.is_some() =>
        {
            return Ok(GitMetadata::new("unsupported_gitdir"))
        }
        Err(e) => return Err(e),
    };
    let head = read(&git, "HEAD", 1024)?
        .and_then(|h| parse_head(&h))
        .ok_or_else(denied)?;
    let remote = read(&git, "config", 64 * 1024)
        .ok()
        .flatten()
        .and_then(|s| find_origin(&s));
    let local = Some(local_status(&git));
    if is_oid(&head) {
        return Ok(GitMetadata {
            can_inspect: true,
            local,
            state: "detached",
            branch: None,
            head: Some(head),
            remote,
        });
    }
    let oid = match lookup(&git, &head)? {
        some @ Some(_) => some,
        None => read(&git, "packed-refs", 1024 * 1024)?.and_then(|s| packed_ref(&s, &head)),
    };
    Ok(GitMetadata {
        can_inspect: true,
        local,
        state: if oid.is_some() {
            "branch"
        } else {
            "unborn_or_unresolved"
        },
        branch: head.strip_prefix("refs/heads/").map(str::to_owned),
        head: oid,
        remote,
    })
}

#[cfg(test)]
mod tests {
    use std::{fs, os::unix::fs::symlink};
    #[test]
    fn worktree_registrations_are_bounded_and_do_not_follow_external_locations() {
        let root = crate::app_data::fixture_dir("git-status-offline")
            .canonicalize()
            .unwrap();
        let git = root.join(".git");
        let trees = git.join("worktrees");
        let sha = "b".repeat(40);
        fs::create_dir_all(trees.join("w1")).unwrap();
        fs::create_dir_all(trees.join("w2")).unwrap();
        fs::write(git.join("HEAD"), &sha).unwrap();
        fs::write(trees.join("w1/HEAD"), "ref: refs/heads/feature/docs\n").unwrap();
        fs::write(trees.join("w2/HEAD"), &sha).unwrap();
        fs::write(
            trees.join("w2/gitdir"),
            "/private/never-resolve-elsewhere/.git",
        )
        .unwrap();
        fs::write(git.join("MERGE_HEAD"), &sha).unwrap();
        fs::write(git.join("index.lock"), "").unwrap();
        let inspect = || super::inspect(&root).unwrap().local.unwrap();
        let first = inspect();
        assert_eq!(first.markers, ["merge", "indexLock"]);
        assert_eq!(first.linked.len(), 2);
        assert_eq!(first.linked[0].detached.as_deref(), Some(sha.as_str()));
        assert_eq!(first.linked[1].branch.as_deref(), Some("feature/docs"));
        assert!(!first.partial);
        assert!(!serde_json::to_string(&first)
            .unwrap()
            .contains("never-resolve"));
        symlink(&git, trees.join("w3")).unwrap();
        fs::create_dir(trees.join("w4")).unwrap();
        symlink(git.join("HEAD"), trees.join("w4/HEAD")).unwrap();
        fs::create_dir(trees.join("w5")).unwrap();
        fs::hard_link(git.join("MERGE_HEAD"), trees.join("w5/HEAD")).unwrap();
        fs::create_dir(trees.join("w6")).unwrap();
        fs::write(trees.join("w6/HEAD"), "ref: refs/heads/../../private").unwrap();
        let partial = inspect();
        assert!(partial.partial);
        assert_eq!(partial.linked.len(), 2);
        assert_eq!(partial.markers, ["indexLock"]);
        for n in 0..40 {
            let base = trees.join(format!("wt{n}"));
            fs::create_dir(&base).unwrap();
            fs::write(base.join("HEAD"), &sha).unwrap();
        }
        let many = inspect();
        assert!(many.partial);
        assert_eq!(many.linked.len(), 32);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn mac_git_pins_branch_and_rejects_detours() {
        let scratch = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("libra-git-mac-{}", std::process::id()));
        fs::create_dir(&scratch).unwrap();
        let root = scratch.join("中文 repo");
        fs::create_dir(&root).unwrap();
        let inspect = || super::super::inspect(&root);
        assert_eq!(inspect().state, "not_git");
        let git = root.join(".git");
        fs::create_dir(&git).unwrap();
        let sha = "a".repeat(40);
        fs::write(git.join("HEAD"), &sha).unwrap();
        assert_eq!(inspect().state, "detached");
        fs::write(git.join("HEAD"), "ref: refs/heads/feature/foo\n").unwrap();
        assert_eq!(inspect().state, "unborn_or_unresolved");
        fs::write(
            git.join("packed-refs"),
            format!("{sha} refs/heads/feature/foo\n"),
        )
        .unwrap();
        assert_eq!(inspect().head, Some(sha.clone()));
        fs::write(
            scratch.join("secret"),
            "[remote \"origin\"]\nurl=https://secret.invalid/user/repo",
        )
        .unwrap();
        symlink(scratch.join("secret"), git.join("config")).unwrap();
        assert!(inspect().remote.is_none());
        symlink(&scratch, git.join("refs")).unwrap();
        assert_eq!(inspect().state, "inaccessible");
        fs::remove_file(git.join("refs")).unwrap();
        fs::remove_file(git.join("HEAD")).unwrap();
        fs::hard_link(scratch.join("secret"), git.join("HEAD")).unwrap();
        assert_eq!(inspect().state, "inaccessible");
        fs::remove_file(git.join("HEAD")).unwrap();
        symlink(git.join("packed-refs"), git.join("HEAD")).unwrap();
        assert_eq!(inspect().state, "inaccessible");
        let link = scratch.join("linked");
        symlink(&root, &link).unwrap();
        assert_eq!(super::super::inspect(&link).state, "inaccessible");
        fs::remove_dir_all(scratch).unwrap();
    }
}
