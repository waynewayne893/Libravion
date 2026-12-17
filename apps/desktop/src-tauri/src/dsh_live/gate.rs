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
    if !path.is_absolute() {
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
        .open(path)
        .map_err(|_| "文件被占用或无法只读锁定")?;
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
pub(super) struct Gate {
    pub root: PathBuf,
    pub grant: Approval,
    #[cfg(test)]
    pub synthetic: Option<(PathBuf, PathBuf)>,
}
pub(super) struct Peer {
    pub client: AcpClient<StdioAcpTransport>,
    pub job: ProcessTree,
    _pins: Vec<File>,
}
impl Peer {
    pub fn stop(&mut self) -> bool {
        self.client.shutdown();
        let _ = self.job.terminate();
        for _ in 0..50 {
            if matches!(self.job.active(), Ok(0)) {
                return true;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        false
    }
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
            || a.measured > now()
            || a.expires <= now()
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
        let probe = DshInstallProbe::probe_root(&a.install.join("resources/app.asar/dsh"));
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
    pub fn verify(&self) -> Result<(DshChatLaunchSpec, Vec<File>), String> {
        self.valid()?;
        let a = &self.grant;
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
        let mut pins = vec![
            pin(&a.install.join("DeepSeek Harness.exe"), &a.exe_hash)?,
            pin(&a.install.join("resources/app.asar"), &a.archive_hash)?,
        ];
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
    pub fn spawn(&self, prior: Option<AcpRecoveryState>) -> Result<Peer, String> {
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
        let io = StdioAcpTransport::attach(child).map_err(|_| "ACP 管道失败")?;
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
        Ok(Peer {
            client,
            job,
            _pins: pins,
        })
    }
}

pub(super) fn account(config: &AcpConfigCatalog) -> Result<AcpConfigCatalog, String> {
    let mut safe = config.clone();
    safe.models.retain(|m| {
        let Ok([group, id]) = serde_json::from_str::<[String; 2]>(&m.value) else {
            return false;
        };
        group == ACCOUNT
            && m.group == ACCOUNT
            && !id.is_empty()
            && config.models.iter().filter(|n| n.value == m.value).count() == 1
    });
    if safe.model_config_id == safe.effort_config_id
        || !safe
            .current_model
            .as_ref()
            .is_some_and(|v| safe.model_value_allowed(v))
    {
        return Err("认证或账户模式不符，仅支持 DeepSeek Account，禁止 API".into());
    }
    Ok(safe)
}
