//! Host trust anchor. No IPC arguments, env overrides or user-editable
//! preferences can provision approval. Pin only after separate review.
use super::*;
use crate::process_host::{IntegrityLevel, ProcessTree};
use sha2::{Digest, Sha256};
use std::{
    fs::{File, OpenOptions},
    io::Read,
    os::windows::fs::{MetadataExt, OpenOptionsExt},
    process::{Command, Stdio},
    time::{SystemTime, UNIX_EPOCH},
};

const APPROVED_MANIFEST_SHA256: Option<&str> = None;
const ACCOUNT: &str = "deepseek-account";
const SCOPE: &str = "Libravion#22/PhaseB/ACP-ChatOnly";
const DRIFT: &str = "安装身份、授权或有效配置与复核记录不一致";
const DENIED: &str = "缺少 Phase B 独立复核、Human 授权与实测有效配置";

#[derive(Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub(super) struct Approval {
    pub scope: String,
    pub authorization: String,
    pub review: String,
    pub measured: u64,
    pub expires: u64,
    pub budget: usize,
    pub install: PathBuf,
    pub version: String,
    pub signer: String,
    pub exe_hash: String,
    pub archive_hash: String,
    // Exact install inventory beyond the two mandatory pins, including
    // unpacked ASAR entries, native modules and side-by-side DLLs.
    pub dependencies: BTreeMap<String, String>,
    pub launch_hash: String,
    pub effective_hash: String,
    pub report: Value,
    pub credential_ref: String,
    pub agent_name: String,
    pub agent_version: String,
}
pub(super) fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
pub(super) fn digest(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}
pub(super) fn plain(path: &Path) -> Result<(), String> {
    let raw = path.to_str().ok_or(DRIFT)?;
    if !path.is_absolute() || !matches!(path.components().next(), Some(std::path::Component::Prefix(p)) if matches!(p.kind(), std::path::Prefix::Disk(_)))
        || raw[2..].contains(':') || raw.split(['/', '\\']).any(|c| c.ends_with([' ', '.']))
        || raw.contains('\0') {
        return Err(DRIFT.into());
    }
    for p in path.ancestors() {
        let meta = p
            .symlink_metadata()
            .map_err(|_| "安装文件或隔离目录不可读，请检查权限")?;
        if meta.file_attributes() & 0x400 != 0 {
            return Err(DRIFT.into());
        }
    }
    Ok(())
}
fn pin(path: &Path, hash: &str) -> Result<File, String> {
    plain(path)?;
    let mut file = OpenOptions::new()
        .read(true)
        .share_mode(1)
        .custom_flags(0x00200000) // FILE_FLAG_OPEN_REPARSE_POINT
        .open(path)
        .map_err(|_| "文件被占用或无法只读锁定")?;
    let meta = file.metadata().map_err(|_| DRIFT)?;
    if !meta.is_file() || meta.file_attributes() & 0x400 != 0 { return Err(DRIFT.into()); }
    let mut sha = Sha256::new();
    let mut buf = [0; 65536];
    loop {
        let n = file.read(&mut buf).map_err(|_| DRIFT)?;
        if n == 0 {
            break;
        }
        sha.update(&buf[..n]);
    }
    if sha
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<String>()
        != hash
    {
        return Err(DRIFT.into());
    }
    Ok(file)
}
/// The four artifacts `dsh-app-boot` writes into `dsh-home/profiles/acp`
/// for `0.3.0-rc.3`, measured in B-1 attempt 1 and recomputed from the rc.3
/// sources by the independent review. Any byte change fails closed and
/// requires a new measurement rather than a relaxed rule.
pub(super) const ACP_PROFILE_FILES: [(&str, &str, u64); 4] = [
    ("package.json", "d6511d00d6e12e0a83115fe34a71425d736f7cea71fb50fe3ebf4c35e602ccf2", 207),
    ("cordis.patch.yml", "ef189a8c27db6d63930aa3046a3040482e952eafcb7487c644d508e8d461f027", 217),
    ("cordis.yml", "c300dcf2ebc5f02062d6591268d29d3db6fe45e0cb138f5467276fe2ba06076e", 223),
    ("pnpm-workspace.yaml", "ae7c5b68e2f157528e62885804e69e88583897b775e03c86fcbe52feaf498aba", 61),
];

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) enum Phase {
    Cold,
    Running,
}

