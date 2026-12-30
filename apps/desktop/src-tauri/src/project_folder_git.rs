use std::{fs::File, io::Read};
#[cfg(any(test, not(target_os = "macos")))]
use std::path::Path;

#[derive(Debug, Clone, serde::Serialize)]
pub struct GitMetadata {
    pub state: &'static str,
    pub branch: Option<String>,
    pub head: Option<String>,
    pub remote: Option<String>,
    #[cfg(target_os = "macos")]
    #[serde(skip_serializing_if = "Option::is_none")]
    local: Option<mac::LocalStatus>,
    #[cfg(target_os = "macos")]
    #[serde(rename = "canInspect")]
    can_inspect: bool,
}
impl GitMetadata {
    fn new(state: &'static str) -> Self {
        Self {
            state, branch: None, head: None, remote: None,
            #[cfg(target_os = "macos")]
            local: None,
            #[cfg(target_os = "macos")]
            can_inspect: state == "unsupported_gitdir",
        }
    }
}

#[cfg(windows)]
mod win {
    use super::*;
    use std::{
        ffi::OsString, fs::OpenOptions, io::{Error, ErrorKind},
        os::windows::{ffi::OsStringExt, fs::OpenOptionsExt, io::AsRawHandle},
        path::{Component, PathBuf, Prefix},
    };
    use windows_sys::Win32::Storage::FileSystem::*;

    fn pin(path: &Path, dir: bool) -> std::io::Result<File> {
        let f = OpenOptions::new().read(true)
            .share_mode(FILE_SHARE_READ)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS)
            .open(path)?;
        let mut info = BY_HANDLE_FILE_INFORMATION::default();
        let mut name = vec![0u16; 32768];
        let bad = || Error::new(ErrorKind::PermissionDenied, "untrusted metadata path");
        unsafe {
            if GetFileInformationByHandle(f.as_raw_handle(), &mut info) == 0
                || info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0
                || (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY != 0) != dir
                || (!dir && (info.nNumberOfLinks != 1 || GetFileType(f.as_raw_handle()) != FILE_TYPE_DISK))
            { return Err(bad()); }
            let n = GetFinalPathNameByHandleW(f.as_raw_handle(), name.as_mut_ptr(), name.len() as u32, 0) as usize;
            if n == 0 || n >= name.len() || PathBuf::from(OsString::from_wide(&name[..n])) != path {
                return Err(bad());
            }
        }
        Ok(f)
    }

    pub(super) fn inspect(root: &Path) -> std::io::Result<GitMetadata> {
        // Pin the entire directory chain and refuse reparse points. No unc/network paths,
        // parent discovery, gitfile resolution, Git binary execution, or config includes.
        if !matches!(root.components().next(), Some(Component::Prefix(p)) if matches!(p.kind(), Prefix::VerbatimDisk(_))) {
            return Ok(GitMetadata::new("inaccessible"));
        }
        let mut root_pins = Vec::new();
        let mut cur = PathBuf::new();
        for c in root.components() {
            cur.push(c);
            match c {
                Component::Normal(_) => root_pins.push(pin(&cur, true)?),
                Component::RootDir | Component::Prefix(_) => {}
                _ => return Ok(GitMetadata::new("inaccessible")),
            }
        }
        let git = cur.join(".git");
        match std::fs::symlink_metadata(&git) {
            Ok(m) if m.is_file() => return Ok(GitMetadata::new("unsupported_gitdir")),
            Ok(_) => {}
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(GitMetadata::new("not_git")),
            Err(e) => return Err(e),
        }
        let _git_pin = pin(&git, true)?;
        let head = read_pin(&git.join("HEAD"), 1024)?.and_then(|p| parse_head(&p));
        let Some(head) = head else { return Ok(GitMetadata::new("inaccessible")); };
        let remote = read_pin(&git.join("config"), 64 * 1024).ok().flatten().and_then(|s| find_origin(&s));
        if is_oid(&head) { return Ok(GitMetadata { state: "detached", branch: None, head: Some(head), remote }); }
        let branch = head.strip_prefix("refs/heads/").unwrap_or_default();
        let mut ref_pins = Vec::new();
        let mut target = git.clone();
        let mut parts = head.split('/').peekable();
        let mut dirs_present = true;
        while let Some(component) = parts.next() {
            target.push(component);
            if parts.peek().is_some() {
                match pin(&target, true) {
                    Ok(f) => ref_pins.push(f),
                    Err(e) if e.kind() == ErrorKind::NotFound => { dirs_present = false; break; }
                    Err(e) => return Err(e),
                }
            }
        }
        let oid = if dirs_present { read_pin(&target, 1024)? } else { None };
        let oid = match oid {
            Some(raw) => {
                let raw = raw.trim_end_matches(['\r', '\n']);
                if !is_oid(raw) { return Ok(GitMetadata::new("inaccessible")); }
                Some(raw.to_ascii_lowercase())
            }
            None => read_pin(&git.join("packed-refs"), 1024 * 1024)?.and_then(|s| packed_ref(&s, &head)),
        };
        Ok(GitMetadata { state: if oid.is_some() { "branch" } else { "unborn_or_unresolved" }, branch: Some(branch.into()), head: oid, remote })
    }

    fn read_pin(path: &Path, max: u64) -> std::io::Result<Option<String>> {
        let file = match pin(path, false) {
            Ok(file) => file,
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(e),
        };
        let mut data = Vec::new();
        file.take(max + 1).read_to_end(&mut data)?;
        if data.len() as u64 > max { return Err(Error::new(ErrorKind::InvalidData, "metadata too large")); }
        String::from_utf8(data).map(Some).map_err(|e| Error::new(ErrorKind::InvalidData, e))
    }
}

