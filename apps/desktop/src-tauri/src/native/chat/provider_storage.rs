//! Provider Storage Contract and the first (Codex) implementation.
//!
//! The durable state base is user-level Application Support, never the
//! official installation, a temporary fixture, or the official Desktop client
//! home. Codex keeps its existing `codex-home/` + `chat-only/lease.sqlite3`
//! layout below the stable `state-v1` base.
use super::*;
use sha2::{Digest, Sha256};
use std::{
    fs::{self, DirBuilder, Metadata, Permissions},
    os::unix::fs::{DirBuilderExt, MetadataExt, PermissionsExt},
    path::{Component, Path, PathBuf},
};

extern "C" {
    fn getuid() -> u32;
}

pub(super) const STATE_VERSION: &str = "state-v1";
const CODEX_HOME_NAME: &str = "codex-home";
const CODEX_LEDGER_REL: &str = "chat-only/lease.sqlite3";
const APP_SUPPORT_REL: &str = "Library/Application Support";
const PROVIDER_CONTAINER_REL: &str = "Libravion/providers";

#[derive(Clone, Copy, Debug, Eq, PartialEq, Ord, PartialOrd)]
pub(super) enum ProviderId {
    Antigravity,
    Codex,
    DeepSeek,
    GrokBuild,
    MiniMax,
}

impl ProviderId {
    pub(super) const ALL: [Self; 5] = [
        Self::Antigravity,
        Self::Codex,
        Self::DeepSeek,
        Self::GrokBuild,
        Self::MiniMax,
    ];

    pub(super) fn slug(self) -> &'static str {
        match self {
            Self::Antigravity => "antigravity",
            Self::Codex => "codex",
            Self::DeepSeek => "deepseek",
            Self::GrokBuild => "grok-build",
            Self::MiniMax => "minimax",
        }
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub(super) struct ProviderStoragePaths {
    pub provider: ProviderId,
    pub user_home: PathBuf,
    pub app_support_root: PathBuf,
    pub providers_root: PathBuf,
    pub provider_root: PathBuf,
    pub state_base: PathBuf,
}

impl ProviderStoragePaths {
    pub(super) fn current_user(provider: ProviderId) -> Result<Self> {
        let home = std::env::var_os("HOME").ok_or("HOME 未设置")?;
        Self::for_home(Path::new(&home), provider)
    }

    pub(super) fn for_home(home: &Path, provider: ProviderId) -> Result<Self> {
        if home.as_os_str().is_empty() || !home.is_absolute() {
            return Err("用户主目录必须为非空绝对路径".into());
        }
        if home
            .components()
            .any(|c| matches!(c, Component::ParentDir))
        {
            return Err("用户主目录不得包含父目录跳转".into());
        }
        let home = home
            .canonicalize()
            .map_err(|_| "用户主目录不存在或无法规范化")?;
        let app_support_root = home.join(APP_SUPPORT_REL);
        let providers_root = app_support_root.join(PROVIDER_CONTAINER_REL);
        let provider_root = providers_root.join(provider.slug());
        let state_base = provider_root.join(STATE_VERSION);
        if provider_root.parent() != Some(providers_root.as_path())
            || state_base.parent() != Some(provider_root.as_path())
        {
            return Err("Provider 状态目录布局不合法".into());
        }
        Ok(Self {
            provider,
            user_home: home,
            app_support_root,
            providers_root,
            provider_root,
            state_base,
        })
    }

    pub(super) fn codex_home(&self) -> PathBuf {
        self.state_base.join(CODEX_HOME_NAME)
    }

