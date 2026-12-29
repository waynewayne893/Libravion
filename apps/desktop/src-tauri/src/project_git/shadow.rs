//! Rebuild a minimal repository from local objects and validated index rows.
//! Never let a working file, ignore rule or untracked path select a command.
//! Untracked contents are opened only for an explicit, fresh diff selection.
use super::{
    git::{copy_file, Scratch, OUTPUT},
    repository::{
        exists, names, stat, trusted_dir, valid_leaf, valid_path, visible, Branch, Repository,
        Tree, MAX_CHANGES, META_LIMIT,
    },
    Fault, Local,
};
use crate::{
    project_context::safe_text,
    project_folder_git::{is_oid, mac::entry},
};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs::{self, File},
    os::unix::fs::MetadataExt,
};

pub(super) const FILE_COUNT: usize = 24_000;
const OBJECT_COUNT: usize = 32_768;
const OBJECT_BYTES: u64 = 512 * 1024 * 1024;
const WORKING_BYTES: u64 = 192 * 1024 * 1024;
const DIFF_BYTES: usize = 96 * 1024;

fn hexadecimal(s: &str, n: usize) -> bool {
    s.len() == n
        && s.bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

fn objects(repo: &Repository, scratch: &Scratch) -> Local<()> {
    let dir = trusted_dir(&repo.common, "objects")?;
    let mut bytes = OBJECT_BYTES;
    let mut remaining: usize = OBJECT_COUNT;
    // Select only exact loose object and pack/index file names. In particular
    // no info/alternates, promisor remotes, URL mappings or object symlinks.
    for (bucket, _) in names(&dir, 320)? {
        let pack = bucket == "pack";
        if !pack && !hexadecimal(&bucket, 2) {
            continue;
        }
        let source = trusted_dir(&dir, &bucket)?;
        let target = scratch.git.join("objects").join(&bucket);
        if !pack {
            fs::create_dir(&target)?;
        }
        for (name, _) in names(&source, remaining)? {
            scratch.check_time()?;
            remaining = remaining.checked_sub(1).ok_or(Fault::Limit)?;
            if pack {
                let Some((prefix, extension)) = name.rsplit_once('.') else {
                    continue;
                };
                if !matches!(extension, "idx" | "pack")
                    || !prefix
                        .strip_prefix("pack-")
                        .is_some_and(|oid| hexadecimal(oid, 40))
                {
                    continue;
                }
            } else if !hexadecimal(&name, 38) {
                continue;
            }
            let file = entry(&source, &name, false)?.ok_or(Fault::Stale)?;
            copy_file(&file, &target.join(name), &mut bytes, false)?;
        }
    }
    Ok(())
}

fn rows(bytes: &[u8]) -> Local<impl Iterator<Item = &str>> {
    if !bytes.is_empty() && bytes.last() != Some(&0) {
        return Err(Fault::Layout);
    }
    Ok(std::str::from_utf8(bytes)
        .map_err(|_| Fault::Layout)?
        .split_terminator('\0'))
}

pub(super) struct Index {
    pub files: BTreeMap<String, (String, bool)>,
    pub conflict: bool,
}

fn build_index(repo: &Repository, scratch: &Scratch, digest: &mut Sha256) -> Local<Index> {
    let mut files = BTreeMap::new();
    let mut conflict = false;
    if let Some(index) = entry(&repo.admin, "index", false)? {
        let mut budget = META_LIMIT * 3;
        copy_file(
            &index,
            &scratch.git.join("source-index"),
            &mut budget,
            false,
        )?;
        let data = scratch.command(&["ls-files", "--stage", "-z"], None, OUTPUT, true)?;
        digest.update(&data);
        for row in rows(&data)? {
            let (info, path) = row.split_once('\t').ok_or(Fault::Layout)?;
            let mut info = info.split(' ');
            let executable = match info.next() {
                Some("100755") => true,
                Some("100644") => false,
                _ => return Err(Fault::Layout), // gitlink, symlink, sparse tree
            };
            let oid = info
                .next()
                .filter(|s| s.len() == 40 && is_oid(s))
                .ok_or(Fault::Layout)?;
            match info.next() {
                Some("0") => (),
                Some("1" | "2" | "3") => conflict = true,
                _ => return Err(Fault::Layout),
            }
            if info.next().is_some() || !valid_path(path) {
                return Err(Fault::Layout);
            }
            files.insert(path.to_owned(), (oid.to_owned(), executable));
            if files.len() > FILE_COUNT {
                return Err(Fault::Limit);
            }
        }
        // Rebuild from mode, OID and validated pathname only. Discard stat
        // cache, fsmonitor, assume-unchanged, skip-worktree and extensions.
        if !files.is_empty() {
            scratch.command(
                &["update-index", "-z", "--index-info"],
                Some(&data),
                1024,
                false,
            )?;
        }
    }
    Ok(Index { files, conflict })
}

fn stamp(file: &File, digest: &mut Sha256) -> Local<()> {
    let m = file.metadata()?;
    digest.update(m.dev().to_le_bytes());
    digest.update(m.ino().to_le_bytes());
    digest.update(m.ctime().to_le_bytes());
    digest.update(m.ctime_nsec().to_le_bytes());
    digest.update(m.len().to_le_bytes());
    Ok(())
}

fn metadata_stamp(parent: &File, name: &str, digest: &mut Sha256) -> Local<Option<libc::stat>> {
    digest.update(name.as_bytes());
    digest.update([0]);
    let Some(m) = stat(parent, name)? else {
        digest.update([0]);
        return Ok(None);
    };
    digest.update([1]);
    digest.update(m.st_dev.to_le_bytes());
    digest.update(m.st_ino.to_le_bytes());
    digest.update(m.st_mode.to_le_bytes());
    digest.update(m.st_ctime.to_le_bytes());
    digest.update(m.st_ctime_nsec.to_le_bytes());
    digest.update(m.st_size.to_le_bytes());
    Ok(Some(m))
}

fn metadata(repo: &Repository) -> Local<Sha256> {
    let mut digest = Sha256::new();
    for file in [&repo.root, &repo.common, &repo.admin] {
        stamp(file, &mut digest)?;
    }
    for name in ["HEAD", "index", "index.lock", "HEAD.lock"] {
        metadata_stamp(&repo.admin, name, &mut digest)?;
    }
    metadata_stamp(&repo.common, "packed-refs", &mut digest)?;
    if let Some(info) = entry(&repo.common, "info", true)? {
        metadata_stamp(&info, "exclude", &mut digest)?;
    }
    Ok(digest)
}

struct Mirror<'a> {
    scratch: &'a Scratch,
    index: &'a Index,
    digest: &'a mut Sha256,
    remaining: usize,
    bytes: u64,
    withheld: BTreeSet<String>,
    excluded: BTreeSet<String>,
    copying: bool,
}

