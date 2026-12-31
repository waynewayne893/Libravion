//! The Mac Personal build consumes an offline inbox. No URL, public release,
//! account token or signing key can be supplied by the webview.
use super::*;
use std::io::Read;
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};

const PLATFORM: &str = "darwin-aarch64";
const PACKAGE: &str = "Libravion.app.tar.gz";
const BAD: &str = "个人更新包不完整、身份不匹配或未通过签名验证。";
const POSITION: &str = "请从可写磁盘上的独立 Libravion.app 启动个人版本。";

fn number(version: &Version) -> Option<u64> {
    version
        .pre
        .strip_prefix("personal.")?
        .parse::<u64>()
        .ok()
        .filter(|n| {
            *n > 0
                && *n <= 9_999_999_999
                && version.build.is_empty()
                && version.pre.as_str() == format!("personal.{n}")
        })
}

pub(super) fn valid(v: &Version) -> bool {
    number(v).is_some()
}

fn label(n: u64) -> String {
    format!("{}-personal.{n}", env!("CARGO_PKG_VERSION"))
}

fn read(path: &Path, limit: u64) -> Result<Vec<u8>, String> {
    let file = fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
        .map_err(|_| BAD)?;
    let meta = file.metadata().map_err(|_| BAD)?;
    if !meta.is_file()
        || meta.nlink() != 1
        || meta.uid() != unsafe { libc::geteuid() }
        || meta.len() == 0
        || meta.len() > limit
    {
        return Err(BAD.into());
    }
    let mut bytes = Vec::new();
    file.take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| BAD)?;
    if bytes.len() as u64 != meta.len() {
        return Err(BAD.into());
    }
    Ok(bytes)
}

fn field(path: &Path) -> Result<String, String> {
    String::from_utf8(read(path, 4096)?)
        .map(|s| s.trim().to_owned())
        .map_err(|_| BAD.into())
}

fn directory(path: &Path) -> Result<(), String> {
    let m = path.symlink_metadata().map_err(|_| BAD)?;
    if !m.is_dir() || m.uid() != unsafe { libc::geteuid() } || m.mode() & 0o022 != 0 {
        return Err(BAD.into());
    }
    Ok(())
}

fn target(
    current: &Version,
    pointer: &str,
    previous: Option<&str>,
) -> Result<(u64, String), String> {
    let now = number(current).ok_or(BAD)?;
    let n = pointer.parse::<u64>().map_err(|_| BAD)?;
    let version = label(n);
    let parsed = Version::parse(&version).map_err(|_| BAD)?;
    if n.to_string() != pointer
        || number(&parsed) != Some(n)
        || match previous {
            Some(exact) => exact != version || n >= now || parsed >= *current,
            None => n <= now || parsed <= *current,
        }
    {
        return Err("Personal 构建号或版本方向不符，请核对本机投递目录。".into());
    }
    Ok((n, version))
}

fn validate(update: &Update, info: &UpdateInfo, bytes: &[u8]) -> Result<(), String> {
    update.verify(bytes).map_err(|_| BAD)?;
    verify_downloaded_bytes(bytes, &info.sha256).map_err(|_| BAD)?;
    crate::mac_update_bundle::verify(
        bytes,
        &info.version,
        update.raw_json["platforms"][PLATFORM]["build"].as_u64(),
        &info.commit,
        &configured_pubkey(),
    )
}

impl Service {
    fn inbox(&self) -> PathBuf {
        self.updater_dir.join("personal")
    }

    pub(crate) fn local_bytes(&self, info: &UpdateInfo) -> Result<Vec<u8>, String> {
        let version = Version::parse(&info.version).map_err(|_| BAD)?;
        let root = self.inbox();
        directory(&root)?;
        let dir = root.join(number(&version).ok_or(BAD)?.to_string());
        directory(&dir)?;
        read(&dir.join(PACKAGE), 256 * 1024 * 1024)
    }

