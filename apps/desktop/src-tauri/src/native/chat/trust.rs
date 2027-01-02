pub(crate) mod release;
pub(crate) mod binding;
mod home_acl;
use crate::Result;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
#[cfg(any(test, b1_ui_fixture, h1_handshake_probe, b4_tier1a_probe))]
use std::collections::BTreeSet;
use std::{
    ffi::{c_ulong, c_void},
    fs::{self, File, Metadata, OpenOptions},
    io::{self, Read},
    os::{
        fd::AsRawFd,
        unix::fs::{MetadataExt, OpenOptionsExt},
    },
    path::{Path, PathBuf},
};

extern "C" {
    fn getuid() -> u32;
    fn geteuid() -> u32;
    fn getgid() -> u32;
    fn getegid() -> u32;
    fn acl_get_fd_np(fd: i32, kind: i32) -> *mut c_void;
    fn acl_free(acl: *mut c_void) -> i32;
    fn fstatfs(fd: i32, buf: *mut c_void) -> i32;
    fn fgetattrlist(
        fd: i32,
        attr_list: *mut c_void,
        attr_buf: *mut c_void,
        attr_buf_size: usize,
        options: c_ulong,
    ) -> i32;
}

// Darwin arm64 statfs64 prefix through f_flags, padded past the SDK struct.
#[repr(C)]
struct Volume {
    sizes: [u32; 2],
    counts: [u64; 5],
    fsid: [i32; 2],
    owner: u32,
    kind: u32,
    flags: u32,
    rest: [u8; 4096],
}

// ATTR_VOL_UUID names the volume by the identifier stored with it. st_dev is
// assigned when the volume is mounted and is re-enumerated across reboots,
// so it can never anchor an identity that has to survive a reboot.
const ATTR_VOL_UUID: u32 = 0x0004_0000;
const ATTR_BIT_MAP_COUNT: u16 = 5;

// Darwin attrlist: five 32-bit attribute groups after a 16-bit count.
#[repr(C)]
struct AttrList {
    bitmapcount: u16,
    reserved: u16,
    commonattr: u32,
    volattr: u32,
    dirattr: u32,
    fileattr: u32,
    forkattr: u32,
}

// The answer starts with a 32-bit length, then the requested attributes.
// ATTR_VOL_UUID is a single 16-byte UUID.
pub(super) fn parse_anchor(buf: &[u8]) -> Result<String> {
    if buf.len() < 20 {
        return Err("无法确认卷标识".into());
    }
    let length =
        u32::from_le_bytes([buf[0], buf[1], buf[2], buf[3]]) as usize;
    if length != 20 {
        return Err("无法确认卷标识".into());
    }
    let mut out = String::with_capacity(36);
    for (index, byte) in buf[4..20].iter().enumerate() {
        if matches!(index, 4 | 6 | 8 | 10) {
            out.push('-');
        }
        out.push_str(&format!("{byte:02X}"));
    }
    if out.bytes().all(|b| b == b'-' || b == b'0') {
        return Err("无法确认卷标识".into());
    }
    Ok(out)
}

pub(super) fn is_canonical_uuid(value: &str) -> bool {
    value.len() == 36
        && value.bytes().enumerate().all(|(index, b)| {
            if matches!(index, 8 | 13 | 18 | 23) {
                b == b'-'
            } else {
                b.is_ascii_digit() || (b'A'..=b'F').contains(&b)
            }
        })
}

// The anchor is read from the descriptor that was already validated, so it
// always belongs to the same inode as the metadata taken beside it.
pub(super) fn volume_anchor(f: &File) -> Result<String> {
    let mut list = AttrList {
        bitmapcount: ATTR_BIT_MAP_COUNT,
        reserved: 0,
        commonattr: 0,
        volattr: ATTR_VOL_UUID,
        dirattr: 0,
        fileattr: 0,
        forkattr: 0,
    };
    let mut buf = [0u8; 64];
    // SAFETY: bounded stack buffer, no pointer escapes this call.
    let rc = unsafe {
        fgetattrlist(
            f.as_raw_fd(),
            (&mut list as *mut AttrList).cast(),
            buf.as_mut_ptr().cast(),
            buf.len(),
            0,
        )
    };
    if rc != 0 {
        return Err("无法确认卷标识".into());
    }
    let anchor = parse_anchor(&buf)?;
    if !is_canonical_uuid(&anchor) {
        return Err("无法确认卷标识".into());
    }
    Ok(anchor)
}

// Every entry must live on the same volume and on the same device.
pub(super) fn check_uniform(
    root_dev: u64,
    dev: u64,
    root_anchor: &str,
    anchor: &str,
) -> Result<()> {
    if dev != root_dev {
        return Err("设备号不一致".into());
    }
    if anchor != root_anchor {
        return Err("卷标识不一致".into());
    }
    Ok(())
}

fn checked(path: &Path) -> Result<File> {
    checked_with(path, &mut (|| {}))
}

