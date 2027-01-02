//! Additional display candidates. Do not pass a PATH candidate to a launcher.
use super::{cli_candidate, LocalAgent};
use std::collections::BTreeSet;
use std::ffi::OsStr;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};

pub(super) fn search_dirs(home: &Path, path: Option<&OsStr>) -> Vec<PathBuf> {
    let mut dirs: Vec<_> = ["/usr/bin", "/opt/homebrew/bin", "/usr/local/bin"]
        .into_iter().map(PathBuf::from).collect();
    let Some(paths) = path else { return dirs };
    // Never traverse the cwd, arbitrary projects, network mounts or temporary
    // roots from shell PATH. Finder can have a much shorter PATH than Terminal.
    let allowed = ["bin", ".npm-global/bin", ".volta/bin", ".bun/bin", "Library/pnpm"];
    for dir in std::env::split_paths(paths).take(128) {
        if !dir.is_absolute() || dirs.contains(&dir)
            || !allowed.iter().any(|name| home.join(name).as_os_str() == dir.as_os_str())
        {
            continue;
        }
        let owned = dir.ancestors().take_while(|p| *p != home).all(|p| {
            p.symlink_metadata().is_ok_and(|m| m.is_dir() && m.mode() & 0o022 == 0
                && m.uid() == unsafe { libc::geteuid() })
        });
        if owned { dirs.push(dir) }
    }
    dirs
}

pub(super) fn candidates(bins: &[PathBuf], id: LocalAgent) -> BTreeSet<PathBuf> {
    bins.iter().filter_map(|dir| cli_candidate(dir, id)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::os::unix::fs::{symlink, PermissionsExt};

    #[test]
    fn trusted_path_candidates_are_display_only_deduplicated_and_bounded() {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path().join("测试 用户");
        let bin = home.join("bin");
        let other = home.join(".npm-global/bin");
        let shared = home.join(".volta/bin");
        for dir in [&bin, &other, &shared] {
            fs::create_dir_all(dir).unwrap();
            fs::set_permissions(dir, fs::Permissions::from_mode(0o700)).unwrap();
        }
        fs::set_permissions(&shared, fs::Permissions::from_mode(0o777)).unwrap();
        symlink(&bin, home.join(".bun")).unwrap();
        let path = std::env::join_paths([
            Path::new("."), &home.join("project"), &bin, &bin, &shared, &other, &home.join(".bun/bin"),
        ]).unwrap();
        let dirs = search_dirs(&home, Some(&path));
        assert_eq!(&dirs[3..], &[bin.clone(), other.clone()]);
        let install = |dir: &Path| {
            let file = dir.join("agy");
            fs::write(&file, "#!/bin/sh\nexit 99").unwrap();
            fs::set_permissions(&file, fs::Permissions::from_mode(0o700)).unwrap();
            file
        };
        let first = install(&bin);
        symlink(first, other.join("agy")).unwrap();
        assert_eq!(candidates(&dirs[3..], LocalAgent::Antigravity).len(), 1);
        let next = home.join("existing-install");
        fs::create_dir(&next).unwrap();
        install(&next);
        let mut bins = dirs[3..].to_vec();
        bins.push(next);
        assert_eq!(candidates(&bins, LocalAgent::Antigravity).len(), 2);
    }
}
