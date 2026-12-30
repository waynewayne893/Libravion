//! Non-live macOS Tier 1A host facade (`WP-S01-HOST-01`).
//!
//! Strictly gated behind `#[cfg(all(target_os = "macos", any(test, b4_tier1a_probe)))]`
//! so the default shipping Release binary remains bit-for-bit unchanged.
//! Provides:
//! - Persistent Darwin directory identity capture/verification using
//!   `fgetattrlist(ATTR_VOL_UUID)` + inode (survives `st_dev` re-enumeration).
//! - Sanitized `Tier1aHostSnapshot` DTO aligned with Stage 01 UI disclosure,
//!   honest Stop, and `HOST_LOST` recovery components.
//! - `Tier1aHostFacade` implementing `MacEngineeringHostContract` while
//!   unconditionally keeping live execution closed (`DisabledPendingAuthB4`).
//!
//! Zero real Provider launches, zero live Tauri IPC registration, zero edits
//! to frozen chat-only / `trust.rs` / `engineering/` / `project_folder.rs`.

use super::tier1a_runtime::{
    approval_digest, canonicalize_workspace, current_product_admission_status,
    MacEngineeringHostContract, MacHostAdmissionStatus, RiskAcceptanceRecord, Tier1aLedger,
    WorkspaceBindingContract, LEASE_KNOWN_RESIDUAL, LEASE_QUARANTINED, TIER1A_DISCLOSURE_VERSION,
};
use crate::Result;
use serde::Serialize;
use std::{
    ffi::{c_ulong, c_void},
    fs::{self, File, OpenOptions},
    os::{
        fd::AsRawFd,
        unix::fs::{MetadataExt, OpenOptionsExt},
    },
    path::{Path, PathBuf},
};

const ATTR_BIT_MAP_COUNT: u16 = 5;
const ATTR_VOL_UUID: u32 = 0x0004_0000;
const O_NOFOLLOW: i32 = 0x0100;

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

extern "C" {
    fn fgetattrlist(
        fd: i32,
        attr_list: *mut c_void,
        attr_buf: *mut c_void,
        attr_buf_size: usize,
        options: c_ulong,
    ) -> i32;
}