// The ownership gate for one inspected path. `between` runs between the path
// snapshot and the open. It is empty in production; a test uses it to drive
// the timing decision deterministically instead of by a race.
fn checked_with<F: FnMut() + ?Sized>(path: &Path, between: &mut F) -> Result<File> {
    checked_entry(path, None, between)
}

fn checked_entry<F: FnMut() + ?Sized>(
    path: &Path,
    standalone_home: Option<&Path>,
    between: &mut F,
) -> Result<File> {
    let before = path.symlink_metadata()?;
    between();
    if !(before.is_dir() || before.is_file()) {
        return Err("拒绝链接或特殊文件".into());
    }
    let f = OpenOptions::new()
        .read(true)
        .custom_flags(0x20000000 | 4)
        .open(path)?; // O_NOFOLLOW_ANY | O_NONBLOCK
    let m = f.metadata()?;
    // SAFETY: borrowed descriptor is live. ENOENT means no ACL on Darwin.
    // Package files, private data and system installations require absent ACLs.
    unsafe {
        let uid = getuid();
        if uid == 0
            || uid != geteuid()
            || getgid() != getegid()
            || (m.uid() != uid && m.uid() != 0)
            || m.mode() & 0o6022 != 0
            || raw_meta(&m) != raw_meta(&before)
        {
            return Err("所有权或权限不可信".into());
        }
        let acl = acl_get_fd_np(f.as_raw_fd(), 0x100);
        if !acl.is_null() {
            let protected_home = home_acl::home_delete_protection(
                acl, path, standalone_home, m.is_dir() && m.uid() == uid,
            );
            acl_free(acl);
            if !protected_home {
                return Err("存在未批准的 ACL".into());
            }
        } else if io::Error::last_os_error().raw_os_error() != Some(2) {
            return Err("ACL 未确认".into());
        }
        let mut volume: Volume = std::mem::zeroed();
        if fstatfs(f.as_raw_fd(), (&mut volume as *mut Volume).cast()) != 0
            || volume.flags & 0x1000 == 0
        {
            return Err("无法确认本地卷".into());
        }
    }
    Ok(f)
}

pub fn private_dir(path: &Path) -> Result<()> {
    let m = checked(path)?.metadata()?;
    if !m.is_dir() || m.mode() & 0o077 != 0 || m.uid() != unsafe { getuid() } {
        return Err("目录未独占".into());
    }
    Ok(())
}

/// Single-file distributions only. The caller pins the reviewed installation
/// path, exact executable digest and Apple designated requirement together.
/// The returned identity is a preference fingerprint, never a launch permit.
pub(crate) fn standalone_identity(
    path: &Path,
    sha256: &'static str,
    requirement: &'static str,
) -> Result<String> {
    let (actual_sha, fingerprint) = standalone_publisher_identity(path, requirement)?;
    if actual_sha != sha256 {
        return Err("发行文件摘要不符".into());
    }
    Ok(fingerprint)
}

/// Verifies canonical absolute path, exclusive ancestor chain, ARM64 Mach-O
/// header, strict Apple designated requirement (publisher Team ID / leaf),
/// and TOCTOU identity stability before returning `(sha256_hex, preference_fingerprint)`.
pub(crate) fn standalone_publisher_identity(
    path: &Path,
    requirement: &'static str,
) -> Result<(String, String)> {
    standalone_publisher_identity_for_home(path, requirement, release::home())
}

#[cfg(test)]
pub(crate) fn standalone_publisher_identity_for_home_test(
    path: &Path,
    requirement: &'static str,
    standalone_home: Option<&Path>,
) -> Result<(String, String)> {
    standalone_publisher_identity_for_home(path, requirement, standalone_home)
}

fn standalone_publisher_identity_for_home(
    path: &Path,
    requirement: &'static str,
    standalone_home: Option<&Path>,
) -> Result<(String, String)> {
    if !path.is_absolute() || path.canonicalize()?.as_os_str() != path.as_os_str() {
        return Err("需要规范绝对路径".into());
    }
    let verify_dirs = || -> Result<Vec<(u64, u64)>> {
        let mut chain = Vec::new();
        for dir in path.ancestors().skip(1) {
            let f = checked_entry(dir, standalone_home, &mut || {})?;
            let metadata = f.metadata()?;
            if !metadata.is_dir() {
                return Err("安装位置已变更".into());
            }
            chain.push((metadata.dev(), metadata.ino()));
        }
        Ok(chain)
    };
    let chain = verify_dirs()?;
    let file = checked(path)?;
    let meta = file.metadata()?;
    if !meta.is_file() || meta.nlink() != 1 || meta.mode() & 0o111 != 0o111 {
        return Err("可执行文件类型或权限不符".into());
    }
    let anchor = volume_anchor(&file)?;
    let sha256 = hash_arm64_program(&file, meta.len())?;
    entry_unchanged(&file, path, &meta)?;
    let signature = std::process::Command::new("/usr/bin/codesign")
        .env_clear()
        .args(["--verify", "--strict"])
        .arg(format!("-R={requirement}"))
        .arg(path)
        .output()?;
    if !signature.status.success() { return Err("签名未通过核验".into()); }
    if verify_dirs()? != chain { return Err("安装位置已变更".into()); }
    let current = checked(path)?;
    check_uniform(meta.dev(), current.metadata()?.dev(), &anchor, &volume_anchor(&current)?)?;
    entry_unchanged(&current, path, &meta)?;
    entry_unchanged(&file, path, &meta)?;
    let fingerprint = hex(&Sha256::digest(serde_json::to_vec(&json!([
        path, &sha256, requirement, identity(&meta, &anchor)
    ]))?));
    Ok((sha256, fingerprint))
}