fn is_heavy(name: &str) -> bool {
    matches!(
        name,
        "node_modules"
            | ".venv"
            | ".next"
            | ".cache"
            | ".gradle"
            | "dist"
            | "target"
            | "build"
            | "__pycache__"
            | ".pytest_cache"
            | ".idea"
            | "DerivedData"
    )
}

impl Mirror<'_> {
    fn scan(
        repo: &Repository,
        scratch: &Scratch,
        index: &Index,
        mut digest: Sha256,
        copying: bool,
    ) -> Local<([u8; 32], BTreeSet<String>)> {
        let mut mirror = Mirror {
            scratch,
            index,
            digest: &mut digest,
            remaining: FILE_COUNT,
            bytes: WORKING_BYTES,
            withheld: BTreeSet::new(),
            excluded: BTreeSet::new(),
            copying,
        };
        mirror.walk(&repo.root, "")?;
        let hidden = if copying {
            mirror.finish()?
        } else {
            BTreeSet::new()
        };
        Ok((digest.finalize().into(), hidden))
    }

    fn walk(&mut self, source: &File, prefix: &str) -> Local<()> {
        let rows = names(source, self.remaining)?;
        self.remaining = self.remaining.checked_sub(rows.len()).ok_or(Fault::Limit)?;
        for (name, kind) in rows {
            self.scratch.check_time()?;
            if name == ".git" && prefix.is_empty() {
                continue;
            }
            if !valid_leaf(&name) {
                return Err(Fault::Layout);
            }
            let path = format!("{prefix}{name}");
            if !valid_path(&path) {
                return Err(Fault::Layout);
            }
            let target = self.scratch.tree.join(&path);
            let hidden = !visible(&path) && !(path == ".libravion" && kind == libc::DT_DIR);
            self.digest.update(path.as_bytes());
            let info = metadata_stamp(source, &name, self.digest)?.ok_or(Fault::Stale)?;
            match kind {
                libc::DT_DIR => {
                    let nested = format!("{path}/");
                    let tracked = self
                        .index
                        .files
                        .range(nested.clone()..)
                        .next()
                        .is_some_and(|(s, _)| s.starts_with(&nested));
                    if hidden || (is_heavy(&name) && !tracked) {
                        if tracked {
                            self.withheld.insert(path.clone());
                        }
                        self.excluded.insert(nested);
                        if self.copying {
                            fs::create_dir(&target)?;
                        }
                        continue;
                    }
                    let dir = trusted_dir(source, &name)?;
                    if exists(&dir, ".git")? {
                        return Err(Fault::Layout);
                    }
                    if self.copying {
                        fs::create_dir(&target)?;
                    }
                    self.walk(&dir, &nested)?;
                }
                libc::DT_REG => {
                    if hidden {
                        // A zero-length placeholder is sufficient for ignore
                        // matching. Never open credential-shaped filenames.
                        if self.copying {
                            File::create_new(&target)?;
                        }
                        if self.index.files.contains_key(&path) {
                            self.withheld.insert(path);
                        }
                        continue;
                    }
                    if info.st_mode & libc::S_IFMT != libc::S_IFREG
                        || info.st_nlink != 1
                        || info.st_uid != unsafe { libc::geteuid() }
                        || info.st_dev as u64 != source.metadata()?.dev()
                    {
                        return Err(Fault::Untrusted);
                    }
                    if !self.copying {
                        continue;
                    }
                    if name == ".gitignore" || self.index.files.contains_key(&path) {
                        let file = entry(source, &name, false)?.ok_or(Fault::Stale)?;
                        let meta = file.metadata()?;
                        if meta.ino() != info.st_ino {
                            return Err(Fault::Stale);
                        }
                        copy_file(&file, &target, &mut self.bytes, meta.mode() & 0o100 != 0)?;
                    } else {
                        File::create_new(&target)?;
                    }
                }
                _ => {
                    // No reading dangling links, FIFOs, sockets, devices, etc.
                    // A link ignored by Git need not block an entire project.
                    if self.copying {
                        File::create_new(&target)?;
                    }
                    if self.index.files.contains_key(&path) {
                        self.withheld.insert(path);
                    } else {
                        self.excluded.insert(path);
                    }
                }
            }
        }
        Ok(())
    }

    fn finish(mut self) -> Local<BTreeSet<String>> {
        if !self.excluded.is_empty() {
            let mut paths = Vec::new();
            for path in &self.excluded {
                paths.extend_from_slice(path.as_bytes());
                paths.push(0);
            }
            let ignored = self.scratch.command(
                &["check-ignore", "--no-index", "--stdin", "-z"],
                Some(&paths),
                OUTPUT,
                false,
            )?;
            for row in rows(&ignored)? {
                self.excluded.remove(row);
            }
            for path in self.excluded {
                self.withheld.insert(path.trim_end_matches('/').to_owned());
            }
        }
        Ok(self.withheld)
    }
}