/// Windows reserves these device names for every path component, with or
/// without an extension, in any case, and with the superscript digits it
/// treats as equivalent. `CON.txt` and `lpt1` address devices instead of
/// the isolated directory, so a crafted name must never be accepted.
fn reserved_device_name(name: &str) -> bool {
    let normalized: String = name
        .trim_end_matches([' ', '.'])
        .chars()
        .map(|c| match c {
            '\u{00B9}' => '1',
            '\u{00B2}' => '2',
            '\u{00B3}' => '3',
            other => other,
        })
        .collect();
    let base = normalized.split('.').next().unwrap_or("").to_ascii_uppercase();
    if matches!(base.as_str(), "CON" | "PRN" | "AUX" | "NUL") {
        return true;
    }
    matches!(base.len(), 4)
        && (base.starts_with("COM") || base.starts_with("LPT"))
        && matches!(base.as_bytes()[3], b'1'..=b'9')
}

/// Prove that a file is not shared with another path. A second hard link
/// inside or outside the isolated tree makes write isolation unprovable, so
/// such a file is refused instead of trusted.
fn single_link_file(path: &Path) -> Result<(), String> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Foundation::HANDLE;
    use windows_sys::Win32::Storage::FileSystem::{
        GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION,
    };
    let file = OpenOptions::new()
        .read(true)
        .share_mode(7)
        .custom_flags(0x00200000) // FILE_FLAG_OPEN_REPARSE_POINT
        .open(path)
        .map_err(|_| DRIFT)?;
    let mut info: BY_HANDLE_FILE_INFORMATION = unsafe { std::mem::zeroed() };
    let ok = unsafe {
        GetFileInformationByHandle(file.as_raw_handle() as HANDLE, &mut info)
    };
    if ok == 0 {
        return Err(DRIFT.into());
    }
    if info.nNumberOfLinks != 1 {
        return Err("隔离目录中的文件存在多个硬链接，无法证明写入隔离".into());
    }
    Ok(())
}