fn hash_arm64_program(mut input: impl Read, size: u64) -> Result<String> {
    if !(32..=512 * 1024 * 1024).contains(&size) { return Err("文件长度不符".into()); }
    let mut header = [0; 32];
    input.read_exact(&mut header)?;
    if header[..8] != [0xcf, 0xfa, 0xed, 0xfe, 12, 0, 0, 1] || header[12..16] != [2, 0, 0, 0] {
        return Err("需要原生 ARM64 Mach-O".into());
    }
    let mut hash = Sha256::new();
    hash.update(header);
    let mut rest = input.take(size - 32);
    let mut buf = [0; 65536];
    while rest.limit() > 0 {
        let n = rest.read(&mut buf)?;
        if n == 0 { return Err("文件长度已变更".into()); }
        hash.update(&buf[..n]);
    }
    Ok(hex(&hash.finalize()))
}

fn check_arm64_program(input: impl Read, size: u64, sha256: &str) -> Result<()> {
    if hash_arm64_program(input, size)? != sha256 { return Err("发行文件摘要不符".into()); }
    Ok(())
}

#[test]
fn standalone_arm64_program_rejects_wrappers_other_architectures_and_byte_changes() {
    let mut data = vec![0u8; 70_000];
    data[..8].copy_from_slice(&[0xcf, 0xfa, 0xed, 0xfe, 12, 0, 0, 1]);
    data[12] = 2;
    let size = data.len() as u64;
    let digest = hex(&Sha256::digest(&data));
    check_arm64_program(&data[..], size, &digest).unwrap();
    assert!(check_arm64_program(&data[..100], size, &digest).is_err());
    assert!(check_arm64_program(&data[..], 31, &digest).is_err());
    assert!(check_arm64_program(&data[..], u64::MAX, &digest).is_err());
    for byte in [0, 4, 12] {
        let mut other = data.clone();
        other[byte] ^= 1;
        assert!(check_arm64_program(&other[..], size, &hex(&Sha256::digest(&other))).is_err());
    }
    data[69999] = 1;
    assert!(check_arm64_program(&data[..], size, &digest).is_err());
    assert_eq!(hash_arm64_program(&data[..], size).unwrap(), hex(&Sha256::digest(&data)));
    assert!(hash_arm64_program(&b"#!/bin/sh\necho hi\n"[..], 18).is_err());
}

// Raw metadata keeps the device and inode numbers. It drives every
// immediate check, so a swap or a re-enumeration during inspection is still
// detected.
pub(super) fn raw_meta(m: &Metadata) -> Value {
    json!([
        m.dev(),
        m.ino(),
        m.size(),
        m.ctime(),
        m.ctime_nsec(),
        m.mtime(),
        m.mtime_nsec(),
        m.uid(),
        m.gid(),
        m.mode(),
        m.nlink()
    ])
}

// The decision identity replaces the reboot-variant device number with the
// persistent volume anchor. Every other field keeps its original meaning.
pub(super) fn identity(m: &Metadata, anchor: &str) -> Value {
    json!([
        anchor,
        m.ino(),
        m.size(),
        m.ctime(),
        m.ctime_nsec(),
        m.mtime(),
        m.mtime_nsec(),
        m.uid(),
        m.gid(),
        m.mode(),
        m.nlink()
    ])
}

// The device facts observed while walking the package. They are
// recorded for auditing only and never decide trust.
#[derive(Clone, Debug, Default)]
pub(super) struct DeviceAudit {
    pub st_dev: u64,
    pub uniform: bool,
    pub entries: usize,
    pub volume_uuid: String,
}

struct ManifestContext {
    root_dev: u64,
    root_anchor: String,
    audit: DeviceAudit,
}