    // Restore a signed cached update with Tauri's own verifier and installer.
    // The reserved .invalid URI satisfies its static release shape. Neither
    // check() nor download() is called for a Personal package.
    fn local_candidate(
        &self,
        app: &AppHandle,
        previous: Option<&str>,
    ) -> Result<Option<Candidate>, String> {
        if crate::store::WORKSPACE_SCHEMA_VERSION != 14 || PERSISTENCE_FORMAT_VERSION != 2 {
            return Err("个人通道需要重新核对数据兼容范围。".into());
        }
        if !personal_build()
            || !cfg!(target_arch = "aarch64")
            || self.current_label != running_version()
            || number(&self.current_version)
                != option_env!("LIBRAVION_BUILD_NUMBER").and_then(|s| s.parse().ok())
        {
            return Err(BAD.into());
        }
        let exe = std::env::current_exe().map_err(|_| POSITION)?;
        if !exe.ends_with("Libravion.app/Contents/MacOS/Libravion") {
            return Err(POSITION.into());
        }
        let root = self.inbox();
        let pointer = if let Some(old) = previous {
            number(&Version::parse(old).map_err(|_| BAD)?)
                .ok_or(BAD)?
                .to_string()
        } else {
            if regular(&root.join("latest"))?.is_none() {
                return Ok(None);
            }
            directory(&root)?;
            let next = field(&root.join("latest"))?;
            if Some(next.as_str()) == option_env!("LIBRAVION_BUILD_NUMBER") {
                return Ok(None);
            }
            next
        };
        let (n, version) = target(&self.current_version, &pointer, previous)?;
        let dir = root.join(&pointer);
        directory(&dir)?;
        if field(&dir.join("version"))? != version {
            return Err("包版本与本机 Personal 系列不匹配。".into());
        }
        let commit = field(&dir.join("commit"))?;
        let digest = field(&dir.join("sha256"))?;
        let sig = field(&dir.join("Libravion.app.tar.gz.sig"))?;
        if !is_lower_hex(&commit, 40) || !is_lower_hex(&digest, 64) || sig.is_empty() {
            return Err(BAD.into());
        }
        let endpoint =
            Url::parse("https://personal.invalid/Libravion.app.tar.gz").map_err(updater_error)?;
        let raw = serde_json::json!({
            "version": version, "channel":"personal", "commit":commit,
            "schemaVersion":crate::store::WORKSPACE_SCHEMA_VERSION, "persistenceVersion":PERSISTENCE_FORMAT_VERSION,
            "platforms":{"darwin-aarch64":{"url":endpoint, "signature":sig, "sha256":digest, "build":n}}
        });
        let updater = build_updater(
            app,
            endpoint,
            Some(Version::parse(&version).map_err(|_| BAD)?),
        )?;
        let update = updater
            .restore_update(raw)
            .map_err(updater_error)?
            .ok_or(BAD)?;
        let scoped = mac_manifest(&update.raw_json, &update.download_url, &update.signature)?;
        let mut info = parse_manifest_meta(&scoped, &version, Channel::Personal)?;
        validate(&update, &info, &self.local_bytes(&info)?)?;
        info.notes = format!("Mac 个人版 · Build {n} · 提交 {commit}");
        Ok(Some(Candidate {
            channel: Channel::Personal,
            update,
            info,
        }))
    }

    pub(super) async fn check_personal(
        self: &Arc<Self>,
        app: &AppHandle,
        epoch: u64,
    ) -> CheckResult {
        let service = self.clone();
        let handle = app.clone();
        let result =
            tauri::async_runtime::spawn_blocking(move || service.local_candidate(&handle, None))
                .await
                .map_err(|_| BAD.to_owned())
                .and_then(|r| r);
        let channel = Channel::Personal;
        let candidate = match result {
            Err(message) => return self.check_result(channel, "error", None, None, Some(message)),
            Ok(None) => {
                return self.check_result(
                    channel,
                    "up_to_date",
                    None,
                    None,
                    Some("本机 Personal 目录没有新包。".into()),
                )
            }
            Ok(Some(candidate)) => candidate,
        };
        let mut inner = self.inner.lock().unwrap_or_else(|p| p.into_inner());
        if !inner.may_publish(channel, epoch) {
            return self.check_result(channel, "blocked", None, None, Some(CHECK_CHANGED.into()));
        }
        let info = candidate.info.clone();
        inner.candidate = Some(candidate);
        self.check_result(
            channel,
            "available",
            Some(info.version.clone()),
            Some(info),
            None,
        )
    }

    pub(super) fn previous_personal(
        &self,
        app: &AppHandle,
        target: &str,
    ) -> Result<(Update, UpdateInfo), String> {
        let candidate = self.local_candidate(app, Some(target))?.ok_or(BAD)?;
        Ok((candidate.update, candidate.info))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_order_and_exact_rollback() {
        let current = Version::parse(&label(670)).unwrap();
        assert!(target(&current, "671", None).is_ok());
        for bad in [
            "669",
            "670",
            "0671",
            "../671",
            "-1",
            "0",
            "10000000000",
            "671.3",
        ] {
            assert!(target(&current, bad, None).is_err());
        }
        assert!(target(&current, "669", Some(&label(669))).is_ok());
        assert!(target(&current, "668", Some(&label(669))).is_err());
        assert!(target(&current, "671", Some(&label(671))).is_err());
        assert!(target(&current, "561", Some("0.2.0")).is_err());
        for v in [
            "0.3.0",
            "0.3.0-preview.670",
            "0.3.0-personal.670+debug",
            "0.3.0-personal.0",
        ] {
            assert!(!valid(&Version::parse(v).unwrap()));
        }
    }

    #[test]
    fn builds_do_not_participate_in_the_public_feed() {
        let v = Version::parse(&label(671)).unwrap();
        assert!(!version_allowed_for_channel(&v, Channel::Stable));
        assert!(!version_allowed_for_channel(&v, Channel::Preview));
        assert_eq!(Channel::parse("personal").is_ok(), personal_build());
        let release = GithubRelease {
            tag_name: format!("v{v}"),
            draft: false,
            prerelease: true,
            assets: vec![],
            published_at: None,
            html_url: None,
            body: None,
        };
        assert_eq!(release_channel(&release), None);
    }

    #[test]
    fn bounded_regular_files_only() {
        let root = crate::app_data::fixture_dir("personal-inbox");
        fs::create_dir_all(&root).unwrap();
        let path = root.join("latest");
        fs::write(&path, "671").unwrap();
        assert_eq!(read(&path, 3).unwrap(), b"671");
        assert!(read(&path, 2).is_err());
        let link = root.join("alias");
        std::os::unix::fs::symlink(&path, &link).unwrap();
        assert!(field(&link).is_err());
        fs::hard_link(&path, root.join("copy")).unwrap();
        assert!(field(&path).is_err());
        fs::remove_dir_all(root).unwrap();
    }
}