    pub(super) fn ledger_path(&self) -> PathBuf {
        self.state_base.join(CODEX_LEDGER_REL)
    }
}

#[derive(Clone, Debug)]
pub(super) struct CodexPersistentState {
    pub paths: ProviderStoragePaths,
    pub home: home::ExclusiveHome,
    pub ledger_path: PathBuf,
    pub ledger_sha256: String,
    pub runtime_count: i64,
    pub approval_count: i64,
}

fn current_uid() -> u32 {
    unsafe { getuid() }
}

fn is_temporary_path(path: &Path) -> bool {
    let canonical = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    let mut roots = vec![
        PathBuf::from("/private/tmp"),
        PathBuf::from("/tmp"),
        PathBuf::from("/private/var/folders"),
        PathBuf::from("/var/folders"),
    ];
    if let Ok(temp) = std::env::temp_dir().canonicalize() {
        roots.push(temp);
    }
    roots.iter().any(|root| canonical.starts_with(root))
}

fn check_owned_dir(path: &Path, private: bool) -> Result<Metadata> {
    let meta = fs::symlink_metadata(path)?;
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return Err("状态路径不是受信任目录".into());
    }
    if meta.uid() != current_uid() {
        return Err("状态目录不属于当前用户".into());
    }
    if private {
        trust::private_dir(path)?;
    } else {
        if meta.mode() & 0o022 != 0 {
            return Err("共享 Application Support 祖先不得组/其他用户可写".into());
        }
    }
    Ok(meta)
}