fn manifest(
    path: &Path,
    exe: &Path,
    out: &mut Vec<Value>,
    depth: u8,
    ctx: &mut ManifestContext,
) -> Result<()> {
    if depth > 12 || out.len() >= 256 {
        return Err("包布局超限".into());
    }
    let mut f = checked(path)?;
    let m = f.metadata()?;
    let anchor = volume_anchor(&f)?;
    if depth == 0 {
        ctx.root_dev = m.dev();
        ctx.root_anchor = anchor.clone();
        ctx.audit = DeviceAudit {
            st_dev: m.dev(),
            uniform: true,
            entries: 0,
            volume_uuid: anchor.clone(),
        };
    } else {
        check_uniform(ctx.root_dev, m.dev(), &ctx.root_anchor, &anchor)?;
    }
    ctx.audit.entries += 1;
    let ident = identity(&m, &anchor);
    if m.is_dir() {
        out.push(json!([path, ident]));
        let mut paths = fs::read_dir(path)?
            .map(|e| e.map(|i| i.path()))
            .collect::<io::Result<Vec<_>>>()?;
        paths.sort();
        for p in paths {
            if depth == 0 && p.file_name().is_some_and(|name| name == "codex")
                && release::policy(path).is_some_and(|(_, standalone)| standalone)
            {
                release::installer_alias(&p)?;
                continue;
            }
            manifest(&p, exe, out, depth + 1, ctx)?
        }
    } else {
        if !m.is_file() || m.nlink() != 1 || m.len() > 512 * 1024 * 1024 {
            return Err("包文件不可信".into());
        }
        let mut hash = Sha256::new();
        if path == exe {
            let mut header = [0; 32];
            f.read_exact(&mut header)?;
            if m.mode() & 0o111 != 0o111
                || header[..8] != [0xcf, 0xfa, 0xed, 0xfe, 12, 0, 0, 1]
                || header[12..16] != [2, 0, 0, 0]
            {
                return Err("需要原生 ARM64 Mach-O".into());
            }
            hash.update(header);
        }
        let mut buf = [0; 65536];
        loop {
            let n = f.read(&mut buf)?;
            if n == 0 {
                break;
            }
            hash.update(&buf[..n])
        }
        out.push(json!([path, ident, hex(&hash.finalize())]));
    }
    entry_unchanged(&f, path, &m)?;
    Ok(())
}

// The timing decision for one inspected entry. The open descriptor and the
// path must still describe the same file with unchanged metadata. The rule is
// expressed on the metadata snapshots so that the same production rule judges
// a live inspection and a synthetic device change.
fn entry_unchanged(f: &File, path: &Path, snapshot: &Metadata) -> Result<()> {
    let snapshot = raw_meta(snapshot);
    if !metadata_unchanged(
        &raw_meta(&f.metadata()?),
        &raw_meta(&path.symlink_metadata()?),
        &snapshot,
    ) {
        return Err("检查期间文件变化".into());
    }
    Ok(())
}

// The metadata rule itself. The device number and the inode are part of the
// snapshot, so a replaced entry or a changed attribute is never accepted.
fn metadata_unchanged(descriptor: &Value, path_meta: &Value, snapshot: &Value) -> bool {
    descriptor == snapshot && path_meta == snapshot
}

// Test-only views of the production timing decision. They run the real
// `checked` and the real `entry_unchanged` rule and only inject a change at a
// deterministic point. They do not exist in a production build.
#[cfg(test)]
pub(super) fn timing_probe(path: &Path, between: &mut dyn FnMut()) -> Result<()> {
    let f = checked(path)?;
    let m = f.metadata()?;
    between();
    entry_unchanged(&f, path, &m)
}

#[cfg(test)]
pub(super) fn checked_probe(path: &Path, between: &mut dyn FnMut()) -> Result<File> {
    checked_with(path, between)
}

#[cfg(test)]
pub(super) fn timing_probe_synthetic(
    descriptor: &Value,
    path_meta: &Value,
    snapshot: &Value,
) -> Result<()> {
    if !metadata_unchanged(descriptor, path_meta, snapshot) {
        return Err("检查期间文件变化".into());
    }
    Ok(())
}

pub const INSTALL: &str = "/Library/Application Support/Libravion/providers/codex/0.179.0";
pub const EXPECTED_VERSION: &str = "0.179.0";
pub const EXPECTED_ARCHIVE_SHA256: &str =
    "f5ddaf7d46079c0129c96a7f338aaa45720dc01ff0c27354c211e7beeecc9333";
pub const EXPECTED_MAIN_REL_PATH: &str = "bin/codex";
pub const EXPECTED_MAIN_SHA256: &str =
    "dff4bebb18d09865a49a8175b4872cbeebeef752e60cdce0d061fa94ad5ab7bf";
pub const EXPECTED_PACKAGE_MANIFEST_SHA256: &str =
    "1ed1b8653bf4d8e79bdc49d8596ae20e0c99a89fb62b70ed70c5240c99c34225";
pub const EXPECTED_TEAM_ID: &str = "2DC432GLL2";
pub const EXPECTED_LEAF_SHA1: &str = "570280b1b090e8ae22ed3450d29aa0388e067ac1";

fn canonical_package_digest(root: &Path, files: &[Value]) -> Result<String> {
    let mut rows = Vec::new();
    for row in files {
        if let Some(digest) = row[2].as_str() {
            let rel = Path::new(row[0].as_str().ok_or("路径无效")?)
                .strip_prefix(root)?
                .to_string_lossy()
                .replace('\\', "/");
            rows.push((rel, digest.to_owned()));
        }
    }
    rows.sort_by(|a, b| a.0.cmp(&b.0));
    let mut hashes = String::new();
    for (rel, digest) in rows {
        hashes.push_str(&format!("{digest}  {rel}\n"));
    }
    Ok(hex(&Sha256::digest(hashes.as_bytes())))
}