#[cfg(target_os = "macos")]
#[path = "project_folder_git_mac.rs"]
pub(crate) mod mac;

#[cfg(target_os = "macos")]
pub(crate) fn inspect_bound(db: &crate::Store, folder: &crate::project_folder::ProjectFolder) -> GitMetadata {
    crate::project_folder::pinned_directory(db, folder)
        .and_then(|root| Ok(mac::inspect_open(&root)?))
        .unwrap_or_else(|_| GitMetadata::new("inaccessible"))
}

#[cfg(any(test, not(target_os = "macos")))]
pub fn inspect(path: &Path) -> GitMetadata {
    #[cfg(windows)]
    { win::inspect(path).unwrap_or_else(|_| GitMetadata::new("inaccessible")) }
    #[cfg(target_os = "macos")]
    { mac::inspect(path).unwrap_or_else(|_| GitMetadata::new("inaccessible")) }
    #[cfg(not(any(windows, target_os = "macos")))]
    { let _ = path; GitMetadata::new("inaccessible") }
}

pub(crate) fn packed_ref(source: &str, expected: &str) -> Option<String> {
    source.lines().filter_map(|line| line.split_once(' ')).find_map(|(id, name)| {
        (name == expected && is_oid(id)).then(|| id.to_ascii_lowercase())
    })
}

/// Only a direct unquoted origin URL in the bounded repo config; no include,
/// credentials, URL rewriting, worktree config, interpolation or network.
fn find_origin(source: &str) -> Option<String> {
    let mut in_origin = false;
    for raw in source.lines() {
        let line = raw.trim();
        if line.starts_with('[') { in_origin = line.eq_ignore_ascii_case("[remote \"origin\"]"); }
        else if in_origin {
            if let Some((key, value)) = line.split_once('=') {
                if key.trim().eq_ignore_ascii_case("url") { return redact_remote(value); }
            }
        }
    }
    None
}
#[cfg(test)]
#[test]
fn bounded_metadata_parsers_ignore_includes_and_match_packed_identity() {
    assert!(find_origin("[include]\npath=/tmp/outside\n[url \"https://user:password@evil.example\"]\ninsteadOf=ssh://").is_none());
    assert_eq!(find_origin("[include]\npath=x\n[remote \"origin\"]\nurl=https://user:token@github.com/org/repo?secret=x").as_deref(),Some("github.com/org/repo"));
    let oid = "af5a5a738cf0db379467b4fbf583ada062b6633c";
    assert_eq!(packed_ref(&format!("{oid} refs/heads/main\n"), "refs/heads/main").as_deref(),Some(oid));
    assert!(packed_ref(&format!("{oid} refs/heads/mainx\n"), "refs/heads/main").is_none());
}