fn parse_vol_uuid(buf: &[u8]) -> Result<String> {
    if buf.len() < 20 {
        return Err("无法确认卷标识".into());
    }
    let length = u32::from_le_bytes([buf[0], buf[1], buf[2], buf[3]]) as usize;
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

fn volume_uuid_from_fd(file: &File) -> Result<String> {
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
    // SAFETY: bounded stack buffer, no pointer escapes `fgetattrlist`.
    let rc = unsafe {
        fgetattrlist(
            file.as_raw_fd(),
            (&mut list as *mut AttrList).cast(),
            buf.as_mut_ptr().cast(),
            buf.len(),
            0,
        )
    };
    if rc != 0 {
        return Err("无法确认卷标识".into());
    }
    parse_vol_uuid(&buf)
}

#[allow(dead_code)]
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct DarwinDirectoryIdentity {
    pub canonical_path: PathBuf,
    pub volume_uuid: String,
    pub inode: u64,
}

#[allow(dead_code)]
pub(crate) fn capture_directory_identity(path: &Path) -> Result<DarwinDirectoryIdentity> {
    let leaf = fs::symlink_metadata(path).map_err(|_| "目录不存在或无法访问")?;
    if leaf.file_type().is_symlink() || !leaf.is_dir() {
        return Err("工作区目录不能是符号链接或非目录".into());
    }
    let canonical = canonicalize_workspace(path)?;
    let dir = OpenOptions::new()
        .read(true)
        .custom_flags(O_NOFOLLOW)
        .open(&canonical)
        .map_err(|_| "无法以无链接方式打开目录")?;
    let meta = dir.metadata().map_err(|_| "无法读取目录元数据")?;
    if !meta.is_dir() {
        return Err("目标路径不是目录".into());
    }
    let volume_uuid = volume_uuid_from_fd(&dir)?;
    Ok(DarwinDirectoryIdentity {
        canonical_path: canonical,
        volume_uuid,
        inode: meta.ino(),
    })
}

#[allow(dead_code)]
pub(crate) fn verify_directory_identity(
    path: &Path,
    expected: &DarwinDirectoryIdentity,
) -> Result<()> {
    let actual = capture_directory_identity(path)?;
    if actual != *expected {
        return Err("工作区目录身份发生变化，请重新绑定".into());
    }
    Ok(())
}

#[allow(dead_code)]
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Tier1aHostSnapshot {
    pub admission_status: &'static str,
    pub live_launch_allowed: bool,
    pub disclosure_version: &'static str,
    pub disclosure_accepted: bool,
    pub bound_project_id: Option<i64>,
    pub bound_volume_uuid: Option<String>,
    pub bound_inode: Option<u64>,
    pub latest_lease: Option<String>,
    pub latest_verdict: Option<String>,
    pub reboot_recovery_required: bool,
    pub known_residual_blocked: bool,
}

#[allow(dead_code)]
pub(crate) struct Tier1aHostFacade {
    ledger: Tier1aLedger,
    bound: Option<(WorkspaceBindingContract, DarwinDirectoryIdentity)>,
    expected_pin_sha256: Option<String>,
}

#[allow(dead_code)]
impl Tier1aHostFacade {
    pub(crate) fn open(domain_root: &Path, forbidden_chat_only_root: Option<&Path>) -> Result<Self> {
        let ledger = Tier1aLedger::open(domain_root, forbidden_chat_only_root)?;
        Ok(Self {
            ledger,
            bound: None,
            expected_pin_sha256: None,
        })
    }

    pub(crate) fn record_disclosure(
        &mut self,
        pin_sha256: &str,
        accepted_by: &str,
        summary_sha256: &str,
    ) -> Result<()> {
        self.ledger.record_risk_acceptance(
            TIER1A_DISCLOSURE_VERSION,
            pin_sha256,
            accepted_by,
            summary_sha256,
        )?;
        self.expected_pin_sha256 = Some(pin_sha256.to_owned());
        Ok(())
    }

    pub(crate) fn verify_bound_workspace(&self) -> Result<()> {
        let Some((_, expected)) = &self.bound else {
            return Err("尚未绑定项目目录".into());
        };
        verify_directory_identity(&expected.canonical_path, expected)
    }

    pub(crate) fn verify_job_approval_digest(job: &crate::engineering::Job) -> Result<String> {
        approval_digest(job)
    }

    pub(crate) fn attempt_live_start(&self) -> Result<()> {
        match current_product_admission_status() {
            MacHostAdmissionStatus::DisabledPendingAuthB4 => Err(
                "Mac Tier 1A 正式准入尚未开放（DisabledPendingAuthB4），须等待 AUTH-B4-T1A 通过并获单独批准"
                    .into(),
            ),
            MacHostAdmissionStatus::ReadyForStep3 => Err("当前非实时预研门面不启动真实 Provider".into()),
        }
    }

    pub(crate) fn snapshot(&self) -> Result<Tier1aHostSnapshot> {
        let status = current_product_admission_status();
        let admission_status = match status {
            MacHostAdmissionStatus::DisabledPendingAuthB4 => "disabled_pending_auth_b4",
            MacHostAdmissionStatus::ReadyForStep3 => "ready_for_step3",
        };
        let disclosure_accepted = match &self.expected_pin_sha256 {
            Some(pin) => self
                .ledger
                .verify_risk_acceptance(TIER1A_DISCLOSURE_VERSION, pin)
                .is_ok(),
            None => false,
        };
        let latest = self.ledger.latest_generation()?;
        let latest_lease = latest.as_ref().map(|r| r.lease.clone());
        let latest_verdict = latest.as_ref().map(|r| r.verdict.clone());
        let known_residual_blocked = matches!(latest_lease.as_deref(), Some(LEASE_KNOWN_RESIDUAL));
        let reboot_recovery_required = matches!(
            latest_lease.as_deref(),
            Some(LEASE_QUARANTINED | LEASE_KNOWN_RESIDUAL)
        );
        Ok(Tier1aHostSnapshot {
            admission_status,
            live_launch_allowed: false,
            disclosure_version: TIER1A_DISCLOSURE_VERSION,
            disclosure_accepted,
            bound_project_id: self.bound.as_ref().map(|(b, _)| b.project_id),
            bound_volume_uuid: self.bound.as_ref().map(|(_, id)| id.volume_uuid.clone()),
            bound_inode: self.bound.as_ref().map(|(_, id)| id.inode),
            latest_lease,
            latest_verdict,
            reboot_recovery_required,
            known_residual_blocked,
        })
    }
}

impl MacEngineeringHostContract for Tier1aHostFacade {
    fn pick_and_bind_folder(
        &mut self,
        project_id: i64,
        path: &Path,
    ) -> Result<WorkspaceBindingContract> {
        let contract = WorkspaceBindingContract::bind(project_id, path)?;
        let identity = capture_directory_identity(path)?;
        self.bound = Some((contract.clone(), identity));
        Ok(contract)
    }

    fn check_disclosure_and_pin(&self, expected_pin_sha256: &str) -> Result<RiskAcceptanceRecord> {
        self.ledger
            .verify_risk_acceptance(TIER1A_DISCLOSURE_VERSION, expected_pin_sha256)
    }

    fn decide_approval(&mut self, _request_id: &str, _digest: &str, _allow: bool) -> Result<()> {
        Err("当前无活动 Tier 1A 工程会话，拒绝审批操作".into())
    }

    fn stop_and_observe(&mut self) -> Result<&'static str> {
        Err("当前无活动 Tier 1A 工程会话，无可停止进程组".into())
    }

    fn recover_after_reboot(
        &mut self,
        new_boot: &str,
        pin_sha256: &str,
        config_sha256: &str,
    ) -> Result<usize> {
        self.ledger
            .reconcile_verified_reboot(new_boot, pin_sha256, config_sha256)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn unique_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let base = fs::canonicalize(std::env::temp_dir()).unwrap();
        let p = base.join(format!(
            "libravion-tier1a-host-{label}-{}-{nanos}",
            std::process::id()
        ));
        fs::create_dir_all(&p).unwrap();
        let _ = fs::set_permissions(&p, std::os::unix::fs::PermissionsExt::from_mode(0o700));
        p
    }

    #[test]
    fn tier1a_host_captures_and_verifies_darwin_directory_identity_and_rejects_replacement() {
        let root = unique_dir("id");
        let ws = root.join("workspace");
        let moved = root.join("workspace-moved");
        fs::create_dir_all(&ws).unwrap();

        let id = capture_directory_identity(&ws).unwrap();
        assert_eq!(id.volume_uuid.len(), 36);
        assert!(id.inode > 0);
        assert!(verify_directory_identity(&ws, &id).is_ok());

        // Replace directory with a brand-new directory at the same path.
        fs::rename(&ws, &moved).unwrap();
        fs::create_dir_all(&ws).unwrap();
        assert!(verify_directory_identity(&ws, &id).is_err());

        // Replace directory leaf with a symlink pointing back to the original directory.
        fs::remove_dir_all(&ws).unwrap();
        symlink(&moved, &ws).unwrap();
        assert!(capture_directory_identity(&ws).is_err());
        assert!(verify_directory_identity(&ws, &id).is_err());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn tier1a_host_facade_enforces_disabled_pending_auth_b4_and_sanitized_snapshot() {
        let root = unique_dir("gate");
        let domain = root.join("tier1a-domain");
        let ws = root.join("ws");
        fs::create_dir_all(&ws).unwrap();

        let mut facade = Tier1aHostFacade::open(&domain, None).unwrap();
        assert_eq!(
            facade.admission_status(),
            MacHostAdmissionStatus::DisabledPendingAuthB4
        );
        assert!(facade.attempt_live_start().is_err());
        assert!(facade.decide_approval("r", &"0".repeat(64), true).is_err());
        assert!(facade.stop_and_observe().is_err());
        assert!(facade.verify_bound_workspace().is_err());

        let binding = facade.pick_and_bind_folder(42, &ws).unwrap();
        assert_eq!(binding.project_id, 42);
        assert!(facade.verify_bound_workspace().is_ok());

        let snap = facade.snapshot().unwrap();
        assert_eq!(snap.admission_status, "disabled_pending_auth_b4");
        assert!(!snap.live_launch_allowed);
        assert!(!snap.disclosure_accepted);
        assert_eq!(snap.bound_project_id, Some(42));
        assert!(snap.bound_volume_uuid.as_deref().is_some_and(|u| u.len() == 36));
        assert!(snap.bound_inode.is_some_and(|i| i > 0));
        assert!(!snap.reboot_recovery_required);
        assert!(!snap.known_residual_blocked);
        assert!(snap.latest_lease.is_none());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn tier1a_host_facade_tracks_disclosure_version_and_pin_drift() {
        let root = unique_dir("disc");
        let domain = root.join("tier1a-domain");
        let pin_a = "a".repeat(64);
        let pin_b = "b".repeat(64);
        let summary = "c".repeat(64);

        let mut facade = Tier1aHostFacade::open(&domain, None).unwrap();
        assert!(facade.check_disclosure_and_pin(&pin_a).is_err());
        facade.record_disclosure(&pin_a, "local-operator", &summary).unwrap();
        assert!(facade.check_disclosure_and_pin(&pin_a).is_ok());
        assert!(facade.check_disclosure_and_pin(&pin_b).is_err());
        assert!(facade.snapshot().unwrap().disclosure_accepted);

        // Pin drift in ledger check must fail closed.
        facade.expected_pin_sha256 = Some(pin_b);
        assert!(!facade.snapshot().unwrap().disclosure_accepted);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn tier1a_host_facade_surfaces_host_lost_and_recovers_after_verified_reboot() {
        let root = unique_dir("reboot");
        let domain = root.join("tier1a-domain");
        let pin = "a".repeat(64);
        let cfg = "b".repeat(64);
        let boot1 = "11111111-1111-4111-8111-111111111111";
        let boot2 = "22222222-2222-4222-8222-222222222222";

        {
            let ledger = Tier1aLedger::open(&domain, None).unwrap();
            let gen = ledger.begin(boot1, &pin, &cfg).unwrap();
            ledger.mark_held(gen, 4242, 4242).unwrap();
        }
        let mut facade = Tier1aHostFacade::open(&domain, None).unwrap();
        let snap = facade.snapshot().unwrap();
        assert_eq!(snap.latest_lease.as_deref(), Some(LEASE_QUARANTINED));
        assert!(snap.reboot_recovery_required);
        assert!(!snap.known_residual_blocked);
        assert!(facade.recover_after_reboot(boot1, &pin, &cfg).is_err());
        assert_eq!(facade.recover_after_reboot(boot2, &pin, &cfg).unwrap(), 1);
        let recovered = facade.snapshot().unwrap();
        assert!(!recovered.reboot_recovery_required);
        assert_eq!(
            recovered.latest_lease.as_deref(),
            Some("RECOVERED_BY_VERIFIED_REBOOT")
        );

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn tier1a_host_facade_blocks_chat_only_domain_overlap() {
        let root = unique_dir("overlap");
        let chat_only = root.join("chat-only");
        fs::create_dir_all(&chat_only).unwrap();
        let _ = fs::set_permissions(&chat_only, std::os::unix::fs::PermissionsExt::from_mode(0o700));
        assert!(Tier1aHostFacade::open(&chat_only, Some(&chat_only)).is_err());
        assert!(Tier1aHostFacade::open(&root.join("chat-only/nested"), Some(&chat_only)).is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn tier1a_host_facade_reuses_wp03_job_approval_digest() {
        use serde_json::json;
        let job = crate::engineering::Job::new(7, 8, "req".into(), "/ws".into());
        job.bind(crate::stop::Binding {
            runtime_id: "runtime".into(),
            session_id: 8,
            request_id: "req".into(),
            thread_id: "thread".into(),
            turn_id: "turn".into(),
        })
        .unwrap();
        let started = json!({"method":"item/started","params":{"threadId":"thread","turnId":"turn",
            "item":{"type":"commandExecution","id":"item","cwd":"/ws","command":"/bin/echo ok","status":"inProgress"}}});
        assert!(job.observe(&started).unwrap());
        job.request(&json!({"method":"item/commandExecution/requestApproval","id":42,
            "params":{"threadId":"thread","turnId":"turn","itemId":"item","approvalId":"a",
                "commandActions":[],"command":"/bin/echo ok","cwd":"/ws"}}))
            .unwrap();
        let digest = Tier1aHostFacade::verify_job_approval_digest(&job).unwrap();
        assert_eq!(
            digest,
            "a2d16bc4f1c24612daf8ad494e5bdae908ac48229fd523907063df302c1389e4"
        );
    }
}