#[cfg(any(test, b1_ui_fixture, h1_handshake_probe, b4_tier1a_probe))]
fn verify_codesign(exe: &Path) -> (bool, bool) {
    let requirement = format!(
        "anchor apple generic and identifier \"codex\" and certificate leaf[subject.OU] = \"{EXPECTED_TEAM_ID}\" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists"
    );
    let verifies = |req: &str| {
        std::process::Command::new("/usr/bin/codesign")
            .env_clear()
            .args(["--verify", "--strict"])
            .arg(format!("-R={req}"))
            .arg(exe)
            .output()
            .is_ok_and(|o| o.status.success())
    };
    let team_ok = verifies(&requirement);
    let leaf_ok = team_ok
        && verifies(&format!(
            "{requirement} and certificate leaf = H\"{EXPECTED_LEAF_SHA1}\""
        ));
    (team_ok, leaf_ok)
}

// Only reviewed release roots can be inspected for production. No PATH
// search, project discovery, shell shim or desktop-embedded binary.
pub fn inspect(root: &Path) -> Result<(PathBuf, String, DeviceAudit)> {
    let source = release::policy(root);
    let policy = source.map(|(profile, _)| profile);
    if let Some((_, standalone)) = source {
        let home = if standalone { release::home() } else { None };
        for dir in root.ancestors().skip(1) {
            checked_entry(dir, home, &mut || {})?;
        }
    } else if !cfg!(any(test, b1_ui_fixture)) || !root.starts_with("/private/tmp") {
        return Err("不支持此来源".into());
    }
    let exe = root.join(EXPECTED_MAIN_REL_PATH);
    if !root.is_absolute() || exe.canonicalize()?.as_os_str() != exe.as_os_str() {
        return Err("需要规范绝对路径".into());
    }
    let mut files = Vec::new();
    let mut ctx = ManifestContext {
        root_dev: 0,
        root_anchor: String::new(),
        audit: DeviceAudit::default(),
    };
    manifest(root, &exe, &mut files, 0, &mut ctx)?;
    if let Some(reviewed) = policy {
        let package = checked(&root.join("codex-package.json"))?;
        if package.metadata()?.len() > 16 * 1024 { return Err("组件布局超限".into()); }
        let meta: Value = serde_json::from_reader(package)?;
        reviewed.layout(&meta)?;
        let binary = files.iter().find(|row| row[0] == json!(exe)).ok_or("缺少主程序")?;
        if binary[2].as_str() != Some(reviewed.program)
            || canonical_package_digest(root, &files)? != reviewed.manifest
        {
            return Err("程序或发行清单与已审核版本不符".into());
        }
        reviewed.signatures(root, &files)?;
        for row in &files {
            let file = checked(Path::new(row[0].as_str().ok_or("无效文件")?))?;
            let meta = file.metadata()?;
            let anchor = volume_anchor(&file)?;
            check_uniform(ctx.root_dev, meta.dev(), &ctx.root_anchor, &anchor)?;
            if row[1] != identity(&meta, &anchor) { return Err("签名检查期间组件发生变化".into()); }
        }
    }
    let pin = json!({
        "policy": 3,
        "provider": "codex",
        "arch": "arm64",
        "root": root,
        "path": exe,
        "source": if policy.is_some() { "official-standalone-candidate" } else { "synthetic" },
        "version": policy.map_or(EXPECTED_VERSION, |p| p.version),
        "archiveSha256": policy.map_or("", |p| p.archive),
        "files": files
    });
    Ok((exe, pin.to_string(), ctx.audit))
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

// Discovery is deliberately separate from eligibility. No code in a
// discovered installation is run. Only the standalone official candidate root
// is inspected; Desktop-embedded ChatGPT.app CLIs are never auto-admitted.
#[cfg(any(test, b1_ui_fixture, h1_handshake_probe, b4_tier1a_probe))]
pub(super) fn installations() -> Vec<Value> {
    let root = PathBuf::from(INSTALL);
    let exe = root.join(EXPECTED_MAIN_REL_PATH);
    if !root.exists() {
        return vec![json!({
            "path": exe,
            "version": EXPECTED_VERSION,
            "arch": "arm64",
            "installed": false,
            "expectedArchiveSha256": EXPECTED_ARCHIVE_SHA256,
            "expectedMainSha": EXPECTED_MAIN_SHA256,
            "expectedPackage": EXPECTED_PACKAGE_MANIFEST_SHA256,
            "ancestors": root.ancestors().skip(1).filter(|p| p.exists()).all(|p| checked(p).is_ok()),
            "error": "官方独立 ARM64 0.179.0 尚未安装至受保护目录"
        })];
    }
    let result = (|| -> Result<Value> {
        if exe.canonicalize()?.as_os_str() != exe.as_os_str() {
            return Err("路径包含链接".into());
        }
        let mut files = Vec::new();
        let mut ctx = ManifestContext {
            root_dev: 0,
            root_anchor: String::new(),
            audit: DeviceAudit::default(),
        };
        manifest(&root, &exe, &mut files, 0, &mut ctx)?;
        let binary = files
            .iter()
            .find(|row| row[0] == json!(exe))
            .ok_or("缺少程序")?;
        let pkg_sha = canonical_package_digest(&root, &files)?;
        let meta: Value = serde_json::from_reader(checked(&root.join("codex-package.json"))?)?;
        let (signed, current) = verify_codesign(&exe);
        let ancestors = root.ancestors().skip(1).all(|p| checked(p).is_ok());
        let manifest_match = binary[2].as_str() == Some(EXPECTED_MAIN_SHA256)
            && pkg_sha == EXPECTED_PACKAGE_MANIFEST_SHA256;
        Ok(json!({
            "path": exe,
            "version": meta["version"],
            "arch": "arm64",
            "installed": true,
            "sha": binary[2],
            "package": pkg_sha,
            "team": signed,
            "current": current,
            "manifestMatch": manifest_match,
            "ancestors": ancestors
        }))
    })();
    vec![result.unwrap_or_else(|_| {
        json!({
            "path": exe,
            "installed": true,
            "error": "程序、权限或清单无法核验"
        })
    })]
}

// The recorded identity of an admitted runtime. A policy-3 pin carries the
// persistent volume anchor in identity slot 0, so the same runtime keeps the
// same pin across a reboot.
#[cfg(any(test, b1_ui_fixture, h1_handshake_probe, b4_tier1a_probe))]
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum PinMatch {
    Identical,
    LegacyDeviceRenumbered {
        stored_dev: u64,
        volume_uuid: String,
    },
}

// The frozen key set of a decision pin. The audit data of the device is not
// part of it, so the serialized pin never changes with the device number.
#[cfg(any(test, b1_ui_fixture, h1_handshake_probe, b4_tier1a_probe))]
const PIN_KEYS: [&str; 9] = [
    "archiveSha256",
    "arch",
    "files",
    "path",
    "policy",
    "provider",
    "root",
    "source",
    "version",
];

#[cfg(any(test, b1_ui_fixture, h1_handshake_probe, b4_tier1a_probe))]
fn pin_object(pin: &str) -> Result<serde_json::Map<String, Value>> {
    let mut deserializer = serde_json::Deserializer::from_str(pin);
    let parsed: StrictObject = serde::Deserialize::deserialize(&mut deserializer)
        .map_err(|_| "pin 不是有效 JSON".to_string())?;
    deserializer
        .end()
        .map_err(|_| "pin 不是有效 JSON".to_string())?;
    if parsed.repeated_key {
        // A repeated key is refused before any comparison happens, so a pin
        // can never carry two readings of the same field.
        return Err("pin 键集不符".into());
    }
    if parsed.nested_object {
        // A decision pin holds no nested object. Refusing one keeps every
        // value free of a second interpretation.
        return Err("pin 结构无效".into());
    }
    let object = parsed.object;
    if object.len() != PIN_KEYS.len() {
        return Err("pin 键集不符".into());
    }
    for key in PIN_KEYS {
        if !object.contains_key(key) {
            return Err("pin 键集不符".into());
        }
    }
    validate_pin_shape(&object)?;
    Ok(object)
}

// The shape of a decision pin. A stored policy-2 pin and a current policy-3
// pin share the same nine keys, the same row shape and the same identity
// layout; only the value of identity slot 0 differs between them.
#[cfg(any(test, b1_ui_fixture, h1_handshake_probe, b4_tier1a_probe))]
fn validate_pin_shape(object: &serde_json::Map<String, Value>) -> Result<()> {
    for key in [
        "provider",
        "arch",
        "root",
        "path",
        "source",
        "version",
        "archiveSha256",
    ] {
        if !object[key].is_string() {
            return Err("pin 根级字段类型无效".into());
        }
    }
    if !(object["policy"].is_i64() || object["policy"].is_u64()) {
        return Err("pin 代次无效".into());
    }
    let files = object["files"].as_array().ok_or("pin 清单无效")?;
    for row in files {
        let row = row.as_array().ok_or("pin 清单行无效")?;
        if row.len() != 2 && row.len() != 3 {
            return Err("pin 清单行无效".into());
        }
        if !row[0].is_string() {
            return Err("pin 清单行无效".into());
        }
        let identity = row[1].as_array().ok_or("pin 身份无效")?;
        if identity.len() != 11 {
            return Err("pin 身份长度无效".into());
        }
        if !(identity[0].is_i64() || identity[0].is_u64() || identity[0].is_string()) {
            return Err("pin 身份字段类型无效".into());
        }
        for slot in &identity[1..11] {
            if !(slot.is_i64() || slot.is_u64()) {
                return Err("pin 身份字段类型无效".into());
            }
        }
        if let Some(digest) = row.get(2) {
            let digest = digest.as_str().ok_or("pin 内容摘要无效")?;
            if digest.len() != 64
                || !digest
                    .bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            {
                return Err("pin 内容摘要无效".into());
            }
        }
    }
    Ok(())
}

// A decision pin is read by a strict reader. A generic JSON map would
// collapse a repeated key before the key set could be checked, so the reader
// remembers every decoded key it has seen. Keys that decode to the same
// string are the same key, including the escaped spellings of a key.
#[cfg(any(test, b1_ui_fixture, h1_handshake_probe, b4_tier1a_probe))]
struct StrictObject {
    object: serde_json::Map<String, Value>,
    repeated_key: bool,
    nested_object: bool,
}

#[cfg(any(test, b1_ui_fixture, h1_handshake_probe, b4_tier1a_probe))]
impl<'de> serde::Deserialize<'de> for StrictObject {
    fn deserialize<D>(deserializer: D) -> std::result::Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        struct StrictObjectVisitor;

        impl<'de> serde::de::Visitor<'de> for StrictObjectVisitor {
            type Value = StrictObject;

            fn expecting(&self, formatter: &mut std::fmt::Formatter) -> std::fmt::Result {
                formatter.write_str("a JSON object")
            }

            fn visit_map<A>(self, mut access: A) -> std::result::Result<StrictObject, A::Error>
            where
                A: serde::de::MapAccess<'de>,
            {
                let mut seen: BTreeSet<String> = BTreeSet::new();
                let mut object = serde_json::Map::new();
                let mut repeated_key = false;
                let mut nested_object = false;
                while let Some(key) = access.next_key::<String>()? {
                    if !seen.insert(key.clone()) {
                        repeated_key = true;
                    }
                    let value: StrictValue = access.next_value()?;
                    nested_object |= value.nested_object;
                    object.insert(key, value.value);
                }
                Ok(StrictObject {
                    object,
                    repeated_key,
                    nested_object,
                })
            }
        }

        deserializer.deserialize_map(StrictObjectVisitor)
    }
}

