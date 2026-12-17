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
    pub fn check_dirs(&self) -> Result<(), String> {
        for dir in [
            "workspace",
            "sessions",
            "agents-home",
            "dsh-home",
            "overlay",
        ] {
            let p = self.root.join(dir);
            plain(&p)?;
            if !p.is_dir() {
                return Err(DRIFT.into());
            }
        }
        for name in ["agents-home", "dsh-home", "workspace", "overlay", "sessions"] {
            for path in entries(&self.root.join(name))? {
                let leaf = path.file_name().and_then(|n| n.to_str()).ok_or(DRIFT)?;
                let allowed = match name {
                    "overlay" => leaf == "chat-only.override.yml",
                    "sessions" => leaf.strip_suffix(".jsonl").is_some_and(|id| !id.is_empty()
                        && id.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))),
                    #[cfg(test)]
                    "workspace" if self.synthetic.is_some() => matches!(leaf, "dispatch-count" | "cancel-count" | "inject"),
                    _ => false,
                };
                if !allowed || !path.is_file() { return Err(DRIFT.into()); }
            }
        }
        Ok(())
    }
    pub fn verify(&self) -> Result<(DshChatLaunchSpec, Vec<File>), String> {
        self.valid()?;
        let a = &self.grant;
        self.check_dirs()?;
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
            || a.report["session_private_content_disabled"] != true
            || a.report["active_workflow_rows"] != json!([])
            || a.report["active_subagent_rows"] != json!([])
            || a.report["credentials_watch_disabled"] != true
            || a.report["account_mode"] != ACCOUNT
            || evaluate_effective_chat_gate(&a.report, &spec.cwd, &spec.session_root).is_err()
        {
            return Err(DRIFT.into());
        }
        pins.push(pin(&effective, &a.effective_hash)?);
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
        self.check_dirs()?;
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
