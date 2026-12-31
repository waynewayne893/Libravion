//! Identity of the personal Mac bundle. Tauri verifies Minisign and the signed
//! version, then the host checks the download digest. Check the identity inside
//! those very same bytes before creating a pending install or rollback. Never
//! extract, launch or give the archive a filesystem destination here.
use flate2::bufread::GzDecoder;
use plist::Value;
use sha2::{Digest, Sha256};
use std::io::{Cursor, Read};
use tar::Archive;

const MISMATCH: &str = "更新包中的应用、版本、构建号或源码与核验信息不符。当前应用未更改。";
const APP: &str = "Libravion.app/Contents/";
const MAX_EXPANDED: u64 = 256 * 1024 * 1024;
const MAX_PLIST: u64 = 64 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum VerifyMode {
    Install,
    Rollback,
}

#[derive(Clone, Copy, Debug)]
struct LegacyRollbackRelease<'a> {
    version: &'a str,
    build: u64,
    commit: &'a str,
    archive_sha256: &'a str,
    public_key_sha256: &'a str,
}

// Published pre-notices macOS ARM64 releases. Match the entire historical
// trust anchor as well as the archive. A substring in Mach-O data alone
// cannot identify the key. Tauri still verifies the signature first.
const LEGACY_PUBLIC_KEY_SHA256: &str =
    "30f25f24992516dcdd8e6ba9f488820b811a9a9467bd91263547f41ccd59bd90";
const LEGACY_ROLLBACK_RELEASES: &[LegacyRollbackRelease<'static>] = &[
    LegacyRollbackRelease {
        version: "0.2.0-preview.12",
        build: 440,
        commit: "ab6aa0d5ef16d78880b8f60f3798a8ebc6aa1e5c",
        public_key_sha256: LEGACY_PUBLIC_KEY_SHA256,
        archive_sha256: "c8398147d724a4301e2bcf56f8b89a36ca7f1088ffe730b00b58a5f6d1e6a5ac",
    },
    LegacyRollbackRelease {
        version: "0.2.0-preview.10",
        build: 429,
        commit: "6da0dc18d746017f81e204cd9ddd737d3c139118",
        public_key_sha256: LEGACY_PUBLIC_KEY_SHA256,
        archive_sha256: "1769aee3217b99fe7f45e3765b532260654a7190c159548d943dd3c55f4ef96d",
    },
    LegacyRollbackRelease {
        version: "0.2.0-preview.7",
        build: 424,
        commit: "36fc88ed8d41b30ddb60560f1ff037ec0030a357",
        public_key_sha256: LEGACY_PUBLIC_KEY_SHA256,
        archive_sha256: "6067084eff578fab173e69f95a314ac58156e46764b6652a9299b151c0595393",
    },
];

fn sha256_lower_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(64);
    for byte in digest {
        out.push_str(&format!("{byte:02x}"));
    }
    out
}

pub(crate) fn verify(
    bytes: &[u8],
    version: &str,
    build: Option<u64>,
    commit: &str,
    public_key: &str,
) -> Result<(), String> {
    verify_with_allowlist(
        bytes,
        version,
        build,
        commit,
        public_key,
        VerifyMode::Install,
        LEGACY_ROLLBACK_RELEASES,
    )
}

pub(crate) fn verify_for_kind(
    bytes: &[u8],
    version: &str,
    build: Option<u64>,
    commit: &str,
    public_key: &str,
    kind: &str,
) -> Result<(), String> {
    let mode = match kind {
        "install" => VerifyMode::Install,
        "rollback" => VerifyMode::Rollback,
        _ => return Err(MISMATCH.into()),
    };
    verify_with_allowlist(
        bytes,
        version,
        build,
        commit,
        public_key,
        mode,
        LEGACY_ROLLBACK_RELEASES,
    )
}