// A pin value is a string, a number, a boolean, null or an array of those.
// A nested object is read but refused afterwards, so the document stays
// complete while the pin itself never carries an object of its own.
#[cfg(any(test, b1_ui_fixture, h1_handshake_probe, b4_tier1a_probe))]
struct StrictValue {
    value: Value,
    nested_object: bool,
}

#[cfg(any(test, b1_ui_fixture, h1_handshake_probe, b4_tier1a_probe))]
impl<'de> serde::Deserialize<'de> for StrictValue {
    fn deserialize<D>(deserializer: D) -> std::result::Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        struct StrictValueVisitor;

        impl<'de> serde::de::Visitor<'de> for StrictValueVisitor {
            type Value = StrictValue;

            fn expecting(&self, formatter: &mut std::fmt::Formatter) -> std::fmt::Result {
                formatter.write_str("a JSON value without a nested object")
            }

            fn visit_bool<E: serde::de::Error>(
                self,
                value: bool,
            ) -> std::result::Result<Self::Value, E> {
                Ok(StrictValue {
                    value: Value::Bool(value),
                    nested_object: false,
                })
            }

            fn visit_i64<E: serde::de::Error>(
                self,
                value: i64,
            ) -> std::result::Result<Self::Value, E> {
                Ok(StrictValue {
                    value: Value::from(value),
                    nested_object: false,
                })
            }

