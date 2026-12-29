//! Creating a worktree is additive. Prepare it inside the private shadow,
//! then publish only new names relative to pinned directories with RENAME_EXCL.
//! Do not run checkout, hooks, git commands or cleanup on the live repository.
use super::{
    git::copy_file,
    journal::{Journal, Phase, Scope},
    repository::{
        exists, leaf, plain_label, same, trusted_dir, trusted_owner, visible, Repository, Tree,
        MAX_TREES, META_LIMIT,
    },
    shadow::Snapshot,
    Fault, Local,
};
use crate::{
    project_folder::pinned_path_is,
    project_folder_git::{
        mac::{entry, read},
        safe_component,
    },
    Store,
};
use std::{
    ffi::CString,
    fs::{self, File},
    os::{
        fd::AsRawFd,
        unix::fs::{MetadataExt, OpenOptionsExt, PermissionsExt},
    },
    path::{Path, PathBuf},
};

#[derive(Debug, Clone, Eq, PartialEq)]
pub(super) enum Plan {
    Create {
        branch: String,
        folder: String,
        commit: String,
    },
    Switch(Tree),
}

pub(super) fn heads(repo: &Repository) -> Local<File> {
    trusted_dir(&trusted_dir(&repo.common, "refs")?, "heads")
}

pub(super) fn available(repo: &Repository, branch: &str, folder: &str, phase: Phase) -> Local<()> {
    let branches = heads(repo)?;
    if (phase < Phase::Branched && exists(&branches, branch)?)
        || (phase != Phase::Locked && exists(&branches, &format!("{branch}.lock"))?)
        || exists(&repo.common, "packed-refs.lock")?
        || (phase < Phase::CheckedOut && exists(&repo.parent, folder)?)
        || repo.branches.iter().any(|b| {
            b.name.eq_ignore_ascii_case(branch) && (phase < Phase::Branched || b.name != branch)
        })
        || repo.trees.iter().any(|tree| {
            if phase == Phase::Published
                && tree.name == folder
                && tree.registration.as_deref() == Some(branch)
                && tree.head.branch.as_deref() == Some(branch)
            {
                return false;
            }
            tree.name.eq_ignore_ascii_case(folder)
                || tree
                    .head
                    .branch
                    .as_deref()
                    .is_some_and(|b| b.eq_ignore_ascii_case(branch))
        })
    {
        return Err(Fault::Collision);
    }
    if let Some(worktrees) = entry(&repo.common, "worktrees", true)? {
        trusted_owner(&worktrees)?;
        if phase < Phase::Published && exists(&worktrees, branch)? {
            return Err(Fault::Collision);
        }
    }
    if let Some(packed) = read(&repo.common, "packed-refs", META_LIMIT)? {
        let needle = format!("refs/heads/{branch}").to_ascii_lowercase();
        for (_, reference) in packed.lines().filter_map(|line| line.split_once(' ')) {
            let reference = reference.trim_end().to_ascii_lowercase();
            if reference == needle || reference.starts_with(&format!("{needle}/")) {
                return Err(Fault::Collision);
            }
        }
    }
    Ok(())
}

pub(super) fn folder_for(repo: &Repository, branch: &str) -> Local<String> {
    if !safe_component(branch)
        || !plain_label(branch)
        || !branch.as_bytes()[0].is_ascii_alphanumeric()
        || branch.len() > 48
        || branch.eq_ignore_ascii_case("HEAD")
        || branch.ends_with(".lock")
    {
        return Err(Fault::Name);
    }
    let folder = format!("{}-{branch}", leaf(&repo.main)?);
    if !plain_label(&folder) {
        return Err(Fault::Name);
    }
    Ok(folder)
}

impl Plan {
    pub fn create(repo: &Repository, branch: &str) -> Local<Self> {
        trusted_owner(&repo.parent)?;
        let folder = folder_for(repo, branch)?;
        if repo.trees.len() >= MAX_TREES {
            return Err(Fault::Limit);
        }
        let commit = repo.head().commit.clone().ok_or(Fault::Unborn)?;
        available(repo, branch, &folder, Phase::Prepared)?;
        Ok(Self::Create {
            branch: branch.to_owned(),
            folder,
            commit,
        })
    }

    pub fn switch(repo: &Repository, index: usize) -> Local<Self> {
        trusted_owner(&repo.parent)?;
        let tree = repo
            .trees
            .get(index)
            .filter(|t| !t.current && !t.locked)
            .ok_or(Fault::Stale)?;
        tree.head.commit.as_ref().ok_or(Fault::Unborn)?;
        Ok(Self::Switch(tree.clone()))
    }