fn verify_with_allowlist(
    bytes: &[u8],
    version: &str,
    build: Option<u64>,
    commit: &str,
    public_key: &str,
    mode: VerifyMode,
    legacy_allowlist: &[LegacyRollbackRelease<'_>],
) -> Result<(), String> {
    let build_num = build
        .filter(|n| (1..=9_999_999_999).contains(n))
        .ok_or(MISMATCH)?;
    let expected = Identity {
        version,
        build_num,
        build: build_num.to_string(),
        commit,
        public_key,
    };
    if public_key.is_empty()
        || commit.len() != 40
        || !commit
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
        || !expected
            .matches(bytes, mode, legacy_allowlist)
            .unwrap_or(false)
    {
        return Err(MISMATCH.into());
    }
    Ok(())
}

struct Identity<'a> {
    version: &'a str,
    build_num: u64,
    build: String,
    commit: &'a str,
    public_key: &'a str,
}

impl Identity<'_> {
    fn matches(
        &self,
        bytes: &[u8],
        mode: VerifyMode,
        legacy_allowlist: &[LegacyRollbackRelease<'_>],
    ) -> std::io::Result<bool> {
        let archive_sha256 = sha256_lower_hex(bytes);
        let public_key_sha256 = sha256_lower_hex(self.public_key.as_bytes());
        let allow_legacy_9 = mode == VerifyMode::Rollback
            && legacy_allowlist.iter().any(|r| {
                r.version == self.version
                    && r.build == self.build_num
                    && r.commit == self.commit
                    && r.archive_sha256 == archive_sha256
                    && r.public_key_sha256 == public_key_sha256
            });
        // Mirror the app-only bundle accepted by verify-macos-dmg.py. Use raw
        // entries so a PAX path override cannot rename a verified member.
        let mut archive = Archive::new(GzDecoder::new(bytes).take(MAX_EXPANDED + 1));
        let mut seen = std::collections::BTreeSet::new();
        let mut notice_entries: usize = 0;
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
                if entry.size() != 0 {
                    return Ok(false);
                }
                match name {
                    "Libravion.app/"
                    | "Libravion.app/Contents/"
                    | "Libravion.app/Contents/MacOS/"
                    | "Libravion.app/Contents/Resources/"
                    | "Libravion.app/Contents/_CodeSignature/" => {}
                    "Libravion.app/Contents/Resources/Notices/" => {
                        notice_entries += 1;
                    }
                    _ => return Ok(false),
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
                Some("Resources/Libravion.icns" | "_CodeSignature/CodeResources") => {
                    if std::io::copy(&mut entry, &mut std::io::sink())? != size {
                        return Ok(false);
                    }
                }
                Some(
                    "Resources/Notices/LICENSE"
                    | "Resources/Notices/NOTICE"
                    | "Resources/Notices/THIRD_PARTY_NOTICES.md"
                    | "Resources/Notices/ACKNOWLEDGEMENTS.md"
                    | "Resources/Notices/KATEX-MIT-LICENSE.txt"
                    | "Resources/Notices/KATEX-FONTS-SIL-OFL-1.1.txt"
                    | "Resources/Notices/RUNTIME-FRONTEND-LICENSES.txt"
                    | "Resources/Notices/PLATFORM-BINDINGS-LICENSES.txt",
                ) => {
                    notice_entries += 1;
                    if std::io::copy(&mut entry, &mut std::io::sink())? != size {
                        return Ok(false);
                    }
                }
                _ => return Ok(false),
            }
        }
        // Current packager emits 6 directories and 12 regular files (including
        // Apache-2.0 LICENSE, NOTICE, and full third-party/platform-binding
        // license notices). Pinned pre-notices published releases emit 5
        // directories and 4 regular files and are accepted exclusively in
        // Rollback mode. Finish the gzip checksum and reject concatenated
        // archives.
        let layout_ok = (seen.len() == 18 && notice_entries == 9)
            || (allow_legacy_9 && seen.len() == 9 && notice_entries == 0);
        let mut stream = archive.into_inner();
        let mut padding = Vec::new();
        stream
            .by_ref()
            .take(64 * 1024 + 1)
            .read_to_end(&mut padding)?;
        Ok(layout_ok
            && stream.limit() > 0
            && padding.len() <= 64 * 1024
            && padding.iter().all(|byte| *byte == 0)
            && stream.into_inner().into_inner().is_empty())
    }

    fn plist(&self, data: &[u8]) -> bool {
        let Ok(Value::Dictionary(info)) = Value::from_reader(Cursor::new(data)) else {
            return false;
        };
        if self.version.contains("-personal.") {
            let schema = info.get("LibravionWorkspaceSchema").and_then(Value::as_unsigned_integer);
            let format = info.get("LibravionPersistenceFormat").and_then(Value::as_unsigned_integer);
            if schema != Some(14) || format != Some(2)
                || info.get("LibravionChannel").and_then(Value::as_string) != Some("personal")
                || !self.version.ends_with(&format!("-personal.{}", self.build)) {
                return false;
            }
        }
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
            "LICENSE",
            "NOTICE",
            "THIRD_PARTY_NOTICES.md",
            "ACKNOWLEDGEMENTS.md",
            "KATEX-MIT-LICENSE.txt",
            "KATEX-FONTS-SIL-OFL-1.1.txt",
            "RUNTIME-FRONTEND-LICENSES.txt",
            "PLATFORM-BINDINGS-LICENSES.txt",
        ] {
            if (change == "missing_notice" && notice == "KATEX-MIT-LICENSE.txt")
                || (change == "missing_license" && notice == "LICENSE")
                || (change == "missing_root_notice" && notice == "NOTICE")
                || (change == "missing_platform_license"
                    && notice == "PLATFORM-BINDINGS-LICENSES.txt")
            {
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
        verify_for_kind(&bundle, VERSION, Some(7), COMMIT, KEY, "install").unwrap();
        verify_for_kind(&bundle, VERSION, Some(7), COMMIT, KEY, "rollback").unwrap();
        assert!(verify_for_kind(&bundle, VERSION, Some(7), COMMIT, KEY, "unknown").is_err());
        assert!(verify_for_kind(&bundle, VERSION, Some(7), COMMIT, KEY, "").is_err());
        for build in [None, Some(0), Some(8)] {
            assert!(verify(&bundle, VERSION, build, COMMIT, KEY).is_err());
        }
        assert!(verify(&bundle, "2.0.0-preview.8", Some(7), COMMIT, KEY).is_err());
        assert!(verify(&bundle, VERSION, Some(7), &"b".repeat(40), KEY).is_err());
        assert!(verify(&bundle, VERSION, Some(7), COMMIT, "other-key").is_err());
        assert!(verify(&bundle, VERSION, Some(7), COMMIT, "").is_err());
    }

    fn sample_legacy_9(change: &str) -> Vec<u8> {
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
            "Libravion.app/Contents/_CodeSignature/",
        ] {
            add(name, EntryType::Directory, b"");
        }
        if change == "partial_notice_dir" {
            add("Libravion.app/Contents/Resources/Notices/", EntryType::Directory, b"");
        }
        let mut plist = Vec::new();
        let mut info = plist::Dictionary::new();
        for (key, value) in [
            ("CFBundleIdentifier", "com.libravion.desktop.personal"),
            ("CFBundleExecutable", "Libravion"),
            ("CFBundlePackageType", "APPL"),
            ("CFBundleVersion", "440"),
            ("LibravionVersion", "0.2.0-preview.12"),
            ("LibravionSourceCommit", COMMIT),
        ] {
            info.insert(key.into(), Value::String(value.into()));
        }
        Value::Dictionary(info).to_writer_xml(&mut plist).unwrap();
        add(&format!("{APP}Info.plist"), EntryType::Regular, &plist);
        let mut image = vec![0xcf, 0xfa, 0xed, 0xfe, 12, 0, 0, 1, 0, 0, 0, 0, 2, 0, 0, 0];
        image.extend_from_slice(COMMIT.as_bytes());
        image.extend_from_slice(KEY.as_bytes());
        if change == "tampered" {
            image.push(b'X');
        }
        add(&format!("{APP}MacOS/Libravion"), EntryType::Regular, &image);
        add(
            &format!("{APP}Resources/Libravion.icns"),
            EntryType::Regular,
            b"icon",
        );
        if change == "partial_notice_file" {
            add(
                &format!("{APP}Resources/Notices/KATEX-MIT-LICENSE.txt"),
                EntryType::Regular,
                b"license",
            );
        }
        add(
            &format!("{APP}_CodeSignature/CodeResources"),
            EntryType::Regular,
            b"seal",
        );
        archive.into_inner().unwrap().finish().unwrap()
    }

    #[test]
    fn legacy_nine_entry_bundle_is_only_accepted_for_pinned_rollback() {
        let legacy = sample_legacy_9("");
        let digest = sha256_lower_hex(&legacy);
        let key_digest = sha256_lower_hex(KEY.as_bytes());
        let allowlist = [LegacyRollbackRelease {
            version: "0.2.0-preview.12",
            build: 440,
            commit: COMMIT,
            archive_sha256: &digest,
            public_key_sha256: &key_digest,
        }];

        // Production allowlist rejects unpinned 9-entry archives for both modes.
        assert!(verify_for_kind(&legacy, "0.2.0-preview.12", Some(440), COMMIT, KEY, "install").is_err());
        assert!(verify_for_kind(&legacy, "0.2.0-preview.12", Some(440), COMMIT, KEY, "rollback").is_err());

        // Even when pinned, 9-entry layout is rejected for forward install.
        assert!(verify_with_allowlist(
            &legacy,
            "0.2.0-preview.12",
            Some(440),
            COMMIT,
            KEY,
            VerifyMode::Install,
            &allowlist,
        )
        .is_err());

        // Pinned 9-entry layout succeeds ONLY for rollback with exact identity and digest.
        verify_with_allowlist(
            &legacy,
            "0.2.0-preview.12",
            Some(440),
            COMMIT,
            KEY,
            VerifyMode::Rollback,
            &allowlist,
        )
        .unwrap();

        // A short string may occur inside the image for unrelated reasons.
        // It must never stand in for this historical release's full trust anchor.
        assert!(verify_with_allowlist(
            &legacy,
            "0.2.0-preview.12",
            Some(440),
            COMMIT,
            "public-key",
            VerifyMode::Rollback,
            &allowlist,
        )
        .is_err());

        // Any mismatch or tampering must fail closed.
        assert!(verify_with_allowlist(
            &legacy,
            "0.2.0-preview.13",
            Some(440),
            COMMIT,
            KEY,
            VerifyMode::Rollback,
            &allowlist,
        )
        .is_err());
        assert!(verify_with_allowlist(
            &legacy,
            "0.2.0-preview.12",
            Some(441),
            COMMIT,
            KEY,
            VerifyMode::Rollback,
            &allowlist,
        )
        .is_err());
        assert!(verify_with_allowlist(
            &legacy,
            "0.2.0-preview.12",
            Some(440),
            &"b".repeat(40),
            KEY,
            VerifyMode::Rollback,
            &allowlist,
        )
        .is_err());
        assert!(verify_with_allowlist(
            &legacy,
            "0.2.0-preview.12",
            Some(440),
            COMMIT,
            "other-key",
            VerifyMode::Rollback,
            &allowlist,
        )
        .is_err());
        for change in ["tampered", "partial_notice_dir", "partial_notice_file"] {
            assert!(
                verify_with_allowlist(
                    &sample_legacy_9(change),
                    "0.2.0-preview.12",
                    Some(440),
                    COMMIT,
                    KEY,
                    VerifyMode::Rollback,
                    &allowlist,
                )
                .is_err(),
                "{change}"
            );
        }
    }

    #[test]
    fn install_consumes_one_exact_gzip_member_across_the_preflight_read_boundary() {
        // Keep the tar and its CRC intact. A legal gzip comment can put the
        // member's final byte on either side of a 64 KiB preflight read.
        let bundle = sample("");
        assert_eq!(bundle[3], 0);
        for size in [65535, 65536, 65537] {
            let mut member = bundle[..10].to_vec();
            member[3] = 0x10; // FCOMMENT
            member.resize(size - bundle.len() + 9, b'x');
            member.push(0);
            member.extend_from_slice(&bundle[10..]);
            assert_eq!(member.len(), size);
            verify_for_kind(&member, VERSION, Some(7), COMMIT, KEY, "install").unwrap();
            for suffix in [b"\0".as_slice(), bundle.as_slice()] {
                let trailing = [member.as_slice(), suffix].concat();
                assert!(
                    verify_for_kind(&trailing, VERSION, Some(7), COMMIT, KEY, "install").is_err(),
                    "unexpected suffix accepted after {size} bytes"
                );
            }
        }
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
            "missing_license",
            "missing_root_notice",
            "missing_platform_license",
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
