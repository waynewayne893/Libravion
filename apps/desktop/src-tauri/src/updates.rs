//! In-place updates for the installed Windows application.
//!
//! Distribution uses only GitHub Releases. Stable and Preview are selected by
//! the SemVer tag and GitHub's prerelease flag; the actual manifest and
//! installer are handled by Tauri's official updater plugin, which verifies
//! the Minisign signature and the signed version before install. This module
//! adds the product-specific pieces around it: durable channel choice, task
//! admission/update gate, pre-update data snapshots, rollback eligibility,
//! startup recovery and bounded cleanup.

use crate::app_data::AppData;
use crate::store::Store;
use semver::Version;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};
use std::str::FromStr;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::AppHandle;
use tauri_plugin_updater::{Update, UpdaterExt};
use url::Url;

pub const RELEASE_REPO: &str = "waynewayne893/Libravion";
const STATE_SCHEMA: u32 = 1;
const MANIFEST_ASSET: &str = "latest.json";
const UPDATE_TIMEOUT: Duration = Duration::from_secs(600);
const RELEASES_TIMEOUT: Duration = Duration::from_secs(25);
const MAX_NOTES_CHARS: usize = 12_000;
const SNAPSHOT_SCHEMA: u32 = 1;

fn schema_one() -> u32 {
    1
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

fn now_millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}

/// Compile-time source identity. Release CI sets `LIBRAVION_BUILD_SHA` to the
/// checked-out 40-hex commit. Developer builds deliberately do not guess.
pub fn build_commit() -> String {
    option_env!("LIBRAVION_BUILD_SHA")
        .map(str::trim)
        .map(str::to_ascii_lowercase)
        .filter(|sha| is_lower_hex(sha, 40))
        .unwrap_or_else(|| "unrecorded".into())
}

/// Public key is injected at build time, never fetched with the manifest.
/// An empty value leaves updates fail-closed instead of trusting unsigned data.
pub fn configured_pubkey() -> String {
    option_env!("LIBRAVION_UPDATER_PUBKEY")
        .unwrap_or("")
        .trim()
        .to_owned()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Channel {
    #[default]
    Stable,
    Preview,
}

impl Channel {
    pub fn parse(value: &str) -> Result<Self, String> {
        match value.trim().to_ascii_lowercase().as_str() {
            "stable" => Ok(Self::Stable),
            "preview" => Ok(Self::Preview),
            _ => Err("未知更新通道".into()),
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Stable => "stable",
            Self::Preview => "preview",
        }
    }
}

impl FromStr for Channel {
    type Err = String;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        Self::parse(s)
    }
}

pub fn version_allowed_for_channel(version: &Version, channel: Channel) -> bool {
    if !version.build.is_empty() {
        return false;
    }
    match channel {
        Channel::Stable => version.pre.is_empty(),
        Channel::Preview => {
            let mut parts = version.pre.as_str().split('.');
            matches!(
                (parts.next(), parts.next(), parts.next()),
                (Some("preview"), Some(number), None)
                    if !number.is_empty() && number.chars().all(|c| c.is_ascii_digit())
            )
        }
    }
}

#[cfg(test)]
pub fn validate_channel_version(raw: &str, channel: Channel) -> Result<Version, String> {
    let version = Version::parse(raw.trim()).map_err(|_| "版本号不是有效的 SemVer".to_owned())?;
    if !version_allowed_for_channel(&version, channel) {
        return Err(match channel {
            Channel::Stable => "Stable 版本必须是无预发布后缀的 X.Y.Z".into(),
            Channel::Preview => "Preview 版本必须是 X.Y.Z-preview.N".into(),
        });
    }
    Ok(version)
}

fn is_lower_hex(value: &str, len: usize) -> bool {
    value.len() == len && value.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(64);
    for byte in digest {
        out.push_str(&format!("{byte:02x}"));
    }
    out
}