fn is_lower_hex(token: &str, len: usize) -> bool {
    token.len() == len
        && token
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn safe_unit(unit: u16) -> bool {
    unit < 0x80
        && char::from_u32(unit as u32)
            .is_some_and(|c| c != '~' && (c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-')))
}

/// `encodeSegment` from `dsh-session-persistence-jsonl`, operating on UTF-16
/// code units so lone surrogates are escaped exactly like the JavaScript
/// original.
fn encode_units(units: &[u16]) -> Option<String> {
    if units.is_empty() {
        return None;
    }
    if units.len() == 1 && units[0] == b'.' as u16 {
        return Some("~002E".into());
    }
    if units.len() == 2 && units[0] == b'.' as u16 && units[1] == b'.' as u16 {
        return Some("~002E~002E".into());
    }
    let mut out = String::new();
    for &unit in units {
        if safe_unit(unit) {
            out.push(char::from_u32(unit as u32)?);
        } else {
            out.push_str(&format!("~{unit:04X}"));
        }
    }
    Some(out)
}

fn decode_units(name: &str) -> Option<Vec<u16>> {
    let units: Vec<u16> = name.encode_utf16().collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i < units.len() {
        if units[i] == b'~' as u16 {
            if i + 4 >= units.len() {
                return None;
            }
            let mut code: u16 = 0;
            for k in 1..=4 {
                let c = char::from_u32(units[i + k] as u32)?;
                if !c.is_ascii_hexdigit() || c.is_ascii_lowercase() {
                    return None;
                }
                code = code.checked_mul(16)?.checked_add(c.to_digit(16)? as u16)?;
            }
            out.push(code);
            i += 5;
        } else {
            out.push(units[i]);
            i += 1;
        }
    }
    Some(out)
}

/// A directory name is accepted only when it is the canonical encoding of some
/// session id, which rejects traversal, separators, reserved names and any
/// non-canonical or lowercase escape.
pub(super) fn canonical_segment(name: &str) -> bool {
    if name.is_empty() || name == "." || name == ".." || name.contains(['/', '\\', ':', '\0']) {
        return false;
    }
    decode_units(name).and_then(|units| encode_units(&units)).as_deref() == Some(name)
}

/// `projectKey` from `dsh-session-persistence-jsonl`: separators and drive
/// colons collapse to a single `-`, unsafe units use the same escape, leading
/// dashes are trimmed and the body is bounded to 251 units.
pub(super) fn project_key(cwd: &str) -> String {
    let mut readable = String::new();
    let mut separator_run = false;
    for unit in cwd.encode_utf16() {
        let ch = char::from_u32(unit as u32);
        if matches!(ch, Some('/' | '\\' | ':')) {
            if !separator_run {
                readable.push('-');
            }
            separator_run = true;
        } else if safe_unit(unit) {
            readable.push(char::from_u32(unit as u32).unwrap_or('?'));
            separator_run = false;
        } else {
            readable.push_str(&format!("~{unit:04X}"));
            separator_run = false;
        }
    }
    let trimmed = readable.trim_start_matches('-');
    let body: String = if trimmed.is_empty() {
        "root".into()
    } else {
        trimmed.chars().take(251).collect()
    };
    format!("--{body}--")
}

/// The two transient write patterns in `dsh-session-persistence-jsonl`
/// (atomic write and generation migration). They are accepted only while the
/// peer is running; a quiescent tree must not contain them.
/// The two transient write patterns of `dsh-session-persistence-jsonl`.
/// `writeSyncedTempFile` appends `randomBytes(6).toString("hex")` — exactly
/// 12 lowercase hex digits — to the artifact name, and the migration writer
/// uses `randomToken()` = `randomBytes(8).toString("hex")` — exactly 16
/// lowercase hex digits — with the compression suffix of the pinned
/// configuration, which is `.jsonl.zstd`.
fn transient_session_file(name: &str) -> bool {
    let Some(stem) = name.strip_suffix(".tmp") else {
        return false;
    };
    if let Some(token) = stem.strip_prefix("session.v4.jsonl.zstd.") {
        return is_lower_hex(token, 12);
    }
    if let Some(token) = stem.strip_prefix("session.migration.") {
        if let Some(token) = token.strip_suffix(".jsonl.zstd") {
            return is_lower_hex(token, 16);
        }
    }
    false
}

/// Hash without denying writes to other processes. `pin()` intentionally
/// blocks writers for install files; the profile artifacts are rewritten by
/// DSH on every start and must never be locked that way.
fn digest_shared(path: &Path) -> Result<String, String> {
    let mut file = OpenOptions::new()
        .read(true)
        .share_mode(7)
        .custom_flags(0x00200000)
        .open(path)
        .map_err(|_| DRIFT)?;
    let meta = file.metadata().map_err(|_| DRIFT)?;
    if !meta.is_file() || meta.file_attributes() & 0x400 != 0 {
        return Err(DRIFT.into());
    }
    let mut sha = Sha256::new();
    let mut buf = [0; 65536];
    loop {
        let n = file.read(&mut buf).map_err(|_| DRIFT)?;
        if n == 0 {
            break;
        }
        sha.update(&buf[..n]);
    }
    Ok(sha.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

/// The rc.3 `--dump-config` output is a YAML sequence of rows. Every row
/// starts with `- id:` and carries a `  name:` line naming the package it
/// belongs to. Scanning the pinned bytes binds the report to the exact row
/// identity of the file the host actually pins, so a summary can no longer
/// describe a different configuration than the pinned one.
pub(super) fn effective_rows(bytes: &[u8]) -> Vec<(String, String)> {
    let text = String::from_utf8_lossy(bytes);
    let mut rows: Vec<(String, String)> = Vec::new();
    for line in text.lines() {
        if let Some(rest) = line.strip_prefix("- id: ") {
            rows.push((unquote(rest.trim()), String::new()));
        } else if let Some(rest) = line.strip_prefix("  name: ") {
            if let Some(last) = rows.last_mut() {
                last.1 = unquote(rest.trim());
            }
        }
    }
    rows
}

fn unquote(value: &str) -> String {
    let trimmed = value.trim();
    if trimmed.len() >= 2 && trimmed.starts_with('\'') && trimmed.ends_with('\'') {
        trimmed[1..trimmed.len() - 1].replace("''", "'")
    } else {
        trimmed.to_string()
    }
}

pub(super) fn row_identity_digest(rows: &[(String, String)]) -> String {
    let mut sha = Sha256::new();
    for (id, name) in rows {
        sha.update(id.as_bytes());
        sha.update(b"\t");
        sha.update(name.as_bytes());
        sha.update(b"\n");
    }
    sha.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

fn entries(dir: &Path) -> Result<Vec<PathBuf>, String> {
    plain(dir)?;
    let mut out = Vec::new();
    for e in dir.read_dir().map_err(|_| DRIFT)? {
        let path = e.map_err(|_| DRIFT)?.path();
        plain(&path)?;
        out.push(path);
    }
    Ok(out)
}

fn install_pins(a: &Approval) -> Result<Vec<File>, String> {
    let mut pending = a.dependencies.clone();
    if pending.insert("DeepSeek Harness.exe".into(), a.exe_hash.clone()).is_some()
        || pending.insert("resources/app.asar".into(), a.archive_hash.clone()).is_some() {
        return Err(DRIFT.into());
    }
    let mut dirs = vec![a.install.clone()];
    let mut pins = Vec::new();
    while let Some(dir) = dirs.pop() {
        for path in entries(&dir)? {
            let key = path.strip_prefix(&a.install).map_err(|_| DRIFT)?.to_str().ok_or(DRIFT)?.replace('\\', "/");
            if path.is_dir() {
                if !pending.keys().any(|k| k.starts_with(&format!("{key}/"))) { return Err(DRIFT.into()); }
                dirs.push(path);
            } else {
                pins.push(pin(&path, &pending.remove(&key).ok_or(DRIFT)?)?);
            }
        }
    }
    if !pending.is_empty() { return Err(DRIFT.into()); }
    Ok(pins)
}

#[derive(Default)]
pub(super) struct Clock {
    anchor: Option<(u64, std::time::Instant)>,
    denied: bool,
    high_water: u64,
}
impl Clock {
    pub(super) fn check(&mut self, a: &Approval, wall: u64) -> Result<(), String> {
        let (start, tick) = *self.anchor.get_or_insert((wall, std::time::Instant::now()));
        if self.denied || wall < a.measured || wall >= a.expires
            || wall < self.high_water || start.saturating_add(tick.elapsed().as_secs()) >= a.expires {
            self.denied = true;
            return Err(DRIFT.into());
        }
        self.high_water = wall;
        Ok(())
    }
}

pub(super) struct Gate {
    pub clock: Mutex<Clock>,
    pub root: PathBuf,
    pub grant: Approval,
    #[cfg(test)]
    pub synthetic: Option<(PathBuf, PathBuf)>,
}
pub(super) struct Startup {
    pub job: ProcessTree,
    pins: Vec<File>,
}
impl Startup {
    pub fn stop(&self) -> bool { stop_job(&self.job) }
}
pub(super) struct Peer {
    pub client: AcpClient<StdioAcpTransport>,
    pub job: ProcessTree,
    _pins: Vec<File>,
}
impl Peer {
    pub fn stop(&mut self) -> bool {
        self.client.shutdown();
        stop_job(&self.job)
    }
}
fn stop_job(job: &ProcessTree) -> bool {
    let _ = job.terminate();
    for _ in 0..50 {
        if matches!(job.active(), Ok(0)) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    false
}
impl Gate {
    pub fn production(root: PathBuf) -> Result<Self, String> {
        let expected = APPROVED_MANIFEST_SHA256.ok_or(DENIED)?;
        let path = root.join("approval.json");
        plain(&path)?;
        let bytes = std::fs::read(path).map_err(|_| DENIED)?;
        if digest(&bytes) != expected {
            return Err(DRIFT.into());
        }
        let grant = serde_json::from_slice(&bytes).map_err(|_| DRIFT)?;
        Ok(Self {
            root,
            clock: Mutex::default(),
            grant,
            #[cfg(test)]
            synthetic: None,
        })
    }
    pub fn provenance(&self) -> &'static str {
        #[cfg(test)]
        if self.synthetic.is_some() {
            return "synthetic";
        }
        "dsh-native"
    }
    pub fn valid(&self) -> Result<(), String> {
        let a = &self.grant;
        if a.scope != SCOPE
            || a.authorization.trim().is_empty()
            || a.review.trim().is_empty()
            || a.signer.trim().is_empty()
            || a.agent_name.is_empty()
            || a.agent_version.is_empty()
            || a.measured == 0
            || self.clock.lock().map_err(|_| DRIFT)?.check(a, now()).is_err()
            || a.budget == 0
            || (self.provenance() == "dsh-native" && a.version != "0.3.0-rc.3")
            || a.version == ACP_EVIDENCE_VERSION
            || a.version.is_empty()
            || a.credential_ref.contains(['\r', '\n'])
            || a.credential_ref.is_empty()
        {
            return Err(DRIFT.into());
        }
        Ok(())
    }
    pub fn cwd(&self) -> String {
        self.root.join("workspace").to_string_lossy().into_owned()
    }
    pub fn plan(&self) -> Result<DshChatLaunchSpec, String> {
        let a = &self.grant;
        let probe = DshInstallProbe::probe_root(&a.install.join("resources").join("app.asar").join("dsh"));
        if probe.read_method.as_deref() != Some("asar")
            || probe.package_version.as_ref() != Some(&a.version)
            || probe.executable_path.as_deref().map(Path::new)
                != Some(&a.install.join("DeepSeek Harness.exe"))
        {
            return Err(DRIFT.into());
        }
        let model = a.report["acp_model"].as_str().ok_or(DRIFT)?;
        if model.contains(['\r', '\n']) {
            return Err(DRIFT.into());
        }
        let mut spec = chat_only_launch_spec(
            &probe,
            self.root.to_str().ok_or(DRIFT)?,
            &self.cwd(),
            &a.credential_ref,
            model,
        )?;
        // Windows crypto initialization needs SystemRoot. Bind its exact
        // value into the reviewed plan, never inherit PATH or NODE_OPTIONS.
        spec.env.push((
            "SystemRoot".into(),
            std::env::var("SystemRoot").map_err(|_| DRIFT)?,
        ));
        Ok(spec)
    }
    /// `Cold` is the pre-spawn state; `Running` is every check after
    /// `initialize`. The only difference is the two transient write patterns
    /// that `dsh-session-persistence-jsonl` may leave inside a session
    /// directory while the peer is alive.
    pub fn check_dirs(&self, phase: Phase) -> Result<(), String> {
        for dir in ["workspace", "sessions", "agents-home", "dsh-home", "overlay"] {
            let p = self.root.join(dir);
            plain(&p)?;
            if !p.is_dir() {
                return Err(DRIFT.into());
            }
        }
        // The isolated root holds exactly the directories and the pinned
        // files the host owns. Anything else is drift, including a file
        // whose name is a Windows device name.
        for path in entries(&self.root)? {
            let leaf = path.file_name().and_then(|n| n.to_str()).ok_or(DRIFT)?;
            if reserved_device_name(leaf) {
                return Err("隔离目录中出现 Windows 保留设备名".into());
            }
            match leaf {
                "workspace" | "sessions" | "agents-home" | "dsh-home" | "overlay" | "effective.yml"
                | "approval.json" | "owner.lock" => {}
                // The exclusive SQLite sidecar: four exact names, each a
                // regular file with a single link. A prefix match would let an
                // unreviewed subtree or a cross boundary hard link hide here.
                "chat.sqlite3" | "chat.sqlite3-journal" | "chat.sqlite3-wal" | "chat.sqlite3-shm" => {
                    if !path.is_file() {
                        return Err(DRIFT.into());
                    }
                    single_link_file(&path)?;
                }
                _ => return Err(DRIFT.into()),
            }
        }
        for path in entries(&self.root.join("overlay"))? {
            if path.file_name().and_then(|n| n.to_str()) != Some("chat-only.override.yml")
                || !path.is_file()
            {
                return Err(DRIFT.into());
            }
        }
        for name in ["agents-home", "workspace"] {
            for path in entries(&self.root.join(name))? {
                if !self.synthetic_workspace_marker(name, &path) {
                    return Err(DRIFT.into());
                }
            }
        }
        self.check_dsh_home(phase)?;
        self.check_sessions(phase)
    }

    /// The synthetic test peer writes counters into the isolated workspace;
    /// a real host must keep it empty.
    #[cfg(test)]
    fn synthetic_workspace_marker(&self, name: &str, path: &Path) -> bool {
        name == "workspace"
            && self.synthetic.is_some()
            && path
                .file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|leaf| matches!(
                    leaf,
                    "dispatch-count"
                        | "cancel-count"
                        | "inject"
                        | "remove-profiles"
                        | "home-patch-on-list"
                        | "resume-count"
                ))
    }
    #[cfg(not(test))]
    fn synthetic_workspace_marker(&self, _name: &str, _path: &Path) -> bool {
        false
    }

    /// `dsh-home` is either untouched (first start) or holds exactly the four
    /// rc.3 profile artifacts under `profiles/acp` with byte-exact hashes.
    /// A home-level `cordis.patch.yml` is loaded automatically by
    /// `profile-boot` and is therefore refused outright, as are credentials,
    /// `.env`, `node_modules` and any other profile directory.
    fn check_dsh_home(&self, phase: Phase) -> Result<(), String> {
        let home = self.root.join("dsh-home");
        let mut profiles = 0usize;
        for path in entries(&home)? {
            if path.file_name().and_then(|n| n.to_str()) != Some("profiles") || !path.is_dir() {
                return Err(DRIFT.into());
            }
            profiles += 1;
        }
        if profiles == 0 {
            // Before the first start DSH creates the profile itself, so an
            // empty home is only acceptable while cold. Once the peer runs,
            // the whole profile group must exist and be exact: a vanished
            // `profiles` directory is a drift, never a pass.
            return if phase == Phase::Cold {
                Ok(())
            } else {
                Err("DSH profile 未生成或已被移除".into())
            };
        }
        let dir = home.join("profiles").join("acp");
        // Owned names: `leaf` borrows the per-iteration `PathBuf`, which cannot
        // outlive the loop body.
        let mut seen: BTreeSet<String> = BTreeSet::new();
        let mut acp = 0usize;
        for path in entries(&home.join("profiles"))? {
            if path.file_name().and_then(|n| n.to_str()) != Some("acp") || !path.is_dir() {
                return Err(DRIFT.into());
            }
            acp += 1;
        }
        if acp != 1 {
            return Err(DRIFT.into());
        }
        for path in entries(&dir)? {
            let leaf = path.file_name().and_then(|n| n.to_str()).ok_or(DRIFT)?;
            if reserved_device_name(leaf) {
                return Err("隔离目录中出现 Windows 保留设备名".into());
            }
            let Some(entry) = ACP_PROFILE_FILES.iter().find(|entry| entry.0 == leaf) else {
                return Err(DRIFT.into());
            };
            if !path.is_file() || !seen.insert(leaf.to_string()) {
                return Err(DRIFT.into());
            }
            single_link_file(&path)?;
            // Never deny writes here: prepareProfile rewrites cordis.yml on
            // every start, so the check must stay share-all and read-only.
            if digest_shared(&path)? != entry.1
                || std::fs::metadata(&path).map_err(|_| DRIFT)?.len() != entry.2
            {
                return Err(DRIFT.into());
            }
        }
        if seen.len() != ACP_PROFILE_FILES.len() {
            return Err(DRIFT.into());
        }
        Ok(())
    }

    /// `sessions/` is empty or holds exactly
    /// `<project_key(cwd)>/<encodeSegment(sessionId)>/session.v4.jsonl.zstd`
    /// plus the lease file. The flat layout that earlier candidates accepted
    /// is refused by rc.3 itself (`legacyLayout`).
    fn check_sessions(&self, phase: Phase) -> Result<(), String> {
        let root = self.root.join("sessions");
        let project = project_key(&self.cwd());
        for path in entries(&root)? {
            if path.file_name().and_then(|n| n.to_str()) != Some(project.as_str()) || !path.is_dir() {
                return Err(DRIFT.into());
            }
            for session in entries(&path)? {
                let name = session.file_name().and_then(|n| n.to_str()).ok_or(DRIFT)?;
                if reserved_device_name(name) || !canonical_segment(name) || !session.is_dir() {
                    return Err(DRIFT.into());
                }
                for artifact in entries(&session)? {
                    let file = artifact.file_name().and_then(|n| n.to_str()).ok_or(DRIFT)?;
                    if reserved_device_name(file) {
                        return Err("隔离目录中出现 Windows 保留设备名".into());
                    }
                    let allowed = artifact.is_file()
                        && (matches!(file, "session.v4.jsonl.zstd" | "session.lock")
                            || (phase == Phase::Running && transient_session_file(file)));
                    if !allowed {
                        return Err(DRIFT.into());
                    }
                    single_link_file(&artifact)?;
                }
            }
        }
        Ok(())
    }
    pub fn verify(&self) -> Result<(DshChatLaunchSpec, Vec<File>), String> {
        self.valid()?;
        let a = &self.grant;
        self.check_dirs(Phase::Cold)?;
        let mut pins = install_pins(a)?;
        if let Some(expected) = APPROVED_MANIFEST_SHA256 {
            pins.push(pin(&self.root.join("approval.json"), expected)?);
        }
        let spec = self.plan()?;
        let effective = self.root.join("effective.yml");
        if digest(&serde_json::to_vec(&spec).map_err(|_| DRIFT)?) != a.launch_hash
            || a.report["acp_config"] != ACCOUNT
            || a.report["path"].as_str() != effective.to_str()
            || a.report["unexpected_active_rows"] != json!([])
            || a.report["auxiliary_inference_disabled"] != true
            || a.report["credential_ref"] != a.credential_ref
            // rc.3 has no switch that stops DSH from writing private session
            // content into the isolated session root, so a grant claiming
            // otherwise is refused instead of trusted. The honest boundary is
            // split in two: the Libravion host retains nothing, and the DSH
            // side stays local, isolated and never uploaded.
            || a.report["session_private_content_disabled"] == true
            || a.report["libravion_host_zero_retention"] != true
            || a.report["dsh_native_private_content_storage"] != "isolated-local-sessions"
            || a.report["all_log_upload_disabled"] != true
            || a.report["api_route_disabled"] != true
            || a.report["active_workflow_rows"] != json!([])
            || a.report["active_subagent_rows"] != json!([])
            || a.report["credentials_watch_disabled"] != true
            || a.report["account_mode"] != ACCOUNT
            || evaluate_effective_chat_gate(&a.report, &spec.cwd, &spec.session_root).is_err()
        {
            return Err(DRIFT.into());
        }
        pins.push(pin(&effective, &a.effective_hash)?);
        // The pinned handle denies writes and deletes, so the bytes read
        // here are the bytes the pin verified.
        let effective_bytes = std::fs::read(&effective).map_err(|_| DRIFT)?;
        let rows = effective_rows(&effective_bytes);
        if rows.len() < CHAT_ONLY_REQUIRED_DISABLED.len()
            || rows.iter().any(|(_, name)| name.is_empty())
            || a.report["row_count"] != json!(rows.len())
            || a.report["effective_sha256"] != json!(digest(&effective_bytes))
            || a.report["row_identity_sha256"] != json!(row_identity_digest(&rows))
        {
            return Err("有效配置摘要与已钉住的文件不一致".into());
        }
        pins.push(pin(
            Path::new(&spec.overlay_path),
            &digest(spec.overlay_yaml.as_bytes()),
        )?);
        Ok((spec, pins))
    }
    pub fn spawn(&self, prior: Option<AcpRecoveryState>, startup: &mut Option<Startup>) -> Result<Peer, String> {
        let (spec, pins) = self.verify()?;
        let mut cmd = Command::new(&spec.program);
        cmd.args(&spec.args);
        #[cfg(test)]
        if let Some((node, script)) = &self.synthetic {
            cmd = Command::new(node);
            cmd.arg(script);
        }
        cmd.env_clear()
            .envs(spec.env)
            .current_dir(spec.cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let (child, job) = ProcessTree::spawn(&mut cmd, |host, root| {
            #[cfg(test)]
            if self.synthetic.is_some() {
                return host.rid == root.rid;
            }
            self.valid().is_ok()
                && [host, root]
                    .iter()
                    .all(|p| p.integrity == IntegrityLevel::Medium && !p.elevated)
        })
        .map_err(|_| "进程权限或 Windows Job 验证失败")?;
        *startup = Some(Startup { job, pins });
        #[cfg(test)]
        if self.grant.agent_name == "unprovable" { startup.as_mut().unwrap().job.unavailable = true; }
        let io = StdioAcpTransport::attach(child, true).map_err(|_| "ACP 管道失败")?;
        let mut client = match prior {
            Some(s) => AcpClient::restore_from_recovery(io, s).map_err(|_| "Schema 2 恢复失败")?,
            None => {
                let id = format!("dsh-{}", io.stream_id());
                AcpClient::new_for_runtime(&id, io)
            }
        };
        let hello = client.initialize(WAIT).map_err(protocol)?;
        if hello.agent_name != self.grant.agent_name
            || hello.agent_version != self.grant.agent_version
            || !hello.session_list
            || !hello.session_resume
            || !hello.session_close
        {
            return Err("ACP 身份或能力漂移".into());
        }
        self.check_dirs(Phase::Running)?;
        self.valid()?;
        let Startup {job, pins} = startup.take().ok_or(DRIFT)?;
        Ok(Peer {
            client,
            job,
            _pins: pins,
        })
    }
}

pub(super) fn account(config: &AcpConfigCatalog) -> Result<AcpConfigCatalog, String> {
    config.validate_live().map_err(protocol)?;
    Ok(config.clone())
}
