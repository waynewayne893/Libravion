//! Resolve one pinned checkout and its own registration records. Reading a
//! listing never opens the directories named by a registration. Only accept
//! sibling worktrees with reciprocal, absolute Git links and the usual
//! commondir. A gitfile is not a general grant to follow paths.
use super::{Fault, Local};
use crate::{
    project_context::safe_text,
    project_folder::{pinned_directory, pinned_path_is, ProjectFolder},
    project_folder_git::{
        is_oid,
        mac::{entry, lookup, read},
        packed_ref, parse_head, safe_component,
    },
    Store,
};
use serde::Serialize;
use std::{
    collections::BTreeMap,
    ffi::CString,
    fs::{File, OpenOptions},
    io,
    os::{
        fd::AsRawFd,
        unix::fs::{MetadataExt, OpenOptionsExt},
    },
    path::{Path, PathBuf},
};

pub(super) const MAX_TREES: usize = 64;
pub(super) const MAX_CHANGES: usize = 256;
pub(super) const META_LIMIT: u64 = 4 * 1024 * 1024;
const BRANCH_LIMIT: usize = 128;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub(super) struct Head {
    pub branch: Option<String>,
    pub commit: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub(super) struct Tree {
    pub name: String,
    #[serde(flatten)]
    pub head: Head,
    pub current: bool,
    pub locked: bool,
    #[serde(skip)]
    pub registration: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub(super) struct Branch {
    pub name: String,
    pub commit: String,
}

pub(super) struct Repository {
    pub path: PathBuf,
    pub parent: File,
    pub root: File,
    pub main: PathBuf,
    pub common: File,
    pub admin: File,
    pub trees: Vec<Tree>,
    pub branches: Vec<Branch>,
    pub branches_partial: bool,
    pub partial: bool,
    pub operation: bool,
}

pub(super) fn valid_leaf(value: &str) -> bool {
    (1..=255).contains(&value.len())
        && value.trim() == value
        && !matches!(value, "." | "..")
        && !value.ends_with('.')
        && !value.eq_ignore_ascii_case(".git")
        && value.chars().all(|c| {
            c.is_alphanumeric()
                || (c.is_ascii_graphic() && !matches!(c, '/' | '\\' | ':'))
                || c == ' '
        })
}

pub(super) fn sensitive(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    matches!(
        lower.as_str(),
        ".git"
            | ".ssh"
            | ".aws"
            | ".gnupg"
            | ".config"
            | ".kube"
            | ".docker"
            | ".codex"
            | ".claude"
            | ".gemini"
            | ".cursor"
            | ".azure"
            | ".gcloud"
            | ".netrc"
            | ".npmrc"
            | ".pypirc"
            | ".gitconfig"
            | ".git-credentials"
            | ".envrc"
            | "auth.json"
            | "auth.json5"
            | "config.json"
            | "mcp.json"
            | "cookies"
            | "cookies.txt"
            | "id_rsa"
            | "id_dsa"
            | "id_ed25519"
            | "id_ecdsa"
            | "keychains"
            | "keychain"
    ) || (lower.starts_with(".env")
        && !matches!(
            lower.as_str(),
            ".env.example" | ".env.sample" | ".env.template"
        ))
        || [
            ".pem",
            ".key",
            ".p12",
            ".p8",
            ".pfx",
            ".jks",
            ".keystore",
            ".keychain-db",
            ".sqlite",
            ".sqlite3",
            ".db",
            ".kdbx",
            ".gpg",
            ".asc",
        ]
        .iter()
        .any(|suffix| lower.ends_with(suffix))
        || [
            "private_key",
            "private-key",
            "credential",
            "secret",
            "passwd",
            "password",
            "access_token",
            "access-token",
            "apikey",
            "api_key",
            "api-key",
            "tokens.json",
            "token.json",
            "bearer",
        ]
        .iter()
        .any(|key| lower.contains(key))
        || safe_text(name, 255).is_err()
}

pub(super) fn valid_path(path: &str) -> bool {
    path.len() <= 1024 && path.split('/').count() <= 32 && path.split('/').all(valid_leaf)
}

pub(super) fn visible(path: &str) -> bool {
    valid_path(path)
        && !path.split('/').any(sensitive)
        && (!path
            .split('/')
            .any(|s| s.eq_ignore_ascii_case(".libravion"))
            || path == ".libravion/CONTEXT.md")
}

pub(super) fn plain_label(value: &str) -> bool {
    valid_leaf(value) && !value.starts_with('.') && !sensitive(value)
}

pub(super) fn leaf(path: &Path) -> Local<&str> {
    path.file_name()
        .and_then(|s| s.to_str())
        .filter(|s| plain_label(s))
        .ok_or(Fault::Layout)
}

pub(super) fn trusted_owner(f: &File) -> Local<()> {
    let m = f.metadata()?;
    if m.uid() != unsafe { libc::geteuid() } || m.mode() & 0o022 != 0 {
        return Err(Fault::Untrusted);
    }
    Ok(())
}

pub(super) fn trusted_dir(parent: &File, name: &str) -> Local<File> {
    let d = entry(parent, name, true)?.ok_or(Fault::Layout)?;
    trusted_owner(&d)?;
    Ok(d)
}

pub(super) fn same(a: &File, b: &File) -> Local<bool> {
    let (a, b) = (a.metadata()?, b.metadata()?);
    Ok((a.dev(), a.ino()) == (b.dev(), b.ino()))
}

fn local_fs(f: &File) -> Local<()> {
    let mut s = std::mem::MaybeUninit::uninit();
    // SAFETY: fstatfs fills the supplied buffer on success.
    if unsafe { libc::fstatfs(f.as_raw_fd(), s.as_mut_ptr()) } != 0
        || unsafe { s.assume_init() }.f_flags & libc::MNT_LOCAL as u32 == 0
    {
        return Err(Fault::Untrusted);
    }
    Ok(())
}

pub(super) fn stat(parent: &File, name: &str) -> Local<Option<libc::stat>> {
    if name.contains('/') || matches!(name, "" | "." | "..") {
        return Err(Fault::Layout);
    }
    let name = CString::new(name).map_err(|_| Fault::Layout)?;
    let mut st = std::mem::MaybeUninit::uninit();
    // Do not open locks, links or device nodes just to check their presence.
    if unsafe {
        libc::fstatat(
            parent.as_raw_fd(),
            name.as_ptr(),
            st.as_mut_ptr(),
            libc::AT_SYMLINK_NOFOLLOW,
        )
    } == 0
    {
        Ok(Some(unsafe { st.assume_init() }))
    } else if io::Error::last_os_error().kind() == io::ErrorKind::NotFound {
        Ok(None)
    } else {
        Err(Fault::Untrusted)
    }
}

pub(super) fn exists(parent: &File, name: &str) -> Local<bool> {
    Ok(stat(parent, name)?.is_some())
}

pub(super) fn names(dir: &File, limit: usize) -> Local<Vec<(String, u8)>> {
    let mut rows = Vec::new();
    // A dup shares the directory offset. Reopen "." only through this already
    // pinned descriptor so repeated enumerations start at the beginning.
    let fd = unsafe {
        libc::openat(
            dir.as_raw_fd(),
            c".".as_ptr(),
            libc::O_DIRECTORY | libc::O_RDONLY | libc::O_CLOEXEC,
        )
    };
    if fd < 0 {
        return Err(Fault::Untrusted);
    }
    use std::os::fd::FromRawFd;
    let stream = unsafe { File::from_raw_fd(fd) };
    if !crate::mac_directory::scan(stream, limit + 3, |raw, kind| {
        if let Ok(s) = raw.to_str() {
            rows.push((s.to_owned(), kind));
            rows.len() <= limit
        } else {
            false
        }
    })? {
        return Err(Fault::Limit);
    }
    rows.sort_unstable();
    Ok(rows)
}

fn line(folder: &File, name: &str) -> Local<String> {
    let s = read(folder, name, 4096)?.ok_or(Fault::Layout)?;
    let s = s.strip_suffix('\n').unwrap_or(&s);
    if s.is_empty() || s.chars().any(char::is_control) {
        return Err(Fault::Layout);
    }
    Ok(s.to_owned())
}

fn resolve_head(admin: &File, common: &File, packed: &str) -> Local<Head> {
    let head = parse_head(&line(admin, "HEAD")?).ok_or(Fault::Layout)?;
    if is_oid(&head) {
        return Ok(Head {
            branch: None,
            commit: Some(head),
        });
    }
    let branch = head.strip_prefix("refs/heads/").ok_or(Fault::Layout)?;
    if !visible(branch) {
        return Err(Fault::Untrusted);
    }
    let commit = lookup(common, &head)?.or_else(|| packed_ref(packed, &head));
    Ok(Head {
        branch: Some(branch.to_owned()),
        commit,
    })
}

// Only refs/heads is a list of local branches. Don't inspect remote refs,
// reflogs, worktree paths, or print names that fail the display policy.
fn local_branches(common: &File, packed: &str) -> (Vec<Branch>, bool) {
    fn visit(
        dir: &File,
        prefix: &str,
        depth: usize,
        left: &mut usize,
        found: &mut BTreeMap<String, String>,
        partial: &mut bool,
    ) -> Local<()> {
        if depth > 12 {
            return Err(Fault::Limit);
        }
        let rows = names(dir, *left)?;
        *left = left.checked_sub(rows.len()).ok_or(Fault::Limit)?;
        for (name, kind) in rows {
            if !safe_component(&name) || !plain_label(&name) {
                *partial = true;
                continue;
            }
            let branch = format!("{prefix}{name}");
            if branch.len() > 768 {
                *partial = true;
                continue;
            }
            if kind == libc::DT_DIR {
                visit(
                    &trusted_dir(dir, &name)?,
                    &format!("{branch}/"),
                    depth + 1,
                    left,
                    found,
                    partial,
                )?;
            } else if let Ok(oid) = line(dir, &name) {
                if is_oid(&oid) && oid.len() == 40 {
                    found.insert(branch, oid.to_ascii_lowercase());
                } else {
                    found.remove(&branch);
                    *partial = true;
                }
            } else {
                found.remove(&branch);
                *partial = true;
            }
        }
        Ok(())
    }
    let mut found = BTreeMap::new();
    let mut partial = false;
    for (id, r) in packed.lines().filter_map(|s| s.split_once(' ')) {
        let Some(name) = r.strip_prefix("refs/heads/") else {
            continue;
        };
        if found.len() > BRANCH_LIMIT {
            partial = true;
            break;
        }
        if is_oid(id)
            && id.len() == 40
            && name.len() <= 768
            && name.split('/').all(safe_component)
            && visible(name)
        {
            found.insert(name.to_owned(), id.to_ascii_lowercase());
        } else {
            partial = true;
        }
    }
    let mut left = 1024;
    if trusted_dir(common, "refs")
        .and_then(|d| trusted_dir(&d, "heads"))
        .and_then(|d| visit(&d, "", 0, &mut left, &mut found, &mut partial))
        .is_err()
    {
        partial = true;
    }
    partial |= found.len() > BRANCH_LIMIT;
    (
        found
            .into_iter()
            .take(BRANCH_LIMIT)
            .map(|(name, commit)| Branch { name, commit })
            .collect(),
        partial,
    )
}

fn operation(admin: &File, common: &File) -> Local<bool> {
    for marker in [
        "index.lock",
        "HEAD.lock",
        "MERGE_HEAD",
        "REBASE_HEAD",
        "rebase-apply",
        "rebase-merge",
        "CHERRY_PICK_HEAD",
        "REVERT_HEAD",
        "BISECT_START",
        "sequencer",
        "locked",
    ] {
        if exists(admin, marker)? {
            return Ok(true);
        }
    }
    for marker in ["packed-refs.lock", "config.lock", "shallow.lock"] {
        if exists(common, marker)? {
            return Ok(true);
        }
    }
    if let Some(reference) = parse_head(&line(admin, "HEAD")?).filter(|r| !is_oid(r)) {
        let (prefix, branch) = reference.rsplit_once('/').ok_or(Fault::Layout)?;
        let mut directory = common.try_clone()?;
        for part in prefix.split('/') {
            let Some(next) = entry(&directory, part, true)? else {
                return Ok(false);
            };
            directory = next;
        }
        if exists(&directory, &format!("{branch}.lock"))? {
            return Ok(true);
        }
    }
    Ok(false)
}

fn linked(
    admin: &File,
    common: &File,
    parent: &Path,
    packed: &str,
    name: &str,
    active: bool,
) -> Local<Tree> {
    if !safe_component(name) || !plain_label(name) || line(admin, "commondir")? != "../.." {
        return Err(Fault::Layout);
    }
    let gitfile = line(admin, "gitdir")?;
    let folder = Path::new(&gitfile).parent().ok_or(Fault::Layout)?;
    let label = leaf(folder)?;
    if parent.join(label).join(".git").as_os_str() != gitfile.as_str() {
        return Err(Fault::Layout);
    }
    Ok(Tree {
        name: label.to_owned(),
        head: resolve_head(admin, common, packed)?,
        current: active,
        locked: operation(admin, common)?,
        registration: Some(name.to_owned()),
    })
}

impl Repository {
    pub fn bound(
        db: &Store,
        project: i64,
        bound_at_ms: Option<i64>,
    ) -> Local<(ProjectFolder, Self)> {
        let selected =
            db.0.query_row(
                "SELECT project IS ? FROM selection WHERE id=1",
                [project],
                |r| r.get::<_, bool>(0),
            )
            .map_err(|_| Fault::Stale)?;
        if !selected {
            return Err(Fault::Stale);
        }
        let folder = db
            .project_folder(project)
            .map_err(|_| Fault::Stale)?
            .ok_or(Fault::Stale)?;
        if bound_at_ms.is_some_and(|t| t != folder.bound_at_ms) {
            return Err(Fault::Stale);
        }
        let root = pinned_directory(db, &folder).map_err(|_| Fault::Stale)?;
        let repo = Self::open(Path::new(&folder.canonical_path), root)?;
        Ok((folder, repo))
    }

    pub fn open(path: &Path, root: File) -> Local<Self> {
        trusted_owner(&root)?;
        local_fs(&root)?;
        if !pinned_path_is(&root, path)
            || std::env::var_os("HOME").is_some_and(|home| Path::new(&home) == path)
            || path.iter().any(|part| {
                matches!(
                    part.to_string_lossy().to_ascii_lowercase().as_str(),
                    ".git"
                        | ".ssh"
                        | ".aws"
                        | ".gnupg"
                        | ".config"
                        | ".kube"
                        | ".codex"
                        | ".libravion"
                        | ".env"
                )
            })
        {
            return Err(Fault::Untrusted);
        }
        let parent_path = path.parent().ok_or(Fault::Layout)?;
        let parent = OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW_ANY | libc::O_NONBLOCK)
            .open(parent_path)?;
        if !same(&trusted_dir(&parent, leaf(path)?)?, &root)? {
            return Err(Fault::Stale);
        }
        let (main, common, active) = match entry(&root, ".git", true) {
            Ok(Some(git)) => (path.to_owned(), git, None),
            Err(e) if e.raw_os_error() == Some(libc::ENOTDIR) => {
                let link = line(&root, ".git")?;
                let target = link.strip_prefix("gitdir: ").ok_or(Fault::Layout)?;
                let id = leaf(Path::new(target))?;
                if !safe_component(id) {
                    return Err(Fault::Layout);
                }
                let main = Path::new(target).ancestors().nth(3).ok_or(Fault::Layout)?;
                let name = leaf(main)?;
                if main == path
                    || parent_path
                        .join(name)
                        .join(".git/worktrees")
                        .join(id)
                        .as_os_str()
                        != target
                {
                    return Err(Fault::Layout);
                }
                trusted_owner(&parent)?;
                let common = trusted_dir(&trusted_dir(&parent, name)?, ".git")?;
                (main.to_owned(), common, Some(id.to_owned()))
            }
            _ => return Err(Fault::Layout),
        };
        trusted_owner(&common)?;
        // Linked worktree metadata must be reciprocal before any object/index
        // processing. Never follow an arbitrary "commondir" or "gitdir".
        let mut admin = common.try_clone()?;
        let tree_dir = entry(&common, "worktrees", true)?;
        if let Some(dir) = &tree_dir {
            trusted_owner(dir)?;
        }
        if let Some(id) = &active {
            admin = trusted_dir(tree_dir.as_ref().ok_or(Fault::Layout)?, id)?;
            if line(&admin, "commondir")? != "../.."
                || line(&admin, "gitdir")?.as_str() != path.join(".git").as_os_str()
            {
                return Err(Fault::Layout);
            }
        }
        let packed = read(&common, "packed-refs", META_LIMIT)?.unwrap_or_default();
        if !pinned_path_is(&common, &main.join(".git")) {
            return Err(Fault::Stale);
        }
        if let Some(id) = &active {
            if !pinned_path_is(&admin, &main.join(".git/worktrees").join(id)) {
                return Err(Fault::Stale);
            }
        }
        let mut trees = vec![Tree {
            name: leaf(&main)?.to_owned(),
            head: resolve_head(&common, &common, &packed)?,
            current: active.is_none(),
            locked: operation(&common, &common)?,
            registration: None,
        }];
        let mut partial = false;
        if let Some(dir) = tree_dir {
            for (id, _) in names(&dir, MAX_TREES - 1)? {
                let result = trusted_dir(&dir, &id).and_then(|item| {
                    linked(
                        &item,
                        &common,
                        parent_path,
                        &packed,
                        &id,
                        active.as_ref() == Some(&id),
                    )
                });
                match result {
                    Ok(tree)
                        if !trees
                            .iter()
                            .any(|t| t.name.eq_ignore_ascii_case(&tree.name)) =>
                    {
                        trees.push(tree)
                    }
                    _ => partial = true,
                }
            }
        }
        let current = trees.iter().find(|t| t.current).ok_or(Fault::Layout)?;
        if current.name != leaf(path)? {
            return Err(Fault::Layout);
        }
        let operation = current.locked;
        let (branches, branches_partial) = local_branches(&common, &packed);
        Ok(Self {
            path: path.to_owned(),
            parent,
            root,
            main,
            common,
            admin,
            trees,
            partial,
            operation,
            branches,
            branches_partial,
        })
    }

    pub fn head(&self) -> &Head {
        &self
            .trees
            .iter()
            .find(|t| t.current)
            .expect("verified active registration")
            .head
    }

    pub fn target(&self, tree: &Tree) -> Local<Self> {
        trusted_owner(&self.parent)?;
        let path = self.main.with_file_name(&tree.name);
        let next = Self::open(&path, trusted_dir(&self.parent, &tree.name)?)?;
        if !same(&self.common, &next.common)?
            || next.head() != &tree.head
            || !next
                .trees
                .iter()
                .any(|t| t.current && t.registration == tree.registration)
        {
            return Err(Fault::Stale);
        }
        Ok(next)
    }
}