            fn visit_u64<E: serde::de::Error>(
                self,
                value: u64,
            ) -> std::result::Result<Self::Value, E> {
                Ok(StrictValue {
                    value: Value::from(value),
                    nested_object: false,
                })
            }

            fn visit_f64<E: serde::de::Error>(
                self,
                value: f64,
            ) -> std::result::Result<Self::Value, E> {
                Ok(StrictValue {
                    value: Value::from(value),
                    nested_object: false,
                })
            }

            fn visit_str<E: serde::de::Error>(
                self,
                value: &str,
            ) -> std::result::Result<Self::Value, E> {
                Ok(StrictValue {
                    value: Value::String(value.to_owned()),
                    nested_object: false,
                })
            }

            fn visit_string<E: serde::de::Error>(
                self,
                value: String,
            ) -> std::result::Result<Self::Value, E> {
                Ok(StrictValue {
                    value: Value::String(value),
                    nested_object: false,
                })
            }

            fn visit_none<E: serde::de::Error>(self) -> std::result::Result<Self::Value, E> {
                Ok(StrictValue {
                    value: Value::Null,
                    nested_object: false,
                })
            }

            fn visit_unit<E: serde::de::Error>(self) -> std::result::Result<Self::Value, E> {
                Ok(StrictValue {
                    value: Value::Null,
                    nested_object: false,
                })
            }

            fn visit_some<D2>(self, deserializer: D2) -> std::result::Result<Self::Value, D2::Error>
            where
                D2: serde::Deserializer<'de>,
            {
                deserializer.deserialize_any(StrictValueVisitor)
            }

            fn visit_seq<A>(self, mut seq: A) -> std::result::Result<Self::Value, A::Error>
            where
                A: serde::de::SeqAccess<'de>,
            {
                let mut items = Vec::new();
                let mut nested_object = false;
                while let Some(item) = seq.next_element::<StrictValue>()? {
                    nested_object |= item.nested_object;
                    items.push(item.value);
                }
                Ok(StrictValue {
                    value: Value::Array(items),
                    nested_object,
                })
            }

