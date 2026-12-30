//! An interrupted worktree publication is never an invitation to rerun create.
//! Move a sealed bundle into private, same-volume application storage before
//! exposing the first Git name. Moves preserve file IDs. Observe both sides of
//! every move on restart, without trusting a progress counter or any UI path.
use super::{
    repository::{
        leaf, names, same, stat, trusted_dir, trusted_owner, visible, Repository, MAX_TREES,
    },
    shadow::{Snapshot, FILE_COUNT},
    worktree::{available, folder_for, heads, rename_new},
    Decision, Fault, Local,
};
use crate::{
    project_folder::{pinned_path_is, volume_uuid_from_file},
    project_folder_git::{
        is_oid,
        mac::{entry, read},
    },
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs::{File, OpenOptions},
    io::Write,
    os::unix::fs::{MetadataExt, OpenOptionsExt},
    path::{Path, PathBuf},
};

#[derive(Clone, Copy)]
pub(super) struct Scope<'a> {
    pub data: &'a Path,
    pub project: i64,
    pub bound: i64,
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum Phase {
    Prepared,
    Locked,
    Branched,
    CheckedOut,
    Published,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Evidence {
    Missing,
    Verified,
    Changed,
}

#[derive(Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Receipt {
    version: u8,
    project: i64,
    bound: i64,
    branch: String,
    commit: String,
    main_path: [u8; 32],
    source: u64,
    source_admin: u64,
    source_branch: Option<String>,
    parent: u64,
    common: u64,
    heads: u64,
    registrations: u64,
    bundle: u64,
    reference: u64,
    checkout: Seal,
    admin: Seal,
}

#[derive(PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Seal {
    inode: u64,
    digest: [u8; 32],
}

// Renaming a directory changes its own ctime. Seal its identity and all child
// names, types, IDs, permissions, sizes and change times. No file contents
// (including a new untracked file) are read during this traversal.
impl Seal {
    fn capture(dir: &File) -> Local<Self> {
        fn walk(dir: &File, path: &str, left: &mut usize, digest: &mut Sha256) -> Local<()> {
            let rows = names(dir, *left)?;
            *left = left.checked_sub(rows.len()).ok_or(Fault::Limit)?;
            for (name, _) in rows {
                let relative = format!("{path}{name}");
                let meta = stat(dir, &name)?.ok_or(Fault::Stale)?;
                let kind = meta.st_mode & libc::S_IFMT;
                // Allow the project context directory only as a container.
                // visible() still rejects its backups and every other child.
                if !(visible(&relative)
                    || (relative == ".git" && kind == libc::S_IFREG)
                    || (relative == ".libravion" && kind == libc::S_IFDIR))
                    || meta.st_uid != unsafe { libc::geteuid() }
                    || meta.st_mode & 0o022 != 0
                {
                    return Err(Fault::Untrusted);
                }
                digest.update(relative.as_bytes());
                digest.update([0]);
                digest.update(meta.st_mode.to_le_bytes());
                digest.update(meta.st_ino.to_le_bytes());
                digest.update(meta.st_size.to_le_bytes());
                digest.update(meta.st_ctime.to_le_bytes());
                digest.update(meta.st_ctime_nsec.to_le_bytes());
                match kind {
                    libc::S_IFREG if meta.st_nlink == 1 => (),
                    libc::S_IFDIR => walk(
                        &trusted_dir(dir, &name)?,
                        &format!("{relative}/"),
                        left,
                        digest,
                    )?,
                    _ => return Err(Fault::Untrusted),
                }
            }
            Ok(())
        }
        trusted_owner(dir)?;
        let mut digest = Sha256::new();
        let mut budget = FILE_COUNT + 8;
        walk(dir, "", &mut budget, &mut digest)?;
        Ok(Self {
            inode: dir.metadata()?.ino(),
            digest: digest.finalize().into(),
        })
    }

    fn observe(&self, parent: &File, name: &str) -> Evidence {
        inspect(parent, name, self.inode, true, || {
            Ok(Self::capture(&trusted_dir(parent, name)?)? == *self)
        })
    }
}

