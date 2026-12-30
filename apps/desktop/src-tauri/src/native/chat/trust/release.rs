//! Reviewed package layouts. Never infer protocol compatibility from a version
//! string or a Team ID. A new row also needs a reviewed config and handshake.
use super::*;
use std::process::Command;

pub(super) struct Release {
    pub version: &'static str,
    pub archive: &'static str,
    pub program: &'static str,
    pub manifest: &'static str,
    team: &'static str,
    leaves: &'static [&'static str],
    signed_items: usize,
}

// The current feature policy in home.rs is verified for this release only.
// A signing rotation is scoped to the reviewed artifact, not to every binary
// ever signed by the publisher.
const REVIEWED: &[Release] = &[Release {
    version: EXPECTED_VERSION,
    archive: EXPECTED_ARCHIVE_SHA256,
    program: EXPECTED_MAIN_SHA256,
    manifest: EXPECTED_PACKAGE_MANIFEST_SHA256,
    team: EXPECTED_TEAM_ID,
    leaves: &[EXPECTED_LEAF_SHA1],
    signed_items: 30,
}];

fn standalone(home: &Path, version: &str) -> PathBuf {
    // Official installer, scripts/install/install.sh at rust-v0.179.0.
    // Inspect the immutable release path, never "current" or the PATH shim.
    home.join(".codex/packages/standalone/releases")
        .join(format!("{version}-aarch64-apple-darwin"))
}

pub(super) fn home() -> Option<&'static Path> {
    let parent = crate::mac_desktop::root()?.parent()?;
    if !parent.ends_with("Library/Application Support") {
        return None;
    }
    parent.parent()?.parent()
}

pub(crate) fn standalone_bin() -> Option<PathBuf> {
    let home = home()?;
    REVIEWED
        .iter()
        .map(|p| standalone(home, p.version).join("bin"))
        .find(|dir| dir.join("codex").is_file())
}

fn lookup(root: &Path, user: Option<&Path>) -> Option<(&'static Release, bool)> {
    REVIEWED.iter().find_map(|r| {
        if r.version == EXPECTED_VERSION && root.as_os_str() == Path::new(INSTALL).as_os_str() {
            Some((r, false))
        } else if user.is_some_and(|h| {
            h.is_absolute() && standalone(h, r.version).as_os_str() == root.as_os_str()
        }) {
            Some((r, true))
        } else {
            None
        }
    })
}

pub(super) fn policy(root: &Path) -> Option<(&'static Release, bool)> {
    lookup(root, home())
}

pub(crate) fn approved_root(exe: &Path) -> Option<&Path> {
    let root = exe.parent()?.parent()?;
    policy(root)?;
    (root.join(EXPECTED_MAIN_REL_PATH).as_os_str() == exe.as_os_str()).then_some(root)
}

pub(super) fn installer_alias(path: &Path) -> Result<()> {
    // The official standalone installer adds this one relative convenience
    // link. It is never opened, hashed as content, or used to launch.
    let m = path.symlink_metadata()?;
    if !m.file_type().is_symlink()
        || m.nlink() != 1
        || m.uid() != unsafe { libc::geteuid() }
        || fs::read_link(path)?.as_os_str() != "bin/codex"
    {
        return Err("无法核对官方命令链接".into());
    }
    Ok(())
}

fn identifier(rel: &str) -> Option<String> {
    match rel {
        "bin/codex" => Some("codex".into()),
        "bin/codex-code-mode-host" => Some("codex-code-mode-host".into()),
        "bin/codex-exec-server" => Some("codex-exec-server".into()),
        "codex-path/rg" => Some("com.openai.codex.rg".into()),
        "codex-resources/voice/bin/codex-voice-host" => Some("com.openai.codex.voice-host".into()),
        _ => {
            let name = rel
                .strip_prefix("codex-resources/voice/lib/")
                .or_else(|| rel.strip_prefix("codex-resources/voice/plugins/"))?;
            (name.ends_with(".dylib")
                && name
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c)))
            .then(|| format!("com.openai.codex.voice.{name}"))
        }
    }
}

impl Release {
    pub(super) fn layout(&self, info: &Value) -> Result<()> {
        if info["version"] != self.version
            || info["layoutVersion"] != 1
            || info["variant"] != "codex"
            || info["target"] != "aarch64-apple-darwin"
            || info["entrypoint"] != EXPECTED_MAIN_REL_PATH
            || info["execServer"] != "bin/codex-exec-server"
            || info["resourcesDir"] != "codex-resources"
            || info["pathDir"] != "codex-path"
        {
            return Err("独立版的版本、架构或布局不受支持".into());
        }
        Ok(())
    }

