//! Identity of the personal Mac bundle. Tauri verifies Minisign and the signed
//! version, then the host checks the download digest. Check the identity inside
//! those very same bytes before creating a pending install or rollback. Never
//! extract, launch or give the archive a filesystem destination here.
use flate2::bufread::GzDecoder;
use plist::Value;
use std::io::{Cursor, Read};
use tar::Archive;

const MISMATCH: &str = "更新包中的应用、版本、构建号或源码与核验信息不符。当前应用未更改。";
const APP: &str = "Libravion.app/Contents/";
const MAX_EXPANDED: u64 = 256 * 1024 * 1024;
const MAX_PLIST: u64 = 64 * 1024;

pub(crate) fn verify(
    bytes: &[u8],
    version: &str,
    build: Option<u64>,
    commit: &str,
    public_key: &str,
) -> Result<(), String> {
    let expected = Identity {
        version,
        build: build
            .filter(|n| (1..=9_999_999_999).contains(n))
            .ok_or(MISMATCH)?
            .to_string(),
        commit,
        public_key,
    };
    if public_key.is_empty()
        || commit.len() != 40
        || !commit
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
        || !expected.matches(bytes).unwrap_or(false)
    {
        return Err(MISMATCH.into());
    }
    Ok(())
}

struct Identity<'a> {
    version: &'a str,
    build: String,
    commit: &'a str,
    public_key: &'a str,
}