fn inspect(
    parent: &File,
    name: &str,
    inode: u64,
    directory: bool,
    check: impl FnOnce() -> Local<bool>,
) -> Evidence {
    let kind = if directory {
        libc::S_IFDIR
    } else {
        libc::S_IFREG
    };
    match stat(parent, name) {
        Ok(None) => Evidence::Missing,
        Ok(Some(m))
            if m.st_ino == inode
                && m.st_mode & libc::S_IFMT == kind
                && m.st_uid == unsafe { libc::geteuid() }
                && m.st_mode & 0o022 == 0
                && check() == Ok(true) =>
        {
            Evidence::Verified
        }
        _ => Evidence::Changed,
    }
}

pub(super) struct Journal {
    root: File,
    dir: File,
    name: String,
    path: PathBuf,
    proof: Receipt,
    folder: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Review {
    pub snapshot: String,
    main: String,
    branch: String,
    folder: String,
    commit: String,
    lock: Evidence,
    reference: Evidence,
    checkout: Evidence,
    registration: Evidence,
    pub phase: Option<Phase>,
    pub can_finish: bool,
    pub can_clear: bool,
    already_bound: bool,
}

const RECEIPT: &str = "receipt.json";

fn location(scope: Scope<'_>, repo: &Repository) -> Local<(File, String)> {
    let root = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW_ANY | libc::O_NONBLOCK)
        .open(scope.data)?;
    trusted_owner(&root)?;
    if !pinned_path_is(&root, scope.data)
        || scope.data.starts_with(&repo.main)
        || scope.data.starts_with(&repo.path)
    {
        return Err(Fault::Untrusted);
    }
    let volume = volume_uuid_from_file(&repo.common).map_err(|_| Fault::Volume)?;
    Ok((
        root,
        format!(
            "worktree-{volume}-{}.pending",
            repo.common.metadata()?.ino()
        ),
    ))
}

fn path_id(repo: &Repository) -> [u8; 32] {
    Sha256::digest(repo.main.as_os_str().as_encoded_bytes()).into()
}

fn read_proof(dir: &File) -> Local<Receipt> {
    trusted_owner(dir)?;
    let file = entry(dir, RECEIPT, false)?.ok_or(Fault::RecoveryBlocked)?;
    trusted_owner(&file)?;
    if dir.metadata()?.mode() & 0o077 != 0 || file.metadata()?.mode() & 0o077 != 0 {
        return Err(Fault::RecoveryBlocked);
    }
    let data = read(dir, RECEIPT, 4096)?.ok_or(Fault::RecoveryBlocked)?;
    serde_json::from_str(&data).map_err(|_| Fault::RecoveryBlocked)
}

#[cfg(test)]
thread_local! {
    pub(super) static INTERRUPT: std::cell::Cell<Option<Phase>> = const { std::cell::Cell::new(None) };
}

impl Journal {
    pub fn load(scope: Scope<'_>, repo: &Repository) -> Local<Option<Self>> {
        let (root, name) = location(scope, repo)?;
        if stat(&root, &name)?.is_none() {
            return Ok(None);
        }
        let dir = trusted_dir(&root, &name).map_err(|_| Fault::RecoveryBlocked)?;
        let proof = read_proof(&dir).map_err(|_| Fault::RecoveryBlocked)?;
        if proof.version != 1
            || proof.project != scope.project
            || proof.bundle != dir.metadata()?.ino()
            || proof.common != repo.common.metadata()?.ino()
            || proof.main_path != path_id(repo)
            || proof.commit.len() != 40
            || !is_oid(&proof.commit)
        {
            return Err(Fault::RecoveryBlocked);
        }
        let folder = folder_for(repo, &proof.branch).map_err(|_| Fault::RecoveryBlocked)?;
        Ok(Some(Self {
            path: scope.data.join(&name),
            root,
            name,
            dir,
            proof,
            folder,
        }))
    }