fn clipped_notes(notes: Option<String>) -> String {
    let notes = notes.unwrap_or_default();
    let mut clipped = notes.chars().take(MAX_NOTES_CHARS).collect::<String>();
    if notes.chars().count() > MAX_NOTES_CHARS {
        clipped.push_str("\n…");
    }
    clipped
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Settings {
    #[serde(default = "schema_one")]
    schema: u32,
    #[serde(default)]
    channel: Channel,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            schema: STATE_SCHEMA,
            channel: Channel::Stable,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Pending {
    /// `install` or `rollback`.
    kind: String,
    from_version: String,
    to_version: String,
    snapshot: String,
    started_at: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    /// updated | rolled_back | install_not_applied | rollback_not_applied |
    /// startup_recovered | indeterminate.
    pub kind: String,
    pub from_version: Option<String>,
    pub to_version: Option<String>,
    pub at: u64,
    pub detail: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct State {
    #[serde(default = "schema_one")]
    schema: u32,
    #[serde(default)]
    last_good_version: Option<String>,
    #[serde(default)]
    previous_good_version: Option<String>,
    #[serde(default)]
    pending: Option<Pending>,
    #[serde(default)]
    last_outcome: Option<Outcome>,
    #[serde(default)]
    last_db_user_version: Option<u32>,
}

impl Default for State {
    fn default() -> Self {
        Self {
            schema: STATE_SCHEMA,
            last_good_version: None,
            previous_good_version: None,
            pending: None,
            last_outcome: None,
            last_db_user_version: None,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RollbackView {
    pub available: bool,
    pub target_version: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusView {
    pub schema_version: u32,
    pub current_version: String,
    pub current_commit: String,
    pub channel: Channel,
    pub signing_configured: bool,
    pub rollback: RollbackView,
    pub last_outcome: Option<Outcome>,
    pub updating: bool,
    pub warning: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub version: String,
    pub channel: Channel,
    pub commit: String,
    pub notes: String,
    pub published_at: Option<String>,
    pub schema_version: u32,
    pub sha256: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckResult {
    pub status: String,
    pub channel: Channel,
    pub current_version: String,
    pub current_commit: String,
    pub checked_at: u64,
    pub latest_version: Option<String>,
    pub update: Option<UpdateInfo>,
    pub message: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct GithubAsset {
    pub name: String,
    pub browser_download_url: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct GithubRelease {
    pub tag_name: String,
    #[serde(default)]
    pub draft: bool,
    #[serde(default)]
    pub prerelease: bool,
    #[serde(default)]
    pub published_at: Option<String>,
    #[serde(default)]
    pub html_url: Option<String>,
    #[serde(default)]
    pub body: Option<String>,
    #[serde(default)]
    pub assets: Vec<GithubAsset>,
}

fn release_version(release: &GithubRelease) -> Option<Version> {
    release
        .tag_name
        .strip_prefix('v')
        .and_then(|value| Version::parse(value).ok())
}

fn release_channel(release: &GithubRelease) -> Option<Channel> {
    let version = release_version(release)?;
    if !version.build.is_empty() {
        return None;
    }
    if version.pre.is_empty() {
        (!release.prerelease).then_some(Channel::Stable)
    } else if version.pre.starts_with("preview.") {
        release.prerelease.then_some(Channel::Preview)
    } else {
        None
    }
}

fn has_manifest_asset(release: &GithubRelease) -> bool {
    release.assets.iter().any(|asset| asset.name == MANIFEST_ASSET)
}

pub fn select_release<'a>(releases: &'a [GithubRelease], channel: Channel) -> Option<&'a GithubRelease> {
    releases
        .iter()
        .filter(|release| {
            !release.draft
                && release_channel(release) == Some(channel)
                && release
                    .tag_name
                    .strip_prefix('v')
                    .and_then(|value| Version::parse(value).ok())
                    .is_some_and(|version| version_allowed_for_channel(&version, channel))
                && has_manifest_asset(release)
        })
        .filter_map(|release| release_version(release).map(|version| (version, release)))
        .max_by(|a, b| a.0.cmp(&b.0))
        .map(|(_, release)| release)
}

fn find_exact_release<'a>(releases: &'a [GithubRelease], version: &Version) -> Option<&'a GithubRelease> {
    releases.iter().find(|release| {
        !release.draft
            && release_version(release).as_ref() == Some(version)
            && release_channel(release).is_some()
            && has_manifest_asset(release)
    })
}

fn manifest_url(release: &GithubRelease) -> Result<Url, String> {
    let expected = format!(
        "https://github.com/{}/releases/download/{}/latest.json",
        RELEASE_REPO, release.tag_name
    );
    let asset = release
        .assets
        .iter()
        .find(|asset| asset.name == MANIFEST_ASSET)
        .ok_or_else(|| "发布缺少 latest.json 更新清单".to_owned())?;
    if asset.browser_download_url != expected {
        return Err("更新清单地址与仓库发布约定不一致".into());
    }
    Url::parse(&expected).map_err(|_| "更新清单地址无效".into())
}

fn validate_download_url(url: &Url, tag: &str) -> Result<(), String> {
    let expected_prefix = format!("/{}/releases/download/{tag}/", RELEASE_REPO);
    if url.scheme() != "https"
        || url.host_str() != Some("github.com")
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || !url.path().starts_with(&expected_prefix)
    {
        return Err("更新包下载地址不在本仓库的 GitHub Release 内".into());
    }
    let file = &url.path()[expected_prefix.len()..];
    if file.is_empty()
        || !file.ends_with(".exe")
        || file.contains('/')
        || !file.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
    {
        return Err("更新包文件名无效".into());
    }
    Ok(())
}

fn parse_manifest_meta(
    raw: &Value,
    announced: &str,
    expected_channel: Channel,
) -> Result<UpdateInfo, String> {
    if raw.get("version").and_then(Value::as_str) != Some(announced) {
        return Err("更新清单版本身份不一致".into());
    }
    let channel = raw
        .get("channel")
        .and_then(Value::as_str)
        .ok_or_else(|| "更新清单缺少通道标识".to_owned())
        .and_then(Channel::parse)?;
    if channel != expected_channel {
        return Err("更新清单通道与当前通道不一致".into());
    }
    let commit = raw
        .get("commit")
        .and_then(Value::as_str)
        .map(str::to_ascii_lowercase)
        .filter(|value| is_lower_hex(value, 40))
        .ok_or_else(|| "更新清单缺少有效的 40 位 Commit SHA".to_owned())?;
    let sha256 = raw
        .get("sha256")
        .and_then(Value::as_str)
        .map(str::to_ascii_lowercase)
        .filter(|value| is_lower_hex(value, 64))
        .ok_or_else(|| "更新清单缺少有效的 SHA-256".to_owned())?;
    let schema_version = raw
        .get("schemaVersion")
        .and_then(Value::as_u64)
        .and_then(|value| u32::try_from(value).ok())
        .filter(|value| *value > 0)
        .ok_or_else(|| "更新清单缺少数据库 schemaVersion".to_owned())?;
    let notes = raw
        .get("notes")
        .and_then(Value::as_str)
        .map(str::to_owned);
    Ok(UpdateInfo {
        version: announced.to_owned(),
        channel,
        commit,
        notes: clipped_notes(notes),
        published_at: raw.get("pub_date").and_then(Value::as_str).map(str::to_owned),
        schema_version,
        sha256,
    })
}

fn fetch_releases(repo: &str) -> Result<Vec<GithubRelease>, String> {
    let client = reqwest::blocking::Client::builder()
        .timeout(RELEASES_TIMEOUT)
        .user_agent(format!("Libravion-Updater/{}", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|_| "无法创建更新检查客户端".to_owned())?;
    let response = client
        .get(format!(
            "https://api.github.com/repos/{repo}/releases?per_page=100"
        ))
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .send()
        .map_err(|_| "无法连接 GitHub Releases 检查更新".to_owned())?;
    let status = response.status();
    if !status.is_success() {
        return Err(if status.as_u16() == 403 || status.as_u16() == 429 {
            "GitHub API 暂时限制请求，请稍后再检查更新".into()
        } else {
            format!("GitHub Releases 返回状态 {}", status.as_u16())
        });
    }
    response
        .json::<Vec<GithubRelease>>()
        .map_err(|_| "GitHub Releases 响应格式无效".into())
}

fn updater_error(error: impl std::fmt::Display) -> String {
    format!("更新校验失败：{error}")
}

fn build_updater(
    app: &AppHandle,
    endpoint: Url,
    rollback_to: Option<Version>,
) -> Result<tauri_plugin_updater::Updater, String> {
    let pubkey = configured_pubkey();
    if pubkey.is_empty() {
        return Err("更新签名公钥未配置，已拒绝检查更新".into());
    }
    let mut builder = app
        .updater_builder()
        .endpoints(vec![endpoint])
        .map_err(updater_error)?
        .timeout(UPDATE_TIMEOUT)
        .pubkey(pubkey);
    if let Some(target) = rollback_to {
        builder = builder.version_comparator(move |_current, remote| remote.version == target);
    }
    builder.build().map_err(updater_error)
}

#[derive(Clone)]
struct Candidate {
    channel: Channel,
    update: Update,
    info: UpdateInfo,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Phase {
    Idle,
    Updating,
}

struct Inner {
    phase: Phase,
    active_operations: usize,
    candidate: Option<Candidate>,
    settings: Settings,
    state: State,
    warning: Option<String>,
}

pub struct Service {
    workspace_dir: PathBuf,
    updater_dir: PathBuf,
    current_version: Version,
    current_label: String,
    inner: Mutex<Inner>,
}

pub struct UpdateHold {
    service: Arc<Service>,
}

impl Drop for UpdateHold {
    fn drop(&mut self) {
        if let Ok(mut inner) = self.service.inner.lock() {
            if inner.phase == Phase::Updating {
                inner.phase = Phase::Idle;
            }
        }
    }
}

pub struct AgentOperationGuard {
    service: Arc<Service>,
}

impl Drop for AgentOperationGuard {
    fn drop(&mut self) {
        if let Ok(mut inner) = self.service.inner.lock() {
            inner.active_operations = inner.active_operations.saturating_sub(1);
        }
    }
}

fn settings_path(updater_dir: &Path) -> PathBuf {
    updater_dir.join("settings.json")
}

fn state_path(updater_dir: &Path) -> PathBuf {
    updater_dir.join("state.json")
}

fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path.parent().ok_or_else(|| "写入路径缺少父目录".to_owned())?;
    fs::create_dir_all(parent).map_err(|e| format!("创建目录失败：{e}"))?;
    let tmp = parent.join(format!(
        ".{}.tmp-{}",
        path.file_name().and_then(|v| v.to_str()).unwrap_or("state"),
        std::process::id()
    ));
    let mut file = fs::File::create(&tmp).map_err(|e| format!("创建临时文件失败：{e}"))?;
    use std::io::Write;
    file.write_all(bytes)
        .and_then(|_| file.sync_all())
        .map_err(|e| {
            let _ = fs::remove_file(&tmp);
            format!("写入临时文件失败：{e}")
        })?;
    drop(file);
    fs::rename(&tmp, path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("替换状态文件失败：{e}")
    })
}

fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(value).map_err(|e| format!("序列化失败：{e}"))?;
    write_atomic(path, &bytes)
}

fn quarantine(path: &Path, label: &str) -> Option<String> {
    let name = path.file_name().and_then(|v| v.to_str()).unwrap_or("state.json");
    let backup = path.with_file_name(format!("{name}.corrupt-{}", now_secs()));
    match fs::rename(path, &backup) {
        Ok(()) => Some(format!("{label}文件无法解析，已保留原文件为 {} 并恢复默认值", backup.display())),
        Err(_) => Some(format!("{label}文件无法解析，且未能保留损坏副本")),
    }
}

fn load_settings(path: &Path) -> (Settings, Option<String>) {
    match fs::read(path) {
        Ok(bytes) => match serde_json::from_slice::<Settings>(&bytes) {
            Ok(settings) if settings.schema == STATE_SCHEMA => (settings, None),
            _ => {
                let warning = quarantine(path, "更新通道设置");
                (Settings::default(), warning)
            }
        },
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => (Settings::default(), None),
        Err(error) => (
            Settings::default(),
            Some(format!("读取更新设置失败，已使用 Stable：{error}")),
        ),
    }
}

fn load_state(path: &Path) -> (State, Option<String>) {
    match fs::read(path) {
        Ok(bytes) => match serde_json::from_slice::<State>(&bytes) {
            Ok(state) if state.schema == STATE_SCHEMA => (state, None),
            _ => {
                let warning = quarantine(path, "更新状态");
                (State::default(), warning)
            }
        },
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => (State::default(), None),
        Err(error) => (
            State::default(),
            Some(format!("读取更新状态失败：{error}")),
        ),
    }
}

fn merge_warning(a: Option<String>, b: Option<String>) -> Option<String> {
    match (a, b) {
        (Some(x), Some(y)) => Some(format!("{x}；{y}")),
        (Some(x), None) => Some(x),
        (None, Some(y)) => Some(y),
        (None, None) => None,
    }
}

impl Service {
    pub fn load(data: &AppData, current_version: &str) -> Result<Arc<Self>, String> {
        let parsed_version =
            Version::parse(current_version).map_err(|_| "应用版本号无效".to_owned())?;
        let updater_dir = data.data_root.join("updater");
        fs::create_dir_all(&updater_dir).map_err(|e| format!("创建更新目录失败：{e}"))?;
        let (settings, warning_a) = load_settings(&settings_path(&updater_dir));
        let (state, warning_b) = load_state(&state_path(&updater_dir));
        Ok(Arc::new(Self {
            workspace_dir: data.workspace_dir.clone(),
            updater_dir,
            current_version: parsed_version,
            current_label: current_version.to_owned(),
            inner: Mutex::new(Inner {
                phase: Phase::Idle,
                active_operations: 0,
                candidate: None,
                settings,
                state,
                warning: merge_warning(warning_a, warning_b),
            }),
        }))
    }

    pub fn current_version(&self) -> &str {
        &self.current_label
    }

    #[cfg(test)]
    pub fn channel(&self) -> Result<Channel, String> {
        self.inner
            .lock()
            .map(|inner| inner.settings.channel)
            .map_err(|_| "更新状态已锁定".into())
    }

    pub fn status(&self) -> StatusView {
        let inner = self.inner.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let target = inner
            .state
            .previous_good_version
            .clone()
            .filter(|version| version != &self.current_label);
        StatusView {
            schema_version: STATE_SCHEMA,
            current_version: self.current_label.clone(),
            current_commit: build_commit(),
            channel: inner.settings.channel,
            signing_configured: !configured_pubkey().is_empty(),
            rollback: RollbackView {
                available: target.is_some(),
                target_version: target,
            },
            last_outcome: inner.state.last_outcome.clone(),
            updating: inner.phase != Phase::Idle,
            warning: inner.warning.clone(),
        }
    }

    pub fn set_channel(&self, channel: Channel) -> Result<StatusView, String> {
        let mut inner = self.inner.lock().map_err(|_| "更新状态已锁定".to_owned())?;
        if inner.phase != Phase::Idle {
            return Err("更新处理中，不能切换通道".into());
        }
        inner.settings.channel = channel;
        inner.candidate = None;
        let settings = inner.settings.clone();
        drop(inner);
        write_json(&settings_path(&self.updater_dir), &settings)?;
        Ok(self.status())
    }

    /// Called by every path that can start, resume or advance an Agent task.
    /// It holds only a short admission slot; the actual long-running task is
    /// observed by the backend task probe before an update takes the gate.
    pub fn begin_agent_operation(self: &Arc<Self>) -> Result<AgentOperationGuard, String> {
        let mut inner = self.inner.lock().map_err(|_| "更新状态已锁定".to_owned())?;
        if inner.phase != Phase::Idle {
            return Err("Libravion 正在下载或安装更新，请稍后再启动或继续 Agent 任务".into());
        }
        inner.active_operations += 1;
        drop(inner);
        Ok(AgentOperationGuard {
            service: Arc::clone(self),
        })
    }

    /// Atomically close new Agent admissions. The caller must probe live tasks
    /// and immediately drop this hold if any are still running.
    pub fn acquire_update_hold(self: &Arc<Self>) -> Result<UpdateHold, String> {
        let mut inner = self.inner.lock().map_err(|_| "更新状态已锁定".to_owned())?;
        if inner.phase != Phase::Idle {
            return Err("已有更新操作正在进行".into());
        }
        if inner.active_operations > 0 {
            return Err("仍有 Agent 请求正在处理，请稍候再更新".into());
        }
        inner.phase = Phase::Updating;
        drop(inner);
        Ok(UpdateHold {
            service: Arc::clone(self),
        })
    }

    pub fn check_preflight(&self) -> Result<(), String> {
        let inner = self.inner.lock().map_err(|_| "更新状态已锁定".to_owned())?;
        if inner.phase != Phase::Idle {
            return Err("已有更新操作正在进行".into());
        }
        drop(inner);
        if configured_pubkey().is_empty() {
            return Err("本机构建未配置更新签名公钥，无法检查更新".into());
        }
        Ok(())
    }

    fn check_result(
        &self,
        channel: Channel,
        status: &str,
        latest_version: Option<String>,
        update: Option<UpdateInfo>,
        message: Option<String>,
    ) -> CheckResult {
        CheckResult {
            status: status.to_owned(),
            channel,
            current_version: self.current_label.clone(),
            current_commit: build_commit(),
            checked_at: now_secs(),
            latest_version,
            update,
            message,
        }
    }

    fn clear_candidate(&self) {
        if let Ok(mut inner) = self.inner.lock() {
            inner.candidate = None;
        }
    }

    pub async fn check_update(self: &Arc<Self>, app: &AppHandle, channel: Channel) -> CheckResult {
        if let Err(message) = self.check_preflight() {
            return self.check_result(channel, "blocked", None, None, Some(message));
        }
        self.clear_candidate();
        let fetched = tauri::async_runtime::spawn_blocking(move || fetch_releases(RELEASE_REPO)).await;
        let releases = match fetched {
            Ok(Ok(releases)) => releases,
            Ok(Err(message)) => {
                return self.check_result(channel, "error", None, None, Some(message));
            }
            Err(_) => {
                return self.check_result(
                    channel,
                    "error",
                    None,
                    None,
                    Some("检查更新任务中断".into()),
                );
            }
        };
        let Some(release) = select_release(&releases, channel) else {
            return self.check_result(
                channel,
                "up_to_date",
                None,
                None,
                Some("该通道尚无已发布的正式更新清单。".into()),
            );
        };
        let Some(version) = release_version(release) else {
            return self.check_result(channel, "error", None, None, Some("发布版本标签无效".into()));
        };
        let latest = Some(version.to_string());
        if version <= self.current_version {
            let message = if version == self.current_version {
                "当前已是最新版本。".to_owned()
            } else {
                format!(
                    "当前版本高于 {} 通道最新发布版本，已暂停降级更新。",
                    channel.as_str()
                )
            };
            return self.check_result(channel, "up_to_date", latest, None, Some(message));
        }
        let endpoint = match manifest_url(release) {
            Ok(url) => url,
            Err(message) => return self.check_result(channel, "error", latest, None, Some(message)),
        };
        let updater = match build_updater(app, endpoint, None) {
            Ok(updater) => updater,
            Err(message) => return self.check_result(channel, "error", latest, None, Some(message)),
        };
        let update = match updater.check().await {
            Ok(Some(update)) => update,
            Ok(None) => {
                return self.check_result(
                    channel,
                    "up_to_date",
                    latest,
                    None,
                    Some("当前已是最新版本。".into()),
                );
            }
            Err(error) => {
                return self.check_result(
                    channel,
                    "error",
                    latest,
                    None,
                    Some(updater_error(error)),
                );
            }
        };
        if let Err(message) = validate_download_url(&update.download_url, &release.tag_name) {
            return self.check_result(channel, "error", latest, None, Some(message));
        }
        let mut info = match parse_manifest_meta(&update.raw_json, &update.version, channel) {
            Ok(info) => info,
            Err(message) => return self.check_result(channel, "error", latest, None, Some(message)),
        };
        if info.published_at.is_none() {
            info.published_at = release.published_at.clone();
        }
        {
            let mut inner = self.inner.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
            if inner.phase != Phase::Idle {
                return self.check_result(
                    channel,
                    "blocked",
                    latest,
                    None,
                    Some("已有更新操作正在进行".into()),
                );
            }
            inner.candidate = Some(Candidate {
                channel,
                update,
                info: info.clone(),
            });
        }
        self.check_result(channel, "available", latest, Some(info), None)
    }

    pub fn candidate_for(
        &self,
        channel: Channel,
        version: &str,
    ) -> Result<(Update, UpdateInfo), String> {
        let inner = self.inner.lock().map_err(|_| "更新状态已锁定".to_owned())?;
        let candidate = inner
            .candidate
            .as_ref()
            .ok_or_else(|| "请先检查更新并等待签名校验完成".to_owned())?;
        if candidate.channel != channel || candidate.info.version != version {
            return Err("待安装版本与最近一次检查结果不一致，请重新检查更新".into());
        }
        Ok((candidate.update.clone(), candidate.info.clone()))
    }

    pub async fn rollback_candidate(
        &self,
        app: &AppHandle,
        target: &str,
    ) -> Result<(Update, UpdateInfo), String> {
        let target_version =
            Version::parse(target).map_err(|_| "回滚目标版本无效".to_owned())?;
        let fetched = tauri::async_runtime::spawn_blocking(move || fetch_releases(RELEASE_REPO)).await;
        let releases = fetched
            .map_err(|_| "读取 GitHub Releases 中断".to_owned())?
            .map_err(|message| message)?;
        let release = find_exact_release(&releases, &target_version)
            .ok_or_else(|| "上一版本没有可核验的已发布更新清单，无法自动回滚".to_owned())?;
        let channel = release_channel(release).ok_or_else(|| "上一版本通道无效".to_owned())?;
        let endpoint = manifest_url(release)?;
        let updater = build_updater(app, endpoint, Some(target_version.clone()))?;
        let update = updater
            .check()
            .await
            .map_err(updater_error)?
            .ok_or_else(|| "上一版本未通过官方更新器校验".to_owned())?;
        validate_download_url(&update.download_url, &release.tag_name)?;
        let mut info = parse_manifest_meta(&update.raw_json, &update.version, channel)?;
        if info.version != target_version.to_string() {
            return Err("回滚清单版本与目标版本不一致".into());
        }
        if info.published_at.is_none() {
            info.published_at = release.published_at.clone();
        }
        Ok((update, info))
    }

    fn snapshot_paths(&self, kind: &str, from: &str, to: &str) -> Result<(String, PathBuf, PathBuf), String> {
        let tmp_root = self.updater_dir.join("tmp");
        let snapshots = self.updater_dir.join("snapshots");
        fs::create_dir_all(&tmp_root).map_err(|e| format!("创建快照暂存目录失败：{e}"))?;
        fs::create_dir_all(&snapshots).map_err(|e| format!("创建快照目录失败：{e}"))?;
        for attempt in 0..100u32 {
            let id = format!(
                "{}-{}-{}-{}-{}-{}",
                now_millis(),
                sanitize_id(kind),
                sanitize_id(from),
                sanitize_id(to),
                std::process::id(),
                attempt
            );
            let staging = tmp_root.join(format!("staging-{id}"));
            match fs::create_dir(&staging) {
                Ok(()) => {
                    let final_dir = snapshots.join(&id);
                    if final_dir.exists() {
                        let _ = fs::remove_dir_all(&staging);
                        continue;
                    }
                    return Ok((id, staging, final_dir));
                }
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(error) => return Err(format!("创建快照暂存目录失败：{error}")),
            }
        }
        Err("无法分配唯一的更新快照目录".into())
    }

    /// Snapshot the live database and every durable file in `workspace-v1`
    /// while the caller holds the update gate and no Agent task is active.
    pub fn create_snapshot(
        &self,
        kind: &str,
        from: &str,
        to: &str,
        db: &Mutex<Store>,
    ) -> Result<String, String> {
        let (id, staging, final_dir) = self.snapshot_paths(kind, from, to)?;
        let staged_workspace = staging.join("workspace-v1");
        let result = (|| -> Result<u32, String> {
            fs::create_dir_all(&staged_workspace)
                .map_err(|e| format!("创建快照工作区失败：{e}"))?;
            let (db_version, copied) = {
                let store = db.lock().map_err(|_| "工作区数据库已锁定，无法创建快照".to_owned())?;
                let db_version = store.schema_version();
                store
                    .backup_to(&staged_workspace.join("workspace.sqlite3"))
                    .map_err(|e| format!("备份数据库失败，已取消更新：{e}"))?;
                let copied = copy_snapshot_files(&self.workspace_dir, &staged_workspace)?;
                (db_version, copied)
            };
            let manifest = serde_json::json!({
                "schema": SNAPSHOT_SCHEMA,
                "kind": kind,
                "fromVersion": from,
                "toVersion": to,
                "createdAt": now_secs(),
                "dbUserVersion": db_version,
                "copiedFiles": copied,
                "workspacePath": "workspace-v1",
            });
            write_json(&staging.join("snapshot.json"), &manifest)?;
            fs::rename(&staging, &final_dir)
                .map_err(|e| format!("提交更新前快照失败：{e}"))?;
            Ok(db_version)
        })();
        if let Err(error) = result {
            let _ = fs::remove_dir_all(&staging);
            return Err(error);
        }
        Ok(id)
    }

    fn mark_pending(&self, kind: &str, from: &str, to: &str, snapshot: &str) -> Result<(), String> {
        let mut inner = self.inner.lock().map_err(|_| "更新状态已锁定".to_owned())?;
        inner.state.pending = Some(Pending {
            kind: kind.to_owned(),
            from_version: from.to_owned(),
            to_version: to.to_owned(),
            snapshot: snapshot.to_owned(),
            started_at: now_secs(),
        });
        let state = inner.state.clone();
        drop(inner);
        write_json(&state_path(&self.updater_dir), &state)
    }

    fn clear_pending(&self) {
        let Ok(mut inner) = self.inner.lock() else {
            return;
        };
        if inner.state.pending.take().is_some() {
            let state = inner.state.clone();
            drop(inner);
            let _ = write_json(&state_path(&self.updater_dir), &state);
        }
    }

    fn snapshot_valid(&self, id: &str) -> bool {
        sanitize_id(id) == id
            && self
                .updater_dir
                .join("snapshots")
                .join(id)
                .join("workspace-v1")
                .join("workspace.sqlite3")
                .is_file()
    }

    /// Returns the last pre-update snapshot when the database of the newly
    /// installed build failed to open. Only an `install` pending record can
    /// use this recovery (rollback DB compatibility is checked before launch).
    pub fn failed_start_snapshot(&self) -> Option<String> {
        let inner = self.inner.lock().ok()?;
        let pending = inner.state.pending.as_ref()?;
        (pending.kind == "install"
            && pending.to_version == self.current_label
            && self.snapshot_valid(&pending.snapshot))
        .then(|| pending.snapshot.clone())
    }

    /// Archive the failed database files (never delete them) and put the
    /// pre-update snapshot back in their place. The caller retries `Store::open`
    /// exactly once and reports whether that retry succeeded.
    pub fn restore_failed_start_db(&self, db_path: &Path, snapshot: &str) -> Result<PathBuf, String> {
        if !self.snapshot_valid(snapshot) {
            return Err("更新前快照不存在或标识无效".into());
        }
        let source = self
            .updater_dir
            .join("snapshots")
            .join(snapshot)
            .join("workspace-v1")
            .join("workspace.sqlite3");
        let archive = self.updater_dir.join("recovery").join(format!(
            "failed-start-{}-{}",
            now_millis(),
            std::process::id()
        ));
        fs::create_dir_all(&archive).map_err(|e| format!("创建失败库保留目录失败：{e}"))?;
        let name = db_path
            .file_name()
            .and_then(|v| v.to_str())
            .ok_or_else(|| "数据库路径无效".to_owned())?
            .to_owned();
        for suffix in ["", "-wal", "-shm", "-journal"] {
            let from = PathBuf::from(format!("{}{}", db_path.display(), suffix));
            if from.exists() {
                let to = archive.join(format!("{name}{suffix}"));
                fs::rename(&from, &to)
                    .map_err(|e| format!("保留失败数据库文件失败，未继续恢复：{e}"))?;
            }
        }
        let temp = db_path.with_file_name(format!(".workspace.restore-{}", std::process::id()));
        fs::copy(&source, &temp).map_err(|e| format!("复制快照数据库失败：{e}"))?;
        fs::rename(&temp, db_path).map_err(|e| {
            let _ = fs::remove_file(&temp);
            format!("恢复快照数据库失败：{e}")
        })?;
        Ok(archive)
    }

    /// Finish the startup state machine after the workspace database opened.
    /// This is the only place a pending install/rollback becomes "last good".
    pub fn finalize_startup(
        &self,
        db_user_version: u32,
        startup_restored: bool,
    ) -> Result<Option<Outcome>, String> {
        let mut inner = self.inner.lock().map_err(|_| "更新状态已锁定".to_owned())?;
        let current = self.current_label.clone();
        let now = now_secs();
        let mut outcome = None;
        if let Some(pending) = inner.state.pending.take() {
            let kind = if pending.to_version == current {
                if startup_restored {
                    "startup_recovered"
                } else if pending.kind == "rollback" {
                    "rolled_back"
                } else {
                    "updated"
                }
            } else if pending.from_version == current {
                if pending.kind == "rollback" {
                    "rollback_not_applied"
                } else {
                    "install_not_applied"
                }
            } else {
                "indeterminate"
            };
            if matches!(kind, "updated" | "rolled_back" | "startup_recovered") {
                inner.state.previous_good_version = Some(pending.from_version.clone())
                    .filter(|version| version != &current);
            }
            inner.state.last_good_version = Some(current.clone());
            outcome = Some(Outcome {
                kind: kind.to_owned(),
                from_version: Some(pending.from_version),
                to_version: Some(pending.to_version),
                at: now,
                detail: (kind == "startup_recovered").then(|| {
                    "检测到新版本初始化数据库失败，已保留失败库副本并恢复更新前快照。"
                        .to_owned()
                }),
            });
        } else if inner.state.last_good_version.is_none() {
            inner.state.last_good_version = Some(current);
        }
        inner.state.last_db_user_version = Some(db_user_version);
        if let Some(outcome) = outcome.clone() {
            inner.state.last_outcome = Some(outcome.clone());
        }
        let state = inner.state.clone();
        drop(inner);
        write_json(&state_path(&self.updater_dir), &state)?;
        Ok(outcome)
    }

    /// Remove only abandoned updater-owned staging directories. Snapshots,
    /// release archives and user data are never candidates for cleanup.
    pub fn cleanup_stale_staging(&self, max_age: Duration, now: SystemTime) -> Vec<String> {
        let mut removed = Vec::new();
        let tmp_root = self.updater_dir.join("tmp");
        let Ok(entries) = fs::read_dir(&tmp_root) else {
            return removed;
        };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if !name.starts_with("staging-") {
                continue;
            }
            let path = entry.path();
            let old = newest_modified_time(&path)
                .and_then(|modified| now.duration_since(modified).ok())
                .is_some_and(|age| age >= max_age);
            if old && path.is_dir() && fs::remove_dir_all(&path).is_ok() {
                removed.push(name);
            }
        }
        removed
    }
}

fn newest_modified_time(path: &Path) -> Option<SystemTime> {
    let metadata = fs::symlink_metadata(path).ok()?;
    if metadata.is_dir() {
        let mut newest = None;
        if let Ok(entries) = fs::read_dir(path) {
            for child in entries.flatten() {
                if let Some(timestamp) = newest_modified_time(&child.path()) {
                    newest = Some(match newest {
                        Some(current) if current >= timestamp => current,
                        _ => timestamp,
                    });
                }
            }
        }
        return newest.or_else(|| metadata.modified().ok());
    }
    metadata.modified().ok()
}

fn sanitize_id(value: &str) -> String {
    let cleaned: String = value
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') { c } else { '_' })
        .take(64)
        .collect();
    if cleaned.is_empty() || cleaned == "." || cleaned == ".." {
        "invalid".into()
    } else {
        cleaned
    }
}

/// Copy non-database files from `workspace-v1` into the snapshot. The live
/// database is snapshotted through SQLite's backup API, not by raw file copy.
fn copy_snapshot_files(source: &Path, destination: &Path) -> Result<u32, String> {
    if !source.is_dir() {
        return Ok(0);
    }
    let mut count = 0u32;
    for entry in fs::read_dir(source).map_err(|e| format!("读取工作区失败：{e}"))? {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry.file_name().to_string_lossy().to_string();
        if name == "runtime"
            || name == "workspace.sqlite3"
            || name.starts_with("workspace.sqlite3-")
        {
            continue;
        }
        copy_snapshot_entry(&entry.path(), &destination.join(&name), &mut count)?;
    }
    Ok(count)
}

fn copy_snapshot_entry(source: &Path, destination: &Path, count: &mut u32) -> Result<(), String> {
    let metadata = fs::symlink_metadata(source).map_err(|e| e.to_string())?;
    if metadata.file_type().is_symlink() {
        return Ok(());
    }
    if metadata.is_dir() {
        fs::create_dir_all(destination).map_err(|e| e.to_string())?;
        for entry in fs::read_dir(source).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            copy_snapshot_entry(&entry.path(), &destination.join(entry.file_name()), count)?;
        }
    } else if metadata.is_file() {
        if let Some(parent) = destination.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        fs::copy(source, destination).map_err(|e| e.to_string())?;
        *count = count.saturating_add(1);
    }
    Ok(())
}

pub fn rollback_schema_allowed(current_db_version: u32, target_schema_version: u32) -> bool {
    target_schema_version >= current_db_version
}

pub fn verify_downloaded_bytes(bytes: &[u8], expected_sha256: &str) -> Result<(), String> {
    let actual = sha256_hex(bytes);
    if actual != expected_sha256.to_ascii_lowercase() {
        return Err("更新包 SHA-256 与清单不一致，已拒绝安装".into());
    }
    Ok(())
}

pub fn mark_update_pending(
    service: &Arc<Service>,
    kind: &str,
    from: &str,
    to: &str,
    snapshot: &str,
) -> Result<(), String> {
    service.mark_pending(kind, from, to, snapshot)
}

pub fn clear_pending_after_failed_launch(service: &Arc<Service>) {
    service.clear_pending();
}

#[cfg(test)]
pub fn test_service() -> Arc<Service> {
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let root = std::env::temp_dir().join(format!(
        "libravion-update-service-test-{}-{}",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    let workspace = root.join("workspace-v1");
    let _ = fs::create_dir_all(&workspace);
    let data = AppData {
        data_root: root,
        workspace_dir: workspace,
        webview_data_dir: PathBuf::new(),
        legacy_imported: false,
    };
    Service::load(&data, "1.0.0").unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::Edit;
    use std::sync::atomic::{AtomicU64, Ordering};

    static NEXT: AtomicU64 = AtomicU64::new(1);

    fn temp_root(label: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!(
            "libravion-updates-{label}-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("workspace-v1")).unwrap();
        root
    }

    fn app_data(root: &Path) -> AppData {
        AppData {
            data_root: root.to_path_buf(),
            workspace_dir: root.join("workspace-v1"),
            webview_data_dir: root.join("webview2-data"),
            legacy_imported: false,
        }
    }

    fn release(tag: &str, prerelease: bool, draft: bool) -> GithubRelease {
        GithubRelease {
            tag_name: tag.into(),
            draft,
            prerelease,
            published_at: Some("2026-12-20T00:00:00Z".into()),
            html_url: Some(format!(
                "https://github.com/{RELEASE_REPO}/releases/tag/{tag}"
            )),
            body: Some(format!("notes for {tag}")),
            assets: vec![
                GithubAsset {
                    name: "latest.json".into(),
                    browser_download_url: format!(
                        "https://github.com/{RELEASE_REPO}/releases/download/{tag}/latest.json"
                    ),
                },
                GithubAsset {
                    name: format!("Libravion_{}_x64-setup.exe", tag.trim_start_matches('v')),
                    browser_download_url: format!(
                        "https://github.com/{RELEASE_REPO}/releases/download/{tag}/Libravion_{}_x64-setup.exe",
                        tag.trim_start_matches('v')
                    ),
                },
            ],
        }
    }

    #[test]
    fn channel_version_rules_are_strict_and_disjoint() {
        assert!(validate_channel_version("1.2.3", Channel::Stable).is_ok());
        assert!(validate_channel_version("1.2.3-preview.1", Channel::Stable).is_err());
        assert!(validate_channel_version("1.2.3-preview.12", Channel::Preview).is_ok());
        assert!(validate_channel_version("1.2.3-preview", Channel::Preview).is_err());
        assert!(validate_channel_version("1.2.3-alpha.1", Channel::Preview).is_err());
        assert!(validate_channel_version("1.2.3-preview.1+build", Channel::Preview).is_err());
        assert!(validate_channel_version("v1.2.3", Channel::Stable).is_err());
        assert!(validate_channel_version("not-semver", Channel::Stable).is_err());
    }

    #[test]
    fn shipped_configuration_keeps_signed_updates_and_nsis_enabled() {
        let config: Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).expect("tauri.conf.json");
        assert_eq!(config["bundle"]["active"], true);
        assert_eq!(config["bundle"]["createUpdaterArtifacts"], true);
        assert_eq!(config["bundle"]["targets"], serde_json::json!(["nsis"]));
        assert_eq!(config["plugins"]["updater"]["requireSignedVersion"], true);
        assert_eq!(config["plugins"]["updater"]["windows"]["installMode"], "passive");
        assert_eq!(
            config["plugins"]["updater"]["dangerousInsecureTransportProtocol"],
            Value::Null
        );
        assert_eq!(config["plugins"]["updater"]["allowDowngrades"], Value::Null);
    }

    #[test]
    fn channel_selection_ignores_drafts_wrong_channels_and_missing_manifests() {
        let mut missing = release("v0.5.0", false, false);
        missing.assets.retain(|a| a.name != "latest.json");
        let releases = vec![
            release("v0.1.0", false, false),
            release("v0.2.0-preview.1", true, false),
            release("v0.3.0", false, true),
            release("v0.4.0-preview.2", true, false),
            missing,
        ];
        assert_eq!(select_release(&releases, Channel::Stable).unwrap().tag_name, "v0.1.0");
        assert_eq!(
            select_release(&releases, Channel::Preview).unwrap().tag_name,
            "v0.4.0-preview.2"
        );
        assert!(find_exact_release(&releases, &Version::parse("0.2.0-preview.1").unwrap()).is_some());
        assert!(find_exact_release(&releases, &Version::parse("0.3.0").unwrap()).is_none());
    }

    #[test]
    fn manifest_requires_signed_channel_commit_sha_and_digest_metadata() {
        let commit = "a".repeat(40);
        let sha = "b".repeat(64);
        let raw = serde_json::json!({
            "version": "1.2.3", "channel": "stable", "commit": commit, "sha256": sha,
            "schemaVersion": 9, "notes": "fixes", "pub_date": "2026-12-20T00:00:00Z"
        });
        let info = parse_manifest_meta(&raw, "1.2.3", Channel::Stable).unwrap();
        assert_eq!(info.commit, commit);
        assert_eq!(info.schema_version, 9);
        for (field, bad) in [
            ("channel", serde_json::json!("preview")),
            ("commit", serde_json::json!("abc")),
            ("sha256", serde_json::json!("xyz")),
            ("schemaVersion", serde_json::json!(0)),
            ("version", serde_json::json!("1.2.4")),
        ] {
            let mut changed = raw.clone();
            changed[field] = bad;
            assert!(parse_manifest_meta(&changed, "1.2.3", Channel::Stable).is_err(), "{field}");
        }
    }

    #[test]
    fn download_url_must_stay_inside_this_repository_release() {
        let tag = "v1.2.3";
        let good = Url::parse(&format!(
            "https://github.com/{RELEASE_REPO}/releases/download/{tag}/Libravion_1.2.3_x64-setup.exe"
        ))
        .unwrap();
        assert!(validate_download_url(&good, tag).is_ok());
        for bad in [
            "http://github.com/waynewayne893/Libravion/releases/download/v1.2.3/Libravion_1.2.3_x64-setup.exe",
            "https://github.com.evil.example/waynewayne893/Libravion/releases/download/v1.2.3/a.exe",
            "https://github.com/waynewayne893/Libravion/releases/download/v1.2.3/notes.html",
            "https://github.com/waynewayne893/Libravion/releases/download/v1.2.3/sub/a.exe",
            "https://github.com/other/repo/releases/download/v1.2.3/a.exe",
        ] {
            assert!(validate_download_url(&Url::parse(bad).unwrap(), tag).is_err(), "{bad}");
        }
    }

    #[test]
    fn gate_blocks_new_agent_operations_and_persists_channel() {
        let root = temp_root("gate");
        let service = Service::load(&app_data(&root), "1.0.0").unwrap();
        let guard = service.begin_agent_operation().unwrap();
        assert!(service.acquire_update_hold().is_err());
        drop(guard);
        let hold = service.acquire_update_hold().unwrap();
        assert!(service.begin_agent_operation().is_err());
        assert!(service.set_channel(Channel::Preview).is_err());
        assert!(service.status().updating);
        drop(hold);
        service.set_channel(Channel::Preview).unwrap();
        drop(service);
        let reloaded = Service::load(&app_data(&root), "1.0.0").unwrap();
        assert_eq!(reloaded.channel().unwrap(), Channel::Preview);
        assert!(!reloaded.status().updating);
    }

    #[test]
    fn corrupt_settings_are_preserved_and_default_to_stable() {
        let root = temp_root("corrupt");
        let updater = root.join("updater");
        fs::create_dir_all(&updater).unwrap();
        fs::write(updater.join("settings.json"), b"{broken").unwrap();
        let service = Service::load(&app_data(&root), "1.0.0").unwrap();
        assert_eq!(service.channel().unwrap(), Channel::Stable);
        assert!(service.status().warning.as_deref().unwrap_or("").contains("已保留原文件"));
        let preserved = fs::read_dir(&updater)
            .unwrap()
            .flatten()
            .any(|entry| entry.file_name().to_string_lossy().starts_with("settings.json.corrupt-"));
        assert!(preserved);
    }

    #[test]
    fn snapshot_backup_restores_failed_start_database_without_deleting_failed_copy() {
        let root = temp_root("snapshot");
        let data = app_data(&root);
        let db_path = data.workspace_dir.join("workspace.sqlite3");
        let service = Service::load(&data, "1.0.0").unwrap();
        let db = Mutex::new(Store::open(&db_path).unwrap());
        {
            let mut store = db.lock().unwrap();
            store.edit(Edit::Project { name: "Before update".into() }).unwrap();
        }
        fs::create_dir_all(data.workspace_dir.join("native-preview")).unwrap();
        fs::write(data.workspace_dir.join("native-preview/preview.json"), b"{\"sessions\":[]}").unwrap();
        let snapshot = service.create_snapshot("install", "1.0.0", "2.0.0", &db).unwrap();
        assert!(service.snapshot_valid(&snapshot));
        assert!(service.failed_start_snapshot().is_none());
        {
            let mut store = db.lock().unwrap();
            store.edit(Edit::Project { name: "After update".into() }).unwrap();
        }
        service.mark_pending("install", "1.0.0", "2.0.0", &snapshot).unwrap();
        drop(db);

        let upgraded = Service::load(&data, "2.0.0").unwrap();
        assert_eq!(upgraded.failed_start_snapshot().as_deref(), Some(snapshot.as_str()));
        let archive = upgraded.restore_failed_start_db(&db_path, &snapshot).unwrap();
        assert!(archive.join("workspace.sqlite3").is_file());
        let restored = Store::open(&db_path).unwrap();
        let names: Vec<String> = restored
            .snapshot()
            .unwrap()
            .get("projects")
            .and_then(Value::as_array)
            .unwrap()
            .iter()
            .filter_map(|row| row.get("name").and_then(Value::as_str).map(str::to_owned))
            .collect();
        assert_eq!(names, vec!["Before update"]);

        let outcome = upgraded.finalize_startup(restored.schema_version(), true).unwrap().unwrap();
        assert_eq!(outcome.kind, "startup_recovered");
        assert_eq!(upgraded.status().rollback.target_version.as_deref(), Some("1.0.0"));
        assert!(service.cleanup_stale_staging(Duration::ZERO, SystemTime::now()).is_empty());
    }

    #[test]
    fn pending_state_classifies_success_and_unapplied_install() {
        let root = temp_root("pending");
        let data = app_data(&root);
        let db_path = data.workspace_dir.join("workspace.sqlite3");
        let service = Service::load(&data, "1.0.0").unwrap();
        let db = Mutex::new(Store::open(&db_path).unwrap());
        let snapshot = service.create_snapshot("install", "1.0.0", "2.0.0", &db).unwrap();
        drop(db);

        let stale = Service::load(&data, "1.0.0").unwrap();
        stale.mark_pending("install", "1.0.0", "2.0.0", &snapshot).unwrap();
        let outcome = stale.finalize_startup(9, false).unwrap().unwrap();
        assert_eq!(outcome.kind, "install_not_applied");
        assert!(stale.status().rollback.target_version.is_none());

        let success = Service::load(&data, "2.0.0").unwrap();
        let snapshot2 = success.create_snapshot("install", "1.0.0", "2.0.0", &Mutex::new(Store::open(&db_path).unwrap())).unwrap();
        success.mark_pending("install", "1.0.0", "2.0.0", &snapshot2).unwrap();
        success.finalize_startup(9, false).unwrap();
        assert_eq!(success.status().rollback.target_version.as_deref(), Some("1.0.0"));
    }

    #[test]
    fn rollback_schema_gate_requires_target_to_open_current_database() {
        assert!(rollback_schema_allowed(9, 9));
        assert!(rollback_schema_allowed(9, 10));
        assert!(!rollback_schema_allowed(10, 9));
    }

    #[test]
    fn stale_staging_is_cleaned_but_snapshots_are_retained() {
        let root = temp_root("cleanup");
        let service = Service::load(&app_data(&root), "1.0.0").unwrap();
        let tmp = root.join("updater/tmp");
        fs::create_dir_all(&tmp).unwrap();
        let stale = tmp.join("staging-old");
        fs::create_dir_all(&stale).unwrap();
        let marker = stale.join("part");
        fs::write(&marker, b"x").unwrap();
        let old = SystemTime::now() - Duration::from_secs(48 * 3600);
        let file = fs::OpenOptions::new().write(true).open(&marker).unwrap();
        file.set_modified(old).unwrap();
        drop(file);
        let fresh = tmp.join("staging-fresh");
        fs::create_dir_all(&fresh).unwrap();
        let snapshots = root.join("updater/snapshots");
        fs::create_dir_all(&snapshots).unwrap();
        let kept = snapshots.join("keep");
        fs::create_dir_all(&kept).unwrap();
        let removed = service.cleanup_stale_staging(Duration::from_secs(3600), SystemTime::now());
        assert_eq!(removed, vec!["staging-old"]);
        assert!(!stale.exists());
        assert!(fresh.exists());
        assert!(kept.exists());
    }

    #[test]
    fn sha256_integrity_check_rejects_tampering() {
        let digest = sha256_hex(b"payload");
        assert_eq!(digest.len(), 64);
        assert!(verify_downloaded_bytes(b"payload", &digest).is_ok());
        assert!(verify_downloaded_bytes(b"tampered", &digest).is_err());
    }
}