fn ensure_shared_dir(path: &Path, create: bool) -> Result<()> {
    match fs::symlink_metadata(path) {
        Ok(_) => {
            check_owned_dir(path, false)?;
            Ok(())
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound && create => {
            DirBuilder::new().mode(0o700).create(path)?;
            check_owned_dir(path, false)?;
            Ok(())
        }
        Err(e) => Err(e.into()),
    }
}

fn ensure_private_dir(path: &Path, create: bool) -> Result<()> {
    match fs::symlink_metadata(path) {
        Ok(_) => {
            check_owned_dir(path, true)?;
            Ok(())
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound && create => {
            DirBuilder::new().mode(0o700).create(path)?;
            check_owned_dir(path, true)?;
            Ok(())
        }
        Err(e) => Err(e.into()),
    }
}

fn check_private_file(path: &Path) -> Result<()> {
    let meta = fs::symlink_metadata(path)?;
    if !meta.is_file()
        || meta.file_type().is_symlink()
        || meta.uid() != current_uid()
        || meta.nlink() != 1
        || meta.mode() & 0o077 != 0
    {
        return Err("状态文件权限或所有权不可信".into());
    }
    Ok(())
}

fn prepare_layout(paths: &ProviderStoragePaths) -> Result<()> {
    if paths.provider != ProviderId::Codex {
        return Err("当前仅实现 Codex Provider 状态目录".into());
    }
    // Only ancestors are shared; every state-containing directory is 0700.
    check_owned_dir(&paths.user_home, false)?;
    let mut current = paths.user_home.clone();
    for part in ["Library", "Application Support", "Libravion", "providers"] {
        current.push(part);
        ensure_shared_dir(&current, true)?;
    }
    if current != paths.providers_root {
        return Err("Provider 状态根与约定不一致".into());
    }
    for other in ProviderId::ALL {
        if other == paths.provider {
            continue;
        }
        let other_root = paths.providers_root.join(other.slug());
        if paths.provider_root == other_root
            || paths.provider_root.starts_with(&other_root)
            || other_root.starts_with(&paths.provider_root)
        {
            return Err("Provider 状态目录相互重叠".into());
        }
    }
    ensure_private_dir(&paths.provider_root, true)?;
    ensure_private_dir(&paths.state_base, true)?;
    home::validate_path(&paths.state_base, None)?;
    Ok(())
}

fn load_checked_codex_state(paths: &ProviderStoragePaths) -> Result<CodexPersistentState> {
    let ledger_path = paths.ledger_path();
    let fresh_ledger = !ledger_path.exists();
    if !fresh_ledger {
        check_private_file(&ledger_path)?;
    }
    let home = home::ExclusiveHome::prepare(&paths.state_base, None)?;
    if home.codex_home != paths.codex_home() {
        return Err("CODEX_HOME 与持久化目录契约不一致".into());
    }
    check_private_file(&home.config_path)?;
    let ledger = Ledger::open(&paths.state_base)?;
    if fresh_ledger {
        fs::set_permissions(&ledger_path, Permissions::from_mode(0o600))?;
    }
    check_private_file(&ledger_path)?;
    let runtime_count: i64 = ledger
        .db
        .query_row("SELECT COUNT(*) FROM runtime", [], |r| r.get(0))?;
    let approval_count: i64 = ledger
        .db
        .query_row("SELECT COUNT(*) FROM approval", [], |r| r.get(0))?;
    drop(ledger);
    let ledger_sha256 = sha256_file(&ledger_path)?;
    Ok(CodexPersistentState {
        paths: paths.clone(),
        home,
        ledger_path,
        ledger_sha256,
        runtime_count,
        approval_count,
    })
}

/// Create (or re-open) the governed persistent Codex state under the current
/// user's Application Support. This never starts Codex and never authenticates.
pub(super) fn prepare_current_user_codex_state() -> Result<CodexPersistentState> {
    let paths = ProviderStoragePaths::current_user(ProviderId::Codex)?;
    if is_temporary_path(&paths.state_base) {
        return Err("临时目录不得作为真实持久化认证环境".into());
    }
    prepare_layout(&paths)?;
    load_checked_codex_state(&paths)
}

/// Fixture-test constructor: creates the same contract below a caller-supplied
/// temporary home. Production CLI paths call `prepare_current_user_codex_state`.
#[cfg(test)]
pub(super) fn prepare_codex_state_at_home(home: &Path) -> Result<CodexPersistentState> {
    let paths = ProviderStoragePaths::for_home(home, ProviderId::Codex)?;
    prepare_layout(&paths)?;
    load_checked_codex_state(&paths)
}

/// Reject a path that is not the canonical user Application Support state or
/// lies below a temporary directory. Used by tests and diagnostic guards.
pub(super) fn validate_production_codex_base(base: &Path) -> Result<ProviderStoragePaths> {
    if is_temporary_path(base) {
        return Err("临时目录不得作为真实持久化认证环境".into());
    }
    let expected = ProviderStoragePaths::current_user(ProviderId::Codex)?;
    let canonical = base.canonicalize()?;
    if canonical != expected.state_base {
        return Err("不是当前用户的 Application Support Codex 持久状态目录".into());
    }
    check_owned_dir(&expected.user_home, false)?;
    check_owned_dir(&expected.provider_root, true)?;
    check_owned_dir(&expected.state_base, true)?;
    check_private_file(&expected.ledger_path())?;
    Ok(expected)
}

pub(super) fn sha256_hex(bytes: &[u8]) -> String {
    trust::hex(&Sha256::digest(bytes))
}

pub(super) fn sha256_file(path: &Path) -> Result<String> {
    Ok(sha256_hex(&fs::read(path)?))
}

/// Mirrors the fixed 0.179.0 Direct keyring account derivation:
/// `cli|first16hex(SHA256(canonical CODEX_HOME UTF-8 bytes))`.
pub(super) fn codex_keychain_account(codex_home: &Path) -> String {
    let canonical = codex_home
        .canonicalize()
        .unwrap_or_else(|_| codex_home.to_path_buf());
    let hex = sha256_hex(canonical.to_string_lossy().as_bytes());
    format!("cli|{}", &hex[..16])
}

pub(super) fn report_for_codex_state(
    state: &CodexPersistentState,
) -> Result<Value> {
    let scope = super::h1_probe::build_scope(&state.paths.state_base, &state.home)?;
    let scope_sha = sha256_hex(scope.as_bytes());
    let base_meta = fs::symlink_metadata(&state.paths.state_base)?;
    let root_meta = fs::symlink_metadata(&state.paths.provider_root)?;
    Ok(json!({
        "schema": "provider-state-v1",
        "provider": state.paths.provider.slug(),
        "userHome": state.paths.user_home,
        "stateBase": state.paths.state_base,
        "codexHome": state.home.codex_home,
        "ledgerPath": state.ledger_path,
        "configPath": state.home.config_path,
        "configSha256": state.home.config_sha256,
        "scopeJson": scope,
        "scopeSha256": scope_sha,
        "keychainService": "Codex Auth",
        "keychainAccount": codex_keychain_account(&state.home.codex_home),
        "ledgerSha256": state.ledger_sha256,
        "runtimeCount": state.runtime_count,
        "approvalCount": state.approval_count,
        "permissions": {
            "providerRootMode": format!("{:04o}", root_meta.mode() & 0o7777),
            "providerRootUid": root_meta.uid(),
            "stateBaseMode": format!("{:04o}", base_meta.mode() & 0o7777),
            "stateBaseUid": base_meta.uid(),
            "acl": "absent; trust::private_dir validated"
        }
    }))
}

#[cfg(h1_handshake_probe)]
pub(crate) fn run_cli() -> Result<()> {
    use std::os::unix::fs::OpenOptionsExt;

    let args: Vec<String> = std::env::args().collect();
    if args.get(1).map(String::as_str) != Some("--codex-state") {
        return Err("存储诊断入口必须以 --codex-state 开始".into());
    }
    let mut out: Option<PathBuf> = None;
    let mut i = 2;
    while i < args.len() {
        match args[i].as_str() {
            "--out" => {
                i += 1;
                out = Some(PathBuf::from(args.get(i).ok_or("缺少 --out 参数值")?));
            }
            other => return Err(format!("未知或未授权参数：{other}").into()),
        }
        i += 1;
    }
    let out = out.ok_or("必须提供 --out <abs-path>")?;
    if !out.is_absolute() {
        return Err("--out 必须为绝对路径".into());
    }
    if fs::symlink_metadata(&out).is_ok() {
        return Err("--out 已存在，拒绝覆盖".into());
    }
    let state = prepare_current_user_codex_state()?;
    let report = report_for_codex_state(&state)?;
    let bytes = serde_json::to_vec_pretty(&report)?;
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .custom_flags(0x20000000 | 4)
        .open(&out)?;
    use std::io::Write;
    file.write_all(&bytes)?;
    file.write_all(b"\n")?;
    file.sync_all()?;
    println!(
        "CODEX_STATE_READY base={} ledger={} ledgerSha={} scopeSha={} keychainAccount={} runtimeCount={} approvalCount={}",
        state.paths.state_base.display(),
        state.ledger_path.display(),
        state.ledger_sha256,
        report["scopeSha256"].as_str().unwrap_or("?"),
        report["keychainAccount"].as_str().unwrap_or("?"),
        state.runtime_count,
        state.approval_count
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::native::chat::{h1_probe, home, recovery, Ledger};
    use std::os::unix::fs::{symlink, PermissionsExt};

    const OLD_BOOT: &str = "11111111-1111-4111-8111-111111111111";
    const NEW_BOOT: &str = "22222222-2222-4222-8222-222222222222";

    struct TestHome(PathBuf);

    impl TestHome {
        fn new() -> Self {
            Self(crate::app_data::fixture_dir("provider-storage"))
        }
    }

    impl Drop for TestHome {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn stage<T, E: std::fmt::Display>(label: &str, result: std::result::Result<T, E>) -> Result<T> {
        result.map_err(|e| format!("{label}: {e}").into())
    }

    // The test harness runs unrelated process-spawning tests concurrently.
    // A fork may briefly share an inherited flock with the parent. Successful
    // reopen paths therefore wait briefly; intentional interlock assertions
    // below never retry.
    fn retry_lock<T>(mut operation: impl FnMut() -> Result<T>) -> Result<T> {
        for attempt in 0..200 {
            match operation() {
                Ok(value) => return Ok(value),
                Err(error)
                    if attempt < 199
                        && error.to_string().to_ascii_lowercase().contains("would block") =>
                {
                    std::thread::sleep(std::time::Duration::from_millis(5));
                }
                Err(error) => return Err(error),
            }
        }
        unreachable!()
    }

    fn prepare_settled(home: &Path) -> Result<CodexPersistentState> {
        retry_lock(|| prepare_codex_state_at_home(home))
    }

    fn open_settled(base: &Path) -> Result<Ledger> {
        retry_lock(|| Ledger::open(base))
    }

    fn seed_quarantined(
        state: &CodexPersistentState,
        boot: &str,
        pin: &str,
    ) -> Result<i64> {
        let scope = stage(
            "seed.build_scope",
            h1_probe::build_scope(&state.paths.state_base, &state.home),
        )?;
        let ledger = stage(
            "seed.open",
            open_settled(&state.paths.state_base),
        )?;
        ledger.db.execute(
            "INSERT OR REPLACE INTO approval(id,pin,approved_at,approver) VALUES(1,?,unixepoch(),'storage-test')",
            [pin],
        )?;
        let generation = stage("seed.begin", ledger.begin(boot, pin, &scope))?;
        stage(
            "seed.quarantine",
            ledger.quarantine(generation, "HELPER_SCOPE_UNCONFIRMED"),
        )?;
        stage("seed.runtime", ledger.db.execute(
            "UPDATE runtime SET root='WAIT:0',grp='EMPTY_OBSERVED',descendants='UNKNOWN',pipes=1,pid=4242,pgid=4242 WHERE generation=?1",
            [generation],
        ).map(|_| ()))?;
        stage("seed.request", ledger.db.execute(
            "INSERT INTO request(generation,id,thread,turn,business) VALUES(?1,'storage-history','thread-1','turn-1','UNKNOWN')",
            [generation],
        ).map(|_| ()))?;
        Ok(generation)
    }

    #[test]
    fn provider_storage_creates_reopens_private_layout_and_stable_scope() -> Result<()> {
        let t = TestHome::new();
        let first = prepare_settled(&t.0)?;
        assert_eq!(first.paths.provider, ProviderId::Codex);
        assert_eq!(
            first.paths.state_base,
            t.0.join("Library/Application Support/Libravion/providers/codex/state-v1")
        );
        assert_eq!(first.home.codex_home, first.paths.codex_home());
        assert!(first.home.sqlite_home.is_dir());
        assert!(first.home.log_dir.is_dir());
        assert!(first.home.tmp_dir.is_dir());
        assert!(first.ledger_path.is_file());
        assert!(!first.home.codex_home.join("auth.json").exists());
        assert_eq!(first.runtime_count, 0);
        assert_eq!(first.approval_count, 0);
        assert_eq!(fs::metadata(&first.paths.provider_root)?.mode() & 0o777, 0o700);
        assert_eq!(fs::metadata(&first.paths.state_base)?.mode() & 0o777, 0o700);
        assert_eq!(fs::metadata(&first.paths.state_base)?.uid(), current_uid());
        assert_eq!(fs::metadata(&first.home.config_path)?.mode() & 0o077, 0);
        assert_eq!(fs::metadata(&first.ledger_path)?.mode() & 0o077, 0);

        let scope = h1_probe::build_scope(&first.paths.state_base, &first.home)?;
        let parsed: Value = serde_json::from_str(&scope)?;
        assert_eq!(parsed["home"].as_str(), first.paths.state_base.to_str());
        assert_eq!(parsed["codexHome"].as_str(), first.home.codex_home.to_str());
        assert_eq!(parsed["credentialsStore"], "keyring");
        assert_eq!(parsed["configSha256"].as_str(), Some(first.home.config_sha256.as_str()));

        let second = prepare_settled(&t.0)?;
        assert_eq!(second.paths.state_base, first.paths.state_base);
        assert_eq!(second.home.config_sha256, first.home.config_sha256);
        assert_eq!(second.ledger_sha256, first.ledger_sha256);
        assert_eq!(second.runtime_count, 0);
        assert_eq!(second.approval_count, 0);
        assert_eq!(
            h1_probe::build_scope(&second.paths.state_base, &second.home)?,
            scope
        );
        Ok(())
    }

    #[test]
    fn provider_storage_provider_paths_are_disjoint() -> Result<()> {
        let t = TestHome::new();
        let codex = prepare_settled(&t.0)?;
        for (i, provider) in ProviderId::ALL.iter().enumerate() {
            let layout = ProviderStoragePaths::for_home(&t.0, *provider)?;
            assert_eq!(layout.provider_root.parent(), Some(layout.providers_root.as_path()));
            assert_eq!(layout.state_base.parent(), Some(layout.provider_root.as_path()));
            for other in ProviderId::ALL.iter().skip(i + 1) {
                let other = ProviderStoragePaths::for_home(&t.0, *other)?;
                assert_ne!(layout.provider_root, other.provider_root);
                assert_ne!(layout.state_base, other.state_base);
                assert!(!layout.state_base.starts_with(&other.provider_root));
                assert!(!other.state_base.starts_with(&layout.provider_root));
            }
            if *provider != ProviderId::Codex {
                assert!(!layout.provider_root.exists());
            }
        }
        assert!(codex.paths.provider_root.is_dir());
        assert!(!codex.paths.providers_root.join("minimax").exists());
        assert!(!codex.paths.providers_root.join("deepseek").exists());
        assert!(!codex.paths.providers_root.join("grok-build").exists());
        assert!(!codex.paths.providers_root.join("antigravity").exists());
        assert!(ProviderStoragePaths::for_home(Path::new("relative-home"), ProviderId::Codex).is_err());
        assert!(ProviderStoragePaths::for_home(Path::new("/private/tmp/../private/tmp"), ProviderId::Codex).is_err());
        Ok(())
    }

    #[test]
    fn provider_storage_rejects_insecure_permissions_and_symlinks() -> Result<()> {
        let t = TestHome::new();
        let state = prepare_settled(&t.0)?;
        fs::set_permissions(&state.paths.state_base, Permissions::from_mode(0o755))?;
        assert!(prepare_codex_state_at_home(&t.0).is_err());
        fs::set_permissions(&state.paths.state_base, Permissions::from_mode(0o700))?;
        let acl = std::process::Command::new("/bin/chmod")
            .args(["+a", "everyone deny delete"])
            .arg(&state.paths.state_base)
            .status()?;
        assert!(acl.success());
        assert!(prepare_codex_state_at_home(&t.0).is_err());
        let clear_acl = std::process::Command::new("/bin/chmod")
            .arg("-N")
            .arg(&state.paths.state_base)
            .status()?;
        assert!(clear_acl.success());
        assert!(prepare_settled(&t.0).is_ok());

        let t2 = TestHome::new();
        let providers = t2.0.join("Library/Application Support/Libravion/providers");
        fs::create_dir_all(&providers)?;
        let target = t2.0.join("codex-target");
        fs::create_dir(&target)?;
        fs::set_permissions(&target, Permissions::from_mode(0o700))?;
        symlink(&target, providers.join("codex"))?;
        assert!(prepare_codex_state_at_home(&t2.0).is_err());
        Ok(())
    }

    #[test]
    fn provider_storage_rejects_official_desktop_overlap() -> Result<()> {
        let home = PathBuf::from(std::env::var_os("HOME").ok_or("HOME 未设置")?);
        let app_support = home.join("Library/Application Support");
        let forbidden = home::default_desktop_homes();
        for name in ["Codex", "OpenAI", "com.openai.codex", "com.openai.codex.installer", "ChatGPT"] {
            let candidate = app_support.join(name);
            assert!(forbidden.iter().any(|f| f == &candidate));
            if candidate.is_dir() {
                assert!(home::validate_path(&candidate, None).is_err(), "{name}");
            }
        }
        Ok(())
    }

    #[test]
    fn provider_storage_rejects_temporary_path_as_real_state() -> Result<()> {
        let t = TestHome::new();
        let state = prepare_settled(&t.0)?;
        assert!(validate_production_codex_base(&state.paths.state_base).is_err());
        assert!(validate_production_codex_base(Path::new("/private/tmp/libravion-h2-auth-002")).is_err());
        let current = ProviderStoragePaths::current_user(ProviderId::Codex)?;
        assert!(current.state_base.starts_with(
            current.user_home.join("Library/Application Support/Libravion/providers/codex")
        ));
        assert!(!is_temporary_path(&current.state_base));
        Ok(())
    }

    #[test]
    fn provider_storage_reopens_ledger_history_and_keeps_generation_rules() -> Result<()> {
        let t = TestHome::new();
        let state = stage("initial.prepare", prepare_settled(&t.0))?;
        let held = stage("held.open", open_settled(&state.paths.state_base))?;
        assert!(prepare_codex_state_at_home(&t.0).is_err());
        drop(held);

        let pin = "storage-test-pin";
        let generation = stage("seed", seed_quarantined(&state, OLD_BOOT, pin))?;
        let history_sha = stage("history.sha", sha256_file(&state.ledger_path))?;
        let reopened = stage("reopen.prepare", prepare_settled(&t.0))?;
        assert_eq!(reopened.runtime_count, 1);
        assert_eq!(reopened.approval_count, 1);
        assert_eq!(reopened.ledger_sha256, history_sha);

        let ledger = stage("reopen.open", open_settled(&state.paths.state_base))?;
        let lease: String = ledger
            .db
            .query_row("SELECT lease FROM runtime WHERE generation=?1", [generation], |r| r.get(0))?;
        assert_eq!(lease, "QUARANTINED");
        let integrity: String = ledger.db.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
        assert_eq!(integrity, "ok");
        let business: String = ledger.db.query_row(
            "SELECT business FROM request WHERE generation=?1 AND id='storage-history'",
            [generation],
            |r| r.get(0),
        )?;
        assert_eq!(business, "UNKNOWN");
        assert!(ledger.idle().is_err());
        let scope = stage(
            "reopen.build_scope",
            h1_probe::build_scope(&state.paths.state_base, &state.home),
        )?;
        assert!(ledger.begin(NEW_BOOT, pin, &scope).is_err());
        Ok(())
    }

    #[test]
    fn provider_storage_state_works_with_verified_reboot_recovery() -> Result<()> {
        let t = TestHome::new();
        let state = stage("recovery.initial", prepare_settled(&t.0))?;
        // A conforming policy-3 decision pin. The recovery gate compares the
        // stored pin with the current one, so a synthetic pin has to carry
        // the frozen key set.
        let pin = r#"{"archiveSha256":"","arch":"arm64","files":[],"path":"/private/tmp/storage-recovery-pin","policy":3,"provider":"codex","root":"/private/tmp/storage-recovery-pin","source":"synthetic","version":"0.179.0"}"#;
        let generation = stage(
            "recovery.seed",
            seed_quarantined(&state, OLD_BOOT, pin),
        )?;
        let scope = stage(
            "recovery.build_scope",
            h1_probe::build_scope(&state.paths.state_base, &state.home),
        )?;
        let request = recovery::RecoveryRequest {
            base: state.paths.state_base.clone(),
            expected_generation: generation,
            expected_scope_sha256: sha256_hex(scope.as_bytes()),
            expected_ledger_sha256: stage(
                "recovery.ledger_sha",
                sha256_file(&state.ledger_path),
            )?,
        };
        let outcome = stage(
            "recovery.run",
            retry_lock(|| recovery::recover_for_test(&request, NEW_BOOT, pin)),
        )?;
        assert_eq!(outcome.outcome, "recovered");
        assert_eq!(outcome.lease_after, "RECOVERED_BY_VERIFIED_REBOOT");

        let reopened = stage(
            "recovery.reopen.prepare",
            prepare_settled(&t.0),
        )?;
        assert_eq!(reopened.runtime_count, 1);
        assert_eq!(reopened.approval_count, 1);
        let ledger = stage(
            "recovery.reopen.open",
            open_settled(&state.paths.state_base),
        )?;
        let lease: String = ledger
            .db
            .query_row("SELECT lease FROM runtime WHERE generation=?1", [generation], |r| r.get(0))?;
        assert_eq!(lease, "RECOVERED_BY_VERIFIED_REBOOT");
        let new_boot: String = ledger.db.query_row(
            "SELECT new_boot FROM recovery WHERE generation=?1",
            [generation],
            |r| r.get(0),
        )?;
        assert_eq!(new_boot, NEW_BOOT);
        assert!(ledger.idle().is_ok());
        Ok(())
    }

    #[test]
    fn provider_storage_keychain_namespace_is_stable_and_distinct() -> Result<()> {
        let t = TestHome::new();
        let state = prepare_settled(&t.0)?;
        let account = codex_keychain_account(&state.home.codex_home);
        assert_eq!(account, codex_keychain_account(&state.paths.codex_home()));
        let canonical = state.home.codex_home.canonicalize()?.to_string_lossy().into_owned();
        let digest = sha256_hex(canonical.as_bytes());
        assert_eq!(account, format!("cli|{}", &digest[..16]));
        assert_ne!(account, "cli|ad44d725a907f92b");
        assert_eq!(
            codex_keychain_account(Path::new("/private/tmp/libravion-h2-auth-002/codex-home")),
            "cli|ad44d725a907f92b"
        );
        let home = PathBuf::from(std::env::var_os("HOME").ok_or("HOME 未设置")?);
        assert_ne!(account, codex_keychain_account(&home.join(".codex")));
        let other = ProviderStoragePaths::for_home(&t.0, ProviderId::MiniMax)?;
        assert_ne!(account, codex_keychain_account(&other.codex_home()));
        Ok(())
    }

    #[test]
    fn provider_storage_does_not_reuse_old_h2_or_desktop_domain() -> Result<()> {
        let old = Path::new("/private/tmp/libravion-h2-auth-002");
        assert!(validate_production_codex_base(old).is_err());
        let current = ProviderStoragePaths::current_user(ProviderId::Codex)?;
        assert_ne!(current.state_base, old);
        assert!(!current.state_base.starts_with("/private/tmp"));
        Ok(())
    }
}