    pub fn start(
        scope: Scope<'_>,
        repo: &Repository,
        branch: &str,
        source: &File,
        base: &Path,
        branches: &File,
        registrations: &File,
    ) -> Local<Self> {
        let (root, name) = location(scope, repo)?;
        if root.metadata()?.dev() != repo.common.metadata()?.dev() {
            return Err(Fault::Volume);
        }
        let dir = trusted_dir(source, "publication")?;
        let proof = Receipt {
            version: 1,
            project: scope.project,
            bound: scope.bound,
            branch: branch.into(),
            commit: repo.head().commit.clone().ok_or(Fault::Unborn)?,
            main_path: path_id(repo),
            source: repo.root.metadata()?.ino(),
            source_admin: repo.admin.metadata()?.ino(),
            source_branch: repo.head().branch.clone(),
            parent: repo.parent.metadata()?.ino(),
            common: repo.common.metadata()?.ino(),
            heads: branches.metadata()?.ino(),
            registrations: registrations.metadata()?.ino(),
            bundle: dir.metadata()?.ino(),
            reference: entry(&dir, "new-ref", false)?
                .ok_or(Fault::Stale)?
                .metadata()?
                .ino(),
            checkout: Seal::capture(&trusted_dir(&dir, "new-tree")?)?,
            admin: Seal::capture(&trusted_dir(&dir, "new-admin")?)?,
        };
        let folder = folder_for(repo, branch)?;
        let mut receipt = OpenOptions::new()
            .create_new(true)
            .write(true)
            .mode(0o600)
            .open(base.join(RECEIPT))?;
        receipt.write_all(&serde_json::to_vec(&proof).map_err(|_| Fault::Layout)?)?;
        receipt.sync_all()?;
        dir.sync_all()?;
        rename_new(source, "publication", &root, &name)?;
        root.sync_all().map_err(|_| Fault::Partial)?;
        Ok(Self {
            path: scope.data.join(&name),
            root,
            name,
            dir,
            proof,
            folder,
        })
    }

    fn pins(&self, repo: &Repository) -> Local<(File, File)> {
        let branches = heads(repo)?;
        let registrations = trusted_dir(&repo.common, "worktrees")?;
        trusted_owner(&repo.parent)?;
        let p = &self.proof;
        if !pinned_path_is(&self.dir, &self.path)
            || read_proof(&self.dir)? != *p
            || !same(&self.dir, &trusted_dir(&self.root, &self.name)?)?
            || !pinned_path_is(&repo.root, &repo.path)
            || !pinned_path_is(&repo.common, &repo.main.join(".git"))
            || !pinned_path_is(&branches, &repo.main.join(".git/refs/heads"))
            || !pinned_path_is(&registrations, &repo.main.join(".git/worktrees"))
            || !pinned_path_is(&repo.parent, repo.main.parent().ok_or(Fault::Layout)?)
            || p.parent != repo.parent.metadata()?.ino()
            || p.common != repo.common.metadata()?.ino()
            || p.heads != branches.metadata()?.ino()
            || p.registrations != registrations.metadata()?.ino()
            || p.main_path != path_id(repo)
        {
            return Err(Fault::Stale);
        }
        Ok((branches, registrations))
    }

    fn reference(&self, dir: &File, name: &str) -> Evidence {
        inspect(dir, name, self.proof.reference, false, || {
            Ok(read(dir, name, 64)?.as_deref() == Some(&format!("{}\n", self.proof.commit)))
        })
    }

    fn artifacts(&self, repo: &Repository) -> Local<([Evidence; 4], [Evidence; 3])> {
        let (branches, registrations) = self.pins(repo)?;
        let p = &self.proof;
        let live = [
            self.reference(&branches, &format!("{}.lock", p.branch)),
            self.reference(&branches, &p.branch),
            p.checkout.observe(&repo.parent, &self.folder),
            p.admin.observe(&registrations, &p.branch),
        ];
        let staged = [
            self.reference(&self.dir, "new-ref"),
            p.checkout.observe(&self.dir, "new-tree"),
            p.admin.observe(&self.dir, "new-admin"),
        ];
        if names(&self.dir, 4)?.iter().any(|(name, _)| {
            !matches!(
                name.as_str(),
                RECEIPT | "new-ref" | "new-tree" | "new-admin"
            )
        }) {
            return Err(Fault::RecoveryBlocked);
        }
        Ok((live, staged))
    }