    pub fn path(&self, repo: &Repository) -> PathBuf {
        repo.main.with_file_name(match self {
            Self::Create { folder, .. } => folder,
            Self::Switch(tree) => &tree.name,
        })
    }

    pub fn confirmation(
        &self,
        repo: &Repository,
        project: i64,
    ) -> Local<(&'static str, String, &'static str)> {
        let (title, summary, action) = match self {
            Self::Create { branch, commit, .. } => (
                "创建并绑定新工作树？",
                format!("将在本地新增分支 {branch}、工作树目录和 Git 登记。\n起点 {commit}\n若中断，应用会保留尚未发布的文件和恢复记录，等待你确认。"),
                "创建并切换",
            ),
            Self::Switch(tree) => (
                "切换项目绑定的工作树？",
                format!(
                    "将检查目标目录的改动，并将项目绑定到该工作树。\n{} · {}",
                    tree.head.branch.as_deref().unwrap_or("分离 HEAD"),
                    tree.head.commit.as_deref().ok_or(Fault::Unborn)?
                ),
                "检查并切换",
            ),
        };
        let detail = format!("项目 {project}\n当前目录 {}\n目标目录 {}\n\n{summary}\n\n原目录保留。原有交接授权将失效，Agent 不会自动获得访问权限。",
            repo.path.display(), self.path(repo).display());
        crate::project_context::safe_text(&detail, 2048).map_err(|_| Fault::Protected)?;
        Ok((title, detail, action))
    }
}

pub(super) fn rename_new(from: &File, old: &str, to: &File, new: &str) -> Local<()> {
    if [old, new]
        .iter()
        .any(|s| s.contains('/') || matches!(*s, "." | ".." | ""))
    {
        return Err(Fault::Layout);
    }
    let old = CString::new(old).map_err(|_| Fault::Layout)?;
    let new = CString::new(new).map_err(|_| Fault::Layout)?;
    // SAFETY: no traversal; both parent descriptors are live for the call.
    let result = unsafe {
        libc::renameatx_np(
            from.as_raw_fd(),
            old.as_ptr(),
            to.as_raw_fd(),
            new.as_ptr(),
            libc::RENAME_EXCL,
        )
    };
    if result != 0 {
        return Err(Fault::Collision);
    }
    Ok(())
}

fn stage_contents(snapshot: &Snapshot, staging: &Path) -> Local<()> {
    // Require the exact regular-file tree. A submodule deleted from the
    // index must never disappear behind --ignore-submodules.
    let listing = snapshot.committed.as_deref().ok_or(Fault::Unborn)?;
    if listing.split_terminator('\0').count() != snapshot.index.files.len() {
        return Err(Fault::Dirty);
    }
    let mut budget = 192 * 1024 * 1024;
    for line in listing.split_terminator('\0') {
        snapshot.scratch.check_time()?;
        let (meta, path) = line.split_once('\t').ok_or(Fault::Layout)?;
        if !visible(path) {
            return Err(Fault::Protected);
        }
        let (oid, executable) = snapshot.index.files.get(path).ok_or(Fault::Dirty)?;
        let mode = if *executable { "100755" } else { "100644" };
        if meta != format!("{mode} blob {oid}") {
            return Err(Fault::Dirty);
        }
        let target = staging.join(path);
        fs::create_dir_all(target.parent().ok_or(Fault::Layout)?)?;
        let source = File::open(snapshot.scratch.tree.join(path))?;
        copy_file(&source, &target, &mut budget, *executable)?;
    }
    Ok(())
}