            fn visit_map<A>(self, mut access: A) -> std::result::Result<Self::Value, A::Error>
            where
                A: serde::de::MapAccess<'de>,
            {
                // The entries are consumed so that the document stays
                // complete, and the pin is refused afterwards.
                while access
                    .next_entry::<serde::de::IgnoredAny, serde::de::IgnoredAny>()?
                    .is_some()
                {}
                Ok(StrictValue {
                    value: Value::Null,
                    nested_object: true,
                })
            }
        }

        deserializer.deserialize_any(StrictValueVisitor)
    }
}

// Compares a stored pin with the freshly verified one. Only two relations
// are acceptable: an identical policy-3 pin, or a policy-2 pin that differs
// from the current policy-3 pin in identity slot 0 alone.
#[cfg(any(test, b1_ui_fixture, h1_handshake_probe, b4_tier1a_probe))]
pub(super) fn compare_pins(stored: &str, current: &str) -> Result<PinMatch> {
    let s = pin_object(stored)?;
    let c = pin_object(current)?;
    let stored_policy = s["policy"]
        .as_i64()
        .ok_or("pin 代次无效".to_string())?;
    let current_policy = c["policy"]
        .as_i64()
        .ok_or("pin 代次无效".to_string())?;
    match (stored_policy, current_policy) {
        (3, 3) => {
            if stored == current {
                Ok(PinMatch::Identical)
            } else {
                Err("pin 身份不一致".into())
            }
        }
        (2, 3) => compare_legacy_pins(&s, &c),
        _ => Err("pin 代次组合不允许".into()),
    }
}

// A stored policy-2 pin carries the device number of its own boot in
// identity slot 0. Every other field has to be bit-identical before the
// historical pin is accepted for a recovery.
#[cfg(any(test, b1_ui_fixture, h1_handshake_probe, b4_tier1a_probe))]
fn compare_legacy_pins(
    stored: &serde_json::Map<String, Value>,
    current: &serde_json::Map<String, Value>,
) -> Result<PinMatch> {
    for key in PIN_KEYS
        .iter()
        .filter(|k| **k != "policy" && **k != "files")
    {
        if stored[*key] != current[*key] {
            return Err("pin 根级字段不一致".into());
        }
    }
    let stored_files = stored["files"]
        .as_array()
        .ok_or("pin 清单无效".to_string())?;
    let current_files = current["files"]
        .as_array()
        .ok_or("pin 清单无效".to_string())?;
    if stored_files.len() != current_files.len() {
        return Err("pin 清单条目数不一致".into());
    }
    let mut stored_dev: Option<u64> = None;
    let mut current_anchor: Option<String> = None;
    for (s_row, c_row) in stored_files.iter().zip(current_files.iter()) {
        let s_row = s_row.as_array().ok_or("pin 清单行无效".to_string())?;
        let c_row = c_row.as_array().ok_or("pin 清单行无效".to_string())?;
        if s_row.len() != c_row.len() || !(s_row.len() == 2 || s_row.len() == 3) {
            return Err("pin 清单行无效".into());
        }
        if s_row[0] != c_row[0] {
            return Err("pin 清单路径不一致".into());
        }
        let s_identity = s_row[1].as_array().ok_or("pin 身份无效".to_string())?;
        let c_identity = c_row[1].as_array().ok_or("pin 身份无效".to_string())?;
        if s_identity.len() != 11 || c_identity.len() != 11 {
            return Err("pin 身份长度无效".into());
        }
        for index in 1..11 {
            let a = s_identity[index]
                .as_i64()
                .ok_or("pin 身份字段类型无效".to_string())?;
            let b = c_identity[index]
                .as_i64()
                .ok_or("pin 身份字段类型无效".to_string())?;
            if a != b {
                return Err("pin 身份字段不一致".into());
            }
        }
        let dev = s_identity[0].as_u64().ok_or("pin 历史设备号无效".to_string())?;
        match stored_dev {
            None => stored_dev = Some(dev),
            Some(seen) if seen == dev => {}
            Some(_) => return Err("pin 历史设备号不一致".into()),
        }
        let anchor = c_identity[0]
            .as_str()
            .ok_or("pin 卷标识无效".to_string())?;
        if !is_canonical_uuid(anchor) {
            return Err("pin 卷标识无效".into());
        }
        if let Some(seen) = &current_anchor {
            if seen != anchor {
                return Err("pin 卷标识不一致".into());
            }
        } else {
            current_anchor = Some(anchor.to_owned());
        }
        match (s_row.get(2), c_row.get(2)) {
            (None, None) => {}
            (Some(a), Some(b)) if a == b => {}
            _ => return Err("pin 内容摘要不一致".into()),
        }
    }
    Ok(PinMatch::LegacyDeviceRenumbered {
        stored_dev: stored_dev.ok_or("pin 历史设备号无效".to_string())?,
        volume_uuid: current_anchor.ok_or("pin 卷标识无效".to_string())?,
    })
}
