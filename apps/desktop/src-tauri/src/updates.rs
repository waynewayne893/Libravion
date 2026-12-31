//! In-place updates for installed Windows and macOS applications.
//!
//! Public channels use GitHub Releases. Mac Personal uses a local inbox. Stable and Preview are selected by
//! the SemVer tag and GitHub's prerelease flag; the actual manifest and
//! installer are handled by Tauri's official updater plugin, which verifies
//! the Minisign signature and the signed version before install. This module
//! adds the product-specific pieces around it: durable channel choice, task
//! admission/update gate, pre-update data snapshots, rollback eligibility,
//! startup recovery and bounded cleanup.

#[cfg(target_os = "macos")]
mod personal;
mod closing;
mod ownership;
mod snapshot_files;
pub(crate) use ownership::{regular, WorkspaceOwner};
#[cfg(windows)]
pub(crate) use ownership::single_file;
use crate::app_data::AppData;
use crate::store::Store;
use rusqlite::{Connection, OpenFlags};
use semver::Version;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs::File;
use std::fs;
use std::io::{Read, Seek, Write};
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
const RECOVERY_MARKER_SCHEMA: u32 = 1;
const RESTORE_STAGE_NAME: &str = "db-restore.stage.sqlite3";

/// Aggregate version of durable, non-workspace-DB formats (Native Preview
/// `preview.json`, DSH ledger/recovery records, DSH chat JSON, updater
/// state/snapshot formats). Bump this whenever any of those formats changes
/// incompatibly. Release manifests declare it and rollback targets must cover
/// the current value; SQLite's own version is checked separately via
/// `schemaVersion`.
pub const PERSISTENCE_FORMAT_VERSION: u32 = 2;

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
    #[cfg(target_os = "macos")]
    if let Some(key) = option_env!("LIBRAVION_PERSONAL_PUBKEY") {
        return key.trim().to_owned();
    }
    option_env!("LIBRAVION_UPDATER_PUBKEY")
        .unwrap_or("")
        .trim()
        .to_owned()
}

#[cfg(target_os = "macos")]
pub fn personal_build() -> bool {
    option_env!("LIBRAVION_PERSONAL_PUBKEY").is_some()
}

pub fn running_version() -> &'static str {
    #[cfg(target_os = "macos")]
    if personal_build() {
        return env!("LIBRAVION_PERSONAL_VERSION");
    }
    env!("CARGO_PKG_VERSION")
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Channel {
    #[default]
    Stable,
    Preview,
    #[cfg(target_os = "macos")]
    Personal,
}

