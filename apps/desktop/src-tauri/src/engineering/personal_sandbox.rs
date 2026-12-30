//! Narrow-scope personal engineering sandbox safeguards (`AUTH-B4-T1A` prep).
//!
//! Technical preparation only: `engineering::admit()` and `AUTH-B4-T1A` remain
//! strictly CLOSED / HOLD until explicit Human approval is recorded. These
//! helpers implement the path containment, diff-size cap, SHA-256 digest
//! binding, pre-change recovery snapshot/restore, and JSONL audit trail
//! specified in `docs/delivery/CODEX-CONTROLLED-ENGINEERING-TEST-PLAN.md`.

use crate::Result;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

#[allow(dead_code)]
pub(crate) const MAX_PATCH_DIFF_BYTES: usize = 32 * 1024;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FilePreimage {
    pub existed: bool,
    pub sha256: Option<String>,
    pub size_bytes: Option<u64>,
    pub device_id: Option<u64>,
    pub inode: Option<u64>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PatchReceipt {
    pub relative_path: String,
    pub diff_sha256: String,
    pub diff_bytes: usize,
    pub preimage: FilePreimage,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PatchApproval {
    pub worktree_root: String,
    pub base_sha: String,
    pub relative_path: String,
    pub preimage: FilePreimage,
    pub diff_sha256: String,
    pub target_sha256: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SnapshotEntry {
    pub relative_path: String,
    pub existed: bool,
    pub sha256: Option<String>,
    pub backup_file: Option<String>,
    #[serde(default)]
    pub post_sha256: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RecoverySnapshot {
    pub snapshot_dir: PathBuf,
    pub entries: Vec<SnapshotEntry>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AuditRecord {
    pub timestamp_secs: u64,
    pub worktree_root: String,
    pub base_sha: String,
    pub relative_path: String,
    pub diff_sha256: String,
    pub decision: String,
    pub exit_confirmed: bool,
    pub rolled_back: bool,
}

#[allow(dead_code)]
fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

#[allow(dead_code)]
fn is_forbidden_segment(segment: &str) -> bool {
    let lower = segment.to_ascii_lowercase();
    lower == ".git"
        || lower == ".env"
        || lower.starts_with(".env.")
        || lower.ends_with(".pem")
        || lower.ends_with(".key")
        || lower == "id_rsa"
        || lower == "id_ed25519"
        || lower == "auth.json"
        || (lower.starts_with("credentials") && lower.ends_with(".json"))
}

#[allow(dead_code)]
fn normalize_relative(relative_path: &Path) -> Result<(PathBuf, String)> {
    if relative_path.as_os_str().is_empty() || relative_path.is_absolute() {
        return Err("工程路径必须为非空相对路径".into());
    }
    let mut parts = Vec::new();
    for component in relative_path.components() {
        match component {
            Component::Normal(part) => {
                let text = part.to_str().ok_or("工程路径包含无效 UTF-8")?;
                if text.is_empty() || is_forbidden_segment(text) {
                    return Err("工程路径命中禁止修改的敏感文件或目录".into());
                }
                parts.push(text);
            }
            _ => return Err("工程路径越界（拒绝 .. 或前缀组件）".into()),
        }
    }
    if parts.is_empty() {
        return Err("工程路径为空".into());
    }
    // Block CI workflow files regardless of case.
    if parts.len() >= 2
        && parts[0].eq_ignore_ascii_case(".github")
        && parts[1].eq_ignore_ascii_case("workflows")
    {
        return Err("禁止通过个人工程通道修改 CI 工作流文件".into());
    }
    let normalized = parts.iter().collect::<PathBuf>();
    let display = parts.join("/");
    Ok((normalized, display))
}

#[allow(dead_code)]
fn ensure_no_symlink_escape(root: &Path, relative: &Path) -> Result<PathBuf> {
    let mut current = root.to_path_buf();
    for component in relative.components() {
        current.push(component);
        match fs::symlink_metadata(&current) {
            Ok(meta) => {
                if meta.file_type().is_symlink() {
                    return Err("工程路径包含符号链接，已拒绝".into());
                }
            }
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => break,
            Err(err) => return Err(err.into()),
        }
    }
    let joined = root.join(relative);
    if let Ok(canon) = joined.canonicalize() {
        if !canon.starts_with(root) {
            return Err("工程路径规范化后超出测试工作树范围".into());
        }
        return Ok(canon);
    }
    Ok(joined)
}

#[allow(dead_code)]
fn ensure_safe_regular_meta(meta: &fs::Metadata) -> Result<()> {
    if meta.file_type().is_symlink() {
        return Err("工程路径包含符号链接，已拒绝".into());
    }
    if !meta.is_file() {
        return Err("工程目标不是普通文件，已拒绝".into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if meta.nlink() > 1 {
            return Err("工程目标包含硬链接，已拒绝".into());
        }
    }
    Ok(())
}

#[allow(dead_code)]
fn read_preimage(path: &Path) -> Result<FilePreimage> {
    match fs::symlink_metadata(path) {
        Ok(meta) => {
            ensure_safe_regular_meta(&meta)?;
            let mut bytes = Vec::new();
            File::open(path)?.read_to_end(&mut bytes)?;
            #[cfg(unix)]
            let (device_id, inode) = {
                use std::os::unix::fs::MetadataExt;
                (Some(meta.dev()), Some(meta.ino()))
            };
            #[cfg(not(unix))]
            let (device_id, inode) = (None, None);
            Ok(FilePreimage {
                existed: true,
                sha256: Some(sha256_hex(&bytes)),
                size_bytes: Some(bytes.len() as u64),
                device_id,
                inode,
            })
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(FilePreimage {
            existed: false,
            sha256: None,
            size_bytes: None,
            device_id: None,
            inode: None,
        }),
        Err(err) => Err(err.into()),
    }
}

#[allow(dead_code)]
fn ensure_snapshot_dir_isolated(worktree_root: &Path, snapshot_dir: &Path) -> Result<()> {
    let mut probe = snapshot_dir.to_path_buf();
    while !probe.as_os_str().is_empty() {
        if let Ok(meta) = fs::symlink_metadata(&probe) {
            if meta.file_type().is_symlink() {
                return Err("快照目录路径包含符号链接，已拒绝".into());
            }
        }
        if !probe.pop() {
            break;
        }
    }
    let existing = {
        let mut cursor = snapshot_dir.to_path_buf();
        let mut tail = Vec::new();
        while !cursor.exists() {
            let Some(name) = cursor.file_name().map(|s| s.to_os_string()) else {
                break;
            };
            tail.push(name);
            if !cursor.pop() {
                break;
            }
        }
        let mut resolved = cursor.canonicalize()?;
        for part in tail.into_iter().rev() {
            resolved.push(part);
        }
        resolved
    };
    if existing.starts_with(worktree_root) || worktree_root.starts_with(&existing) {
        return Err("恢复快照目录必须与测试工作树完全隔离".into());
    }
    Ok(())
}

#[allow(dead_code)]
pub(crate) fn validate_patch_target(
    worktree_root: &Path,
    relative_path: &Path,
    diff_bytes: &[u8],
) -> Result<PatchReceipt> {
    if diff_bytes.is_empty() {
        return Err("补丁 diff 为空，已拒绝".into());
    }
    if diff_bytes.len() > MAX_PATCH_DIFF_BYTES {
        return Err("补丁 diff 超过 32 KiB 上限，已拒绝".into());
    }
    let canon_root = worktree_root.canonicalize()?;
    if !canon_root.is_dir() {
        return Err("测试工作树根目录无效".into());
    }
    let (normalized, display) = normalize_relative(relative_path)?;
    let full = ensure_no_symlink_escape(&canon_root, &normalized)?;
    let preimage = read_preimage(&full)?;
    Ok(PatchReceipt {
        relative_path: display,
        diff_sha256: sha256_hex(diff_bytes),
        diff_bytes: diff_bytes.len(),
        preimage,
    })
}

#[allow(dead_code)]
pub(crate) fn verify_preimage_matches(
    worktree_root: &Path,
    receipt: &PatchReceipt,
) -> Result<()> {
    let canon_root = worktree_root.canonicalize()?;
    let (normalized, _) = normalize_relative(Path::new(&receipt.relative_path))?;
    let full = ensure_no_symlink_escape(&canon_root, &normalized)?;
    let current = read_preimage(&full)?;
    if current != receipt.preimage {
        return Err("目标文件在预览后发生变化，已拒绝应用补丁".into());
    }
    Ok(())
}

#[allow(dead_code)]
pub(crate) fn verify_approval_matches(
    worktree_root: &Path,
    base_sha: &str,
    receipt: &PatchReceipt,
    approval: &PatchApproval,
    target_bytes: Option<&[u8]>,
) -> Result<()> {
    let canon_root = worktree_root.canonicalize()?;
    if approval.worktree_root != canon_root.display().to_string()
        || approval.base_sha != base_sha
        || approval.relative_path != receipt.relative_path
        || approval.preimage != receipt.preimage
        || approval.diff_sha256 != receipt.diff_sha256
    {
        return Err("审批记录与实际补丁目标或摘要不匹配，已拒绝".into());
    }
    let actual_target = target_bytes.map(sha256_hex);
    if approval.target_sha256 != actual_target {
        return Err("审批的目标文件内容摘要不一致，已拒绝".into());
    }
    verify_preimage_matches(&canon_root, receipt)
}

#[allow(dead_code)]
fn write_private_file(path: &Path, bytes: &[u8]) -> Result<()> {
    let mut opts = OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut file = opts.open(path)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    Ok(())
}

#[allow(dead_code)]
pub(crate) fn capture_recovery_snapshot(
    worktree_root: &Path,
    targets: &[PathBuf],
    snapshot_dir: &Path,
) -> Result<RecoverySnapshot> {
    let canon_root = worktree_root.canonicalize()?;
    ensure_snapshot_dir_isolated(&canon_root, snapshot_dir)?;
    fs::create_dir_all(snapshot_dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(snapshot_dir, fs::Permissions::from_mode(0o700))?;
    }
    let mut entries = Vec::with_capacity(targets.len());
    for (idx, rel) in targets.iter().enumerate() {
        let (normalized, display) = normalize_relative(rel)?;
        let full = ensure_no_symlink_escape(&canon_root, &normalized)?;
        match fs::symlink_metadata(&full) {
            Ok(meta) => {
                ensure_safe_regular_meta(&meta)?;
                let mut bytes = Vec::new();
                File::open(&full)?.read_to_end(&mut bytes)?;
                let digest = sha256_hex(&bytes);
                let backup_name = format!("entry-{idx}.bak");
                write_private_file(&snapshot_dir.join(&backup_name), &bytes)?;
                entries.push(SnapshotEntry {
                    relative_path: display,
                    existed: true,
                    sha256: Some(digest),
                    backup_file: Some(backup_name),
                    post_sha256: None,
                });
            }
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                entries.push(SnapshotEntry {
                    relative_path: display,
                    existed: false,
                    sha256: None,
                    backup_file: None,
                    post_sha256: None,
                });
            }
            Err(err) => return Err(err.into()),
        }
    }
    let snapshot = RecoverySnapshot {
        snapshot_dir: snapshot_dir.to_path_buf(),
        entries,
    };
    let manifest = serde_json::to_vec_pretty(&snapshot)?;
    write_private_file(&snapshot_dir.join("manifest.json"), &manifest)?;
    Ok(snapshot)
}

#[allow(dead_code)]
pub(crate) fn restore_recovery_snapshot(
    worktree_root: &Path,
    snapshot: &RecoverySnapshot,
) -> Result<()> {
    let canon_root = worktree_root.canonicalize()?;
    ensure_snapshot_dir_isolated(&canon_root, &snapshot.snapshot_dir)?;

    // Phase A: verify every entry, backup digest, link posture and optional
    // post-task digest before performing any write or delete.
    enum Plan {
        Restore {
            full: PathBuf,
            bytes: Vec<u8>,
            expected: String,
        },
        Remove {
            full: PathBuf,
        },
    }
    let mut plan = Vec::with_capacity(snapshot.entries.len());
    for entry in &snapshot.entries {
        let (normalized, _) = normalize_relative(Path::new(&entry.relative_path))?;
        let full = ensure_no_symlink_escape(&canon_root, &normalized)?;
        match fs::symlink_metadata(&full) {
            Ok(meta) => {
                ensure_safe_regular_meta(&meta)?;
                if let Some(expected_post) = entry.post_sha256.as_deref() {
                    let mut current = Vec::new();
                    File::open(&full)?.read_to_end(&mut current)?;
                    if sha256_hex(&current) != expected_post {
                        return Err("目标文件在任务后已被修改，已拒绝覆盖用户新内容".into());
                    }
                }
            }
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
            Err(err) => return Err(err.into()),
        }
        if entry.existed {
            let backup_name = entry.backup_file.as_deref().ok_or("快照备份文件名缺失")?;
            let expected = entry.sha256.as_deref().ok_or("快照摘要缺失")?;
            let backup_path = snapshot.snapshot_dir.join(backup_name);
            let backup_meta = fs::symlink_metadata(&backup_path)?;
            ensure_safe_regular_meta(&backup_meta)?;
            let mut bytes = Vec::new();
            File::open(&backup_path)?.read_to_end(&mut bytes)?;
            if sha256_hex(&bytes) != expected {
                return Err("快照备份文件摘要不匹配，已停止恢复".into());
            }
            plan.push(Plan::Restore {
                full,
                bytes,
                expected: expected.to_owned(),
            });
        } else {
            plan.push(Plan::Remove { full });
        }
    }

    // Phase B: apply verified recovery plan.
    for action in plan {
        match action {
            Plan::Restore {
                full,
                bytes,
                expected,
            } => {
                if let Some(parent) = full.parent() {
                    fs::create_dir_all(parent)?;
                }
                write_private_file(&full, &bytes)?;
                let mut check = Vec::new();
                File::open(&full)?.read_to_end(&mut check)?;
                if sha256_hex(&check) != expected {
                    return Err("恢复后文件摘要核验失败".into());
                }
            }
            Plan::Remove { full } => {
                if full.exists() {
                    fs::remove_file(&full)?;
                }
            }
        }
    }
    Ok(())
}

#[allow(dead_code)]
pub(crate) fn append_audit_record(audit_path: &Path, record: &AuditRecord) -> Result<()> {
    if let Some(parent) = audit_path.parent() {
        fs::create_dir_all(parent)?;
    }
    let mut line = serde_json::to_string(record)?;
    line.push('\n');
    let mut opts = OpenOptions::new();
    opts.create(true).append(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut file = opts.open(audit_path)?;
    file.write_all(line.as_bytes())?;
    file.sync_all()?;
    Ok(())
}

#[allow(dead_code)]
pub(crate) fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    struct TestDir(PathBuf);
    impl TestDir {
        fn new(label: &str) -> Self {
            static NEXT: AtomicU64 = AtomicU64::new(1);
            let path = std::env::temp_dir().canonicalize().unwrap().join(format!(
                "lv-personal-sandbox-{}-{label}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }
        fn path(&self) -> &Path {
            &self.0
        }
    }
    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn auth_b4_t1a_gate_remains_closed() {
        assert!(crate::engineering::admit().is_err());
    }

    #[test]
    fn validate_patch_target_rejects_escapes_sensitive_paths_and_oversized_diffs() {
        let dir = TestDir::new("validate");
        let root = dir.path().canonicalize().unwrap();
        let ok = validate_patch_target(&root, Path::new("sandbox/hello.txt"), b"+hi\n").unwrap();
        assert_eq!(ok.relative_path, "sandbox/hello.txt");
        assert_eq!(ok.diff_bytes, 4);
        assert_eq!(ok.diff_sha256.len(), 64);

        for bad in [
            "../escape.txt",
            "/etc/passwd",
            ".git/config",
            ".env",
            ".env.local",
            "keys/secret.pem",
            "keys/private.key",
            ".github/workflows/ci.yml",
            "auth.json",
            "credentials.local.json",
        ] {
            assert!(
                validate_patch_target(&root, Path::new(bad), b"+x\n").is_err(),
                "expected rejection for {bad}"
            );
        }
        assert!(validate_patch_target(&root, Path::new("a.txt"), b"").is_err());
        let big = vec![b'a'; MAX_PATCH_DIFF_BYTES + 1];
        assert!(validate_patch_target(&root, Path::new("a.txt"), &big).is_err());

        #[cfg(unix)]
        {
            let outside = TestDir::new("outside");
            let link = root.join("escape-link");
            std::os::unix::fs::symlink(outside.path(), &link).unwrap();
            assert!(validate_patch_target(&root, Path::new("escape-link/pwn.txt"), b"+x\n").is_err());
        }
    }

    #[test]
    fn recovery_snapshot_restore_and_audit_trail_roundtrip() {
        let dir = TestDir::new("snapshot");
        let root = dir.path().join("worktree");
        let snap_dir = dir.path().join("snapshot");
        let audit_path = dir.path().join("audit.jsonl");
        fs::create_dir_all(root.join("sandbox")).unwrap();
        let existing = root.join("sandbox/existing.txt");
        let created = root.join("sandbox/new.txt");
        fs::write(&existing, b"original-content\n").unwrap();
        let original_sha = sha256_hex(b"original-content\n");

        let targets = vec![
            PathBuf::from("sandbox/existing.txt"),
            PathBuf::from("sandbox/new.txt"),
        ];
        let snap = capture_recovery_snapshot(&root, &targets, &snap_dir).unwrap();
        assert_eq!(snap.entries.len(), 2);
        assert!(snap.entries[0].existed);
        assert_eq!(snap.entries[0].sha256.as_deref(), Some(original_sha.as_str()));
        assert!(!snap.entries[1].existed);

        fs::write(&existing, b"patched-content\n").unwrap();
        fs::write(&created, b"temporary-file\n").unwrap();
        let receipt = validate_patch_target(&root, Path::new("sandbox/existing.txt"), b"+patched\n").unwrap();

        restore_recovery_snapshot(&root, &snap).unwrap();
        assert_eq!(fs::read(&existing).unwrap(), b"original-content\n");
        assert!(!created.exists());

        append_audit_record(
            &audit_path,
            &AuditRecord {
                timestamp_secs: now_secs(),
                worktree_root: root.display().to_string(),
                base_sha: "0".repeat(40),
                relative_path: receipt.relative_path,
                diff_sha256: receipt.diff_sha256,
                decision: "approved-once".into(),
                exit_confirmed: true,
                rolled_back: true,
            },
        )
        .unwrap();
        let raw = fs::read_to_string(&audit_path).unwrap();
        let parsed: AuditRecord = serde_json::from_str(raw.trim()).unwrap();
        assert!(parsed.rolled_back && parsed.exit_confirmed);
    }

    #[test]
    fn hardlink_snapshot_isolation_preimage_approval_and_two_phase_rollback() {
        let dir = TestDir::new("hardening");
        let root = dir.path().join("worktree");
        let outside = dir.path().join("outside");
        let snap_dir = dir.path().join("snapshot");
        fs::create_dir_all(root.join("sandbox")).unwrap();
        fs::create_dir_all(&outside).unwrap();

        let file_a = root.join("sandbox/a.txt");
        let file_b = root.join("sandbox/b.txt");
        fs::write(&file_a, b"a-orig\n").unwrap();
        fs::write(&file_b, b"b-orig\n").unwrap();

        // Snapshot inside or containing worktree must be rejected.
        assert!(capture_recovery_snapshot(&root, &[PathBuf::from("sandbox/a.txt")], &root.join("snap")).is_err());
        assert!(capture_recovery_snapshot(&root, &[PathBuf::from("sandbox/a.txt")], dir.path()).is_err());

        // Hard link must be rejected on Unix.
        #[cfg(unix)]
        {
            let target = outside.join("real.txt");
            fs::write(&target, b"secret\n").unwrap();
            let linked = root.join("sandbox/hardlink.txt");
            fs::hard_link(&target, &linked).unwrap();
            assert!(validate_patch_target(&root, Path::new("sandbox/hardlink.txt"), b"+x\n").is_err());
            assert!(capture_recovery_snapshot(&root, &[PathBuf::from("sandbox/hardlink.txt")], &snap_dir).is_err());
        }

        // Pre-image drift & approval binding checks.
        let receipt = validate_patch_target(&root, Path::new("sandbox/a.txt"), b"+a-new\n").unwrap();
        let base_sha = "1".repeat(40);
        let approval = PatchApproval {
            worktree_root: root.canonicalize().unwrap().display().to_string(),
            base_sha: base_sha.clone(),
            relative_path: receipt.relative_path.clone(),
            preimage: receipt.preimage.clone(),
            diff_sha256: receipt.diff_sha256.clone(),
            target_sha256: Some(sha256_hex(b"a-new\n")),
        };
        assert!(verify_approval_matches(&root, &base_sha, &receipt, &approval, Some(b"a-new\n")).is_ok());
        assert!(verify_approval_matches(&root, &base_sha, &receipt, &approval, Some(b"tampered\n")).is_err());
        fs::write(&file_a, b"concurrent-edit\n").unwrap();
        assert!(verify_preimage_matches(&root, &receipt).is_err());
        fs::write(&file_a, b"a-orig\n").unwrap();

        // Two-phase rollback aborts before mutating entry 0 when entry 1 backup is corrupt.
        let mut snap = capture_recovery_snapshot(
            &root,
            &[PathBuf::from("sandbox/a.txt"), PathBuf::from("sandbox/b.txt")],
            &snap_dir,
        )
        .unwrap();
        fs::write(&file_a, b"a-patched\n").unwrap();
        fs::write(&file_b, b"b-patched\n").unwrap();
        fs::write(snap_dir.join("entry-1.bak"), b"corrupted\n").unwrap();
        assert!(restore_recovery_snapshot(&root, &snap).is_err());
        assert_eq!(fs::read(&file_a).unwrap(), b"a-patched\n", "phase A must abort before modifying entry 0");

        // Post-task user edit refuses overwrite when post_sha256 differs.
        fs::write(snap_dir.join("entry-1.bak"), b"b-orig\n").unwrap();
        snap.entries[0].post_sha256 = Some(sha256_hex(b"a-patched\n"));
        snap.entries[1].post_sha256 = Some(sha256_hex(b"b-patched\n"));
        fs::write(&file_b, b"user-new-edit\n").unwrap();
        assert!(restore_recovery_snapshot(&root, &snap).is_err());
        assert_eq!(fs::read(&file_a).unwrap(), b"a-patched\n");
        assert_eq!(fs::read(&file_b).unwrap(), b"user-new-edit\n");

        // When post_sha256 matches, rollback restores both cleanly.
        fs::write(&file_b, b"b-patched\n").unwrap();
        restore_recovery_snapshot(&root, &snap).unwrap();
        assert_eq!(fs::read(&file_a).unwrap(), b"a-orig\n");
        assert_eq!(fs::read(&file_b).unwrap(), b"b-orig\n");
    }
}