#[derive(Debug, Serialize)]
pub(super) struct Change {
    pub path: String,
    pub status: String,
}

#[derive(Debug, Serialize)]
pub(super) struct Report {
    pub snapshot: String,
    pub trees: Vec<Tree>,
    pub branches: Vec<Branch>,
    #[serde(rename = "branchesPartial")]
    pub branches_partial: bool,
    pub changes: Vec<Change>,
    pub hidden: usize,
    pub truncated: bool,
    pub partial: bool,
    pub operation: bool,
}

impl Report {
    pub fn writable(&self) -> Local<()> {
        if self.operation
            || self.partial
            || self.hidden != 0
            || self.truncated
            || !self.changes.is_empty()
        {
            return Err(Fault::Dirty);
        }
        Ok(())
    }

    pub fn check(&self, expected: &str) -> Local<()> {
        if self.snapshot == expected {
            Ok(())
        } else {
            Err(Fault::Stale)
        }
    }

    pub fn reference(&self) -> Local<String> {
        let active = self.trees.iter().find(|t| t.current).ok_or(Fault::Stale)?;
        let mut out = format!(
            "Git 工作树 {} · 分支 {}\n提交 {}\n差异引用 {}",
            active.name,
            active.head.branch.as_deref().unwrap_or("分离 HEAD"),
            active.head.commit.as_deref().unwrap_or("尚无提交"),
            self.snapshot
        );
        if self.operation {
            out.push_str("\n仓库有进行中的操作或锁。");
        }
        if self.hidden != 0 {
            out.push_str("\n有受保护或未能核对的路径，已省略。");
        }
        if self.changes.is_empty() && self.hidden == 0 {
            out.push_str("\n未发现可见文件改动。");
        }
        for (i, row) in self.changes.iter().enumerate() {
            if i == 40 || out.len() + row.path.len() > 7800 {
                out.push_str("\n仅列出部分改动。");
                break;
            }
            out.push_str(&format!("\n[{}] {}", row.status, row.path));
        }
        safe_text(&out, 8192).map_err(|_| Fault::Protected)?;
        Ok(out)
    }
}

