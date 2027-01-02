//! The official single-file ARM64 CLI. A verified installation never implies
//! a verified account, sandbox, spending permit or permission to start a process.
use super::{CliCheck, Path, PathBuf};
use rusqlite::{params, Connection, OptionalExtension};

// https://github.com/agentclientprotocol/registry/blob/main/antigravity-acp/agent.json
// Registry blob 3e768a218fead0f3dee9978fe39b7a8527ff60eb. Google distribution
// antigravity-cli/1.6.2-5702762789470208/darwin-arm/cli_mac_arm64.tar.gz
// SHA256 4efcdc73c64d8b4021f0eab2b448da902fad8d7398c632fc32de66964e82e59a.
// The archive contains exactly one file, antigravity. Check the extracted
// program, not the tarball digest. Never execute a shim or a project copy.
pub(crate) const VERSION: &str = "1.6.2";
const KNOWN: &[(&str, &str)] = &[
    // ARM64 agy 1.6.7, verified locally with the exact Google signing requirement
    // (Developer ID Application: Google LLC (EQHXZ8M8AV), identifier "cli", exact leaf H"765bb3620a0f7a33500da39b20122b1cec41140f").
    ("1.6.7", "dc6d00ab3927a299eb2acaab8495966a5546b2b03301f11f4ef174e44ce16aa5"),
    // ARM64 agy 1.6.6, verified locally with the exact Google signing requirement.
    ("1.6.6", "af5cb9c6a6a336a42dbaa3333a123dafc7f2bfc2403c030a88a95295007057fc"),
    // ARM64 agy 1.6.5, verified with the same Google signing requirement.
    ("1.6.5", "23261008e761db731c5537785fbd0352fa2b90bef97f63668d7b37a6f9d63b3b"),
    ("1.6.4", "13582618a5470511c1fdecfb77f725757076785defb807e6803a06413e43f926"),
    ("1.6.3", "04122726aecd3b9da4511a490d336ef3357a3771a228763305dc5b279cf9d28e"),
    (VERSION, PROGRAM),
];

pub(crate) fn is_known_version(version: &str) -> bool {
    KNOWN.iter().any(|(v, _)| *v == version)
}

pub(crate) const PUBLISHER_VERIFIED_VERSION: &str = "publisher-verified";

pub(crate) fn is_valid_digest(digest: &str) -> bool {
    digest.len() == 64 && digest.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

pub(crate) fn is_supported_version(version: &str) -> bool {
    let Ok(parsed) = semver::Version::parse(version) else {
        return false;
    };
    parsed.pre.is_empty()
        && parsed.build.is_empty()
        && parsed >= semver::Version::new(1, 6, 2)
        && parsed < semver::Version::new(2, 0, 0)
}

pub(crate) fn matches_bound_version(digest: &str, reported_version: &str) -> bool {
    if let Some(pinned) = version_for_digest(digest) {
        pinned == reported_version
    } else if is_valid_digest(digest) {
        is_supported_version(reported_version)
    } else {
        false
    }
}

pub(crate) fn version_for_digest(digest: &str) -> Option<&'static str> {
    KNOWN.iter().find_map(|&(version, expected)| (digest == expected).then_some(version))
}
const PROGRAM: &str = "9c31842f91de3cdf2ea6569debb2d22784ba75cefe0d7fc010c1153be94e2acd";
pub(crate) const REQUIREMENT: &str = r#"anchor apple generic and identifier "cli" and certificate leaf[subject.OU] = "EQHXZ8M8AV" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf = H"765bb3620a0f7a33500da39b20122b1cec41140f""#;

pub(super) fn install_dir() -> Option<PathBuf> {
    // Resolve the personal profile from the native lock, never from PATH/HOME.
    let support = crate::mac_desktop::root()?.parent()?;
    if !support.ends_with("Library/Application Support") {
        return None;
    }
    Some(support.parent()?.parent()?.join(".local/bin"))
}

#[derive(Clone, PartialEq, Eq)]
pub(super) struct Selection {
    path: PathBuf,
    fingerprint: String,
    version: String,
}

fn matches_path(path: &Path, directory: &Path) -> bool {
    directory.is_absolute() && path.as_os_str() == directory.join("agy").as_os_str()
}