    pub(super) fn signatures(&self, root: &Path, files: &[Value]) -> Result<()> {
        let mut components = Vec::new();
        let mut ids = Vec::new();
        for file in files {
            if file[2].as_str().is_none() {
                continue;
            }
            let path = Path::new(file[0].as_str().ok_or("路径无效")?);
            let rel = path.strip_prefix(root)?.to_str().ok_or("组件名称无效")?;
            if let Some(id) = identifier(rel) {
                let mut descriptor = checked(path)?;
                let mut header = [0u8; 16];
                descriptor.read_exact(&mut header)?;
                let kind = if rel.ends_with(".dylib") { 6 } else { 2 };
                if header[..8] != [0xcf, 0xfa, 0xed, 0xfe, 12, 0, 0, 1]
                    || header[12..] != [kind, 0, 0, 0]
                    || (kind == 2 && descriptor.metadata()?.mode() & 0o111 != 0o111)
                {
                    return Err("缺少经核验的 ARM64 组件".into());
                }
                ids.push(format!("identifier \"{id}\""));
                components.push(path);
            }
        }
        if components.len() != self.signed_items || self.leaves.is_empty() {
            return Err("组件清单不完整".into());
        }
        // The previously matched full-package SHA-256 binds each signed file
        // to its exact path. Verify the Apple chain on every executable and
        // library in one invocation; the identifiers are not path input.
        let leaves = self
            .leaves
            .iter()
            .map(|leaf| format!("certificate leaf = H\"{leaf}\""))
            .collect::<Vec<_>>()
            .join(" or ");
        let req = format!("anchor apple generic and certificate leaf[subject.OU] = \"{}\" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and ({leaves}) and ({})", self.team, ids.join(" or "));
        let result = Command::new("/usr/bin/codesign")
            .env_clear()
            .args(["--verify", "--strict"])
            .arg(format!("-R={req}"))
            .args(components)
            .output()?;
        if !result.status.success() {
            return Err("主程序或辅助组件签名未通过".into());
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn package_locations_are_closed_and_exact() {
        let home = Path::new("/Users/test-home");
        let root = standalone(home, EXPECTED_VERSION);
        assert!(lookup(&root, Some(home)).unwrap().1);
        assert!(!lookup(Path::new(INSTALL), Some(home)).unwrap().1);
        for alternate in [
            standalone(home, "0.180.0"),
            home.join(".codex/packages/standalone/current"),
            home.join("project/0.179.0"),
            root.join("."),
            root.join("../0.179.0-aarch64-apple-darwin"),
        ] {
            assert!(lookup(&alternate, Some(home)).is_none());
        }
        assert!(lookup(&root, Some(Path::new("/Users/other"))).is_none());
        assert!(lookup(&root, None).is_none());
        assert!(approved_root(&Path::new(INSTALL).join("bin/other")).is_none());
    }

    #[test]
    fn installer_alias_is_never_followed() -> Result<()> {
        let dir = tempfile::tempdir()?;
        for (n, target) in ["bin/codex", "./bin/codex", "../bin/codex", "/bin/sh"]
            .iter()
            .enumerate()
        {
            let file = dir.path().join(n.to_string());
            std::os::unix::fs::symlink(target, &file)?;
            assert_eq!(installer_alias(&file).is_ok(), n == 0);
        }
        Ok(())
    }

    #[test]
    fn reject_mismatched_helper_or_architecture() {
        let mut info = json!({"version": EXPECTED_VERSION, "layoutVersion":1, "variant":"codex",
            "target":"aarch64-apple-darwin","entrypoint":"bin/codex","execServer":"bin/codex-exec-server",
            "resourcesDir":"codex-resources","pathDir":"codex-path"});
        assert!(REVIEWED[0].layout(&info).is_ok());
        for key in [
            "version",
            "target",
            "entrypoint",
            "execServer",
            "pathDir",
            "resourcesDir",
        ] {
            let previous = info[key].take();
            info[key] = json!("unknown");
            assert!(REVIEWED[0].layout(&info).is_err());
            info[key] = previous;
        }
        assert!(identifier("codex-resources/voice/lib/../bin/foo.dylib").is_none());
    }

    #[test]
    #[ignore = "explicit offline inspection of the public system dependency only"]
    fn installed_public_package_and_helpers_pass_without_launch() -> Result<()> {
        use crate::store::Store;
        let program = Path::new(INSTALL).join(EXPECTED_MAIN_REL_PATH);
        let choice = binding::Selection::select(&program)?;
        let scratch = tempfile::tempdir()?;
        let path = scratch.path().join("workspace.sqlite3");
        {
            let store = Store::open(&path)?;
            choice.save(&store.0)?;
        }
        let reopened = Store::open(&path)?;
        let restored = binding::Selection::restore(&reopened.0);
        assert_eq!(choice, restored);
        assert_eq!(restored.inspect()?.0, program);
        Ok(())
    }
}