pub(super) struct Snapshot {
    pub scratch: Scratch,
    pub index: Index,
    pub report: Report,
    pub committed: Option<String>,
    seal: [u8; 32],
}

impl Snapshot {
    pub fn revalidate(&self, repo: &Repository) -> Local<()> {
        let (seal, _) = Mirror::scan(repo, &self.scratch, &self.index, metadata(repo)?, false)?;
        if seal != self.seal
            || repo.trees != self.report.trees
            || repo.partial != self.report.partial
            || repo.branches != self.report.branches
            || repo.branches_partial != self.report.branches_partial
        {
            return Err(Fault::Stale);
        }
        Ok(())
    }

    pub fn capture(repo: &Repository) -> Local<Self> {
        let head = repo.head().commit.as_deref();
        if head.is_some_and(|oid| oid.len() != 40) {
            return Err(Fault::Layout);
        }
        let scratch = Scratch::new(head)?;
        let mut digest = Sha256::new();
        let initial = metadata(repo)?;
        objects(repo, &scratch)?;
        let committed = if let Some(oid) = head {
            let tree = scratch.run(&["ls-tree", "--full-tree", "-r", "-z", oid], OUTPUT)?;
            for row in rows(&tree)? {
                let (info, path) = row.split_once('\t').ok_or(Fault::Layout)?;
                if !(info.starts_with("100644 blob ") || info.starts_with("100755 blob "))
                    || !valid_path(path)
                {
                    return Err(Fault::Layout);
                }
            }
            Some(String::from_utf8(tree).map_err(|_| Fault::Layout)?)
        } else {
            None
        };
        if let Some(info) = entry(&repo.common, "info", true)? {
            if let Some(exclude) = entry(&info, "exclude", false)? {
                let mut budget = 256 * 1024;
                copy_file(
                    &exclude,
                    &scratch.git.join("info/exclude"),
                    &mut budget,
                    false,
                )?;
            }
        }
        let index = build_index(repo, &scratch, &mut digest)?;
        let (seal, mut hidden) = Mirror::scan(repo, &scratch, &index, initial, true)?;
        digest.update(seal);
        let data = scratch.run(
            &[
                "status",
                "--porcelain=v1",
                "-z",
                "--untracked-files=all",
                "--no-renames",
                "--ignore-submodules=all",
            ],
            OUTPUT,
        )?;
        let mut changes = Vec::new();
        let mut truncated = false;
        for row in rows(&data)? {
            let status = row.get(..2).ok_or(Fault::Layout)?;
            let path = row
                .get(2..)
                .and_then(|p| p.strip_prefix(' '))
                .ok_or(Fault::Layout)?;
            if !status.bytes().all(|b| b" AMDTU?".contains(&b)) {
                return Err(Fault::Layout);
            }
            if !visible(path) || hidden.contains(path) {
                hidden.insert(path.to_owned());
            } else if changes.len() < MAX_CHANGES {
                changes.push(Change {
                    path: path.to_owned(),
                    status: status.to_owned(),
                });
            } else {
                truncated = true;
            }
        }
        let mut report = Report {
            snapshot: String::new(),
            trees: repo.trees.clone(),
            branches: repo.branches.clone(),
            branches_partial: repo.branches_partial,
            changes,
            hidden: hidden.len(),
            truncated,
            partial: repo.partial,
            operation: repo.operation || index.conflict,
        };
        digest.update(&data);
        digest.update(serde_json::to_vec(&report).map_err(|_| Fault::Layout)?);
        report.snapshot = digest
            .finalize()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        let scan = Self {
            scratch,
            index,
            report,
            seal,
            committed,
        };
        scan.revalidate(repo)?;
        Ok(scan)
    }

