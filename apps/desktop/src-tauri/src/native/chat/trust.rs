use crate::Result;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    ffi::c_void,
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

fn checked(path: &Path) -> Result<File> {
    let before = path.symlink_metadata()?;
    if !(before.is_dir() || before.is_file()) {
        return Err("拒绝链接或特殊文件".into());
    }
    let f = OpenOptions::new()
        .read(true)
        .custom_flags(0x20000000 | 4)
        .open(path)?; // O_NOFOLLOW_ANY | O_NONBLOCK
    let m = f.metadata()?;
    // SAFETY: borrowed descriptor is live. Reject all extended ACLs, even
    // restrictive ones. ENOENT is Darwin's absent ACL on an open file.
    unsafe {
        let uid = getuid();
        if uid == 0
            || uid != geteuid()
            || getgid() != getegid()
            || (m.uid() != uid && m.uid() != 0)
            || m.mode() & 0o6022 != 0
            || meta(&m) != meta(&before)
        {
            return Err("所有权或权限不可信".into());
        }
        let acl = acl_get_fd_np(f.as_raw_fd(), 0x100);
        if !acl.is_null() {
            acl_free(acl);
            return Err("存在未批准的 ACL".into());
        }
        if io::Error::last_os_error().raw_os_error() != Some(2) {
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

fn meta(m: &Metadata) -> Value {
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

fn manifest(path: &Path, exe: &Path, out: &mut Vec<Value>, depth: u8) -> Result<()> {
    if depth > 12 || out.len() >= 256 {
        return Err("包布局超限".into());
    }
    let mut f = checked(path)?;
    let m = f.metadata()?;
    let identity = meta(&m);
    if m.is_dir() {
        out.push(json!([path, identity]));
        let mut paths = fs::read_dir(path)?
            .map(|e| e.map(|i| i.path()))
            .collect::<io::Result<Vec<_>>>()?;
        paths.sort();
        for p in paths {
            manifest(&p, exe, out, depth + 1)?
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
        out.push(json!([path, identity, hex(&hash.finalize())]));
    }
    if meta(&f.metadata()?) != identity || meta(&path.symlink_metadata()?) != identity {
        return Err("检查期间文件变化".into());
    }
    Ok(())
}

pub const INSTALL: &str = "/opt/libravion-codex/0.179.0";

// Only the fixed package root is discoverable in production. No PATH, npm,
// shell, environment override, project or mutable cask symlink.
pub fn inspect(root: &Path) -> Result<(PathBuf, String)> {
    if root == Path::new(INSTALL) {
        for dir in root.ancestors().skip(1) {
            checked(dir)?;
        }
    } else if !cfg!(test) || !root.starts_with("/private/tmp") {
        return Err("不支持此来源".into());
    }
    let exe = root.join("bin/codex");
    if !root.is_absolute() || exe.canonicalize()?.as_os_str() != exe.as_os_str() {
        return Err("需要规范绝对路径".into());
    }
    let mut files = Vec::new();
    manifest(root, &exe, &mut files, 0)?;
    let pin = json!({"policy":1,"provider":"codex","arch":"arm64","root":root,"path":exe,
        "source":if root==Path::new(INSTALL) {"official-candidate"}else{"synthetic"},
        "version":"0.179.0","files":files});
    Ok((exe, pin.to_string()))
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