    fn phase(live: [Evidence; 4], staged: [Evidence; 3]) -> Option<Phase> {
        use Evidence::{Missing as N, Verified as Y};
        match (live, staged) {
            ([N, N, N, N], [Y, Y, Y]) => Some(Phase::Prepared),
            ([Y, N, N, N], [N, Y, Y]) => Some(Phase::Locked),
            ([N, Y, N, N], [N, Y, Y]) => Some(Phase::Branched),
            ([N, Y, Y, N], [N, N, Y]) => Some(Phase::CheckedOut),
            ([N, Y, Y, Y], [N, N, N]) => Some(Phase::Published),
            _ => None,
        }
    }

    pub fn review(
        &self,
        scope: Scope<'_>,
        repo: &Repository,
        scan: Option<&Snapshot>,
    ) -> Local<Review> {
        let p = &self.proof;
        let (live, staged) = self
            .artifacts(repo)
            .unwrap_or(([Evidence::Changed; 4], [Evidence::Changed; 3]));
        let [lock, reference, checkout, registration] = live;
        let phase = Self::phase(live, staged);
        let source = scope.project == p.project
            && scope.bound == p.bound
            && p.source == repo.root.metadata()?.ino()
            && p.source_admin == repo.admin.metadata()?.ino()
            && p.source_branch == repo.head().branch;
        let already_bound = scope.project == p.project
            && scope.bound > p.bound
            && phase == Some(Phase::Published)
            && repo.root.metadata()?.ino() == p.checkout.inode
            && repo.admin.metadata()?.ino() == p.admin.inode;
        let clean = scan.is_some_and(|s| s.report.writable().is_ok())
            && repo.head().commit.as_ref() == Some(&p.commit);
        let eligible = clean
            && phase.is_some_and(|step| {
                (step == Phase::Published || repo.trees.len() < MAX_TREES)
                    && available(repo, &p.branch, &self.folder, step).is_ok()
            });
        // A human may already have moved the entire partial publication aside.
        // Clearing in that case archives the remaining private bundle verbatim.
        let removed = live == [Evidence::Missing; 4]
            && !staged.contains(&Evidence::Changed)
            && available(repo, &p.branch, &self.folder, Phase::Prepared).is_ok();
        let can_finish = source && eligible;
        let can_clear = (source && clean && removed)
            || ((source || already_bound) && eligible && phase == Some(Phase::Published));
        let data = serde_json::to_vec(&(
            p,
            scope.bound,
            live,
            staged,
            scan.map(|s| &s.report.snapshot),
            can_finish,
            can_clear,
        ))
        .map_err(|_| Fault::Layout)?;
        Ok(Review {
            snapshot: Sha256::digest(data)
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect(),
            main: leaf(&repo.main)?.to_owned(),
            branch: p.branch.clone(),
            folder: self.folder.clone(),
            commit: p.commit.clone(),
            lock,
            reference,
            checkout,
            registration,
            phase,
            can_finish,
            can_clear,
            already_bound,
        })
    }

    pub fn check(
        &self,
        scope: Scope<'_>,
        repo: &Repository,
        scan: &Snapshot,
        expected: &str,
        decision: Decision,
    ) -> Local<Review> {
        scan.revalidate(repo)?;
        let review = self.review(scope, repo, Some(scan))?;
        if review.snapshot != expected {
            return Err(Fault::Stale);
        }
        match decision {
            Decision::Finish if review.can_finish => Ok(review),
            Decision::Clear if review.can_clear => Ok(review),
            _ => Err(Fault::RecoveryBlocked),
        }
    }