    pub fn diff(&self, repo: &Repository, change: usize) -> Local<String> {
        let item = self.report.changes.get(change).ok_or(Fault::Stale)?;
        let path = &item.path;
        if !visible(path) {
            return Err(Fault::Protected);
        }
        let mut patch = String::new();
        if item.status == "??" {
            let mut dir = repo.root.try_clone()?;
            let mut parts = path.split('/').peekable();
            while let Some(part) = parts.next() {
                if parts.peek().is_some() {
                    dir = trusted_dir(&dir, part)?;
                    continue;
                }
                let file = entry(&dir, part, false)?.ok_or(Fault::Stale)?;
                let mut limit = DIFF_BYTES as u64;
                // Only the disposable checkout's own placeholder is replaced.
                let staged = self.scratch.base.path().join("preview");
                copy_file(&file, &staged, &mut limit, false)?;
                fs::rename(staged, self.scratch.tree.join(path))?;
            }
            let data = self.scratch.run(
                &[
                    "diff",
                    "--no-index",
                    "--no-ext-diff",
                    "--no-textconv",
                    "--no-color",
                    "--",
                    "/dev/null",
                    path,
                ],
                DIFF_BYTES,
            )?;
            patch = String::from_utf8(data).map_err(|_| Fault::Protected)?;
        } else {
            for (staged, flag) in [true, false].into_iter().zip(item.status.bytes()) {
                if flag == b' ' {
                    continue;
                }
                let mut args = vec![
                    "diff",
                    "--no-ext-diff",
                    "--no-textconv",
                    "--no-color",
                    "--no-renames",
                    "--ignore-submodules=all",
                ];
                if staged {
                    args.push("--cached");
                }
                args.extend(["--", path.as_str()]);
                let data = self.scratch.run(&args, DIFF_BYTES)?;
                if !data.is_empty() {
                    patch.push_str(if staged { "已暂存\n" } else { "工作区\n" });
                    patch.push_str(std::str::from_utf8(&data).map_err(|_| Fault::Protected)?);
                }
            }
        }
        if patch.len() > DIFF_BYTES || patch.lines().take(2001).count() > 2000 {
            return Err(Fault::Limit);
        }
        if patch.is_empty()
            || patch.contains("Binary files ")
            || patch.contains("GIT binary patch")
            || safe_text(&patch, DIFF_BYTES).is_err()
        {
            return Err(Fault::Protected);
        }
        // A unified diff adds a prefix to every line. Check both reconstructed
        // sides too, so added/deleted prefixes cannot hide a credential value.
        for side in ['+', '-'] {
            let body = patch
                .lines()
                .filter_map(|s| s.strip_prefix(side).or_else(|| s.strip_prefix(' ')))
                .collect::<Vec<_>>()
                .join("\n");
            if !body.trim().is_empty() && safe_text(&body, DIFF_BYTES).is_err() {
                return Err(Fault::Protected);
            }
        }
        Ok(patch)
    }
}