impl Channel {
    pub fn parse(value: &str) -> Result<Self, String> {
        match value.trim().to_ascii_lowercase().as_str() {
            "stable" => Ok(Self::Stable),
            "preview" => Ok(Self::Preview),
            #[cfg(target_os = "macos")]
            "personal" if personal_build() => Ok(Self::Personal),
            _ => Err("未知更新通道".into()),
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Stable => "stable",
            Self::Preview => "preview",
            #[cfg(target_os = "macos")]
            Self::Personal => "personal",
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
        #[cfg(target_os = "macos")]
        Channel::Personal => personal::valid(version),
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
            #[cfg(target_os = "macos")]
            Channel::Personal => "Personal 需使用 X.Y.Z-personal.N".into(),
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

#[derive(PartialEq, Clone, Debug, Serialize, Deserialize)]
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
struct SnapshotManifest {
    schema: u32,
    kind: String,
    from_version: String,
    to_version: String,
    created_at: u64,
    db_user_version: u32,
    db_sha256: String,
    db_bytes: u64,
    copied_files: u32,
    workspace_path: String,
    #[serde(default)]
    persistence_version: Option<u32>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RestoreMarker {
    schema: u32,
    snapshot: String,
    kind: String,
    from_version: String,
    to_version: String,
    snapshot_db_sha256: String,
    db_user_version: u32,
    // Older markers identify the byte-for-byte original only. If the
    // snapshot needs migration, bind a second immutable image before swap.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    migration: Option<MigratedSnapshot>,
    archive_dir: String,
    /// `prepared` before the official DB is switched, `swapped` after the
    /// validated snapshot copy became the official DB.
    stage: String,
    started_at: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MigratedSnapshot {
    id: String,
    db_user_version: u32,
    db_sha256: String,
    db_bytes: u64,
}

impl MigratedSnapshot {
    fn path(&self, archive: &Path) -> PathBuf {
        archive.join(format!("migration-{}.sqlite3", self.id))
    }

    fn matches(&self, path: &Path) -> Result<bool, String> {
        if regular(path)?.is_none() {
            return Ok(false);
        }
        let (size, hash) = sha256_file(path)?;
        Ok(size == self.db_bytes && hash == self.db_sha256)
    }
}

struct SnapshotEvidence {
    manifest: SnapshotManifest,
    source: PathBuf,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum RecoveryFault {
    CopyMidway,
    AfterStageBeforeArchive,
    AfterArchiveBeforeSwap,
    DirSyncAfterSwap,
    AfterSwapBeforeMarker,
    AfterOpenBeforeFinalize,
    #[cfg(test)]
    BackupDirectorySync,
}

#[derive(PartialEq, Clone, Debug, Serialize, Deserialize)]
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

#[derive(PartialEq, Clone, Debug, Serialize, Deserialize)]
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
    // Private settlement identity. Old updater state remains readable.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    last_recovery_archive: Option<String>,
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
            last_recovery_archive: None,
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
    pub current_version_recorded: Option<bool>,
    pub pending_restart: bool,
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
    pub persistence_version: u32,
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
        && release.assets.iter().any(|asset| {
            if cfg!(target_os = "macos") {
                asset.name == "Libravion.app.tar.gz"
            } else {
                asset.name.ends_with("_x64-setup.exe")
            }
        })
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
    #[cfg(target_os = "macos")]
    let platform_file = file == "Libravion.app.tar.gz";
    #[cfg(not(target_os = "macos"))]
    let platform_file = file.ends_with(".exe");
    if file.is_empty()
        || !platform_file
        || file.contains('/')
        || !file.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
    {
        return Err("更新包文件名无效".into());
    }
    Ok(())
}

#[cfg(any(test, target_os = "macos"))]
fn newer_build(installed: Option<&str>, next: &Value) -> bool {
    match (installed.and_then(|s| s.parse::<u64>().ok()), next.as_u64()) {
        (Some(current), Some(candidate)) => current > 0 && candidate > current && candidate <= 9_999_999_999,
        _ => false,
    }
}

// The static GitHub feed may publish both platforms. A top-level SHA for
// the Windows installer cannot be used to validate the macOS archive.
#[cfg(target_os = "macos")]
fn mac_manifest(
    raw: &Value, url: &Url, signature: &str,
) -> Result<Value, String> {
    if !cfg!(target_arch = "aarch64") || raw.get("url").is_some() || raw.get("signature").is_some() {
        return Err("仅接受静态 macOS ARM64 更新清单。".into());
    }
    let target = &raw["platforms"]["darwin-aarch64"];
    if target["url"].as_str() != Some(url.as_str())
        || signature.trim().is_empty()
        || target["signature"].as_str() != Some(signature)
    {
        return Err("缺少与当前平台匹配的 macOS ARM64 签名包。".into());
    }
    let mut scoped = raw.clone();
    scoped["sha256"] = target["sha256"].clone();
    Ok(scoped)
}

fn platform_info(update: &Update, tag: &str, channel: Channel) -> Result<UpdateInfo, String> {
    if tag.strip_prefix('v') != Some(update.version.as_str()) {
        return Err("更新清单版本与发布标签不一致。".into());
    }
    validate_download_url(&update.download_url, tag)?;
    #[cfg(target_os = "macos")]
    let raw = &mac_manifest(&update.raw_json, &update.download_url, &update.signature)?;
    #[cfg(not(target_os = "macos"))]
    let raw = &update.raw_json;
    parse_manifest_meta(raw, &update.version, channel)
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
    let persistence_version = raw
        .get("persistenceVersion")
        .and_then(Value::as_u64)
        .and_then(|value| u32::try_from(value).ok())
        .filter(|value| *value > 0)
        .ok_or_else(|| "更新清单缺少持久数据格式版本 persistenceVersion".to_owned())?;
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
        persistence_version,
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
    let builder = app
        .updater_builder()
        .endpoints(vec![endpoint])
        .map_err(updater_error)?
        .timeout(UPDATE_TIMEOUT)
        .pubkey(pubkey);
    #[cfg(target_os = "macos")]
    let builder = builder.target("darwin-aarch64");
    let mut builder = builder;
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
    Restarting,
    Closing,
    Closed,
}

struct Inner {
    phase: Phase,
    active_operations: usize,
    check_epoch: u64,
    candidate: Option<Candidate>,
    settings: Settings,
    state: State,
    warning: Option<String>,
}

const PENDING_RESTART: &str = "另一次更新等待重启核对，已保留更新前快照。";
const CHECK_CHANGED: &str = "更新通道或候选包已变，请重新检查更新。";

impl Inner {
    fn begin_check(&mut self, channel: Channel) -> Result<u64, String> {
        if self.phase != Phase::Idle || self.settings.channel != channel {
            return Err(CHECK_CHANGED.into());
        }
        if self.state.pending.is_some() {
            return Err(PENDING_RESTART.into());
        }
        self.invalidate_checks();
        Ok(self.check_epoch)
    }

    fn invalidate_checks(&mut self) {
        self.check_epoch = self.check_epoch.wrapping_add(1);
        self.candidate = None;
    }

    fn may_publish(&self, channel: Channel, epoch: u64) -> bool {
        self.phase == Phase::Idle
            && self.settings.channel == channel
            && self.state.pending.is_none()
            && self.check_epoch == epoch
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ExpectedPackage {
    commit: String,
    sha256: String,
}

impl ExpectedPackage {
    fn matches(&self, info: &UpdateInfo, channel: Channel, version: &str) -> bool {
        info.channel == channel && info.version == version
            && self.commit == info.commit && self.sha256 == info.sha256
    }
}

pub struct Service {
    #[cfg(not(windows))]
    pub(crate) live: crate::dsh_live::Host,
    data_root: PathBuf,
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

fn write_atomic_with<W, R, D>(
    path: &Path,
    bytes: &[u8],
    write_and_sync: W,
    rename_fn: R,
    dir_sync_fn: D,
) -> Result<(), crate::native_preview::PersistError>
where
    W: FnOnce(&Path, &[u8]) -> std::io::Result<()>,
    R: FnOnce(&Path, &Path) -> std::io::Result<()>,
    D: FnOnce(&Path) -> std::io::Result<()>,
{
    use crate::native_preview::PersistError;
    let parent = path
        .parent()
        .ok_or_else(|| PersistError::PreRename("写入路径缺少父目录".to_owned()))?;
    fs::create_dir_all(parent)
        .map_err(|e| PersistError::PreRename(format!("创建目录失败：{e}")))?;
    // This suffix separates local writers. Exclusive creation owns the
    // staging name. A collision or failed open never grants cleanup rights.
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT_WRITE: AtomicU64 = AtomicU64::new(0);
    let tmp = parent.join(format!(
        ".{}.tmp-{}-{}-{}",
        path.file_name().and_then(|v| v.to_str()).unwrap_or("state"),
        std::process::id(), now_millis(), NEXT_WRITE.fetch_add(1, Ordering::Relaxed)
    ));
    write_and_sync(&tmp, bytes)
        .map_err(|e| PersistError::PreRename(format!("写入临时文件失败：{e}")))?;
    rename_fn(&tmp, path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        PersistError::PreRename(format!("替换状态文件失败：{e}"))
    })?;
    dir_sync_fn(path)
        .map_err(|e| PersistError::PostRenameDirSync(format!("替换状态文件后同步目录失败：{e}")))
}

fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), crate::native_preview::PersistError> {
    use std::io::Write;
    write_atomic_with(
        path,
        bytes,
        |tmp, data| {
            let mut file = fs::OpenOptions::new().create_new(true).write(true).open(tmp)?;
            file.write_all(data)?;
            file.sync_all()?;
            Ok(())
        },
        |tmp, dest| fs::rename(tmp, dest),
        crate::native_preview::sync_parent_dir,
    )
}

fn write_json_phase<T: Serialize>(
    path: &Path,
    value: &T,
) -> Result<(), crate::native_preview::PersistError> {
    let bytes = serde_json::to_vec_pretty(value)
        .map_err(|e| crate::native_preview::PersistError::PreRename(format!("序列化失败：{e}")))?;
    write_atomic(path, &bytes)
}

fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    write_json_phase(path, value).map_err(|e| e.to_string())
}

fn quarantine(path: &Path, label: &str) -> Option<String> {
    let name = path.file_name().and_then(|v| v.to_str()).unwrap_or("state.json");
    let backup = path.with_file_name(format!("{name}.corrupt-{}", now_secs()));
    match fs::rename(path, &backup) {
        Ok(()) => Some(format!("{label}文件无法解析，已保留原文件为 {} 并恢复默认值", backup.display())),
        Err(_) => Some(format!("{label}文件无法解析，且未能保留损坏副本")),
    }
}

fn load_settings(path: &Path, initial_channel: Channel) -> (Settings, Option<String>) {
    match fs::read(path) {
        Ok(bytes) => match serde_json::from_slice::<Settings>(&bytes) {
            Ok(settings) if settings.schema == STATE_SCHEMA => (settings, None),
            _ => {
                let warning = quarantine(path, "更新通道设置");
                (Settings::default(), warning)
            }
        },
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => (
            Settings { channel: initial_channel, ..Settings::default() },
            None,
        ),
        Err(error) => (
            Settings::default(),
            Some(format!("读取更新设置失败，已使用 Stable：{error}")),
        ),
    }
}

fn load_state(path: &Path) -> (State, Option<String>) {
    // Unlike preferences, an unreadable state may contain a live pending
    // update. Preserve its path and require a fresh check under the lease.
    match ownership::read_state(path) {
        Ok(state) => (state.unwrap_or_default(), None),
        Err(error) => (State::default(), Some(error)),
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
    pub(crate) fn check_workspace(&self) -> Result<(), String> {
        #[cfg(not(windows))]
        self.live.check()?;
        Ok(())
    }

    pub fn check_tier1a_interlock(&self) -> Result<(), String> {
        for item in fs::read_dir(&self.data_root).map_err(|_| "无法核对工作树操作记录")? {
            let name = item.map_err(|_| "无法核对工作树操作记录")?.file_name();
            let name = name.to_string_lossy();
            if name.starts_with("worktree-") && name.ends_with(".pending") {
                return Err("工作树操作尚待核对，请先完成恢复再更新。".into());
            }
        }
        crate::tier1a_ipc::check_update_interlock(&self.data_root)
    }

    pub fn load(data: &AppData, current_version: &str) -> Result<Arc<Self>, String> {
        #[cfg(not(windows))]
        let live = crate::dsh_live::Host::new(data.workspace_dir.join("dsh-live"));
        #[cfg(not(windows))]
        live.check()?;
        let parsed_version =
            Version::parse(current_version).map_err(|_| "应用版本号无效".to_owned())?;
        let updater_dir = data.data_root.join("updater");
        fs::create_dir_all(&updater_dir).map_err(|e| format!("创建更新目录失败：{e}"))?;
        let initial_channel = if version_allowed_for_channel(&parsed_version, Channel::Preview) {
            Channel::Preview
        } else {
            Channel::Stable
        };
        let (settings, warning_a) = load_settings(&settings_path(&updater_dir), initial_channel);
        // Preserve the existing public track preference on disk.
        #[cfg(target_os = "macos")]
        let settings = if personal_build() {
            Settings { channel: Channel::Personal, ..settings }
        } else {
            Settings { channel: if settings.channel == Channel::Personal { initial_channel } else { settings.channel }, ..settings }
        };
        let (state, warning_b) = load_state(&state_path(&updater_dir));
        Ok(Arc::new(Self {
            #[cfg(not(windows))]
            live,
            data_root: data.data_root.clone(),
            workspace_dir: data.workspace_dir.clone(),
            updater_dir,
            current_version: parsed_version,
            current_label: current_version.to_owned(),
            inner: Mutex::new(Inner {
                phase: Phase::Idle,
                active_operations: 0,
                check_epoch: 0,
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
        // A manual installation can leave a valid record for an older
        // binary. Do not erase it, present it as current, or inherit its
        // rollback target. A plain check never settles an installation.
        let current_version_recorded = inner.state.last_good_version.as_deref()
            .map(|v| v == self.current_label);
        let pending_restart = inner.state.pending.is_some();
        let target = inner.state.previous_good_version.clone()
            .filter(|v| !pending_restart && current_version_recorded == Some(true)
                && v != &self.current_label && Version::parse(v).is_ok());
        #[cfg(target_os = "macos")]
        let target = target.filter(|v| Version::parse(v).is_ok_and(|v| {
            personal::valid(&v) == personal_build()
        }));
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
            current_version_recorded,
            pending_restart,
            updating: matches!(inner.phase, Phase::Updating | Phase::Restarting),
            warning: inner.warning.clone(),
        }
    }

    pub fn set_channel(&self, channel: Channel) -> Result<StatusView, String> {
        #[cfg(target_os = "macos")]
        if personal_build() || channel == Channel::Personal {
            return Err("个人更新来源已由本机构建锁定。".into());
        }
        self.set_channel_with(channel, |path, settings| write_json_phase(path, settings))
    }

    fn set_channel_with<F>(&self, channel: Channel, writer: F) -> Result<StatusView, String>
    where
        F: FnOnce(&Path, &Settings) -> Result<(), crate::native_preview::PersistError>,
    {
        self.check_workspace()?;
        let mut inner = self.inner.lock().map_err(|_| "更新状态已锁定".to_owned())?;
        if inner.phase != Phase::Idle {
            return Err("更新处理中，不能切换通道".into());
        }
        let mut next_settings = inner.settings.clone();
        next_settings.channel = channel;
        match writer(&settings_path(&self.updater_dir), &next_settings) {
            Ok(()) => {
                inner.settings = next_settings;
                inner.invalidate_checks();
                drop(inner);
                Ok(self.status())
            }
            Err(crate::native_preview::PersistError::PreRename(error)) => Err(error),
            Err(crate::native_preview::PersistError::PostRenameDirSync(error)) => {
                // Disk already holds `next_settings`; adopt in memory so state
                // matches disk and surface an explicit durability warning.
                inner.settings = next_settings;
                inner.invalidate_checks();
                let message = format!("更新通道设置已写入但目录同步未确认：{error}");
                inner.warning = Some(message.clone());
                Err(message)
            }
        }
    }

    /// Called by every path that can start, resume or advance an Agent task.
    /// It holds only a short admission slot; the actual long-running task is
    /// observed by the backend task probe before an update takes the gate.
    pub fn begin_agent_operation(self: &Arc<Self>) -> Result<AgentOperationGuard, String> {
        self.check_workspace()?;
        let mut inner = self.inner.lock().map_err(|_| "更新状态已锁定".to_owned())?;
        if inner.phase != Phase::Idle {
            return Err("Libravion 正在退出或更新，请稍后再启动或继续 Agent 任务".into());
        }
        if inner.state.pending.is_some() {
            return Err(PENDING_RESTART.into());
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
        self.check_workspace()?;
        self.check_tier1a_interlock()?;
        let mut inner = self.inner.lock().map_err(|_| "更新状态已锁定".to_owned())?;
        if inner.phase != Phase::Idle {
            return Err("已有更新操作正在进行".into());
        }
        if inner.active_operations > 0 {
            return Err("仍有 Agent 请求正在处理，请稍候再更新".into());
        }
        if inner.state.pending.is_some() {
            return Err(PENDING_RESTART.into());
        }
        // Retain the selected candidate until its identity has been checked
        // under this hold. A previous in-flight probe must never replace it.
        inner.check_epoch = inner.check_epoch.wrapping_add(1);
        inner.phase = Phase::Updating;
        drop(inner);
        Ok(UpdateHold {
            service: Arc::clone(self),
        })
    }

    pub fn check_preflight(&self) -> Result<(), String> {
        self.check_workspace()?;
        self.check_tier1a_interlock()?;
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

    pub async fn check_update(self: &Arc<Self>, app: &AppHandle, channel: Channel) -> CheckResult {
        if let Err(message) = self.check_preflight() {
            return self.check_result(channel, "blocked", None, None, Some(message));
        }
        let epoch = match self.inner.lock()
            .map_err(|_| "更新状态已锁定".to_owned())
            .and_then(|mut inner| inner.begin_check(channel))
        {
            Ok(epoch) => epoch,
            Err(message) => return self.check_result(channel, "blocked", None, None, Some(message)),
        };
        #[cfg(target_os = "macos")]
        if personal_build() {
            return self.check_personal(app, epoch).await;
        }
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
        let mut info = match platform_info(&update, &release.tag_name, channel) {
            Ok(info) => info,
            Err(message) => return self.check_result(channel, "error", latest, None, Some(message)),
        };
        #[cfg(target_os = "macos")]
        if !newer_build(option_env!("LIBRAVION_BUILD_NUMBER"),
            &update.raw_json["platforms"]["darwin-aarch64"]["build"]) {
            return self.check_result(channel, "blocked", latest, None,
                Some("无法确认新版本的构建号更高，已保留当前版本。".into()));
        }
        if info.published_at.is_none() {
            info.published_at = release.published_at.clone();
        }
        if info.persistence_version < PERSISTENCE_FORMAT_VERSION {
            return self.check_result(
                channel,
                "error",
                latest,
                None,
                Some(format!(
                    "目标版本只声明支持持久数据格式 v{}，低于当前 v{}；已拒绝更新。",
                    info.persistence_version, PERSISTENCE_FORMAT_VERSION
                )),
            );
        }
        {
            let mut inner = self.inner.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
            if !inner.may_publish(channel, epoch) {
                return self.check_result(
                    channel,
                    "blocked",
                    latest,
                    None,
                    Some(CHECK_CHANGED.into()),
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

    pub(crate) fn candidate_for(
        &self,
        channel: Channel,
        version: &str,
        expected: &ExpectedPackage,
    ) -> Result<(Update, UpdateInfo), String> {
        let mut inner = self.inner.lock().map_err(|_| "更新状态已锁定".to_owned())?;
        if inner.phase != Phase::Updating || inner.settings.channel != channel
            || inner.state.pending.is_some()
            || !inner.candidate.as_ref().is_some_and(|candidate| candidate.channel == channel
                && expected.matches(&candidate.info, channel, version))
        {
            return Err(CHECK_CHANGED.into());
        }
        // Consume this exact approval. Never substitute a same-version
        // rebuild, or retry a failed download with an old prompt.
        let candidate = inner.candidate.take().ok_or(CHECK_CHANGED)?;
        Ok((candidate.update, candidate.info))
    }

    pub async fn rollback_candidate(
        self: &Arc<Self>,
        app: &AppHandle,
        target: &str,
    ) -> Result<(Update, UpdateInfo), String> {
        self.check_workspace()?;
        self.check_tier1a_interlock()?;
        #[cfg(target_os = "macos")]
        if personal_build() {
            let service = self.clone();
            let handle = app.clone();
            let prior = target.to_owned();
            return tauri::async_runtime::spawn_blocking(move || service.previous_personal(&handle, &prior))
                .await.map_err(|_| "读取个人回滚包中断".to_owned())?;
        }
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
        let mut info = platform_info(&update, &release.tag_name, channel)?;
        if info.version != target_version.to_string() {
            return Err("回滚清单版本与目标版本不一致".into());
        }
        if !rollback_persistence_allowed(info.persistence_version) {
            return Err(format!(
                "无法回滚：目标版本声明支持的持久数据格式 v{} 低于当前 v{}；已停止，未修改任何数据。",
                info.persistence_version, PERSISTENCE_FORMAT_VERSION
            ));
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
        let seed = format!(
            "{kind}\0{from}\0{to}\0{}\0{}",
            std::process::id(),
            now_millis()
        );
        let fingerprint = &sha256_hex(seed.as_bytes())[..12];
        let kind_tag = if kind == "rollback" { 'r' } else { 'i' };
        for attempt in 0..100u32 {
            // Keep the on-disk identity compact: version strings are stored in
            // snapshot.json, never baked into a length-limited directory name.
            let id = if attempt == 0 {
                format!("{}-{kind_tag}-{fingerprint}", now_millis())
            } else {
                format!("{}-{kind_tag}-{fingerprint}-{attempt}", now_millis())
            };
            if !valid_id_component(&id) {
                return Err("生成的更新快照标识无效".into());
            }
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
        self.create_snapshot_with(kind, from, to, db, crate::native_preview::sync_parent_dir)
    }

    fn create_snapshot_with<D>(
        &self,
        kind: &str,
        from: &str,
        to: &str,
        db: &Mutex<Store>,
        dir_sync_fn: D,
    ) -> Result<String, String>
    where
        D: FnOnce(&Path) -> std::io::Result<()>,
    {
        self.check_workspace()?;
        self.check_tier1a_interlock()?;
        let (id, staging, final_dir) = self.snapshot_paths(kind, from, to)?;
        let staged_workspace = staging.join("workspace-v1");
        let pre_rename = (|| -> Result<(), String> {
            fs::create_dir_all(&staged_workspace)
                .map_err(|e| format!("创建快照工作区失败：{e}"))?;
            let staged_db = staged_workspace.join("workspace.sqlite3");
            let (db_version, copied, db_sha256, db_bytes) = {
                let store = db.lock().map_err(|_| "工作区数据库已锁定，无法创建快照".to_owned())?;
                store.verify_owner()?;
                let db_version = store.schema_version();
                store
                    .backup_to(&staged_db)
                    .map_err(|e| format!("备份数据库失败，已取消更新：{e}"))?;
                let copied = snapshot_files::copy(&self.workspace_dir, &staged_workspace)?;
                store.verify_owner()?;
                self.check_workspace()?;
                #[cfg(not(windows))]
                crate::dsh_live::check_workspace(&staged_workspace)?;
                let (db_bytes, db_sha256) = sha256_file(&staged_db)?;
                (db_version, copied, db_sha256, db_bytes)
            };
            let manifest = SnapshotManifest {
                schema: SNAPSHOT_SCHEMA,
                kind: kind.to_owned(),
                from_version: from.to_owned(),
                to_version: to.to_owned(),
                created_at: now_secs(),
                db_user_version: db_version,
                db_sha256,
                db_bytes,
                copied_files: copied,
                workspace_path: "workspace-v1".into(),
                persistence_version: Some(PERSISTENCE_FORMAT_VERSION),
            };
            write_json(&staging.join("snapshot.json"), &manifest)?;
            db.lock().map_err(|_| "工作区数据库已锁定，无法提交快照")?.verify_owner()?;
            self.check_startup_state()?;
            fs::rename(&staging, &final_dir)
                .map_err(|e| format!("提交更新前快照失败：{e}"))?;
            Ok(())
        })();
        if let Err(error) = pre_rename {
            let _ = fs::remove_dir_all(&staging);
            return Err(error);
        }
        // Snapshot directory is already published at `final_dir`; do NOT remove
        // it or pretend publish did not occur if directory fsync fails.
        if let Err(error) = dir_sync_fn(&final_dir) {
            let msg = format!("提交更新前快照后同步目录失败（快照目录已发布）：{error}");
            if let Ok(mut inner) = self.inner.lock() {
                inner.warning = Some(msg.clone());
            }
            return Err(msg);
        }
        Ok(id)
    }

    fn mark_pending(&self, kind: &str, from: &str, to: &str, snapshot: &str) -> Result<(), String> {
        self.check_workspace()?;
        self.check_tier1a_interlock()?;
        let mut inner = self.inner.lock().map_err(|_| "更新状态已锁定".to_owned())?;
        if inner.state.pending.is_some() {
            return Err(PENDING_RESTART.into());
        }
        let mut next = inner.state.clone();
        next.pending = Some(Pending {
            kind: kind.to_owned(),
            from_version: from.to_owned(),
            to_version: to.to_owned(),
            snapshot: snapshot.to_owned(),
            started_at: now_secs(),
        });
        ownership::compare_state(&self.updater_dir, &inner.state)?;
        match write_json_phase(&state_path(&self.updater_dir), &next) {
            Ok(()) => {
                inner.state = next;
                Ok(())
            }
            Err(crate::native_preview::PersistError::PreRename(error)) => Err(error),
            Err(crate::native_preview::PersistError::PostRenameDirSync(error)) => {
                inner.state = next;
                let message = format!("更新待处理标记已写入但目录同步未确认：{error}");
                inner.warning = Some(message.clone());
                Err(message)
            }
        }
    }

    /// Clears the pending update marker.
    ///
    /// The in-memory state only follows the disk: a pre-rename failure leaves
    /// the marker on disk, so the in-memory pending stays and the caller is
    /// told the clear did not happen. A post-rename directory-sync failure
    /// means the disk already holds the cleared state, so the in-memory state
    /// is adopted and the durability uncertainty is recorded.
    fn clear_pending(&self) -> Result<(), String> {
        self.clear_pending_with(|path, state| write_json_phase(path, state))
    }

    fn clear_pending_with<F>(&self, writer: F) -> Result<(), String>
    where
        F: FnOnce(&Path, &State) -> Result<(), crate::native_preview::PersistError>,
    {
        let Ok(mut inner) = self.inner.lock() else {
            return Err("更新状态已锁定，无法清除待处理标记".into());
        };
        if inner.state.pending.is_none() {
            return Ok(());
        }
        let mut next = inner.state.clone();
        next.pending = None;
        ownership::compare_state(&self.updater_dir, &inner.state)?;
        match writer(&state_path(&self.updater_dir), &next) {
            Ok(()) => {
                inner.state = next;
                Ok(())
            }
            Err(crate::native_preview::PersistError::PreRename(error)) => {
                // The disk still carries the pending marker. The in-memory
                // state is left untouched so memory and disk stay in
                // agreement, and the caller is told the clear did not happen.
                Err(format!("清除待处理更新标记失败，磁盘仍保留该标记：{error}"))
            }
            Err(crate::native_preview::PersistError::PostRenameDirSync(error)) => {
                // The disk already holds the cleared state: adopt it in memory
                // and record the durability uncertainty.
                inner.state = next;
                let message = format!("更新待处理标记已清除但目录同步未确认：{error}");
                inner.warning = Some(message.clone());
                Err(message)
            }
        }
    }

    fn snapshot_valid(&self, id: &str) -> bool {
        valid_id_component(id)
            && self
                .updater_dir
                .join("snapshots")
                .join(id)
                .join("workspace-v1")
                .join("workspace.sqlite3")
                .is_file()
    }

    // The Tier 1A probe releases its directory lock on return. Recheck at
    // recovery write boundaries, including retries after a failed Store::open.
    // An ordinary boot without pending state or a marker must still show HOST_LOST.
    fn check_recovery_write(&self) -> Result<(), String> {
        self.check_workspace()?;
        self.check_tier1a_interlock()
    }

    fn recovery_dir(&self) -> PathBuf {
        self.updater_dir.join("recovery")
    }

    fn recovery_marker_path(&self) -> PathBuf {
        self.recovery_dir().join("db-restore.json")
    }

    fn pending_install(&self) -> Result<Option<Pending>, String> {
        let inner = self.inner.lock().map_err(|_| "更新状态已锁定".to_owned())?;
        Ok(inner.state.pending.clone())
    }

    fn read_restore_marker(&self) -> Result<Option<RestoreMarker>, String> {
        let path = self.recovery_marker_path();
        let bytes = match fs::read(&path) {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(error) => {
                return Err(format!(
                    "无法读取更新数据库恢复记录，已停止启动，未改动数据库：{error}"
                ));
            }
        };
        let marker: RestoreMarker = serde_json::from_slice(&bytes).map_err(|_| {
            "更新数据库恢复记录损坏或不完整，已停止启动，未改动数据库".to_owned()
        })?;
        if marker.schema != RECOVERY_MARKER_SCHEMA
            || !valid_id_component(&marker.snapshot)
            || !valid_id_component(&marker.archive_dir)
            || marker.kind != "install"
            || marker.from_version.trim().is_empty()
            || marker.to_version.trim().is_empty()
            || !is_lower_hex(&marker.snapshot_db_sha256, 64)
            || marker.db_user_version == 0
            || !matches!(marker.stage.as_str(), "prepared" | "swapped")
        {
            return Err("更新数据库恢复记录不完整或字段无效，已停止启动，未改动数据库".into());
        }
        Ok(Some(marker))
    }

    fn write_restore_marker(&self, marker: &RestoreMarker) -> Result<(), String> {
        self.check_recovery_write()?;
        self.check_startup_state()?;
        write_json(&self.recovery_marker_path(), marker)
    }

    fn archive_restore_marker(&self, marker: &RestoreMarker) -> Result<PathBuf, String> {
        self.check_recovery_write()?;
        self.check_startup_state()?;
        let from = self.recovery_marker_path();
        let history = self.recovery_dir().join("history");
        fs::create_dir_all(&history).map_err(|e| format!("创建恢复证据归档目录失败：{e}"))?;
        let to = history.join(format!("{}-restore.json", marker.archive_dir));
        if !from.exists() {
            return Ok(to);
        }
        if to.exists() {
            return Err("恢复证据归档目标已存在，未覆盖".into());
        }
        fs::rename(&from, &to).map_err(|e| format!("归档数据库恢复证据失败：{e}"))?;
        Ok(to)
    }

    fn read_snapshot_manifest(&self, id: &str) -> Result<SnapshotManifest, String> {
        if !valid_id_component(id) {
            return Err("更新前快照标识无效".into());
        }
        let path = self
            .updater_dir
            .join("snapshots")
            .join(id)
            .join("snapshot.json");
        let bytes = fs::read(&path)
            .map_err(|_| "更新前快照缺少 snapshot.json 证据，无法恢复".to_owned())?;
        let manifest: SnapshotManifest = serde_json::from_slice(&bytes)
            .map_err(|_| "更新前快照证据损坏或不完整，无法恢复".to_owned())?;
        if manifest.schema != SNAPSHOT_SCHEMA
            || manifest.workspace_path != "workspace-v1"
            || manifest.db_user_version == 0
            || manifest.db_bytes == 0
            || !is_lower_hex(&manifest.db_sha256, 64)
        {
            return Err("更新前快照证据不完整或字段无效，无法恢复".into());
        }
        Ok(manifest)
    }

    fn verify_snapshot_evidence(&self, pending: &Pending) -> Result<SnapshotEvidence, String> {
        if pending.kind != "install" {
            return Err("只有安装更新的快照可用于启动恢复".into());
        }
        self.verify_snapshot_database(&pending.kind, &pending.from_version, &pending.to_version, &pending.snapshot)
    }

    fn verify_snapshot_database(
        &self, kind: &str, from: &str, to: &str, snapshot: &str,
    ) -> Result<SnapshotEvidence, String> {
        if !valid_id_component(snapshot) {
            return Err("更新前快照标识无效".into());
        }
        snapshot_files::check_layout(&self.updater_dir, snapshot)?;
        let manifest = self.read_snapshot_manifest(snapshot)?;
        if manifest.kind != kind
            || manifest.from_version != from
            || manifest.to_version != to
        {
            return Err("更新前快照身份与待恢复更新不一致，无法恢复".into());
        }
        let source = self
            .updater_dir
            .join("snapshots")
            .join(snapshot)
            .join("workspace-v1")
            .join("workspace.sqlite3");
        #[cfg(not(windows))]
        crate::dsh_live::check_workspace(source.parent().ok_or("快照路径无效")?)?;
        let metadata = fs::metadata(&source).map_err(|_| {
            "更新前快照缺少 workspace.sqlite3，恢复证据不完整，无法恢复".to_owned()
        })?;
        if metadata.len() != manifest.db_bytes {
            return Err("更新前快照数据库大小与证据不一致，无法恢复".into());
        }
        let (bytes, digest) = sha256_file(&source)?;
        if bytes != manifest.db_bytes || digest != manifest.db_sha256 {
            return Err("更新前快照数据库 SHA-256 与证据不一致，无法恢复".into());
        }
        validate_sqlite_file(&source, Some(manifest.db_user_version))
            .map_err(|e| format!("更新前快照数据库完整性校验失败，无法恢复：{e}"))?;
        Ok(SnapshotEvidence { manifest, source })
    }

    fn validate_restore_marker(
        &self,
        marker: &RestoreMarker,
        pending: &Pending,
        evidence: &SnapshotEvidence,
    ) -> Result<(), String> {
        if marker.schema != RECOVERY_MARKER_SCHEMA
            || marker.kind != "install"
            || marker.snapshot != pending.snapshot
            || marker.from_version != pending.from_version
            || marker.to_version != pending.to_version
            || marker.snapshot_db_sha256 != evidence.manifest.db_sha256
            || marker.db_user_version != evidence.manifest.db_user_version
        {
            return Err("数据库恢复记录与待恢复更新证据不一致，已停止启动，未改动数据库".into());
        }
        if let Some(copy) = &marker.migration {
            if !is_lower_hex(&copy.id, 32) || copy.db_bytes == 0 || !is_lower_hex(&copy.db_sha256, 64)
                || copy.db_user_version != crate::store::WORKSPACE_SCHEMA_VERSION
                || copy.db_user_version <= marker.db_user_version
            {
                return Err("恢复记录中的迁移证据不完整，已停止启动".into());
            }
            let file = copy.path(&self.recovery_dir().join(&marker.archive_dir));
            if !copy.matches(&file)? {
                return Err("迁移副本与恢复证据不一致，已停止启动".into());
            }
            validate_sqlite_file(&file, Some(copy.db_user_version))?;
        }
        Ok(())
    }

    fn create_restore_marker(
        &self,
        pending: &Pending,
        evidence: &SnapshotEvidence,
    ) -> Result<RestoreMarker, String> {
        self.check_recovery_write()?;
        let recovery = self.recovery_dir();
        fs::create_dir_all(&recovery).map_err(|e| format!("创建恢复目录失败：{e}"))?;
        for attempt in 0..100u32 {
            let archive_dir = format!(
                "failed-start-{}-{}-{attempt}",
                now_millis(),
                std::process::id()
            );
            if !valid_id_component(&archive_dir) || recovery.join(&archive_dir).exists() {
                continue;
            }
            let marker = RestoreMarker {
                schema: RECOVERY_MARKER_SCHEMA,
                snapshot: pending.snapshot.clone(),
                kind: "install".into(),
                from_version: pending.from_version.clone(),
                to_version: pending.to_version.clone(),
                snapshot_db_sha256: evidence.manifest.db_sha256.clone(),
                db_user_version: evidence.manifest.db_user_version,
                migration: None,
                archive_dir,
                stage: "prepared".into(),
                started_at: now_secs(),
            };
            self.write_restore_marker(&marker)?;
            fs::create_dir_all(recovery.join(&marker.archive_dir))
                .map_err(|e| format!("创建失败数据库归档目录失败：{e}"))?;
            return Ok(marker);
        }
        Err("无法分配唯一的失败数据库归档目录".into())
    }

    /// Complete (or retry) restoring the pre-update database from evidence.
    ///
    /// The snapshot DB and a staged byte-for-byte copy are validated before
    /// the official DB is moved. The restore marker makes every crash point
    /// retryable: `recover_before_open` must run before `Store::open` so a
    /// missing official DB can never be mistaken for a fresh workspace.
    fn complete_failed_start_recovery_inner(
        &self,
        db_path: &Path,
        fault: Option<RecoveryFault>,
    ) -> Result<PathBuf, String> {
        let pending = self
            .pending_install()?
            .ok_or_else(|| "没有待恢复的更新记录".to_owned())?;
        if pending.kind != "install" || pending.to_version != self.current_label {
            return Err("当前更新记录不支持数据库启动恢复".into());
        }
        self.check_recovery_write()?;
        self.check_startup_state()?;
        let evidence = self.verify_snapshot_evidence(&pending)?;
        let intact = ownership::intact_database(db_path)?;
        let mut marker = match self.read_restore_marker()? {
            Some(marker) => {
                self.validate_restore_marker(&marker, &pending, &evidence)?;
                marker
            }
            None if intact => return Err("数据库未确认损坏，拒绝用更新前快照替换。".into()),
            None => self.create_restore_marker(&pending, &evidence)?,
        };
        self.check_recovery_write()?;
        let archive = self.recovery_dir().join(&marker.archive_dir);
        fs::create_dir_all(&archive).map_err(|e| format!("创建失败库保留目录失败：{e}"))?;
        // Never migrate a restored official DB in place. Startup can reconcile
        // records with timestamps, so re-running a migration and hoping for the
        // same bytes after a crash is not reliable. Keep the verified image.
        if marker.db_user_version < crate::store::WORKSPACE_SCHEMA_VERSION && marker.migration.is_none() {
            if marker.stage == "swapped" && sha256_file(db_path)?.1 != marker.snapshot_db_sha256 {
                return Err("已切换的旧版数据库与快照证据不一致，拒绝覆盖".into());
            }
            self.check_recovery_write()?;
            let copy = prepare_migrated_snapshot(&archive, &evidence, fault)?;
            marker.migration = Some(copy);
            marker.stage = "prepared".into();
            self.write_restore_marker(&marker)?;
        }
        let stage = self.recovery_dir().join(RESTORE_STAGE_NAME);
        let (source, expected_sha, expected_version) = match &marker.migration {
            Some(copy) => (copy.path(&archive), &copy.db_sha256, copy.db_user_version),
            None => (evidence.source.clone(), &marker.snapshot_db_sha256, marker.db_user_version),
        };
        copy_snapshot_to_stage(&source, &stage, expected_sha, expected_version, fault)?;
        if fault == Some(RecoveryFault::AfterStageBeforeArchive) {
            return Err("注入故障：待恢复副本校验后、切换正式库前中断".into());
        }

        let db_name = db_path
            .file_name()
            .and_then(|v| v.to_str())
            .ok_or_else(|| "数据库路径无效".to_owned())?
            .to_owned();
        let official_hash = if db_path.try_exists().map_err(|e| e.to_string())? {
            Some(sha256_file(db_path)?.1)
        } else {
            None
        };
        let already_restored = official_hash.as_ref() == Some(expected_sha);
        let legacy_swap = marker.migration.is_some()
            && official_hash.as_ref() == Some(&marker.snapshot_db_sha256);
        if intact && !already_restored && !legacy_swap {
            return Err("恢复期间出现另一份可读数据库，已保留现场，未覆盖。".into());
        }
        if marker.stage == "swapped" && !already_restored {
            return Err("恢复证据冲突：正式库与已切换的副本不一致，已停止且未覆盖。".into());
        }
        for suffix in ["-wal", "-shm", "-journal", ""] {
            let official = PathBuf::from(format!("{}{}", db_path.display(), suffix));
            if !official.exists() || (suffix.is_empty() && already_restored) {
                continue;
            }
            let mut archived = archive.join(format!("{db_name}{suffix}"));
            if archived.exists() && suffix.is_empty() && marker.migration.is_some()
                && official_hash.as_ref() == Some(&marker.snapshot_db_sha256)
            {
                // A prior build already swapped the original snapshot and
                // retained the failed DB. Preserve both without overwriting.
                archived = archive.join("restored-before-migration.sqlite3");
            }
            if archived.exists() {
                return Err(format!(
                    "恢复证据冲突：原库归档已存在但正式库仍有不同内容（{}）；已停止且未覆盖。",
                    official.display()
                ));
            }
            self.check_recovery_write()?;
            self.check_startup_state()?;
            fs::rename(&official, &archived)
                .map_err(|e| format!("保留失败数据库文件失败，未继续恢复：{e}"))?;
            crate::native_preview::sync_parent_dir(&archived)
                .map_err(|e| format!("原库归档目录同步失败，未继续恢复：{e}"))?;
        }
        if fault == Some(RecoveryFault::AfterArchiveBeforeSwap) {
            return Err("注入故障：原库已归档、正式库切换前中断".into());
        }
        self.check_recovery_write()?;
        self.check_startup_state()?;
        if already_restored {
            let _ = fs::remove_file(&stage);
        } else {
            fs::rename(&stage, db_path).map_err(|e| {
                format!("切换已校验的恢复副本失败，正式库尚未替换：{e}")
            })?;
        }
        // Always fsync the parent directory on both fresh swap and retry so a
        // prior post-rename directory-sync failure is durably completed before
        // advancing the restore marker to "swapped".
        if fault == Some(RecoveryFault::DirSyncAfterSwap) {
            return Err("注入故障：正式库已切换、目录同步未确认".into());
        }
        crate::native_preview::sync_parent_dir(db_path)
            .map_err(|e| format!("切换已校验的恢复副本后同步目录失败：{e}"))?;
        if fault == Some(RecoveryFault::AfterSwapBeforeMarker) {
            return Err("注入故障：正式库已切换、恢复标记更新前中断".into());
        }
        if marker.stage != "swapped" {
            let mut swapped = marker;
            swapped.stage = "swapped".into();
            self.write_restore_marker(&swapped)?;
        }
        Ok(archive)
    }

    // A lost or quarantined state file loads defaults too. Only a matching
    // committed settlement permits cleanup after a crash between the state
    // write and the marker rename. Never open a missing DB to check it.
    fn archive_settled_restore(
        &self,
        marker: &RestoreMarker,
        db_path: &Path,
    ) -> Result<(), String> {
        self.check_recovery_write()?;
        let state = self
            .inner
            .lock()
            .map_err(|_| "更新状态已锁定".to_owned())?
            .state
            .clone();
        let Some(version) = state.last_db_user_version else {
            return Err("缺少数据库恢复结算证据，已停止启动并保留恢复记录".into());
        };
        let committed = state.last_outcome.as_ref().is_some_and(|outcome| {
            outcome.kind == "startup_recovered"
                && outcome.from_version.as_deref() == Some(marker.from_version.as_str())
                && outcome.to_version.as_deref() == Some(marker.to_version.as_str())
                && match state.last_recovery_archive.as_deref() {
                    Some(archive) => archive == marker.archive_dir,
                    // Only the pre-v10 format predates both migration and archive identity.
                    None if marker.migration.is_none() && version < 10 => {
                        outcome.at >= marker.started_at
                    }
                    None => false,
                }
        });
        if !committed
            || state.pending.is_some()
            || marker.stage != "swapped"
            || state.last_good_version.as_deref() != Some(marker.to_version.as_str())
            || version < marker.db_user_version
            || marker
                .migration
                .as_ref()
                .is_some_and(|copy| version != copy.db_user_version)
        {
            return Err("数据库恢复记录与结算证据不一致，已停止启动并保留恢复记录".into());
        }
        // The settled workspace may have received later writes if archiving
        // alone failed. Check integrity and version, never roll back that data.
        validate_sqlite_file(db_path, Some(version))?;
        self.archive_restore_marker(marker)?;
        Ok(())
    }

    fn recover_before_open(
        &self,
        db_path: &Path,
        fault: Option<RecoveryFault>,
    ) -> Result<bool, String> {
        let pending = self.pending_install()?;
        let marker = self.read_restore_marker()?;
        match (pending, marker) {
            (None, Some(marker)) => {
                self.archive_settled_restore(&marker, db_path)?;
                Ok(false)
            }
            (Some(_), Some(_)) => {
                self.complete_failed_start_recovery_inner(db_path, fault)?;
                Ok(true)
            }
            (Some(pending), None) => {
                if ownership::missing_or_short(db_path)? {
                    if pending.kind == "install" && pending.to_version == self.current_label {
                        self.complete_failed_start_recovery_inner(db_path, fault)?;
                        Ok(true)
                    } else {
                        Err("待完成更新的工作区数据库缺失或不是有效 SQLite 文件；拒绝创建空库并结算。".into())
                    }
                } else {
                    Ok(false)
                }
            }
            (None, None) => Ok(false),
        }
    }

    fn has_pending_install_for_current(&self) -> Result<bool, String> {
        Ok(self
            .pending_install()?
            .is_some_and(|pending| pending.kind == "install" && pending.to_version == self.current_label))
    }

    /// Finish the startup state machine after the workspace database opened.
    /// This is the only place a pending install/rollback becomes "last good".
    #[cfg(test)]
    fn finalize_startup(&self, version: u32, restored: bool) -> Result<Option<Outcome>, String> {
        let file = File::open(self.workspace_dir.join("workspace.sqlite3")).ok();
        self.finalize_open_database(version, restored, file.as_ref(), None)
    }

    fn finalize_open_database(
        &self,
        db_user_version: u32,
        startup_restored: bool,
        database: Option<&File>,
        owner: Option<&WorkspaceOwner>,
    ) -> Result<Option<Outcome>, String> {
        self.check_workspace()?;
        let marker = self.read_restore_marker()?;
        self.check_startup_state()?;
        let db_usable = database.is_some_and(database_file_looks_usable);
        let current = self.current_label.clone();
        let now = now_secs();
        let mut inner = self.inner.lock().map_err(|_| "更新状态已锁定".to_owned())?;
        let Some(pending) = inner.state.pending.clone() else {
            if startup_restored {
                return Err("没有待结算更新，不能使用数据库恢复成功凭证".into());
            }
            if marker.is_some() {
                // Check Tier 1A interlock first, and still never retire a marker
                // from finalize_startup (only the pre-open check may retire a settled marker).
                self.check_recovery_write()?;
                return Err("打开数据库期间恢复记录发生变化，已停止结算并保留现场".into());
            }
            let mut next = inner.state.clone();
            if next.last_good_version.is_none() {
                next.last_good_version = Some(current);
            }
            next.last_db_user_version = Some(db_user_version);
            if let Some(owner) = owner { owner.verify()?; }
            ownership::compare_state(&self.updater_dir, &inner.state)?;
            match write_json_phase(&state_path(&self.updater_dir), &next) {
                Ok(()) => inner.state = next,
                Err(crate::native_preview::PersistError::PreRename(error)) => return Err(error),
                Err(crate::native_preview::PersistError::PostRenameDirSync(error)) => {
                    inner.state = next;
                    let message = format!("更新状态已写入但目录同步未确认：{error}");
                    inner.warning = Some(message.clone());
                    return Err(message);
                }
            }
            return Ok(None);
        };

        if !matches!(pending.kind.as_str(), "install" | "rollback")
            || pending.from_version == pending.to_version
            || Version::parse(&pending.from_version).is_err()
            || Version::parse(&pending.to_version).is_err()
        {
            return Err("待处理更新的版本或操作无效，已保留记录与快照。".into());
        }
        let target_matches = pending.to_version == current;
        self.check_tier1a_interlock()?;
        let mut recovered_marker = None;
        if pending.kind == "install" && target_matches {
            match (&marker, startup_restored) {
                (Some(marker), true) => {
                    let evidence = self.verify_snapshot_evidence(&pending)?;
                    self.validate_restore_marker(marker, &pending, &evidence)?;
                    if marker.stage != "swapped" {
                        return Err("数据库恢复尚未完成，拒绝将更新标记为成功".into());
                    }
                    if !db_usable {
                        return Err("恢复后的工作区数据库缺失或损坏，拒绝结算更新".into());
                    }
                    if let Some(copy) = &marker.migration {
                        let mut file = database.ok_or("缺少已打开数据库")?;
                        file.rewind().map_err(|e| e.to_string())?;
                        let (size, hash) = sha256_reader(file)?;
                        if db_user_version != copy.db_user_version || size != copy.db_bytes || hash != copy.db_sha256 {
                            return Err("正式数据库与已核验的迁移证据不符，拒绝结算更新".into());
                        }
                    } else if db_user_version != marker.db_user_version {
                        return Err("缺少恢复数据库的迁移证据，拒绝结算更新".into());
                    }
                    recovered_marker = Some(marker.clone());
                }
                (Some(_), false) => {
                    return Err(
                        "检测到尚未结算的数据库恢复记录；拒绝将更新标记为成功，请重启并完成恢复"
                            .into(),
                    );
                }
                (None, true) => {
                    return Err("缺少可核验的数据库恢复记录，拒绝将更新标记为成功".into());
                }
                (None, false) => {
                    if !db_usable {
                        return Err(
                            "待结算更新的工作区数据库缺失或损坏，拒绝将更新标记为成功".into(),
                        );
                    }
                }
            }
        } else if startup_restored {
            return Err("当前更新记录不支持以数据库恢复成功结算".into());
        } else if marker.is_some() {
            return Err("存在与当前更新不一致的数据库恢复记录，拒绝结算".into());
        }
        if target_matches && !db_usable {
            return Err("待结算更新的工作区数据库缺失或损坏，拒绝将更新标记为成功".into());
        }

        let kind = if target_matches {
            if pending.kind == "install" {
                if recovered_marker.is_some() {
                    "startup_recovered"
                } else {
                    "updated"
                }
            } else {
                "rolled_back"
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
        let outcome = Outcome {
            kind: kind.to_owned(),
            from_version: Some(pending.from_version.clone()),
            to_version: Some(pending.to_version.clone()),
            at: now,
            detail: (kind == "startup_recovered").then(|| {
                "检测到新版本初始化数据库失败，已保留失败库副本并恢复更新前快照。".to_owned()
            }),
        };
        let mut next = inner.state.clone();
        next.pending = None;
        if matches!(kind, "updated" | "rolled_back" | "startup_recovered") {
            next.previous_good_version =
                Some(pending.from_version.clone()).filter(|version| version != &current);
            next.last_good_version = Some(current);
        } else if kind == "indeterminate" {
            // Running a third binary is not evidence that either side of the
            // interrupted update was installed. Retain the last known version.
            next.previous_good_version = None;
        }
        next.last_db_user_version = Some(db_user_version);
        next.last_outcome = Some(outcome.clone());
        next.last_recovery_archive = recovered_marker.as_ref().map(|marker| marker.archive_dir.clone());
        // Persist the settlement before archiving the marker: if a pre-rename
        // write fails, pending+marker remain authoritative for a later retry.
        // If directory fsync fails after rename, adopt `next` in memory to stay
        // consistent with disk and surface a durability warning.
        self.check_recovery_write()?;
        if let Some(owner) = owner { owner.verify()?; }
        ownership::compare_state(&self.updater_dir, &inner.state)?;
        match write_json_phase(&state_path(&self.updater_dir), &next) {
            Ok(()) => inner.state = next,
            Err(crate::native_preview::PersistError::PreRename(error)) => return Err(error),
            Err(crate::native_preview::PersistError::PostRenameDirSync(error)) => {
                inner.state = next;
                let message = format!("更新结算已写入但目录同步未确认：{error}");
                inner.warning = Some(message.clone());
                return Err(message);
            }
        }
        drop(inner);
        if let Some(marker) = recovered_marker {
            // Settlement is durable. If blocked, leave the marker for the
            // marker-only branch on the next boot and report the failed archive.
            self.archive_restore_marker(&marker)
                .map_err(|e| format!("更新已结算，恢复记录尚未归档：{e}"))?;
        }
        Ok(Some(outcome))
    }

    /// Remove only abandoned updater-owned staging directories. Snapshots,
    /// release archives and user data are never candidates for cleanup.
    pub fn cleanup_stale_staging(&self, max_age: Duration, now: SystemTime) -> Vec<String> {
        let mut removed = Vec::new();
        if self.check_workspace().is_err() { return removed; }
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

fn valid_id_component(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value != "."
        && !value.contains("..")
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

fn sha256_file(path: &Path) -> Result<(u64, String), String> {
    let file = File::open(path).map_err(|e| format!("无法读取 {}：{e}", path.display()))?;
    sha256_reader(file)
}

fn sha256_reader(mut file: impl Read) -> Result<(u64, String), String> {
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 65536];
    let mut total = 0u64;
    loop {
        let read = file
            .read(&mut buffer)
            .map_err(|e| format!("读取校验内容失败：{e}"))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
        total = total.saturating_add(read as u64);
    }
    let digest = hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    Ok((total, digest))
}

fn database_file_looks_usable(mut file: &File) -> bool {
    let Ok(metadata) = file.metadata() else {
        return false;
    };
    if !metadata.is_file() || metadata.len() < 100 {
        return false;
    }
    let mut header = [0u8; 16];
    file.read_exact(&mut header).is_ok() && &header == b"SQLite format 3\0"
}

fn validate_sqlite_file(path: &Path, expected_user_version: Option<u32>) -> Result<u32, String> {
    let connection = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NOFOLLOW,
    )
    .map_err(|e| format!("无法只读打开 SQLite：{e}"))?;
    let integrity: String = connection
        .query_row("PRAGMA integrity_check", [], |row| row.get(0))
        .map_err(|e| format!("SQLite integrity_check 读取失败：{e}"))?;
    if integrity != "ok" {
        return Err(format!("SQLite integrity_check 未通过：{integrity}"));
    }
    let violations: i64 = connection
        .query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |row| {
            row.get(0)
        })
        .map_err(|e| format!("SQLite 外键检查失败：{e}"))?;
    if violations != 0 {
        return Err(format!("SQLite 外键检查发现 {violations} 条违规"));
    }
    let user_version: i64 = connection
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(|e| format!("SQLite user_version 读取失败：{e}"))?;
    let version = u32::try_from(user_version)
        .ok()
        .filter(|value| *value > 0)
        .ok_or_else(|| "SQLite user_version 无效".to_owned())?;
    if let Some(expected) = expected_user_version {
        if version != expected {
            return Err(format!(
                "SQLite user_version {version} 与快照证据 {expected} 不一致"
            ));
        }
    }
    Ok(version)
}

fn prepare_migrated_snapshot(
    archive: &Path,
    evidence: &SnapshotEvidence,
    fault: Option<RecoveryFault>,
) -> Result<MigratedSnapshot, String> {
    let mut copy = MigratedSnapshot {
        // Archive-local filename only. create_new rejects a collision. The
        // verified digest and snapshot binding identify the migrated bytes.
        id: format!("{:032x}", SystemTime::now().duration_since(UNIX_EPOCH)
            .map_err(|e| e.to_string())?.as_nanos()),
        db_user_version: crate::store::WORKSPACE_SCHEMA_VERSION,
        db_bytes: 0,
        db_sha256: String::new(),
    };
    let path = copy.path(archive);
    if path.try_exists().map_err(|e| e.to_string())? {
        return Err("迁移副本已存在，未覆盖".into());
    }
    copy_snapshot_to_stage(
        &evidence.source, &path, &evidence.manifest.db_sha256, evidence.manifest.db_user_version, fault,
    )?;
    let migrated = Store::open(&path).map_err(|e| format!("恢复副本迁移失败，未切换正式库：{e}"))?;
    drop(migrated);
    validate_sqlite_file(&path, Some(copy.db_user_version))?;
    fs::OpenOptions::new().write(true).open(&path).and_then(|file| file.sync_all())
        .and_then(|_| crate::native_preview::sync_parent_dir(&path))
        .and_then(|_| crate::native_preview::sync_parent_dir(archive))
        .map_err(|e| format!("迁移副本同步失败，未切换正式库：{e}"))?;
    (copy.db_bytes, copy.db_sha256) = sha256_file(&path)?;
    Ok(copy)
}

fn copy_snapshot_to_stage(
    source: &Path,
    stage: &Path,
    expected_sha256: &str,
    expected_user_version: u32,
    fault: Option<RecoveryFault>,
) -> Result<(), String> {
    if let Some(parent) = stage.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建恢复暂存目录失败：{e}"))?;
    }
    if stage.file_name().is_some_and(|name| name == RESTORE_STAGE_NAME) && stage.exists() {
        fs::remove_file(stage).map_err(|e| format!("清理旧恢复暂存副本失败：{e}"))?;
    }
    let mut reader = File::open(source)
        .map_err(|e| format!("打开更新前快照数据库失败：{e}"))?;
    let mut options = fs::OpenOptions::new();
    options.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut writer = options.open(stage).map_err(|e| format!("创建恢复暂存副本失败：{e}"))?;
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 65536];
    let mut total = 0u64;
    loop {
        let read = reader
            .read(&mut buffer)
            .map_err(|e| format!("读取更新前快照数据库失败：{e}"))?;
        if read == 0 {
            break;
        }
        writer
            .write_all(&buffer[..read])
            .map_err(|e| format!("写入恢复暂存副本失败：{e}"))?;
        hasher.update(&buffer[..read]);
        total = total.saturating_add(read as u64);
        if fault == Some(RecoveryFault::CopyMidway) {
            let _ = writer.flush();
            let _ = writer.sync_all();
            return Err("注入故障：复制快照数据库中途失败".into());
        }
    }
    writer
        .flush()
        .and_then(|_| writer.sync_all())
        .map_err(|e| format!("落盘恢复暂存副本失败：{e}"))?;
    drop(writer);
    let digest = hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    let (written, written_digest) = sha256_file(stage)?;
    if written != total || digest != expected_sha256.to_ascii_lowercase() || written_digest != digest
    {
        return Err("恢复暂存副本字节数与 SHA-256 校验失败，未切换正式数据库".into());
    }
    validate_sqlite_file(stage, Some(expected_user_version))
        .map_err(|e| format!("恢复暂存副本 SQLite 校验失败，未切换正式数据库：{e}"))?;
    Ok(())
}

fn open_workspace_with_recovery_inner(
    service: &Service,
    db_path: &Path,
    fault: Option<RecoveryFault>,
    first_open: impl FnOnce(&Path) -> crate::Result<Store>,
) -> Result<(Store, Option<Outcome>), String> {
    service.check_workspace()?;
    let (lease, fresh) = service.claim_workspace(db_path)?;
    // Never call Store::open first when a restore marker or a missing/corrupt
    // DB under a pending update exists: SQLite would create an empty workspace
    // and the startup state machine could mistake that for a successful update.
    let mut restored = service.recover_before_open(db_path, fault)?;
    // SQLite can migrate a healthy DB and reconcile pending turns on open.
    // Keep a veto outside the match so it can never trigger fallback recovery.
    if service.pending_install()?.is_some() {
        service.check_recovery_write()?;
    }
    let mut identity = ownership::DatabaseIdentity::capture(db_path, fresh)?;
    let mut store = match first_open(db_path) {
        Ok(store) => store,
        Err(error) if error.is::<crate::session_lifecycle::BackupFailure>() => {
            return Err(error.to_string());
        }
        Err(first_error) if restored => {
            return Err(format!(
                "恢复更新前快照后数据库仍无法打开，未结算更新：{first_error}"
            ));
        }
        Err(first_error) => {
            if service.has_pending_install_for_current()?
                && first_error.downcast_ref::<rusqlite::Error>().is_some_and(ownership::corruption)
            {
                identity.check(db_path)?;
                drop(identity);
                service.complete_failed_start_recovery_inner(db_path, fault)?;
                restored = true;
                service.check_recovery_write()?;
                identity = ownership::DatabaseIdentity::capture(db_path, false)?;
                Store::open(db_path).map_err(|e| {
                    format!("恢复更新前快照后数据库仍无法打开，未结算更新：{e}")
                })?
            } else {
                return Err(format!("无法打开工作区数据库：{first_error}"));
            }
        }
    };
    if fault == Some(RecoveryFault::AfterOpenBeforeFinalize) {
        return Err("注入故障：正式库已打开、启动结算前中断".into());
    }
    store.1 = Some(identity.bind(db_path, lease)?);
    store.verify_owner()?;
    let schema = store.schema_version();
    if schema != crate::store::WORKSPACE_SCHEMA_VERSION {
        return Err("无法核对已打开的数据库版本，已保留更新记录。".into());
    }
    let outcome = service.finalize_open_database(
        schema, restored, store.1.as_ref().map(|owner| &owner.database), store.1.as_ref(),
    )?;
    Ok((store, outcome))
}

/// The one startup entry point used by `main.rs` and the recovery regression
/// tests. It preserves the old "unsettled pending + missing DB = fail closed"
/// behavior while permitting a retryable, evidence-backed restore.
pub fn open_workspace_with_recovery(
    service: &Service,
    db_path: &Path,
) -> Result<(Store, Option<Outcome>), String> {
    open_workspace_with_recovery_inner(service, db_path, None, Store::open)
}

#[cfg(test)]
fn open_workspace_with_recovery_fault(
    service: &Service,
    db_path: &Path,
    fault: Option<RecoveryFault>,
) -> Result<(Store, Option<Outcome>), String> {
    open_workspace_with_recovery_inner(service, db_path, fault, |path| {
        if fault == Some(RecoveryFault::BackupDirectorySync) {
            Store::open_with_backup_sync(path, |_| Err(std::io::Error::other("injected sync")))
        } else {
            Store::open(path)
        }
    })
}

/// Persisted Codex turns are authoritative evidence of an unsettled stream.
/// The read-only probe never acknowledges, clears or replays anything.
pub fn persisted_store_tasks(store: &Store) -> Vec<String> {
    if let Err(reason) = store.verify_owner() {
        return vec![reason];
    }
    let mut tasks = match store.unsettled_turn_count() {
        Ok(0) => Vec::new(),
        Ok(count) => vec![format!(
            "Codex 有 {count} 个未确认轮次，需先只读核对；不会自动重发"
        )],
        Err(_) => vec!["Codex 持久轮次状态无法核验，需先只读核对".into()],
    };
    // The native turn may not have reached its own ledger. The workflow
    // reservation alone blocks installation until explicitly reconciled.
    match store.0.query_row("SELECT count(*) FROM workflow_attempts WHERE settled IS NULL", [], |r| r.get::<_, i64>(0)) {
        Ok(0) => (),
        Ok(count) => tasks.push(format!("工作流有 {count} 个请求未结清，请先在对应任务中核对")),
        Err(_) => tasks.push("工作流请求账本无法核验".into()),
    }
    match store.0.query_row("SELECT EXISTS(SELECT 1 FROM attempts WHERE ownership!='RELEASED')", [], |r| r.get::<_, bool>(0)) {
        Ok(false) => (),
        Ok(true) => tasks.push("接续任务仍持有执行权，请先核对退出和释放记录".into()),
        Err(_) => tasks.push("接续任务账本无法核验".into()),
    }
    match crate::engineering::unresolved(store, None) {
        Ok(false) => (),
        Ok(true) => tasks.push("工程任务或终端退出仍待核对".into()),
        Err(_) => tasks.push("工程任务账本无法核验".into()),
    }
    tasks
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

pub fn rollback_schema_allowed(current_db_version: u32, target_schema_version: u32) -> bool {
    target_schema_version >= current_db_version
}

pub fn rollback_persistence_allowed(target_persistence_version: u32) -> bool {
    target_persistence_version >= PERSISTENCE_FORMAT_VERSION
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
    service.verify_launch_snapshot(kind, from, to, snapshot)?;
    service.mark_pending(kind, from, to, snapshot)
}

pub fn clear_pending_after_failed_launch(service: &Arc<Service>) -> Result<(), String> {
    service.clear_pending()
}

#[cfg(test)]
pub fn test_service() -> Arc<Service> {
    let root = crate::app_data::fixture_dir("update-service");
    let workspace = root.join("workspace-v1");
    fs::create_dir(&workspace).unwrap();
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
    mod ownership;

    use super::*;
    use crate::store::Edit;

    fn temp_root(label: &str) -> PathBuf {
        let root = crate::app_data::fixture_dir(label);
        fs::create_dir_all(root.join("workspace-v1")).unwrap();
        root
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn sqlite_nofollow_rejects_symlinked_ancestor_and_leaf() {
        use std::os::unix::fs::symlink;
        let root = temp_root("sqlite-symlink");
        let db = root.join("workspace-v1").join("test.sqlite3");
        Connection::open(&db).unwrap().execute_batch("CREATE TABLE sample (id INTEGER); PRAGMA user_version=1;").unwrap();
        let parent_link = root.join("linked-parent");
        let file_link = root.join("linked-file.sqlite3");
        symlink(root.join("workspace-v1"), &parent_link).unwrap();
        symlink(&db, &file_link).unwrap();
        assert!(validate_sqlite_file(&db, None).is_ok());
        assert!(validate_sqlite_file(&parent_link.join("test.sqlite3"), None).is_err());
        assert!(validate_sqlite_file(&file_link, None).is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(not(windows))]
    #[test]
    fn disabled_live_unknown_vetoes_shared_operations_and_recovery() {
        let root = temp_root("dsh-veto");
        let (data, snapshot, _) = seed_install(&root);
        let service = Service::load(&data, "2.0.0").unwrap();
        let path = data.workspace_dir.join("workspace.sqlite3");
        let db = Mutex::new(Store::open(&path).unwrap());
        let live = data.workspace_dir.join("dsh-live");
        fs::create_dir(&live).unwrap();
        let ledger = live.join("chat.sqlite3");
        let conn = Connection::open(&ledger).unwrap();
        conn.execute_batch("CREATE TABLE live(id INTEGER PRIMARY KEY, data TEXT)").unwrap();
        let book = r#"{"turns":[{"notSent":false,"outcome":null}],"recovery":{"sessions":[{"unknownTurn":{"requestId":"pending"}}]}}"#;
        conn.execute("INSERT INTO live VALUES(1, ?)", [book]).unwrap();
        drop(conn);
        let bytes = fs::read(&ledger).unwrap();
        let host = service.live.clone();
        assert!(host.active_tasks()[0].contains("UNKNOWN"));
        assert!(!host.close());
        assert!(Service::load(&data, "2.0.0").is_err());
        assert!(service.begin_agent_operation().is_err());
        assert!(service.check_preflight().is_err());
        assert!(service.acquire_update_hold().is_err());
        assert!(service.create_snapshot("rollback", "2.0.0", "1.0.0", &db).is_err());
        assert!(service.mark_pending("rollback", "2.0.0", "1.0.0", &snapshot).is_err());
        drop(db);
        fs::remove_file(&path).unwrap();
        assert!(open_workspace_with_recovery(&service, &path).is_err());
        assert!(!path.exists());
        assert!(service.pending_install().unwrap().is_some());
        assert_eq!(fs::read(ledger).unwrap(), bytes);
        fs::rename(&live, root.join("archived")).unwrap();
        assert!(service.begin_agent_operation().is_err());
        assert!(!host.close());
    }

    #[test]
    fn tampered_snapshot_cannot_replace_missing_database() {
        let root = temp_root("tamper");
        let (data, snapshot, _) = seed_install(&root);
        let db = data.workspace_dir.join("workspace.sqlite3");
        let source = root.join("updater/snapshots").join(snapshot).join("workspace-v1/workspace.sqlite3");
        let mut bytes = fs::read(&source).unwrap();
        bytes[100] ^= 1;
        fs::write(&source, &bytes).unwrap();
        fs::remove_file(&db).unwrap();
        let service = Service::load(&data, "2.0.0").unwrap();
        let error = expect_startup_error(open_workspace_with_recovery(&service, &db), "tampered");
        assert!(error.contains("SHA-256"), "{error}");
        assert!(!db.exists());
        assert!(service.pending_install().unwrap().is_some());
        assert_eq!(fs::read(source).unwrap(), bytes);
    }

    fn app_data(root: &Path) -> AppData {
        AppData {
            data_root: root.to_path_buf(),
            workspace_dir: root.join("workspace-v1"),
            webview_data_dir: root.join("webview2-data"),
            legacy_imported: false,
        }
    }

    const PREVIEW_FIXTURE: &[u8] =
        br#"{"schema":1,"sessions":[{"id":"preview-1","agent":"dsh","title":"kept","cwd":"C:/synthetic","createdAt":1,"turns":[]}]}"#;

    fn seed_install(root: &Path) -> (AppData, String, Vec<u8>) {
        let data = app_data(root);
        let db_path = data.workspace_dir.join("workspace.sqlite3");
        let service = Service::load(&data, "1.0.0").unwrap();
        let db = Mutex::new(Store::open(&db_path).unwrap());
        {
            let mut store = db.lock().unwrap();
            store.edit(Edit::Project { name: "Before update".into() }).unwrap();
            store.edit(Edit::Session { project: Some(1), name: "Session A".into() }).unwrap();
            store.edit(Edit::Session { project: Some(1), name: "Session B".into() }).unwrap();
        }
        fs::create_dir_all(data.workspace_dir.join("native-preview")).unwrap();
        fs::write(
            data.workspace_dir.join("native-preview/preview.json"),
            PREVIEW_FIXTURE,
        )
        .unwrap();
        fs::write(
            data.workspace_dir.join("dsh-native-chat.json"),
            br#"{"schema":1,"nextRequest":1,"sessions":[]}"#,
        )
        .unwrap();
        let snapshot = service.create_snapshot("install", "1.0.0", "2.0.0", &db).unwrap();
        service.mark_pending("install", "1.0.0", "2.0.0", &snapshot).unwrap();
        drop(db);
        let bytes = fs::read(&db_path).unwrap();
        (data, snapshot, bytes)
    }

    fn snapshot_names(store: &Store) -> (Vec<String>, Vec<String>) {
        let snap = store.snapshot().unwrap();
        let names = |key: &str| {
            snap[key]
                .as_array()
                .unwrap()
                .iter()
                .filter_map(|row| row.get("name").and_then(Value::as_str).map(str::to_owned))
                .collect::<Vec<_>>()
        };
        (names("projects"), names("sessions"))
    }

    fn assert_seeded(store: &Store) {
        let (projects, sessions) = snapshot_names(store);
        assert_eq!(projects, vec!["Before update"]);
        assert_eq!(sessions, vec!["Session B", "Session A"]);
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
                    name: "Libravion.app.tar.gz".into(),
                    browser_download_url: format!("https://github.com/{RELEASE_REPO}/releases/download/{tag}/Libravion.app.tar.gz"),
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
    fn only_new_builds_and_local_platform_are_candidates() {
        use serde_json::json;
        for value in [json!(418), json!(417), json!("419"), Value::Null] {
            assert!(!newer_build(Some("418"), &value));
        }
        assert!(newer_build(Some("418"), &json!(419)));
        let mut foreign = release("v0.7.0", false, false);
        foreign.assets.retain(|a| if cfg!(target_os = "macos") {
            !a.name.ends_with(".tar.gz")
        } else { !a.name.ends_with(".exe") });
        assert!(select_release(&[foreign], Channel::Stable).is_none());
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
            "schemaVersion": 9, "persistenceVersion": 1,
            "notes": "fixes", "pub_date": "2026-12-20T00:00:00Z"
        });
        let info = parse_manifest_meta(&raw, "1.2.3", Channel::Stable).unwrap();
        assert_eq!(info.commit, commit);
        assert_eq!(info.schema_version, 9);
        assert_eq!(info.persistence_version, 1);
        for (field, bad) in [
            ("channel", serde_json::json!("preview")),
            ("commit", serde_json::json!("abc")),
            ("sha256", serde_json::json!("xyz")),
            ("schemaVersion", serde_json::json!(0)),
            ("persistenceVersion", serde_json::json!(0)),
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
        let prefix = format!("https://github.com/{RELEASE_REPO}/releases/download/{tag}/");
        let windows = "Libravion_1.2.3_x64-setup.exe";
        let mac = "Libravion.app.tar.gz";
        let (allowed, other) = if cfg!(target_os = "macos") { (mac, windows) } else { (windows, mac) };
        let good = Url::parse(&format!("{prefix}{allowed}")).unwrap();
        for bad in [other, "Libravion.dmg", "Libravion.pkg", &format!("sub/{allowed}"),
                    &format!("{allowed}#x"), &format!("{allowed}?x")] {
            assert!(validate_download_url(&Url::parse(&format!("{prefix}{bad}")).unwrap(), tag).is_err());
        }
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

    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    #[test]
    fn mac_update_never_uses_windows_or_unbound_digest() {
        let url = Url::parse(&format!(
            "https://github.com/{RELEASE_REPO}/releases/download/v1.2.3/Libravion.app.tar.gz"
        )).unwrap();
        let raw = serde_json::json!({
            "version":"1.2.3", "channel":"stable", "commit":"a".repeat(40),
            "sha256":"b".repeat(64), "schemaVersion":10, "persistenceVersion":1,
            "platforms":{"darwin-aarch64":{
                "url":url.as_str(),"signature":"fixture","sha256":"c".repeat(64)
            }}
        });
        let check = |data: &Value| {
            let meta = mac_manifest(data, &url, "fixture")?;
            parse_manifest_meta(&meta, "1.2.3", Channel::Stable)
        };
        assert_eq!(check(&raw).unwrap().sha256, "c".repeat(64));
        for key in ["url", "signature", "sha256"] {
            let mut changed = raw.clone();
            changed["platforms"]["darwin-aarch64"][key] = Value::Null;
            assert!(check(&changed).is_err(), "{key}");
        }
        let mut dynamic = raw.clone();
        dynamic["url"] = Value::String(url.to_string());
        assert!(check(&dynamic).is_err());
        assert!(mac_manifest(&raw, &url, "other").is_err());
        let mut wrong = raw;
        wrong["platforms"] = serde_json::json!({"windows-x86_64":{}});
        assert!(check(&wrong).is_err());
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
    fn first_run_uses_the_installed_channel_but_respects_an_explicit_choice() {
        let root = temp_root("initial-channel");
        let data = app_data(&root);
        let preview = Service::load(&data, "0.2.0-preview.1").unwrap();
        assert_eq!(preview.channel().unwrap(), Channel::Preview);
        assert_eq!(Service::load(&data, "1.0.0").unwrap().channel().unwrap(), Channel::Stable);
        preview.set_channel(Channel::Stable).unwrap();
        assert_eq!(
            Service::load(&data, "0.2.0-preview.1").unwrap().channel().unwrap(),
            Channel::Stable
        );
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
    fn snapshot_evidence_and_non_db_files_survive_successful_recovery() {
        let root = temp_root("snapshot-ok");
        let (data, snapshot, _) = seed_install(&root);
        let db_path = data.workspace_dir.join("workspace.sqlite3");
        let snapshot_db = root
            .join("updater/snapshots")
            .join(&snapshot)
            .join("workspace-v1/workspace.sqlite3");
        let snapshot_bytes = fs::read(&snapshot_db).unwrap();
        assert!(snapshot.len() <= 64);
        assert!(valid_id_component(&snapshot));
        assert!(Service::load(&data, "1.0.0").unwrap().snapshot_valid(&snapshot));
        let manifest = Service::load(&data, "1.0.0")
            .unwrap()
            .read_snapshot_manifest(&snapshot)
            .unwrap();
        assert_eq!(manifest.db_sha256, sha256_hex(&snapshot_bytes));
        assert_eq!(manifest.db_bytes, snapshot_bytes.len() as u64);
        assert_eq!(manifest.persistence_version, Some(PERSISTENCE_FORMAT_VERSION));
        assert!(validate_sqlite_file(
            &snapshot_db,
            Some(crate::store::WORKSPACE_SCHEMA_VERSION)
        )
        .is_ok());

        let preview = data.workspace_dir.join("native-preview/preview.json");
        let dsh_chat = data.workspace_dir.join("dsh-native-chat.json");
        let preview_snapshot = root
            .join("updater/snapshots")
            .join(&snapshot)
            .join("workspace-v1/native-preview/preview.json");
        assert_eq!(fs::read(&preview_snapshot).unwrap(), PREVIEW_FIXTURE);
        fs::write(&db_path, b"short corrupt database").unwrap();

        let upgraded = Service::load(&data, "2.0.0").unwrap();
        let (store, outcome) = open_workspace_with_recovery(&upgraded, &db_path).unwrap();
        assert_eq!(outcome.unwrap().kind, "startup_recovered");
        assert_seeded(&store);
        assert_eq!(fs::read(&preview).unwrap(), PREVIEW_FIXTURE);
        assert_eq!(
            fs::read(&dsh_chat).unwrap(),
            br#"{"schema":1,"nextRequest":1,"sessions":[]}"#
        );
        assert_eq!(fs::read(&snapshot_db).unwrap(), snapshot_bytes);
        assert!(upgraded.snapshot_valid(&snapshot));
        assert!(!upgraded.recovery_marker_path().exists());
        let history = upgraded.recovery_dir().join("history");
        assert!(fs::read_dir(&history)
            .unwrap()
            .flatten()
            .any(|entry| entry.file_name().to_string_lossy().ends_with("-restore.json")));
    }

    fn expect_startup_error(
        result: Result<(Store, Option<Outcome>), String>,
        context: &str,
    ) -> String {
        match result {
            Ok(_) => panic!("{context}"),
            Err(error) => error,
        }
    }

    #[test]
    fn injected_recovery_failures_are_reentrant_and_never_create_an_empty_workspace() {
        for fault in [
            RecoveryFault::CopyMidway,
            RecoveryFault::AfterStageBeforeArchive,
            RecoveryFault::AfterArchiveBeforeSwap,
            RecoveryFault::DirSyncAfterSwap,
            RecoveryFault::AfterSwapBeforeMarker,
        ] {
            let label = format!("recover-{fault:?}");
            let root = temp_root(&label);
            let (data, snapshot, original) = seed_install(&root);
            let db_path = data.workspace_dir.join("workspace.sqlite3");
            let snapshot_db = root
                .join("updater/snapshots")
                .join(&snapshot)
                .join("workspace-v1/workspace.sqlite3");
            let snapshot_bytes = fs::read(&snapshot_db).unwrap();
            assert!(original.len() > 4096);
            let truncated = original[..4096].to_vec();
            fs::write(&db_path, &truncated).unwrap();

            let first = Service::load(&data, "2.0.0").unwrap();
            let error = expect_startup_error(
                open_workspace_with_recovery_fault(&first, &db_path, Some(fault)),
                "fault injection must fail the first recovery attempt",
            );
            assert!(error.contains("注入故障"), "{fault:?}: {error}");
            assert!(first.status().last_outcome.is_none(), "{fault:?} must not settle");
            let marker = first
                .read_restore_marker()
                .unwrap()
                .expect("recovery marker must persist after the fault");
            let archive = first.recovery_dir().join(&marker.archive_dir);
            let archived_db = archive.join("workspace.sqlite3");
            match fault {
                RecoveryFault::CopyMidway | RecoveryFault::AfterStageBeforeArchive => {
                    assert_eq!(fs::read(&db_path).unwrap(), truncated);
                    assert!(!archived_db.exists());
                }
                RecoveryFault::AfterArchiveBeforeSwap => {
                    assert!(!db_path.exists(), "official DB is mid-switch");
                    assert_eq!(fs::read(&archived_db).unwrap(), truncated);
                }
                RecoveryFault::DirSyncAfterSwap | RecoveryFault::AfterSwapBeforeMarker => {
                    assert_eq!(fs::read(&db_path).unwrap(), snapshot_bytes);
                    assert_eq!(fs::read(&archived_db).unwrap(), truncated);
                    assert_eq!(marker.stage, "prepared");
                }
                RecoveryFault::AfterOpenBeforeFinalize | RecoveryFault::BackupDirectorySync => unreachable!(),
            }
            assert_eq!(fs::read(&snapshot_db).unwrap(), snapshot_bytes);

            // A fresh Service simulates a process restart: only disk evidence
            // survives. The retry must finish before SQLite is allowed to open.
            let retry = Service::load(&data, "2.0.0").unwrap();
            let (store, outcome) = open_workspace_with_recovery(&retry, &db_path)
                .expect("retry must recover from the persisted marker");
            assert_eq!(outcome.unwrap().kind, "startup_recovered", "{fault:?}");
            assert_seeded(&store);
            assert_eq!(fs::read(&archived_db).unwrap(), truncated);
            assert_eq!(fs::read(&snapshot_db).unwrap(), snapshot_bytes);
            assert!(retry.snapshot_valid(&snapshot));
            assert!(!retry.recovery_marker_path().exists());
            assert_eq!(retry.status().rollback.target_version.as_deref(), Some("1.0.0"));
            assert_eq!(
                fs::read(data.workspace_dir.join("native-preview/preview.json")).unwrap(),
                PREVIEW_FIXTURE
            );
        }
    }

    // Authentic v9 layout, including an interrupted turn whose restart must
    // not be confused with completion, cancellation or an empty workspace.
    fn seed_v9_install(root: &Path) -> (AppData, PathBuf, PathBuf) {
        let (data, snapshot, _) = seed_install(root);
        let db = data.workspace_dir.join("workspace.sqlite3");
        let dir = root.join("updater/snapshots").join(snapshot);
        let source = dir.join("workspace-v1/workspace.sqlite3");
        {
            let connection = Connection::open(&source).unwrap();
            crate::store::prior_fixture(&connection, 9).unwrap();
            connection.execute_batch(
                "INSERT INTO turns(session,prompt,state,request_id) VALUES(2,'keep me','pending','waiting');"
            ).unwrap();
        }
        let path = dir.join("snapshot.json");
        let mut manifest: SnapshotManifest = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        (manifest.db_bytes, manifest.db_sha256) = sha256_file(&source).unwrap();
        manifest.db_user_version = 9;
        manifest.persistence_version = Some(1);
        write_json(&path, &manifest).unwrap();
        fs::write(&db, b"failed official DB").unwrap();
        (data, db, source)
    }

    #[test]
    fn v9_recovery_retries_through_schema_change_and_pre_finalize_crash() {
        for fault in [
            RecoveryFault::CopyMidway,
            RecoveryFault::AfterStageBeforeArchive,
            RecoveryFault::AfterArchiveBeforeSwap,
            RecoveryFault::DirSyncAfterSwap,
            RecoveryFault::AfterSwapBeforeMarker,
            RecoveryFault::AfterOpenBeforeFinalize,
        ] {
            let root = temp_root("restore-v9");
            let (data, db, source) = seed_v9_install(&root);
            let original = fs::read(&source).unwrap();
            let first = Service::load(&data, "2.0.0").unwrap();
            let failure = open_workspace_with_recovery_fault(&first, &db, Some(fault));
            let error = expect_startup_error(failure, "must not finalize on injected interruption");
            assert!(error.contains("注入故障"), "{fault:?}: {error}");
            assert!(first.pending_install().unwrap().is_some());
            assert!(first.status().last_outcome.is_none());
            let marker = first.read_restore_marker().unwrap().unwrap();
            let archive = first.recovery_dir().join(&marker.archive_dir);
            if fault == RecoveryFault::AfterOpenBeforeFinalize {
                assert_eq!(marker.stage, "swapped");
                let copy = marker.migration.as_ref().unwrap();
                assert_eq!(copy.db_user_version, crate::store::WORKSPACE_SCHEMA_VERSION);
                assert!(copy.matches(&db).unwrap());
                assert_ne!(copy.db_sha256, marker.snapshot_db_sha256);
                assert_eq!(validate_sqlite_file(&db, Some(copy.db_user_version)).unwrap(), copy.db_user_version);
            }
            drop(first);
            let retry = Service::load(&data, "2.0.0").unwrap();
            let (store, outcome) = open_workspace_with_recovery(&retry, &db).unwrap();
            assert_eq!(outcome.unwrap().kind, "startup_recovered");
            assert_seeded(&store);
            assert_eq!(store.schema_version(), crate::store::WORKSPACE_SCHEMA_VERSION);
            assert_eq!(store.unsettled_turn_count().unwrap(), 1);
            assert_eq!(store.snapshot().unwrap()["turns"][0]["state"], "unknown");
            assert_eq!(fs::read(&source).unwrap(), original);
            assert_eq!(fs::read(archive.join("workspace.sqlite3")).unwrap(), b"failed official DB");
            assert!(!retry.recovery_marker_path().exists());
            assert!(retry.pending_install().unwrap().is_none());
            drop(store);
            drop(retry);
            let final_boot = Service::load(&data, "2.0.0").unwrap();
            let (store, result) = open_workspace_with_recovery(&final_boot, &db).unwrap();
            assert!(result.is_none(), "must only settle once");
            assert_seeded(&store);
            drop(store);
            drop(final_boot);
            fs::remove_dir_all(&root).unwrap();
        }
    }

    #[test]
    fn v9_recovery_missing_update_state_cannot_discard_an_unsettled_marker() {
        for fault in [
            RecoveryFault::AfterArchiveBeforeSwap,
            RecoveryFault::AfterOpenBeforeFinalize,
        ] {
            for lost in ["missing", "unreadable", "empty"] {
                let root = temp_root("restore-v9-unsettled");
                let (data, db, source) = seed_v9_install(&root);
                let snapshot = fs::read(&source).unwrap();
                let first = Service::load(&data, "2.0.0").unwrap();
                let failure = open_workspace_with_recovery_fault(&first, &db, Some(fault));
                assert!(expect_startup_error(failure, "fault").contains("注入故障"));
                let marker_path = first.recovery_marker_path();
                let marker_bytes = fs::read(&marker_path).unwrap();
                let marker = first.read_restore_marker().unwrap().unwrap();
                let archive = first.recovery_dir().join(&marker.archive_dir);
                let copy = marker.migration.as_ref().unwrap();
                let official = fs::read(&db).ok();
                assert_eq!(
                    official.is_some(),
                    fault == RecoveryFault::AfterOpenBeforeFinalize
                );
                let state = state_path(&first.updater_dir);
                let saved = fs::read(&state).unwrap();
                drop(first);
                match lost {
                    "missing" => fs::remove_file(&state).unwrap(),
                    "unreadable" => fs::write(&state, b"{broken").unwrap(),
                    _ => fs::write(&state, b"{}").unwrap(),
                }
                let retry = Service::load(&data, "2.0.0").unwrap();
                assert!(retry.finalize_startup(crate::store::WORKSPACE_SCHEMA_VERSION, false).is_err());
                let result = open_workspace_with_recovery(&retry, &db);
                assert_eq!(
                    db.exists(),
                    official.is_some(),
                    "{fault:?} {lost} created a new DB"
                );
                assert!(result.is_err(), "{fault:?} {lost} must not settle");
                assert_eq!(fs::read(&db).ok(), official);
                assert_eq!(fs::read(&marker_path).unwrap(), marker_bytes);
                assert!(retry.status().last_outcome.is_none());
                assert!(copy.matches(&copy.path(&archive)).unwrap());
                assert_eq!(
                    fs::read(archive.join("workspace.sqlite3")).unwrap(),
                    b"failed official DB"
                );
                assert_eq!(fs::read(&source).unwrap(), snapshot);
                drop(retry);

                // Restore the matching pending record in the isolated fixture.
                fs::write(&state, saved).unwrap();
                let resumed = Service::load(&data, "2.0.0").unwrap();
                let (store, outcome) = open_workspace_with_recovery(&resumed, &db).unwrap();
                assert_eq!(outcome.unwrap().kind, "startup_recovered");
                assert_seeded(&store);
                assert_eq!(store.unsettled_turn_count().unwrap(), 1);
                assert!(!marker_path.exists());
                drop(store);
                drop(resumed);
                fs::remove_dir_all(root).unwrap();
            }
        }
    }

    #[test]
    fn v9_recovery_only_archives_a_confirmed_settlement_and_keeps_later_writes() {
        let root = temp_root("restore-v9-settled");
        let (data, db, source) = seed_v9_install(&root);
        let service = Service::load(&data, "2.0.0").unwrap();
        let marker_path = service.recovery_marker_path();
        let state_path = state_path(&service.updater_dir);
        let history = service.recovery_dir().join("history");
        fs::create_dir_all(service.recovery_dir()).unwrap();
        // Settlement can commit successfully even if the marker archive fails.
        fs::write(&history, b"blocked").unwrap();
        let err = expect_startup_error(open_workspace_with_recovery(&service, &db), "archive blocked");
        assert!(err.contains("更新已结算，恢复记录尚未归档"), "{err}");
        let mut store = Store::open(&db).unwrap();
        let marker = service.read_restore_marker().unwrap().unwrap();
        let marker_bytes = fs::read(&marker_path).unwrap();
        let mut state: State = serde_json::from_slice(&fs::read(&state_path).unwrap()).unwrap();
        assert_eq!(
            state.last_outcome.as_ref().map(|o| o.kind.as_str()),
            Some("startup_recovered")
        );
        assert_eq!(
            state.last_recovery_archive.as_ref(),
            Some(&marker.archive_dir)
        );
        assert!(state.pending.is_none());
        assert!(marker.migration.is_some());
        // Pin both records to the same second. Neither a clock tick nor test
        // execution speed may distinguish this receipt from another attempt.
        state.last_outcome.as_mut().unwrap().at = marker.started_at;
        let later = store
            .edit(Edit::Session {
                project: Some(1),
                name: "later".into(),
            })
            .unwrap();
        store
            .edit(Edit::Note {
                session: later["session"].as_i64().unwrap(),
                text: "saved after settlement".into(),
            })
            .unwrap();
        drop(store);
        drop(service);
        fs::remove_file(&history).unwrap();
        let bytes = fs::read(&db).unwrap();
        let original = fs::read(&source).unwrap();
        let archive = marker_path.parent().unwrap().join(&marker.archive_dir);
        let archive_files = || {
            fs::read_dir(&archive)
                .unwrap()
                .map(|entry| {
                    let file = entry.unwrap();
                    (file.file_name(), fs::read(file.path()).unwrap())
                })
                .collect::<std::collections::BTreeMap<_, _>>()
        };
        let preserved = archive_files();
        assert_eq!(
            fs::read(archive.join("workspace.sqlite3")).unwrap(),
            b"failed official DB"
        );
        let image = marker.migration.as_ref().unwrap();
        assert!(image.matches(&image.path(&archive)).unwrap());
        for conflict in [
            "missing identity at same second",
            "missing identity later",
            "empty identity",
            "archive",
            "outcome",
            "version",
            "old receipt",
            "missing DB",
        ] {
            let mut changed = state.clone();
            match conflict {
                "missing identity at same second" => changed.last_recovery_archive = None,
                "missing identity later" => {
                    changed.last_recovery_archive = None;
                    changed.last_outcome.as_mut().unwrap().at = marker.started_at + 1;
                }
                "empty identity" => changed.last_recovery_archive = Some(String::new()),
                "archive" => {
                    changed.last_recovery_archive = Some(format!("{}-other", marker.archive_dir))
                }
                "outcome" => changed.last_outcome.as_mut().unwrap().kind = "updated".into(),
                "version" => changed.last_db_user_version = Some(9),
                "old receipt" => {
                    changed.last_recovery_archive = None;
                    changed.last_outcome.as_mut().unwrap().at = marker.started_at - 1;
                }
                "missing DB" => fs::remove_file(&db).unwrap(),
                _ => unreachable!(),
            }
            write_json(&state_path, &changed).unwrap();
            let before = fs::read(&state_path).unwrap();
            let retry = Service::load(&data, "2.0.0").unwrap();
            assert!(
                open_workspace_with_recovery(&retry, &db).is_err(),
                "{conflict}"
            );
            assert!(retry.pending_install().unwrap().is_none());
            assert_eq!(fs::read(&state_path).unwrap(), before);
            assert_eq!(fs::read(&marker_path).unwrap(), marker_bytes);
            assert_eq!(archive_files(), preserved);
            assert_eq!(fs::read(&source).unwrap(), original);
            assert!(!history.exists());
            if conflict == "missing DB" {
                assert!(!db.exists());
                fs::write(&db, &bytes).unwrap();
            }
            assert_eq!(fs::read(&db).unwrap(), bytes);
        }

        // A matching archive identity permits cleanup at that same second.
        write_json(&state_path, &state).unwrap();
        let retry = Service::load(&data, "2.0.0").unwrap();
        let (store, outcome) = open_workspace_with_recovery(&retry, &db).unwrap();
        assert!(outcome.is_none());
        assert!(!marker_path.exists());
        let archived = history.join(format!("{}-restore.json", marker.archive_dir));
        assert_eq!(fs::read(archived).unwrap(), marker_bytes);
        assert_eq!(archive_files(), preserved);
        assert_eq!(
            snapshot_names(&store).1,
            vec!["later", "Session B", "Session A"]
        );
        assert_eq!(
            store.snapshot().unwrap()["turns"][0]["prompt"],
            "saved after settlement"
        );
        assert_eq!(store.unsettled_turn_count().unwrap(), 1);
        drop(store);
        drop(retry);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn only_a_pre_v10_settlement_without_migration_can_lack_an_archive_identity() {
        let root = temp_root("settled-before-v10");
        let (data, db, source) = seed_v9_install(&root);
        let service = Service::load(&data, "2.0.0").unwrap();
        let pending = service.pending_install().unwrap().unwrap();
        let evidence = service.verify_snapshot_evidence(&pending).unwrap();
        let mut marker = service.create_restore_marker(&pending, &evidence).unwrap();
        let marker_path = service.recovery_marker_path();
        let state_path = state_path(&service.updater_dir);
        let archive = service.recovery_dir().join(&marker.archive_dir);
        let failed = archive.join("workspace.sqlite3");
        fs::rename(&db, &failed).unwrap();
        fs::copy(&source, &db).unwrap();
        marker.stage = "swapped".into();
        service.write_restore_marker(&marker).unwrap();
        drop(service);
        let marker_bytes = fs::read(&marker_path).unwrap();
        let raw: Value = serde_json::from_slice(&marker_bytes).unwrap();
        assert!(raw.get("migration").is_none());
        assert_eq!(raw["dbUserVersion"], 9);

        // Recreate the pre-v10 wire format, with no lastRecoveryArchive.
        // A receipt predating the marker must still fail.
        let mut legacy = serde_json::json!({
            "schema": 1, "pending": null, "lastDbUserVersion": 9,
            "previousGoodVersion": "1.0.0", "lastGoodVersion": "2.0.0",
            "lastOutcome": {
                "kind": "startup_recovered", "fromVersion": "1.0.0", "toVersion": "2.0.0",
                "at": marker.started_at - 1
            }
        });
        write_json(&state_path, &legacy).unwrap();
        let stale = Service::load(&data, "2.0.0").unwrap();
        assert!(open_workspace_with_recovery(&stale, &db).is_err());
        assert_eq!(fs::read(&marker_path).unwrap(), marker_bytes);
        assert_eq!(fs::read(&db).unwrap(), fs::read(&source).unwrap());
        drop(stale);

        legacy["lastOutcome"]["at"] = marker.started_at.into();
        write_json(&state_path, &legacy).unwrap();
        let retry = Service::load(&data, "2.0.0").unwrap();
        let (store, outcome) = open_workspace_with_recovery(&retry, &db).unwrap();
        assert!(outcome.is_none());
        assert!(!marker_path.exists());
        assert_seeded(&store);
        assert_eq!(store.schema_version(), crate::store::WORKSPACE_SCHEMA_VERSION);
        assert_eq!(store.unsettled_turn_count().unwrap(), 1);
        let archived = retry
            .recovery_dir()
            .join("history")
            .join(format!("{}-restore.json", marker.archive_dir));
        assert_eq!(fs::read(&archived).unwrap(), marker_bytes);
        drop(store);
        drop(retry);

        // A current receipt must not consume this old marker on a later boot,
        // even though its timestamp, version pair and live DB all match.
        fs::rename(&archived, &marker_path).unwrap();
        legacy["lastDbUserVersion"] = crate::store::WORKSPACE_SCHEMA_VERSION.into();
        write_json(&state_path, &legacy).unwrap();
        let live = fs::read(&db).unwrap();
        let retry = Service::load(&data, "2.0.0").unwrap();
        assert!(open_workspace_with_recovery(&retry, &db).is_err());
        assert_eq!(fs::read(&marker_path).unwrap(), marker_bytes);
        assert_eq!(fs::read(&db).unwrap(), live);
        assert_eq!(fs::read(&failed).unwrap(), b"failed official DB");
        drop(retry);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn v9_recovery_reuses_one_image_across_consecutive_interruptions() {
        let root = temp_root("restore-v9-repeat");
        let (data, db, source) = seed_v9_install(&root);
        let original = fs::read(&source).unwrap();
        let mut identity = None;
        for fault in [
            RecoveryFault::AfterStageBeforeArchive,
            RecoveryFault::AfterArchiveBeforeSwap,
            RecoveryFault::DirSyncAfterSwap,
            RecoveryFault::AfterSwapBeforeMarker,
            RecoveryFault::AfterOpenBeforeFinalize,
            RecoveryFault::AfterOpenBeforeFinalize,
        ] {
            let service = Service::load(&data, "2.0.0").unwrap();
            let failure = open_workspace_with_recovery_fault(&service, &db, Some(fault));
            assert!(expect_startup_error(failure, "fault").contains("注入故障"));
            let marker = service.read_restore_marker().unwrap().unwrap();
            let archive = service.recovery_dir().join(&marker.archive_dir);
            let copy = marker.migration.unwrap();
            let candidate = copy.path(&archive);
            assert!(copy.matches(&candidate).unwrap());
            let current = (candidate, copy.db_sha256);
            assert_eq!(&current, identity.get_or_insert_with(|| current.clone()));
            assert_eq!(fs::read(&source).unwrap(), original);
            assert!(service.pending_install().unwrap().is_some());
            assert!(service.status().last_outcome.is_none());
            if fault != RecoveryFault::AfterStageBeforeArchive {
                assert_eq!(
                    fs::read(archive.join("workspace.sqlite3")).unwrap(),
                    b"failed official DB"
                );
            }
        }
        let service = Service::load(&data, "2.0.0").unwrap();
        let (store, outcome) = open_workspace_with_recovery(&service, &db).unwrap();
        assert_eq!(outcome.unwrap().kind, "startup_recovered");
        assert_seeded(&store);
        assert_eq!(store.unsettled_turn_count().unwrap(), 1);
        assert_eq!(sha256_file(&db).unwrap().1, identity.unwrap().1);
        drop(store);
        drop(service);
        let retry = Service::load(&data, "2.0.0").unwrap();
        let (store, outcome) = open_workspace_with_recovery(&retry, &db).unwrap();
        assert!(outcome.is_none());
        assert_seeded(&store);
        drop(store);
        drop(retry);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn v9_recovery_rejects_changed_original_migration_or_official_without_overwriting() {
        for target in ["snapshot", "migration", "official", "marker"] {
            let root = temp_root("restore-conflict");
            let (data, db, source) = seed_v9_install(&root);
            let first = Service::load(&data, "2.0.0").unwrap();
            let fault = Some(RecoveryFault::AfterOpenBeforeFinalize);
            expect_startup_error(open_workspace_with_recovery_fault(&first, &db, fault), "injected stop");
            let marker = first.read_restore_marker().unwrap().unwrap();
            let archive = first.recovery_dir().join(&marker.archive_dir);
            let copy = marker.migration.as_ref().unwrap().path(&archive);
            let changed = match target {
                "snapshot" => &source,
                "migration" => &copy,
                "official" => &db,
                _ => &first.recovery_marker_path(),
            };
            let good = fs::read(changed).unwrap();
            if target == "marker" {
                let mut altered = marker.clone();
                altered.migration.as_mut().unwrap().db_user_version = 9;
                first.write_restore_marker(&altered).unwrap();
            } else {
                let mut bytes = good.clone();
                bytes[100] ^= 1;
                fs::write(changed, bytes).unwrap();
            }
            let before = fs::read(changed).unwrap();
            let pending = fs::read(state_path(&first.updater_dir)).unwrap();
            let marker_bytes = fs::read(first.recovery_marker_path()).unwrap();
            let official = fs::read(&db).unwrap();
            let retry = Service::load(&data, "2.0.0").unwrap();
            assert!(open_workspace_with_recovery(&retry, &db).is_err(), "{target}");
            assert_eq!(fs::read(changed).unwrap(), before);
            assert_eq!(fs::read(state_path(&first.updater_dir)).unwrap(), pending);
            assert_eq!(fs::read(first.recovery_marker_path()).unwrap(), marker_bytes);
            assert_eq!(fs::read(&db).unwrap(), official);
            assert_eq!(fs::read(archive.join("workspace.sqlite3")).unwrap(), b"failed official DB");
            assert!(retry.pending_install().unwrap().is_some());
            assert!(retry.status().last_outcome.is_none());
            fs::write(changed, good).unwrap();
            let (store, _) = open_workspace_with_recovery(&retry, &db).unwrap();
            assert_seeded(&store);
            drop(store);
            drop(first);
            drop(retry);
            fs::remove_dir_all(&root).unwrap();
        }
    }

    #[test]
    fn legacy_swapped_marker_can_upgrade_without_replacing_the_failed_database_archive() {
        let root = temp_root("legacy-swapped");
        let (data, db, source) = seed_v9_install(&root);
        let service = Service::load(&data, "2.0.0").unwrap();
        let pending = service.pending_install().unwrap().unwrap();
        let evidence = service.verify_snapshot_evidence(&pending).unwrap();
        let mut old = service.create_restore_marker(&pending, &evidence).unwrap();
        let archive = service.recovery_dir().join(&old.archive_dir);
        let failed = archive.join("workspace.sqlite3");
        fs::rename(&db, &failed).unwrap();
        fs::copy(&source, &db).unwrap();
        old.stage = "swapped".into();
        service.write_restore_marker(&old).unwrap();
        let raw: Value = serde_json::from_slice(&fs::read(service.recovery_marker_path()).unwrap()).unwrap();
        assert!(raw.get("migration").is_none());
        let retry = Service::load(&data, "2.0.0").unwrap();
        let (store, result) = open_workspace_with_recovery(&retry, &db).unwrap();
        assert_eq!(result.unwrap().kind, "startup_recovered");
        assert_eq!(store.schema_version(), crate::store::WORKSPACE_SCHEMA_VERSION);
        assert_seeded(&store);
        assert_eq!(fs::read(failed).unwrap(), b"failed official DB");
        let preserved = archive.join("restored-before-migration.sqlite3");
        assert_eq!(sha256_file(&preserved).unwrap(), sha256_file(&source).unwrap());
        drop(store);
        drop(service);
        drop(retry);
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn backup_sync_error_cannot_trigger_destructive_update_recovery() {
        let root = temp_root("backup-veto");
        let (data, db, source) = seed_v9_install(&root);
        fs::copy(&source, &db).unwrap();
        Connection::open(&db).unwrap().execute_batch(
            "INSERT INTO sessions(project,name) VALUES(1,'newer than snapshot')"
        ).unwrap();
        let original = fs::read(&db).unwrap();
        let service = Service::load(&data, "2.0.0").unwrap();
        let result = open_workspace_with_recovery_fault(&service, &db, Some(RecoveryFault::BackupDirectorySync));
        assert!(expect_startup_error(result, "unconfirmed backup").contains("injected sync"));
        assert_eq!(fs::read(&db).unwrap(), original);
        assert!(service.pending_install().unwrap().is_some());
        assert!(!service.recovery_marker_path().exists());
        let (store, outcome) = open_workspace_with_recovery(&service, &db).unwrap();
        assert_eq!(outcome.unwrap().kind, "updated");
        assert_eq!(snapshot_names(&store).1[0], "newer than snapshot");
        drop(store);
        drop(service);
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn missing_database_and_incomplete_recovery_evidence_fail_closed_then_retry() {
        let root = temp_root("recovery-evidence");
        let (data, snapshot, _) = seed_install(&root);
        let db_path = data.workspace_dir.join("workspace.sqlite3");
        let snapshot_db = root
            .join("updater/snapshots")
            .join(&snapshot)
            .join("workspace-v1/workspace.sqlite3");
        let snapshot_bytes = fs::read(&snapshot_db).unwrap();
        let manifest_path = root
            .join("updater/snapshots")
            .join(&snapshot)
            .join("snapshot.json");
        let good_manifest = fs::read(&manifest_path).unwrap();
        fs::remove_file(&db_path).unwrap();

        let unbacked = Service::load(&data, "2.0.0").unwrap();
        assert!(unbacked.finalize_startup(9, true).is_err());
        assert!(unbacked.status().last_outcome.is_none());
        assert!(unbacked.pending_install().unwrap().is_some());
        assert!(!db_path.exists());

        let mut broken_manifest: Value = serde_json::from_slice(&good_manifest).unwrap();
        broken_manifest.as_object_mut().unwrap().remove("dbSha256");
        fs::write(&manifest_path, serde_json::to_vec(&broken_manifest).unwrap()).unwrap();
        let restart = Service::load(&data, "2.0.0").unwrap();
        let error = expect_startup_error(
            open_workspace_with_recovery(&restart, &db_path),
            "incomplete snapshot evidence must fail",
        );
        assert!(error.contains("证据") || error.contains("快照"), "{error}");
        assert!(!db_path.exists(), "incomplete evidence must not create an empty DB");
        assert!(restart.status().last_outcome.is_none());
        assert!(restart.pending_install().unwrap().is_some());

        fs::write(&manifest_path, &good_manifest).unwrap();
        fs::create_dir_all(root.join("updater/recovery")).unwrap();
        fs::write(root.join("updater/recovery/db-restore.json"), b"{broken").unwrap();
        let corrupt_marker = Service::load(&data, "2.0.0").unwrap();
        let error = expect_startup_error(
            open_workspace_with_recovery(&corrupt_marker, &db_path),
            "corrupt recovery marker must fail",
        );
        assert!(error.contains("恢复记录"), "{error}");
        assert!(!db_path.exists());
        fs::remove_file(root.join("updater/recovery/db-restore.json")).unwrap();

        let retry = Service::load(&data, "2.0.0").unwrap();
        let (store, outcome) = open_workspace_with_recovery(&retry, &db_path).unwrap();
        assert_eq!(outcome.unwrap().kind, "startup_recovered");
        assert_seeded(&store);
        assert_eq!(fs::read(&snapshot_db).unwrap(), snapshot_bytes);
    }

    #[test]
    fn long_preview_versions_produce_bounded_recognized_snapshot_ids() {
        let root = temp_root("long-preview");
        let data = app_data(&root);
        let service = Service::load(&data, "1.0.0").unwrap();
        let db = Mutex::new(Store::open(&data.workspace_dir.join("workspace.sqlite3")).unwrap());
        let from = "1111111111111111111.2222222222222222222.3333333333333333333-preview.4444444444444444444";
        let to = "5555555555555555555.6666666666666666666.7777777777777777777-preview.8888888888888888888";
        let snapshot = service.create_snapshot("install", from, to, &db).unwrap();
        assert!(snapshot.len() <= 64, "snapshot id too long: {snapshot}");
        assert!(valid_id_component(&snapshot));
        assert!(service.snapshot_valid(&snapshot));
        let manifest = service.read_snapshot_manifest(&snapshot).unwrap();
        assert_eq!(manifest.from_version, from);
        assert_eq!(manifest.to_version, to);
        let pending = Pending {
            kind: "install".into(),
            from_version: from.into(),
            to_version: to.into(),
            snapshot: snapshot.clone(),
            started_at: 1,
        };
        assert!(service.verify_snapshot_evidence(&pending).is_ok());
        drop(db);
    }

    #[test]
    fn rollback_snapshot_preserves_sqlite_and_preview_bytes_for_outer_integration() {
        let root = temp_root("rollback-snapshot");
        let data = app_data(&root);
        let service = Service::load(&data, "2.0.0").unwrap();
        let db = Mutex::new(Store::open(&data.workspace_dir.join("workspace.sqlite3")).unwrap());
        {
            let mut store = db.lock().unwrap();
            store.edit(Edit::Project { name: "当前项目".into() }).unwrap();
            store.edit(Edit::Session { project: Some(1), name: "当前会话".into() }).unwrap();
        }
        fs::create_dir_all(data.workspace_dir.join("native-preview")).unwrap();
        let preview_path = data.workspace_dir.join("native-preview/preview.json");
        fs::write(&preview_path, PREVIEW_FIXTURE).unwrap();
        let dsh_path = data.workspace_dir.join("dsh-native-chat.json");
        let dsh = br#"{"schema":1,"nextRequest":1,"sessions":[]}"#;
        fs::write(&dsh_path, dsh).unwrap();

        let snapshot = service
            .create_snapshot("rollback", "2.0.0", "1.0.0", &db)
            .unwrap();
        let manifest = service.read_snapshot_manifest(&snapshot).unwrap();
        assert_eq!(manifest.kind, "rollback");
        assert_eq!(manifest.from_version, "2.0.0");
        assert_eq!(manifest.to_version, "1.0.0");
        let snap = root.join("updater/snapshots").join(&snapshot).join("workspace-v1");
        assert_eq!(fs::read(snap.join("native-preview/preview.json")).unwrap(), PREVIEW_FIXTURE);
        assert_eq!(fs::read(snap.join("dsh-native-chat.json")).unwrap(), dsh);
        let copied = Store::open(&snap.join("workspace.sqlite3")).unwrap();
        let (projects, sessions) = snapshot_names(&copied);
        assert_eq!(projects, vec!["当前项目"]);
        assert_eq!(sessions, vec!["当前会话"]);
        // Taking a rollback snapshot must not alter the live DB or other formats.
        let (live_projects, _) = snapshot_names(&*db.lock().unwrap());
        assert_eq!(live_projects, vec!["当前项目"]);
        assert_eq!(fs::read(&preview_path).unwrap(), PREVIEW_FIXTURE);
        assert_eq!(fs::read(&dsh_path).unwrap(), dsh);
        drop(copied);
        drop(db);
    }

    #[test]
    fn persistent_unknown_turn_blocks_update_probe_until_explicit_reconcile() {
        let root = temp_root("persisted-unknown");
        let data = app_data(&root);
        let db_path = data.workspace_dir.join("workspace.sqlite3");
        let mut store = Store::open(&db_path).unwrap();
        store.edit(Edit::Project { name: "Project".into() }).unwrap();
        store.edit(Edit::Session { project: Some(1), name: "Session".into() }).unwrap();
        let turn = store
            .begin(1, "thread-1", "model", Some("low"), None, "prompt")
            .unwrap();
        store.finish(turn, None).unwrap();
        assert_eq!(store.unsettled_turn_count().unwrap(), 1);
        let first_probe = persisted_store_tasks(&store);
        assert!(first_probe.iter().any(|task| task.contains("未确认轮次")));
        // The probe is read-only and never acknowledges, retries or clears.
        assert_eq!(store.unsettled_turn_count().unwrap(), 1);
        assert_eq!(persisted_store_tasks(&store), first_probe);
        drop(store);

        let reopened = Store::open(&db_path).unwrap();
        assert_eq!(reopened.unsettled_turn_count().unwrap(), 1);
        assert!(persisted_store_tasks(&reopened)
            .iter()
            .any(|task| task.contains("未确认轮次")));
        reopened.reconcile(turn, "native-turn", "confirmed reply").unwrap();
        assert_eq!(reopened.unsettled_turn_count().unwrap(), 0);
        assert!(persisted_store_tasks(&reopened).is_empty());
    }

    #[test]
    fn idle_agy_coordination_lock_is_not_copied_but_durable_files_are() {
        let root = temp_root("snapshot-idle-agy-lock");
        let source = root.join("workspace-v1");
        let data = app_data(&root);
        let agy = source.join("native-preview").join("antigravity-home");
        std::fs::create_dir_all(&agy).unwrap();
        let lock = agy.join("agy-host.lock");
        let mut open = std::fs::OpenOptions::new();
        open.create_new(true).read(true).write(true);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            open.share_mode(0);
        }
        let held = open.open(&lock).unwrap();
        #[cfg(windows)]
        assert_eq!(std::fs::File::open(&lock).unwrap_err().raw_os_error(), Some(32));
        std::fs::write(agy.join("jetski_state.pbtxt"), b"durable state").unwrap();
        std::fs::write(source.join("agy-host.lock"), b"unrelated file").unwrap();
        let service = Service::load(&data, "0.2.0-preview.1").unwrap();
        let db = Mutex::new(Store::open(&source.join("workspace.sqlite3")).unwrap());
        {
            let mut store = db.lock().unwrap();
            store.edit(Edit::Project { name: "Before update".into() }).unwrap();
            store.edit(Edit::Session { project: Some(1), name: "Session A".into() }).unwrap();
            store.edit(Edit::Session { project: Some(1), name: "Session B".into() }).unwrap();
        }
        let id = service.create_snapshot("install", "0.2.0-preview.1", "0.2.0-preview.3", &db).unwrap();
        let destination = root.join("updater").join("snapshots").join(&id).join("workspace-v1");
        assert_seeded(&Store::open(&destination.join("workspace.sqlite3")).unwrap());
        let copied_agy = destination.join("native-preview").join("antigravity-home");
        assert!(!copied_agy.join("agy-host.lock").exists());
        assert_eq!(std::fs::read(copied_agy.join("jetski_state.pbtxt")).unwrap(), b"durable state");
        assert_eq!(std::fs::read(destination.join("agy-host.lock")).unwrap(), b"unrelated file");
        assert!(lock.is_file());
        drop(held);
    }

    #[test]
    fn normal_updated_start_keeps_existing_project_sessions_and_snapshot() {
        let root = temp_root("updated-data");
        let (data, snapshot, _) = seed_install(&root);
        let db_path = data.workspace_dir.join("workspace.sqlite3");
        let service = Service::load(&data, "2.0.0").unwrap();
        let (store, outcome) = open_workspace_with_recovery(&service, &db_path).unwrap();
        assert_eq!(outcome.unwrap().kind, "updated");
        assert_seeded(&store);
        assert_eq!(fs::read(data.workspace_dir.join("native-preview/preview.json")).unwrap(), PREVIEW_FIXTURE);
        assert!(root.join("updater/snapshots").join(snapshot).join("workspace-v1/workspace.sqlite3").is_file());
        drop(store);
        let restarted = Service::load(&data, "2.0.0").unwrap();
        let (store, outcome) = open_workspace_with_recovery(&restarted, &db_path).unwrap();
        assert!(outcome.is_none());
        assert_seeded(&store);
    }

    #[test]
    fn check_epoch_and_package_identity_bind_install_to_the_reviewed_bytes() {
        let service = test_service();
        let start = || service.inner.lock().unwrap().begin_check(Channel::Stable).unwrap();
        let valid = |epoch| service.inner.lock().unwrap().may_publish(Channel::Stable, epoch);
        let early = start();
        let late = start();
        assert!(!valid(early) && valid(late));
        service.set_channel(Channel::Preview).unwrap();
        assert!(service.inner.lock().unwrap().begin_check(Channel::Stable).is_err());
        service.set_channel(Channel::Stable).unwrap();
        assert!(!valid(late));
        let epoch = start();
        drop(service.acquire_update_hold().unwrap());
        assert!(!valid(epoch));

        let info = UpdateInfo {
            version: "2.0.0".into(), channel: Channel::Stable, notes: String::new(),
            commit: "a".repeat(40), sha256: "c".repeat(64), published_at: None,
            schema_version: 14, persistence_version: PERSISTENCE_FORMAT_VERSION,
        };
        let mut expected = ExpectedPackage { commit: info.commit.clone(), sha256: info.sha256.clone() };
        assert!(expected.matches(&info, Channel::Stable, "2.0.0"));
        assert!(!expected.matches(&info, Channel::Preview, "2.0.0"));
        assert!(!expected.matches(&info, Channel::Stable, "2.0.1"));
        expected.sha256 = "d".repeat(64);
        assert!(!expected.matches(&info, Channel::Stable, "2.0.0"));
        expected.sha256 = info.sha256.clone();
        expected.commit = "b".repeat(40);
        assert!(!expected.matches(&info, Channel::Stable, "2.0.0"));
    }

    #[test]
    fn manual_install_keeps_old_evidence_until_a_real_pending_transition_is_settled() {
        let root = temp_root("manual-then-update");
        let (data, _, _) = seed_install(&root);
        let db_path = data.workspace_dir.join("workspace.sqlite3");
        let two = Service::load(&data, "2.0.0").unwrap();
        let (store, result) = open_workspace_with_recovery(&two, &db_path).unwrap();
        assert_eq!(result.unwrap().kind, "updated");
        assert!(two.status().rollback.available);
        drop(store);

        let manual = Service::load(&data, "2.1.0").unwrap();
        let (store, outcome) = open_workspace_with_recovery(&manual, &db_path).unwrap();
        assert!(outcome.is_none());
        assert_eq!(manual.status().current_version_recorded, Some(false));
        assert!(!manual.status().rollback.available);
        assert_eq!(manual.status().last_outcome.unwrap().to_version.as_deref(), Some("2.0.0"));
        let state = state_path(&manual.updater_dir);
        let before = fs::read(&state).unwrap();
        let epoch = manual.inner.lock().unwrap().begin_check(Channel::Stable).unwrap();
        assert!(manual.inner.lock().unwrap().may_publish(Channel::Stable, epoch));
        assert_eq!(fs::read(&state).unwrap(), before);

        let db = Mutex::new(store);
        let snapshot = manual.create_snapshot("install", "2.1.0", "2.2.0", &db).unwrap();
        manual.mark_pending("install", "2.1.0", "2.2.0", &snapshot).unwrap();
        drop(db);
        let pending = fs::read(&state).unwrap();
        assert!(manual.status().pending_restart);
        assert!(manual.mark_pending("install", "2.1.0", "2.3.0", &snapshot).is_err());
        assert!(manual.acquire_update_hold().is_err());
        assert!(manual.inner.lock().unwrap().begin_check(Channel::Stable).is_err());
        assert_eq!(fs::read(&state).unwrap(), pending);

        for (from, to, kind) in [("2.1.0", "2.2.0", "updated"), ("2.2.0", "2.1.0", "rolled_back")] {
            let service = Service::load(&data, to).unwrap();
            let (store, outcome) = open_workspace_with_recovery(&service, &db_path).unwrap();
            assert_seeded(&store);
            assert_eq!(fs::read(data.workspace_dir.join("native-preview/preview.json")).unwrap(), PREVIEW_FIXTURE);
            assert_eq!(outcome.unwrap().kind, kind);
            let status = service.status();
            assert_eq!(status.current_version_recorded, Some(true));
            assert_eq!(status.rollback.target_version.as_deref(), Some(from));
            assert!(!status.pending_restart);
            if kind == "updated" {
                let snap = service.create_snapshot("rollback", to, from, &Mutex::new(store)).unwrap();
                service.mark_pending("rollback", to, from, &snap).unwrap();
            }
        }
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
    fn rollback_persistence_gate_requires_target_to_cover_all_durable_formats() {
        assert!(rollback_persistence_allowed(PERSISTENCE_FORMAT_VERSION));
        assert!(rollback_persistence_allowed(PERSISTENCE_FORMAT_VERSION + 1));
        assert!(!rollback_persistence_allowed(PERSISTENCE_FORMAT_VERSION - 1));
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

    #[test]
    fn ws03a_rollback_schema_and_persistence_gates_enforce_monotonic_bounds() {
        // Workspace DB schema and persistence format rollback gates must reject
        // any target older than the current live format and allow equal/newer.
        let current_schema = crate::store::WORKSPACE_SCHEMA_VERSION;
        assert!(!rollback_schema_allowed(current_schema, current_schema - 1));
        assert!(rollback_schema_allowed(current_schema, current_schema));
        assert!(rollback_schema_allowed(current_schema, current_schema + 1));
        assert!(!rollback_persistence_allowed(PERSISTENCE_FORMAT_VERSION - 1));
        assert!(rollback_persistence_allowed(PERSISTENCE_FORMAT_VERSION));
        assert!(rollback_persistence_allowed(PERSISTENCE_FORMAT_VERSION + 1));

        // Read-only alignment boundary with macOS Provider durable storage:
        // workspace snapshots and data roots stay scoped to workspace-v1/ and
        // updater/, never referencing chat-only/lease.sqlite3 or codex-home/.
        let root = temp_root("ws03a-provider-boundary");
        let data = app_data(&root);
        let service = Service::load(&data, "2.0.0").unwrap();
        let db = Mutex::new(Store::open(&data.workspace_dir.join("workspace.sqlite3")).unwrap());
        let id = service.create_snapshot("install", "1.0.0", "2.0.0", &db).unwrap();
        let snap = root.join("updater/snapshots").join(id).join("workspace-v1");
        assert!(!snap.join("chat-only/lease.sqlite3").exists());
        assert!(!snap.join("codex-home").exists());
        assert!(snap.join("workspace.sqlite3").is_file());
        drop(db);
    }

    #[test]
    fn ws03a_write_atomic_syncs_parent_dir_and_propagates_faults() {
        use std::cell::{Cell, RefCell};
        let dir = temp_root("ws03a-write-atomic-sync");
        let target = dir.join("state.json");
        fs::write(&target, b"{\"prior\":true}").unwrap();

        let order = RefCell::new(Vec::new());
        write_atomic_with(
            &target,
            b"{\"next\":true}",
            |tmp, data| {
                order.borrow_mut().push("write_and_sync");
                fs::write(tmp, data)
            },
            |tmp, dest| {
                order.borrow_mut().push("rename");
                fs::rename(tmp, dest)
            },
            |dest| {
                assert_eq!(dest, target);
                order.borrow_mut().push("dir_sync");
                Ok(())
            },
        )
        .unwrap();
        assert_eq!(*order.borrow(), vec!["write_and_sync", "rename", "dir_sync"]);
        assert_eq!(fs::read(&target).unwrap(), b"{\"next\":true}");

        // Injected directory-sync failure uses distinct bytes and returns
        // PostRenameDirSync while confirming target file was already replaced.
        let err = write_atomic_with(
            &target,
            b"{\"after_fail\":true}",
            |tmp, data| fs::write(tmp, data),
            |tmp, dest| fs::rename(tmp, dest),
            |_| Err(std::io::Error::other("injected dir sync failure")),
        )
        .unwrap_err();
        assert!(
            matches!(&err, crate::native_preview::PersistError::PostRenameDirSync(m) if m.contains("同步目录失败")),
            "{err:?}"
        );
        assert_eq!(fs::read(&target).unwrap(), b"{\"after_fail\":true}");

        // Injected write failure preserves prior file and skips rename/dir_sync.
        fs::write(&target, b"{\"keep\":true}").unwrap();
        let called_after_write = Cell::new(false);
        let err = write_atomic_with(
            &target,
            b"{\"broken\":true}",
            |tmp, _| {
                fs::write(tmp, b"partial")?;
                Err(std::io::Error::other("injected write/sync failure"))
            },
            |_, _| {
                called_after_write.set(true);
                Ok(())
            },
            |_| {
                called_after_write.set(true);
                Ok(())
            },
        )
        .unwrap_err();
        assert!(!called_after_write.get());
        assert_eq!(fs::read(&target).unwrap(), b"{\"keep\":true}");
        assert!(
            matches!(&err, crate::native_preview::PersistError::PreRename(m) if m.contains("写入临时文件失败")),
            "{err:?}"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn ws03a_r3b_clear_pending_distinguishes_pre_and_post_rename_failures() {
        use crate::native_preview::PersistError;
        let root = temp_root("ws03a-r3b-clear-pending");
        let (data, original, _) = seed_install(&root);
        let service = Service::load(&data, "1.0.0").unwrap();
        assert!(service.mark_pending("install", "1.0.0", "2.0.0", "snap-r3b").is_err());
        assert_eq!(service.inner.lock().unwrap().state.pending.as_ref().unwrap().snapshot, original);
        let state_file = state_path(&service.updater_dir);
        let pending_bytes = fs::read(&state_file).unwrap();
        assert!(
            service.inner.lock().unwrap().state.pending.is_some(),
            "the pending marker must be armed before the fault"
        );

        // 1. A pre-rename failure leaves the marker on disk, so the in-memory
        //    pending has to survive and the caller has to be told.
        let err = service
            .clear_pending_with(|_, _| {
                Err(PersistError::PreRename("injected pre-rename clear fault".into()))
            })
            .unwrap_err();
        // A pre-rename failure really did fail: the marker is still on disk.
        assert!(err.contains("清除待处理更新标记失败"), "{err}");
        assert!(err.contains("磁盘仍保留该标记"), "{err}");
        assert!(err.contains("injected pre-rename clear fault"), "{err}");
        assert!(
            service.inner.lock().unwrap().state.pending.is_some(),
            "memory must still carry the pending marker"
        );
        assert_eq!(
            fs::read(&state_file).unwrap(),
            pending_bytes,
            "the disk bytes must not change on a pre-rename failure"
        );

        // 2. A post-rename directory-sync failure means the disk already
        //    holds the cleared state: memory follows the disk and the
        //    durability uncertainty is recorded.
        let err = service
            .clear_pending_with(|p, s| {
                let bytes = serde_json::to_vec_pretty(s).unwrap();
                write_atomic_with(
                    p,
                    &bytes,
                    |t, d| fs::write(t, d),
                    |t, d| fs::rename(t, d),
                    |_| Err(std::io::Error::other("injected clear dir sync boom")),
                )
            })
            .unwrap_err();
        assert!(err.contains("injected clear dir sync boom"), "{err}");
        // The marker WAS cleared, so the wording must state the durability
        // uncertainty instead of reporting a failed clear.
        assert!(err.contains("已清除但目录同步未确认"), "{err}");
        assert!(!err.contains("清除待处理更新标记失败"), "{err}");
        assert!(
            service.inner.lock().unwrap().state.pending.is_none(),
            "memory must follow the disk"
        );
        assert!(
            service
                .status()
                .warning
                .as_deref()
                .is_some_and(|w| w.contains("目录同步未确认"))
        );
        let cleared_bytes = fs::read(&state_file).unwrap();
        assert_ne!(cleared_bytes, pending_bytes, "the disk must hold the cleared state");

        // 3. Restart evidence: a fresh service reads the cleared state from
        //    disk, so the in-memory and the on-disk marker agree.
        let reloaded = Service::load(&data, "1.0.0").unwrap();
        assert!(reloaded.inner.lock().unwrap().state.pending.is_none());
    }

    #[test]
    fn ws03a_r3b_clear_pending_success_clears_memory_and_disk_together() {
        let root = temp_root("ws03a-r3b-clear-pending-ok");
        let (data, original, _) = seed_install(&root);
        let service = Service::load(&data, "1.0.0").unwrap();
        assert!(service.mark_pending("install", "1.0.0", "2.0.0", "snap-r3b-ok").is_err());
        assert_eq!(service.inner.lock().unwrap().state.pending.as_ref().unwrap().snapshot, original);
        let state_file = state_path(&service.updater_dir);
        let pending_bytes = fs::read(&state_file).unwrap();
        service.clear_pending().unwrap();
        assert!(service.inner.lock().unwrap().state.pending.is_none());
        let cleared_bytes = fs::read(&state_file).unwrap();
        assert_ne!(cleared_bytes, pending_bytes);
        let reloaded = Service::load(&data, "1.0.0").unwrap();
        assert!(reloaded.inner.lock().unwrap().state.pending.is_none());
    }
    #[test]
    fn ws03a_r3_set_channel_and_snapshot_post_rename_dir_sync_consistency() {
        use crate::native_preview::PersistError;
        let root = temp_root("ws03a-r3-updates-dir-sync");
        let (data, _, _) = seed_install(&root);
        let service = Service::load(&data, "1.0.0").unwrap();

        // 1. set_channel PreRename leaves memory & disk unchanged.
        let before_ch = service.status().channel;
        let err = service
            .set_channel_with(Channel::Stable, |_, _| {
                Err(PersistError::PreRename("pre-rename channel fault".into()))
            })
            .unwrap_err();
        assert!(err.contains("pre-rename channel fault"), "{err}");
        assert_eq!(service.status().channel, before_ch);

        // 2. set_channel PostRenameDirSync replaces disk, updates memory to match,
        //    records warning, and reload sees the exact same channel.
        let err = service
            .set_channel_with(Channel::Stable, |p, s| {
                let bytes = serde_json::to_vec_pretty(s).unwrap();
                write_atomic_with(
                    p,
                    &bytes,
                    |t, d| fs::write(t, d),
                    |t, d| fs::rename(t, d),
                    |_| Err(std::io::Error::other("channel dir sync boom")),
                )
            })
            .unwrap_err();
        assert!(err.contains("channel dir sync boom"), "{err}");
        assert_eq!(service.status().channel, Channel::Stable);
        assert!(service.status().warning.as_deref().is_some_and(|w| w.contains("目录同步未确认")));
        let reloaded = Service::load(&data, "1.0.0").unwrap();
        assert_eq!(reloaded.status().channel, Channel::Stable);

        // 3. create_snapshot dir-sync fault leaves published final_dir intact and sets warning.
        let db_path = data.workspace_dir.join("workspace.sqlite3");
        let store = Store::open(&db_path).unwrap();
        let db = Mutex::new(store);
        let snaps_before: Vec<_> = fs::read_dir(data.data_root.join("updater/snapshots"))
            .unwrap()
            .filter_map(Result::ok)
            .map(|e| e.file_name())
            .collect();
        let err = service
            .create_snapshot_with("install", "1.0.0", "2.0.0", &db, |_| {
                Err(std::io::Error::other("snapshot dir sync boom"))
            })
            .unwrap_err();
        assert!(err.contains("快照目录已发布"), "{err}");
        assert!(service.status().warning.as_deref().is_some_and(|w| w.contains("快照目录已发布")));
        let snaps_after: Vec<_> = fs::read_dir(data.data_root.join("updater/snapshots"))
            .unwrap()
            .filter_map(Result::ok)
            .map(|e| e.file_name())
            .collect();
        assert_eq!(
            snaps_after.len(),
            snaps_before.len() + 1,
            "published snapshot dir must NOT be deleted on post-rename dir-sync error"
        );
        let _ = fs::remove_dir_all(&root);
    }

    #[cfg(target_os = "macos")]
    mod f02_startup {
        use super::*;
        use crate::native::tier1a_runtime::Tier1aLedger;
        use std::collections::BTreeMap;
        use std::os::unix::fs::{DirBuilderExt, MetadataExt};

        // Include empty directories and file identity to catch a stage replaced with
        // identical bytes, or a history directory created before returning an error.
        fn inventory(root: &Path) -> BTreeMap<PathBuf, (u64, SystemTime, Option<String>)> {
            let mut files = BTreeMap::new();
            let mut dirs = vec![root.join("workspace-v1"), root.join("updater")];
            while let Some(path) = dirs.pop() {
                let meta = fs::symlink_metadata(&path).unwrap();
                let digest = if meta.is_dir() {
                    dirs.extend(fs::read_dir(&path).unwrap().map(|e| e.unwrap().path()));
                    None
                } else {
                    assert!(meta.is_file());
                    Some(sha256_file(&path).unwrap().1)
                };
                files.insert(
                    path.strip_prefix(root).unwrap().to_owned(),
                    (meta.ino(), meta.modified().unwrap(), digest),
                );
            }
            files
        }

        fn domain(root: &Path) -> PathBuf {
            let path = root.join("providers/codex/tier1a-v1");
            fs::DirBuilder::new().recursive(true).mode(0o700).create(&path).unwrap();
            path
        }

        fn host_lost(root: &Path) {
            let ledger = Tier1aLedger::open(&domain(root), None).unwrap();
            let gen =
                ledger.begin("11111111-1111-4111-8111-111111111111", &"a".repeat(64), &"b".repeat(64)).unwrap();
            ledger.mark_held(gen, 7777, 7777).unwrap();
            drop(ledger);
            // A new owner sees the previous HELD generation as HOST_LOST.
            drop(Tier1aLedger::open(&domain(root), None).unwrap());
        }

        fn blocked(case: &str, setup: impl Fn(&Service, &Path), expected: Option<&str>) {
            for quarantine in [false, true] {
                let root = temp_root(case);
                let (data, _, _) = seed_install(&root);
                let db = data.workspace_dir.join("workspace.sqlite3");
                setup(&Service::load(&data, "2.0.0").unwrap(), &db);
                let owner = File::open(domain(&root)).unwrap();
                let reason = if quarantine {
                    host_lost(&root);
                    "未恢复"
                } else {
                    owner.try_lock().unwrap();
                    "锁争用"
                };
                let service = Service::load(&data, "2.0.0").unwrap();
                let before = inventory(&root);
                let pending = || serde_json::to_value(service.pending_install().unwrap()).unwrap();
                let original = pending();
                let err = expect_startup_error(open_workspace_with_recovery(&service, &db), case);
                assert!(err.contains(reason), "{case}: {err}");
                assert_eq!(inventory(&root), before, "{case}: {reason}");
                assert_eq!(pending(), original);
                if original.is_null() {
                    // finalize_startup also has an independent orphan-marker branch.
                    assert!(service.finalize_startup(9, false).unwrap_err().contains(reason));
                    assert_eq!(inventory(&root), before);
                }
                drop(owner);
                if !quarantine {
                    let retry = Service::load(&data, "2.0.0").unwrap();
                    let (store, outcome) = open_workspace_with_recovery(&retry, &db).unwrap();
                    assert_eq!(outcome.as_ref().map(|o| o.kind.as_str()), expected);
                    assert_seeded(&store);
                    assert!(retry.pending_install().unwrap().is_none());
                    assert!(!retry.recovery_marker_path().exists());
                }
                fs::remove_dir_all(root).unwrap();
            }
        }

        fn sidecars(db: &Path) {
            for suffix in ["-wal", "-shm", "-journal"] {
                fs::write(db.with_file_name(format!("workspace.sqlite3{suffix}")), suffix).unwrap();
            }
        }

        #[test]
        fn missing_database() {
            blocked(
                "missing",
                |_, db| {
                    fs::remove_file(db).unwrap();
                    sidecars(db);
                },
                Some("startup_recovered"),
            );
        }

        #[test]
        fn corrupt_database() {
            blocked(
                "corrupt",
                |_, db| {
                    fs::write(db, b"corrupt").unwrap();
                    sidecars(db);
                },
                Some("startup_recovered"),
            );
        }

        #[test]
        fn prepared_marker_retry() {
            blocked(
                "prepared",
                |service, db| {
                    fs::write(db, b"corrupt").unwrap();
                    sidecars(db);
                    let fault = Some(RecoveryFault::AfterStageBeforeArchive);
                    let err =
                        expect_startup_error(open_workspace_with_recovery_fault(service, db, fault), "stage");
                    assert!(err.contains("注入故障"));
                    assert!(service.recovery_dir().join(RESTORE_STAGE_NAME).is_file());
                },
                Some("startup_recovered"),
            );
        }

        #[test]
        fn archived_database_before_swap() {
            blocked(
                "archived",
                |service, db| {
                    fs::write(db, b"corrupt").unwrap();
                    sidecars(db);
                    let fault = Some(RecoveryFault::AfterArchiveBeforeSwap);
                    let err =
                        expect_startup_error(open_workspace_with_recovery_fault(service, db, fault), "archive");
                    assert!(err.contains("注入故障"));
                    assert!(!db.exists());
                },
                Some("startup_recovered"),
            );
        }

        #[test]
        fn swapped_marker_retry() {
            blocked(
                "swapped",
                |service, db| {
                    fs::write(db, b"corrupt").unwrap();
                    sidecars(db);
                    service.complete_failed_start_recovery_inner(db, None).unwrap();
                },
                Some("startup_recovered"),
            );
        }

        #[test]
        fn marker_without_pending() {
            blocked(
                "orphan",
                |service, db| {
                    fs::write(db, b"corrupt").unwrap();
                    let history = service.recovery_dir().join("history");
                    fs::create_dir_all(service.recovery_dir()).unwrap();
                    fs::write(&history, b"blocked").unwrap();
                    let err = expect_startup_error(
                        open_workspace_with_recovery(service, db),
                        "archive after settlement",
                    );
                    assert!(err.contains("更新已结算，恢复记录尚未归档"), "{err}");
                    fs::remove_file(&history).unwrap();
                    assert!(service.pending_install().unwrap().is_none());
                    assert!(service.read_restore_marker().unwrap().is_some());
                },
                None,
            );
        }

        #[test]
        fn pending_open_would_reconcile_turns() {
            blocked(
                "pending-open",
                |_, db| {
                    Store::open(db).unwrap().begin(1, "thread-1", "model", None, None, "prompt").unwrap();
                },
                Some("updated"),
            );
        }

        #[test]
        fn pending_rollback_open() {
            blocked(
                "rollback-open",
                |service, db| {
                    let store = Mutex::new(Store::open(db).unwrap());
                    let snapshot = service.create_snapshot("rollback", "3.0.0", "2.0.0", &store).unwrap();
                    // The shared fixture already staged an install. Settle it
                    // before preparing a distinct pending rollback for F02.
                    assert!(service.mark_pending("rollback", "3.0.0", "2.0.0", &snapshot).is_err());
                    let schema = store.lock().unwrap().schema_version();
                    assert_eq!(service.finalize_startup(schema, false).unwrap().unwrap().kind, "updated");
                    service.mark_pending("rollback", "3.0.0", "2.0.0", &snapshot).unwrap();
                    store.lock().unwrap().begin(1, "thread-1", "model", None, None, "prompt").unwrap();
                },
                Some("rolled_back"),
            );
        }

        // An intact but newer schema is not evidence of corruption (covered
        // separately in ownership). Exercise the fallback gate with real damage.
        fn truncated_page(db: &Path) {
            fs::OpenOptions::new().write(true).open(db).unwrap().set_len(4096).unwrap();
            assert!(database_file_looks_usable(&File::open(db).unwrap()));
        }

        #[test]
        fn fallback_database() {
            blocked("fallback", |_, db| truncated_page(db), Some("startup_recovered"));
        }

        #[test]
        fn interlock_changes_after_real_open_failure() {
            for quarantine in [false, true] {
                let root = temp_root("late-block");
                let (data, _, _) = seed_install(&root);
                let db = data.workspace_dir.join("workspace.sqlite3");
                truncated_page(&db);
                let service = Service::load(&data, "2.0.0").unwrap();
                let owner = File::open(domain(&root)).unwrap();
                let before = inventory(&root);
                let result = open_workspace_with_recovery_inner(&service, &db, None, |path| {
                    let err = Store::open(path).err().expect("truncated database");
                    assert!(err.downcast_ref::<rusqlite::Error>().is_some_and(crate::updates::ownership::corruption));
                    if quarantine {
                        host_lost(&root);
                    } else {
                        owner.try_lock().unwrap();
                    }
                    Err(err)
                });
                let err = expect_startup_error(result, "late block");
                assert!(err.contains(if quarantine { "未恢复" } else { "锁争用" }), "{err}");
                assert_eq!(inventory(&root), before);
                assert!(service.has_pending_install_for_current().unwrap());
                drop(owner);
                fs::remove_dir_all(root).unwrap();
            }
        }

        #[test]
        fn normal_boot_keeps_host_lost_readable() {
            let root = temp_root("normal-host-lost");
            let (data, _, _) = seed_install(&root);
            let service = Service::load(&data, "2.0.0").unwrap();
            service.clear_pending().unwrap();
            host_lost(&root);
            let db = data.workspace_dir.join("workspace.sqlite3");
            let (store, outcome) = open_workspace_with_recovery(&service, &db).unwrap();
            assert_seeded(&store);
            assert!(outcome.is_none());
            let surface = crate::tier1a_ipc::Tier1aSurfaceState::from_data_root(&root);
            let status = surface.status_with_bound(None).unwrap();
            assert_eq!(status.latest_lease.as_deref(), Some("QUARANTINED"));
            assert!(status.reboot_recovery_required && !status.live_launch_allowed);
            drop(store);
            fs::remove_dir_all(root).unwrap();
        }

        #[test]
        fn v9_pending_migration_recovery_blocked_by_tier1a_before_migrated_snapshot() {
            for quarantine in [false, true] {
                let root = temp_root("v9-migrated-snapshot-block");
                let (data, db, _) = seed_v9_install(&root);
                fs::write(&db, b"corrupt-v9").unwrap();
                let owner = File::open(domain(&root)).unwrap();
                let reason = if quarantine {
                    host_lost(&root);
                    "未恢复"
                } else {
                    owner.try_lock().unwrap();
                    "锁争用"
                };
                let service = Service::load(&data, "2.0.0").unwrap();
                let before = inventory(&root);
                let err = expect_startup_error(
                    open_workspace_with_recovery(&service, &db),
                    "v9 migration blocked by tier1a",
                );
                assert!(err.contains(reason), "{err}");
                assert_eq!(inventory(&root), before);
                assert!(service.has_pending_install_for_current().unwrap());
                // Ensure no migration-*.sqlite3 sidecar was created while blocked.
                let recovery_dir = service.recovery_dir();
                if recovery_dir.exists() {
                    let mut dirs = vec![recovery_dir];
                    while let Some(dir) = dirs.pop() {
                        for entry in fs::read_dir(dir).unwrap() {
                            let path = entry.unwrap().path();
                            if path.is_dir() {
                                dirs.push(path);
                            } else {
                                let name = path.file_name().unwrap().to_string_lossy();
                                assert!(!name.starts_with("migration-"), "unexpected {name}");
                            }
                        }
                    }
                }
                drop(owner);
                if !quarantine {
                    let retry = Service::load(&data, "2.0.0").unwrap();
                    let (store, outcome) = open_workspace_with_recovery(&retry, &db).unwrap();
                    assert_eq!(outcome.as_ref().map(|o| o.kind.as_str()), Some("startup_recovered"));
                    assert_eq!(store.schema_version(), crate::store::WORKSPACE_SCHEMA_VERSION);
                    assert!(retry.pending_install().unwrap().is_none());
                    assert!(!retry.recovery_marker_path().exists());
                }
                fs::remove_dir_all(root).unwrap();
            }
        }

        #[test]
        fn ordinary_v9_to_v10_boot_allowed_under_tier1a_host_lost_without_pending() {
            let root = temp_root("v9-host-lost-normal-boot");
            let (data, db, source) = seed_v9_install(&root);
            let service = Service::load(&data, "2.0.0").unwrap();
            service.clear_pending().unwrap();
            fs::copy(&source, &db).unwrap();
            host_lost(&root);
            let (store, outcome) = open_workspace_with_recovery(&service, &db).unwrap();
            assert!(outcome.is_none());
            assert_eq!(store.schema_version(), crate::store::WORKSPACE_SCHEMA_VERSION);
            let has_backup = fs::read_dir(&data.workspace_dir).unwrap().any(|entry| {
                entry.unwrap().file_name().to_string_lossy().contains(".pre-stage02-v9-")
            });
            assert!(has_backup, "expected v9 pre-migration backup");
            let surface = crate::tier1a_ipc::Tier1aSurfaceState::from_data_root(&root);
            let status = surface.status_with_bound(None).unwrap();
            assert_eq!(status.latest_lease.as_deref(), Some("QUARANTINED"));
            assert!(status.reboot_recovery_required && !status.live_launch_allowed);
            drop(store);
            fs::remove_dir_all(root).unwrap();
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn tier1a_interlock_blocks_update_service_when_quarantined_or_unknown() {
        use std::os::unix::fs::PermissionsExt;
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let root = fs::canonicalize(std::env::temp_dir())
            .unwrap()
            .join(format!("libravion-upd-t1a-interlock-{}-{nanos}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        fs::set_permissions(&root, fs::Permissions::from_mode(0o700)).unwrap();
        let data = crate::app_data::resolve(&root.join("exe"), None, Some(&root)).unwrap();
        fs::create_dir_all(&data.workspace_dir).unwrap();
        let db = Mutex::new(Store::open(&data.workspace_dir.join("workspace.sqlite3")).unwrap());
        let service = Service::load(&data, "1.0.0").unwrap();

        // Absent Tier 1A ledger -> interlock allows hold/snapshot/mark_pending.
        assert!(service.check_tier1a_interlock().is_ok());
        {
            let _hold = service.acquire_update_hold().unwrap();
        }

        // Seed quarantined Tier 1A ledger -> every update/snapshot/pending/hold path MUST fail closed.
        let codex_dir = data.data_root.join("providers/codex");
        let domain_dir = codex_dir.join("tier1a-v1");
        fs::create_dir_all(&codex_dir).unwrap();
        fs::set_permissions(&codex_dir, fs::Permissions::from_mode(0o700)).unwrap();
        let ledger = crate::native::tier1a_runtime::Tier1aLedger::open(&domain_dir, None).unwrap();
        let pin = "a".repeat(64);
        let cfg = "b".repeat(64);
        let boot1 = "11111111-1111-4111-8111-111111111111";
        let gen = ledger.begin(boot1, &pin, &cfg).unwrap();
        ledger.mark_held(gen, 7777, 7777).unwrap();
        drop(ledger);

        assert!(service.check_tier1a_interlock().is_err());
        assert!(service.check_preflight().is_err());
        assert!(service.acquire_update_hold().is_err());
        assert!(service.create_snapshot("install", "1.0.0", "2.0.0", &db).is_err());
        assert!(service.mark_pending("install", "1.0.0", "2.0.0", "snap-1").is_err());

        // Pending settlement with quarantined Tier 1A ledger also fails closed.
        {
            let mut inner = service.inner.lock().unwrap();
            inner.state.pending = Some(Pending {
                kind: "install".into(),
                from_version: "0.9.0".into(),
                to_version: "1.0.0".into(),
                snapshot: "snap-0".into(),
                started_at: now_secs(),
            });
        }
        assert!(service.finalize_startup(1, false).is_err());

        // Normal read-only startup (no pending update) remains readable so user sees HOST_LOST banner.
        {
            let mut inner = service.inner.lock().unwrap();
            inner.state.pending = None;
        }
        assert!(service.finalize_startup(1, false).is_ok());

        let _ = fs::remove_dir_all(&root);
    }
}