impl Identity<'_> {
    fn matches(&self, bytes: &[u8]) -> std::io::Result<bool> {
        // Mirror the app-only bundle accepted by verify-macos-dmg.py. Use raw
        // entries so a PAX path override cannot rename a verified member.
        let mut archive = Archive::new(GzDecoder::new(bytes).take(MAX_EXPANDED + 1));
        let mut seen = std::collections::BTreeSet::new();
        for entry in archive.entries()?.raw(true) {
            let mut entry = entry?;
            let header = entry.header();
            if header.as_ustar().is_none() || header.mode()? & 0o7000 != 0 {
                return Ok(false);
            }
            let path = entry.path_bytes();
            let Ok(name) = std::str::from_utf8(&path) else {
                return Ok(false);
            };
            if !seen.insert(name.to_owned()) {
                return Ok(false);
            }
            if header.entry_type().is_dir() {
                if entry.size() != 0
                    || !matches!(
                        name,
                        "Libravion.app/"
                            | "Libravion.app/Contents/"
                            | "Libravion.app/Contents/MacOS/"
                            | "Libravion.app/Contents/Resources/"
                            | "Libravion.app/Contents/Resources/Notices/"
                            | "Libravion.app/Contents/_CodeSignature/"
                    )
                {
                    return Ok(false);
                }
                continue;
            }
            let size = entry.size();
            if !header.entry_type().is_file() || size == 0 || size > MAX_EXPANDED {
                return Ok(false);
            }
            match name.strip_prefix(APP) {
                Some("Info.plist") if size <= MAX_PLIST => {
                    let mut data = Vec::new();
                    entry.read_to_end(&mut data)?;
                    if data.len() as u64 != size || !self.plist(&data) {
                        return Ok(false);
                    }
                }
                Some("MacOS/Libravion") if header.mode()? & 0o100 != 0 => {
                    let mut data = Vec::new();
                    entry.read_to_end(&mut data)?;
                    if data.len() as u64 != size || !self.executable(&data) {
                        return Ok(false);
                    }
                }
                Some(
                    "Resources/Libravion.icns"
                    | "_CodeSignature/CodeResources"
                    | "Resources/Notices/THIRD_PARTY_NOTICES.md"
                    | "Resources/Notices/ACKNOWLEDGEMENTS.md"
                    | "Resources/Notices/KATEX-MIT-LICENSE.txt"
                    | "Resources/Notices/KATEX-FONTS-SIL-OFL-1.1.txt"
                    | "Resources/Notices/RUNTIME-FRONTEND-LICENSES.txt",
                ) => {
                    if std::io::copy(&mut entry, &mut std::io::sink())? != size {
                        return Ok(false);
                    }
                }
                _ => return Ok(false),
            }
        }
        // The approved packager emits six directories and nine regular
        // files (including full third-party license notices). Finish the gzip
        // checksum and reject concatenated archives.
        let mut stream = archive.into_inner();
        let mut padding = Vec::new();
        stream
            .by_ref()
            .take(64 * 1024 + 1)
            .read_to_end(&mut padding)?;
        Ok(seen.len() == 15
            && stream.limit() > 0
            && padding.len() <= 64 * 1024
            && padding.iter().all(|byte| *byte == 0)
            && stream.into_inner().into_inner().is_empty())
    }

    fn plist(&self, data: &[u8]) -> bool {
        let Ok(Value::Dictionary(info)) = Value::from_reader(Cursor::new(data)) else {
            return false;
        };
        [
            ("CFBundleIdentifier", "com.libravion.desktop.personal"),
            ("CFBundleExecutable", "Libravion"),
            ("CFBundlePackageType", "APPL"),
            ("CFBundleVersion", self.build.as_str()),
            ("LibravionVersion", self.version),
            ("LibravionSourceCommit", self.commit),
        ]
        .iter()
        .all(|(name, expected)| info.get(name).and_then(Value::as_string) == Some(*expected))
    }

    fn executable(&self, data: &[u8]) -> bool {
        // Thin little-endian Mach-O arm64, MH_EXECUTE. Presence of build
        // constants is a packaging check, never a substitute for a signature.
        data.starts_with(&[0xcf, 0xfa, 0xed, 0xfe, 12, 0, 0, 1])
            && data.get(12..16) == Some(&[2, 0, 0, 0])
            && [self.commit, self.public_key]
                .iter()
                .all(|value| data.windows(value.len()).any(|w| w == value.as_bytes()))
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use flate2::{write::GzEncoder, Compression};
    use tar::{Builder, EntryType, Header};

    const VERSION: &str = "2.0.0-preview.7";
    const COMMIT: &str = "abcdef0123456789abcdef0123456789abcdef01";
    const KEY: &str = "synthetic-public-key";

    // Inert bytes only. No executable ever touches the filesystem.
    fn sample(change: &str) -> Vec<u8> {
        let mut archive = Builder::new(GzEncoder::new(Vec::new(), Compression::fast()));
        let mut add = |name: &str, kind: EntryType, bytes: &[u8]| {
            let mut header = Header::new_ustar();
            header.set_path(name).unwrap();
            header.set_size(bytes.len() as u64);
            header.set_mode(0o755);
            header.set_entry_type(kind);
            header.set_cksum();
            archive.append(&header, bytes).unwrap();
        };
        for name in [
            "Libravion.app/",
            APP,
            "Libravion.app/Contents/MacOS/",
            "Libravion.app/Contents/Resources/",
            "Libravion.app/Contents/Resources/Notices/",
            "Libravion.app/Contents/_CodeSignature/",
        ] {
            add(name, EntryType::Directory, b"");
        }
        let mut plist = Vec::new();
        let mut info = plist::Dictionary::new();
        for (key, value) in [
            (
                "CFBundleIdentifier",
                if change == "id" {
                    "another.app"
                } else {
                    "com.libravion.desktop.personal"
                },
            ),
            ("CFBundleExecutable", "Libravion"),
            ("CFBundlePackageType", "APPL"),
            ("CFBundleVersion", "7"),
            ("LibravionVersion", VERSION),
            ("LibravionSourceCommit", COMMIT),
        ] {
            info.insert(key.into(), Value::String(value.into()));
        }
        Value::Dictionary(info).to_writer_xml(&mut plist).unwrap();
        add(&format!("{APP}Info.plist"), EntryType::Regular, &plist);
        if change == "duplicate" {
            add(&format!("{APP}Info.plist"), EntryType::Regular, &plist);
        }
        let mut image = vec![0xcf, 0xfa, 0xed, 0xfe, 12, 0, 0, 1, 0, 0, 0, 0, 2, 0, 0, 0];
        if change == "architecture" {
            image[4] = 7;
        }
        if change != "source" {
            image.extend_from_slice(COMMIT.as_bytes());
        }
        if change != "key" {
            image.extend_from_slice(KEY.as_bytes());
        }
        add(&format!("{APP}MacOS/Libravion"), EntryType::Regular, &image);
        add(
            &format!("{APP}Resources/Libravion.icns"),
            EntryType::Regular,
            b"icon",
        );
        for notice in [
            "THIRD_PARTY_NOTICES.md",
            "ACKNOWLEDGEMENTS.md",
            "KATEX-MIT-LICENSE.txt",
            "KATEX-FONTS-SIL-OFL-1.1.txt",
            "RUNTIME-FRONTEND-LICENSES.txt",
        ] {
            if change == "missing_notice" && notice == "KATEX-MIT-LICENSE.txt" {
                continue;
            }
            add(
                &format!("{APP}Resources/Notices/{notice}"),
                EntryType::Regular,
                b"license",
            );
        }
        if change != "missing" {
            add(
                &format!("{APP}_CodeSignature/CodeResources"),
                EntryType::Regular,
                b"seal",
            );
        }
        if change == "extra" {
            add("Other.app", EntryType::Regular, b"extra");
        }
        if change == "link" {
            add(&format!("{APP}Resources/other"), EntryType::Symlink, b"");
        }
        archive.into_inner().unwrap().finish().unwrap()
    }

    #[test]
    fn binding_checks_the_signed_payload_against_the_selected_release() {
        let bundle = sample("");
        verify(&bundle, VERSION, Some(7), COMMIT, KEY).unwrap();
        for build in [None, Some(0), Some(8)] {
            assert!(verify(&bundle, VERSION, build, COMMIT, KEY).is_err());
        }
        assert!(verify(&bundle, "2.0.0-preview.8", Some(7), COMMIT, KEY).is_err());
        assert!(verify(&bundle, VERSION, Some(7), &"b".repeat(40), KEY).is_err());
        assert!(verify(&bundle, VERSION, Some(7), COMMIT, "other-key").is_err());
        assert!(verify(&bundle, VERSION, Some(7), COMMIT, "").is_err());
    }

    #[test]
    fn unknown_layout_identity_and_incomplete_or_concatenated_streams_are_refused() {
        for change in [
            "id",
            "architecture",
            "source",
            "key",
            "duplicate",
            "missing",
            "missing_notice",
            "extra",
            "link",
        ] {
            assert!(
                verify(&sample(change), VERSION, Some(7), COMMIT, KEY).is_err(),
                "{change}"
            );
        }
        let bundle = sample("");
        let joined = [bundle.as_slice(), bundle.as_slice()].concat();
        for bytes in [&bundle[..bundle.len() - 1], &joined[..], b"invalid"] {
            assert!(verify(bytes, VERSION, Some(7), COMMIT, KEY).is_err());
        }
    }
}