    pub fn confirmation(
        &self,
        repo: &Repository,
        review: &Review,
        decision: Decision,
    ) -> Local<(&'static str, String, &'static str)> {
        let (title, action, note) = match decision {
            Decision::Finish => (
                "补全工作树并切换绑定？",
                "补全并切换",
                match review.phase {
                    Some(Phase::Published) => "工作树已发布。只更新项目绑定，原有交接授权将失效。",
                    Some(Phase::CheckedOut) => "只补 Git 登记并更新项目绑定，原有交接授权将失效。",
                    Some(Phase::Branched) => {
                        "只补目录和 Git 登记并更新项目绑定，原有交接授权将失效。"
                    }
                    Some(Phase::Locked) => {
                        "将已核对的锁转为分支，补全目录、登记并切换绑定。原有交接授权将失效。"
                    }
                    Some(Phase::Prepared) => {
                        "将发布已暂存的分支、目录和登记并切换绑定。原有交接授权将失效。"
                    }
                    None => return Err(Fault::RecoveryBlocked),
                }
                .to_string(),
            ),
            Decision::Clear if review.phase == Some(Phase::Published) => (
                "清理已完成的恢复记录？",
                "仅清理记录",
                "将保留分支、目录和 Git 登记，不切换项目绑定。".into(),
            ),
            Decision::Clear => (
                "结束这次未完成的创建？",
                "归档并结束",
                format!(
                    "未发现已发布的产物。不会删除或创建任何项目文件。剩余暂存与记录将保留在\n{}",
                    self.path.with_file_name(self.kept()).display()
                ),
            ),
        };
        let body = format!(
            "项目 {} · {}\n{}\n目标目录 {}\n起点 {}\n\n{}",
            self.proof.project,
            self.proof.branch,
            repo.path.display(),
            repo.main.with_file_name(&self.folder).display(),
            self.proof.commit,
            note
        );
        crate::project_context::safe_text(&body, 3072).map_err(|_| Fault::Protected)?;
        Ok((title, body, action))
    }

    fn kept(&self) -> String {
        format!("{}.saved-{}", self.name, self.proof.bundle)
    }

    pub fn advance(&self, repo: &Repository, mut step: Phase) -> Local<Repository> {
        let p = &self.proof;
        let lock = format!("{}.lock", p.branch);
        loop {
            #[cfg(test)]
            if INTERRUPT.get() == Some(step) {
                return Err(Fault::Partial);
            }
            let (live, staged) = self.artifacts(repo)?;
            if Self::phase(live, staged) != Some(step) {
                return Err(Fault::Stale);
            }
            available(repo, &p.branch, &self.folder, step)?;
            let (branches, registrations) = self.pins(repo)?;
            // Scanning the checkout may take time. Recheck the small reference
            // immediately before the next move, including the lock handoff.
            let reference = match step {
                Phase::Prepared => self.reference(&self.dir, "new-ref"),
                Phase::Locked => self.reference(&branches, &lock),
                _ => self.reference(&branches, &p.branch),
            };
            if reference != Evidence::Verified {
                return Err(Fault::Stale);
            }
            step = match step {
                Phase::Prepared => {
                    rename_new(&self.dir, "new-ref", &branches, &lock)?;
                    Phase::Locked
                }
                Phase::Locked => {
                    rename_new(&branches, &lock, &branches, &p.branch)?;
                    Phase::Branched
                }
                Phase::Branched => {
                    rename_new(&self.dir, "new-tree", &repo.parent, &self.folder)?;
                    Phase::CheckedOut
                }
                Phase::CheckedOut => {
                    rename_new(&self.dir, "new-admin", &registrations, &p.branch)?;
                    Phase::Published
                }
                Phase::Published => {
                    let target = trusted_dir(&repo.parent, &self.folder)?;
                    let next = Repository::open(&repo.main.with_file_name(&self.folder), target)?;
                    if !same(&next.common, &repo.common)?
                        || next.root.metadata()?.ino() != p.checkout.inode
                        || next.admin.metadata()?.ino() != p.admin.inode
                        || next.head().branch.as_ref() != Some(&p.branch)
                        || next.head().commit.as_ref() != Some(&p.commit)
                        || next.operation
                        || next.partial
                    {
                        return Err(Fault::Stale);
                    }
                    return Ok(next);
                }
            };
        }
    }

    // Never remove or move any live project artifact during cleanup. A completed
    // bundle contains only our receipt; a manually resolved one is retained.
    pub fn retire(&self, repo: &Repository, scan: &Snapshot, completed: bool) -> Local<()> {
        let (live, staged) = self.artifacts(repo)?;
        if completed {
            if Self::phase(live, staged) != Some(Phase::Published) {
                return Err(Fault::Partial);
            }
            let scratch = File::open(scan.scratch.base.path())?;
            rename_new(&self.root, &self.name, &scratch, "closed-record")?;
        } else {
            if live != [Evidence::Missing; 4] || staged.contains(&Evidence::Changed) {
                return Err(Fault::RecoveryBlocked);
            }
            rename_new(&self.root, &self.name, &self.root, &self.kept())?;
        }
        self.root.sync_all()?;
        Ok(())
    }
}