impl Selection {
    pub(super) fn inspect(path: &Path) -> Result<Self, CliCheck> {
        if path.file_name().is_none_or(|name| name != "agy") {
            return Err(CliCheck::WrongName);
        }
        let directory = install_dir().ok_or(CliCheck::Unverified)?;
        if !matches_path(path, &directory) {
            return Err(CliCheck::Unverified);
        }
        let (digest, fingerprint) = crate::native::chat::standalone_publisher_identity(path, REQUIREMENT)
            .map_err(|_| CliCheck::Rejected)?;
        let version = version_for_digest(&digest)
            .unwrap_or(PUBLISHER_VERIFIED_VERSION)
            .to_owned();
        Ok(Self { path: path.into(), fingerprint, version })
    }

    pub(super) fn save(&self, db: &Connection) -> crate::Ipc<()> {
        db.execute(
            "INSERT INTO local_cli_bindings(agent,path,version,fingerprint)
             VALUES ('antigravity', ?1, ?2, ?3) ON CONFLICT(agent) DO UPDATE SET
             path=excluded.path,version=excluded.version,fingerprint=excluded.fingerprint",
            params![
                self.path.to_str().ok_or("profile")?,
                self.version,
                self.fingerprint
            ],
        )
        .map_err(|_| "profile")?;
        Ok(())
    }

    fn read(db: &Connection, directory: &Path) -> Result<Option<Self>, ()> {
        let row = db
            .query_row(
                "SELECT path,version,fingerprint FROM local_cli_bindings WHERE agent='antigravity'",
                [],
                |r| {
                    Ok((
                        PathBuf::from(r.get::<_, String>(0)?),
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                    ))
                },
            )
            .optional()
            .map_err(|_| ())?;
        let Some((path, version, fingerprint)) = row else {
            return Ok(None);
        };
        if !matches_path(&path, directory)
            || !(version == PUBLISHER_VERIFIED_VERSION || is_supported_version(&version))
            || !is_valid_digest(&fingerprint)
        {
            return Err(());
        }
        Ok(Some(Self { path, fingerprint, version }))
    }
}

fn verified_selection(core: &crate::Core, directory: &Path) -> Result<Option<Selection>, ()> {
    let read = || {
        let db = core.db().map_err(|_| ())?;
        Selection::read(&db.0, directory)
    };
    recheck(read, Selection::inspect)
}

fn recheck(
    read: impl Fn() -> Result<Option<Selection>, ()>,
    inspect: impl FnOnce(&Path) -> Result<Selection, CliCheck>,
) -> Result<Option<Selection>, ()> {
    // Recheck the saved choice outside the SQLite mutex. If the picker
    // replaced it concurrently, this snapshot cannot vouch for the new one.
    let Some(choice) = read()? else {
        return Ok(None);
    };
    if inspect(&choice.path).ok().as_ref() != Some(&choice) || read()?.as_ref() != Some(&choice) {
        return Err(());
    }
    Ok(Some(choice))
}

// A changed selection can still be a known, signed release. Keep its label
// separate from the binding decision. Neither is permission to start ACP.
pub(super) fn report(core: Option<&crate::Core>) -> (&'static str, Option<String>) {
    let (Some(core), Some(directory)) = (core, install_dir()) else {
        return ("unavailable", None);
    };
    let mut version = None;
    let checked = recheck(
        || Selection::read(&core.db().map_err(|_| ())?.0, &directory),
        |path| {
            let current = Selection::inspect(path)?;
            version = Some(current.version.clone());
            Ok(current)
        },
    );
    let state = match checked {
        Ok(None) => "unbound",
        Ok(Some(_)) => "bound",
        Err(_) => "changed",
    };
    (state, version)
}

impl Selection {
    pub(super) fn binding_notice(&self) -> String {
        let label = if self.version == PUBLISHER_VERIFIED_VERSION {
            "Google 官方签名版"
        } else {
            &self.version
        };
        let prefix = KNOWN.iter()
            .find(|(v, _)| *v == self.version)
            .map(|(_, digest)| &digest[..16])
            .or_else(|| self.fingerprint.get(..16))
            .unwrap_or("未知");
        format!(
            "Antigravity {label} · Google 签名已核验\n{}\n程序摘要前缀 {prefix}\n只保存程序位置。回到账户中心后，请另行确认运行授权。不会登录、连接或发送消息。",
            self.path.display()
        )
    }
}