pub(super) fn publish(
    scope: Scope<'_>,
    repo: &Repository,
    snapshot: &Snapshot,
    plan: &Plan,
) -> Local<(Repository, Journal)> {
    if Journal::load(scope, repo)?.is_some() {
        return Err(Fault::Partial);
    }
    snapshot.report.writable()?;
    let Plan::Create {
        branch,
        folder,
        commit,
    } = plan
    else {
        return Err(Fault::Layout);
    };
    if &Plan::create(repo, branch)? != plan {
        return Err(Fault::Stale);
    }
    let source = File::open(snapshot.scratch.base.path())?;
    let base = snapshot.scratch.base.path().join("publication");
    fs::create_dir(&base)?;
    fs::set_permissions(&base, fs::Permissions::from_mode(0o700))?;
    if source.metadata()?.dev() != repo.root.metadata()?.dev() {
        return Err(Fault::Volume);
    }
    let staging = base.join("new-tree");
    let admin = base.join("new-admin");
    for d in [&staging, &admin] {
        fs::create_dir(d)?;
        fs::set_permissions(d, fs::Permissions::from_mode(0o700))?;
    }
    stage_contents(snapshot, &staging)?;
    let path = plan.path(repo);
    let registration = repo.main.join(".git/worktrees").join(branch);
    fs::write(
        staging.join(".git"),
        format!("gitdir: {}\n", registration.display()),
    )?;
    fs::write(admin.join("gitdir"), format!("{}/.git\n", path.display()))?;
    fs::write(admin.join("commondir"), "../..\n")?;
    fs::write(admin.join("HEAD"), format!("ref: refs/heads/{branch}\n"))?;
    if !snapshot.index.files.is_empty() {
        fs::copy(snapshot.scratch.git.join("index"), admin.join("index"))?;
    }
    fs::write(base.join("new-ref"), format!("{commit}\n"))?;
    let branches = heads(repo)?;
    // Recheck the active folder, registration, HEAD, and all file changes
    // after staging. The source checkout is never edited, even on failure.
    let fresh = Repository::open(&repo.path, trusted_dir(&repo.parent, leaf(&repo.path)?)?)?;
    if !same(&fresh.root, &repo.root)?
        || !same(&fresh.common, &repo.common)?
        || !same(&fresh.admin, &repo.admin)?
        || !same(&heads(&fresh)?, &branches)?
    {
        return Err(Fault::Stale);
    }
    snapshot.revalidate(&fresh)?;
    available(repo, branch, folder, Phase::Prepared)?;
    let registrations = match entry(&repo.common, "worktrees", true)? {
        Some(dir) => {
            trusted_owner(&dir)?;
            dir
        }
        None => {
            let result =
                unsafe { libc::mkdirat(repo.common.as_raw_fd(), c"worktrees".as_ptr(), 0o700) };
            if result != 0 {
                return Err(Fault::Collision);
            }
            trusted_dir(&repo.common, "worktrees")?
        }
    };
    let ref_path = repo.main.join(".git/refs/heads");
    if !pinned_path_is(&branches, &ref_path)
        || !pinned_path_is(&registrations, &repo.main.join(".git/worktrees"))
        || !pinned_path_is(&repo.parent, repo.main.parent().ok_or(Fault::Layout)?)
        || !pinned_path_is(&repo.root, &repo.path)
    {
        return Err(Fault::Stale);
    }
    // Persist the remaining moves and their identities before the first
    // public name appears. A dropped Scratch never erases recovery evidence.
    let journal = Journal::start(
        scope,
        repo,
        branch,
        &source,
        &base,
        &branches,
        &registrations,
    )?;
    let next = journal
        .advance(repo, Phase::Prepared)
        .map_err(|_| Fault::Partial)?;
    Ok((next, journal))
}

pub(super) fn bind(db: &mut Store, project: i64, previous: i64, next: &Repository) -> Local<()> {
    let path = next.path.to_str().ok_or(Fault::Stale)?;
    let volume =
        crate::project_folder::volume_uuid_from_file(&next.root).map_err(|_| Fault::Stale)?;
    let inode = next.root.metadata()?.ino().to_string();
    let date = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|_| Fault::Stale)?
        .as_millis() as i64;
    // Persist the identity of the checked handle, never re-resolve a UI path.
    let tx = db.0.transaction().map_err(|_| Fault::Stale)?;
    if tx
        .execute(
            "UPDATE project_folders SET canonical_path=?, volume_id=?, directory_id=?,
            bound_at_ms=max(bound_at_ms+1,?) WHERE project_id=? AND bound_at_ms=?
            AND EXISTS(SELECT 1 FROM selection WHERE project=?)",
            rusqlite::params![path, volume, inode, date, project, previous, project],
        )
        .map_err(|_| Fault::Stale)?
        != 1
    {
        return Err(Fault::Stale);
    }
    let current = fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW_ANY | libc::O_NONBLOCK)
        .open(&next.path)?;
    if !same(&current, &next.root)? {
        return Err(Fault::Stale);
    }
    tx.commit().map_err(|_| Fault::Stale)?;
    Ok(())
}