pub fn parse_head(input: &str) -> Option<String> {
    let line = input.trim_end_matches(['\r', '\n']);
    if is_oid(line) {
        return Some(line.to_ascii_lowercase());
    }
    let branch = line.strip_prefix("ref: refs/heads/")?;
    if branch.len() > 768 || !branch.split('/').all(safe_component)
        || crate::project_context::safe_text(branch, 768).is_err() {
        return None;
    }
    Some(format!("refs/heads/{branch}"))
}

pub(crate) fn is_oid(s: &str) -> bool {
    matches!(s.len(), 40 | 64) && s.bytes().all(|b| b.is_ascii_hexdigit()) && s.bytes().any(|b| b != b'0')
}

pub(crate) fn safe_component(c: &str) -> bool {
    if c.is_empty() || c.len() > 255 || c.starts_with('.') || c.ends_with('.') || c.to_ascii_lowercase().ends_with(".lock")
        || c.contains("..") || !c.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
    {
        return false;
    }
    let stem = c.split('.').next().unwrap_or_default().to_ascii_uppercase();
    !matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "COM1" | "COM2" | "COM3" | "COM4" | "COM5" | "COM6" | "COM7" | "COM8" | "COM9" | "LPT1" | "LPT2" | "LPT3" | "LPT4" | "LPT5" | "LPT6" | "LPT7" | "LPT8" | "LPT9")
}

/// Return only a display label, never a callable or trusted remote URL.
/// Restrict this preview to unambiguous public-style host/path forms.
pub fn redact_remote(value: &str) -> Option<String> {
    let value = value.trim();
    if value.len() > 2048 || value.bytes().any(|b| b.is_ascii_control()) { return None; }
    let value = value.split(['?', '#']).next()?;
    let (authority, path) = if let Some(rest) = value.strip_prefix("https://").or_else(|| value.strip_prefix("ssh://")) {
        rest.split_once('/')?
    } else {
        value.split_once(':')?
    };
    let host = authority.rsplit('@').next()?;
    if !host.contains('.') || host.len() > 253 || !host.split('.').all(|part| !part.is_empty() && !part.starts_with('-') && !part.ends_with('-') && part.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')) { return None; }
    if !path.split('/').all(safe_component) || !path.contains('/') { return None; }
    let label = format!("{}/{path}", host.to_ascii_lowercase());
    crate::project_context::safe_text(&label, 1024).ok()?;
    Some(label)
}

#[cfg(test)]
#[test]
fn remote_provenance_labels_strip_credentials() {
    assert_eq!(redact_remote("https://user:token@GitHub.com/owner/repo.git?secret=1#private").as_deref(), Some("github.com/owner/repo.git"));
    assert_eq!(redact_remote("git@github.com:owner/repo.git").as_deref(), Some("github.com/owner/repo.git"));
    for unsupported in ["file:///tmp/owner/repo.git", "ext::sh -c something", "C:/path/owner/repo", "ssh://host:1234/owner/repo"] {
        assert_eq!(redact_remote(unsupported), None);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ordinary_ref() {
        assert_eq!(parse_head("ref: refs/heads/feature/foo\r\n").as_deref(), Some("refs/heads/feature/foo"));
    }
    #[test]
    fn detached_ref() {
        let oid = "af5a5a738cf0db379467b4fbf583ada062b6633c";
        assert_eq!(parse_head(oid).as_deref(), Some(oid));
    }
    #[test]
    fn refuses_non_branch_path_and_control_input() {
        for bad in ["ref: refs/heads/../../config", "ref: refs/heads/C:/tmp", "ref: refs/heads/a\\b", "ref: refs/tags/x", "ref: refs/heads/a\nb", "ref: refs/heads/a.lock", "ref: refs/heads/CON", "ref: refs/heads/.hidden"] {
            assert_eq!(parse_head(bad), None, "{bad:?}");
        }
    }
}