/// Display-only identity of the host-verified binding. Re-reads and rechecks
/// the selection; never a launch permission or an account assertion.
pub(super) fn verified_identity(core: &crate::Core) -> Option<(String, String)> {
    let directory = install_dir()?;
    verified_selection(core, &directory)
        .ok()
        .flatten()
        .map(|choice| (choice.version, choice.fingerprint))
}

/// Re-read the native selection on explicit connect, never accept a renderer
/// report, shell lookup or a cached fingerprint as permission to launch.
pub(crate) fn require_selection(core: &crate::Core) -> crate::Ipc<()> {
    if crate::provider_stats::no_provider_mode() || core.control.requested().unwrap_or(true) {
        return Err("当前运行不允许启动 Antigravity。".into());
    }
    let directory = install_dir().ok_or("仅支持个人版 macOS ARM64。")?;
    verified_selection(core, &directory)
        .map_err(|_| "原程序已变更或无法核验，请重新选择官方 Antigravity CLI。")?
        .ok_or("请先在「Agent 与账户」核验并绑定 Antigravity CLI。")?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signed_update_needs_a_new_binding_and_has_an_identifiable_native_prompt() {
        let saved = Selection {
            path: "/用户 测试/.local/bin/agy".into(),
            fingerprint: "old".into(),
            version: "1.6.4".into(),
        };
        let newer = Selection {
            version: "1.6.6".into(),
            fingerprint: "new".into(),
            ..saved.clone()
        };
        assert!(recheck(|| Ok(Some(saved.clone())), |_| Ok(newer.clone())).is_err());
        let notice = newer.binding_notice();
        assert!(notice.contains("1.6.6") && notice.contains("af5cb9c6a6a336a4"));
        assert!(notice.contains("另行确认运行授权"));
        assert!(recheck(|| Ok(Some(newer.clone())), |_| Ok(newer.clone())).is_ok());
    }

    #[test]
    fn publisher_verified_version_bounds_and_rebind_guard() {
        for ok in ["1.6.2", "1.6.7", "1.6.8", "1.9.0", "1.99.5"] {
            assert!(is_supported_version(ok), "expected supported: {ok}");
        }
        for bad in ["1.6.1", "1.5.32", "2.0.0", "9.9.9", "1.6.8-rc.1", "1.6.8+build.1", "", "invalid"] {
            assert!(!is_supported_version(bad), "expected rejected: {bad}");
        }
        let pinned_167 = "dc6d00ab3927a299eb2acaab8495966a5546b2b03301f11f4ef174e44ce16aa5";
        assert!(matches_bound_version(pinned_167, "1.6.7"));
        assert!(!matches_bound_version(pinned_167, "1.6.6"));
        let future_signed = "e".repeat(64);
        assert!(matches_bound_version(&future_signed, "1.6.8"));
        assert!(!matches_bound_version(&future_signed, "1.6.1"));
        assert!(!matches_bound_version(&future_signed, "2.0.0"));
        assert!(!matches_bound_version("not-a-digest", "1.6.8"));

        // Updating from pinned 1.6.7 to a new publisher-verified binary still requires re-binding.
        let saved = Selection {
            path: "/Users/synthetic/.local/bin/agy".into(),
            fingerprint: "1".repeat(64),
            version: "1.6.7".into(),
        };
        let updated = Selection {
            path: "/Users/synthetic/.local/bin/agy".into(),
            fingerprint: "2".repeat(64),
            version: PUBLISHER_VERIFIED_VERSION.into(),
        };
        assert!(recheck(|| Ok(Some(saved.clone())), |_| Ok(updated.clone())).is_err());
        let notice = updated.binding_notice();
        assert!(notice.contains("Google 官方签名版"));
        assert!(notice.contains(&"2".repeat(16)));
        assert!(notice.contains("另行确认运行授权"));
    }

    #[test]
    fn agy_1_6_7_update_requires_rebind_with_identifiable_notice() {
        let saved = Selection {
            path: "/用户 测试/.local/bin/agy".into(),
            fingerprint: "af5cb9c6a6a336a42dbaa3333a123dafc7f2bfc2403c030a88a95295007057fc".into(),
            version: "1.6.6".into(),
        };
        let newer = Selection {
            version: "1.6.7".into(),
            fingerprint: "dc6d00ab3927a299eb2acaab8495966a5546b2b03301f11f4ef174e44ce16aa5".into(),
            ..saved.clone()
        };
        assert!(recheck(|| Ok(Some(saved.clone())), |_| Ok(newer.clone())).is_err());
        let notice = newer.binding_notice();
        assert!(notice.contains("1.6.7") && notice.contains("dc6d00ab3927a299"));
        assert!(notice.contains("另行确认运行授权"));
        assert!(recheck(|| Ok(Some(newer.clone())), |_| Ok(newer.clone())).is_ok());
    }

    #[test]
    fn every_pinned_release_maps_only_to_its_own_version() {
        for &(version, digest) in KNOWN {
            assert_eq!(version_for_digest(digest), Some(version));
            assert!(version_for_digest(&digest.to_uppercase()).is_none());
            assert!(version_for_digest(&digest[..63]).is_none());
        }
        assert!(version_for_digest("").is_none());
        assert!(version_for_digest(&"0".repeat(64)).is_none());
    }

    #[test]
    fn selection_is_exact_and_does_not_grant_a_different_product_or_release() -> crate::Result<()> {
        let temp = tempfile::tempdir()?;
        let path = temp.path().join("test.sqlite");
        let db = Connection::open(&path)?;
        db.execute_batch("CREATE TABLE projects(id INTEGER PRIMARY KEY);")?;
        db.execute_batch(include_str!("../personal_v12.sql"))?;
        let directory = Path::new("/Users/synthetic/.local/bin");
        let chosen = Selection {
            version: VERSION.into(),
            path: directory.join("agy"),
            fingerprint: "a".repeat(64),
        };
        assert!(Selection::read(&db, directory).unwrap().is_none());
        db.execute(
            "INSERT INTO local_cli_bindings VALUES ('codex','/codex','0.179.0',?1)",
            ["b".repeat(64)],
        )?;
        chosen.save(&db)?;
        drop(db);
        let db = Connection::open(path)?;
        assert!(Selection::read(&db, directory).unwrap().as_ref() == Some(&chosen));
        let read = || Selection::read(&db, directory);
        assert!(recheck(read, |_| Ok(chosen.clone())).unwrap().is_some());
        assert!(recheck(read, |_| Err(CliCheck::Rejected)).is_err());
        let changed = Selection {
            version: VERSION.into(),
            path: chosen.path.clone(),
            fingerprint: "c".repeat(64),
        };
        assert!(recheck(read, |_| Ok(changed.clone())).is_err());
        assert!(recheck(read, |_| {
            changed.save(&db).unwrap();
            Ok(chosen.clone())
        })
        .is_err());
        chosen.save(&db)?;
        assert_eq!(
            db.query_row(
                "SELECT path FROM local_cli_bindings WHERE agent='codex'",
                [],
                |r| r.get::<_, String>(0)
            )?,
            "/codex"
        );
        assert!(Selection::read(&db, Path::new("/Users/other/.local/bin")).is_err());
        for invalid in [
            "version='9.9.9'",
            "path='/project/agy'",
            "path='/Users/synthetic/.local/bin/./agy'",
            "path='/Users/synthetic/.local/bin/antigravity'",
        ] {
            db.execute(
                &format!("UPDATE local_cli_bindings SET {invalid} WHERE agent='antigravity'"),
                [],
            )?;
            assert!(Selection::read(&db, directory).is_err());
            chosen.save(&db)?;
        }
        db.execute(
            "UPDATE local_cli_bindings SET fingerprint=?1 WHERE agent='antigravity'",
            ["d".repeat(64)],
        )?;
        assert!(Selection::read(&db, directory).unwrap().as_ref() != Some(&chosen));
        db.execute("DROP TABLE local_cli_bindings", [])?;
        assert!(Selection::read(&db, directory).is_err());
        Ok(())
    }

    #[test]
    fn untrusted_file_is_never_run() -> crate::Result<()> {
        let temp = tempfile::tempdir()?;
        let file = temp.path().join("agy");
        std::fs::write(&file, b"#!/bin/sh\ntouch ran\n")?;
        assert!(matches!(
            Selection::inspect(&file),
            Err(CliCheck::Unverified)
        ));
        assert!(crate::native::chat::standalone_identity(&file, PROGRAM, REQUIREMENT).is_err());
        assert!(!temp.path().join("ran").exists());
        Ok(())
    }
}
