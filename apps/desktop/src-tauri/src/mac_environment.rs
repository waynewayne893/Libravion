//! Read-only local installation inventory. Display-only detections (PATH,
//! NVM, app bundles) can never authorize a process or return configuration.
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Read,
    os::{
        fd::AsRawFd,
        unix::fs::{MetadataExt, OpenOptionsExt},
    },
    path::{Path, PathBuf},
};
use tauri::Manager;

pub(crate) use crate::provider_driver::Provider as LocalAgent;
pub(crate) mod antigravity;
pub(crate) mod onboarding;
pub(crate) mod status;
mod discovery;

impl LocalAgent {
    const ALL: [Self; 5] = [
        Self::Codex,
        Self::Antigravity,
        Self::DeepSeekHarness,
        Self::MiniMaxCode,
        Self::GrokBuild,
    ];

    fn bundles(self) -> &'static [&'static str] {
        match self {
            Self::Codex => &["Codex.app"],
            Self::Antigravity => &["Antigravity.app"],
            Self::DeepSeekHarness => &["DeepSeek Harness.app"],
            Self::MiniMaxCode => &["MiniMax Code.app"],
            Self::GrokBuild => &["Grok Build.app", "Cursor.app"],
            Self::LegacyCursor | Self::LegacyCursorAgent => &[],
        }
    }

    fn commands(self) -> &'static [&'static str] {
        match self {
            Self::Codex => &["codex"],
            Self::Antigravity => &["agy", "antigravity"],
            Self::DeepSeekHarness => &["dsh", "deepseek-harness"],
            Self::MiniMaxCode => &["minimax-code", "mcode"],
            // "agent" alone is ambiguous. It never identifies a product.
            Self::GrokBuild => &["grok", "grok-build", "cursor-agent"],
            Self::LegacyCursor | Self::LegacyCursorAgent => &[],
        }
    }
}

const GH_PATHS: [&str; 2] = ["/opt/homebrew/bin/gh", "/usr/local/bin/gh"];
const INSTALLER: &str = "/Volumes/Libravion/Codex/Libravion-Codex-0.179.0-arm64.pkg";

fn installer_pin() -> Option<&'static str> {
    option_env!("LIBRAVION_CODEX_PKG_SHA256").filter(|s| {
        s.len() == 64
            && s.bytes()
                .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
    })
}

pub(crate) fn volume(file: &fs::File) -> std::io::Result<libc::statfs> {
    let mut data = std::mem::MaybeUninit::<libc::statfs>::uninit();
    if unsafe { libc::fstatfs(file.as_raw_fd(), data.as_mut_ptr()) } != 0 {
        return Err(std::io::Error::last_os_error());
    }
    Ok(unsafe { data.assume_init() })
}

fn on_image(file: &fs::File) -> bool {
    let Ok(volume) = volume(file) else { return false };
    let flags = (libc::MNT_RDONLY | libc::MNT_LOCAL) as u32;
    let field = |bytes: &[libc::c_char], expected: &[u8]| {
        bytes.get(expected.len()) == Some(&0)
            && bytes
                .iter()
                .map(|b| *b as u8)
                .take(expected.len())
                .eq(expected.iter().copied())
    };
    volume.f_flags & flags == flags
        && field(&volume.f_fstypename, b"hfs")
        && field(&volume.f_mntonname, b"/Volumes/Libravion")
}

fn open_regular(path: &Path, limit: u64) -> Option<fs::File> {
    let file = fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW_ANY | libc::O_NONBLOCK)
        .open(path)
        .ok()?;
    let m = file.metadata().ok()?;
    (m.is_file() && m.nlink() == 1 && (1..=limit).contains(&m.len())).then_some(file)
}

const MAX_INSTALLER: u64 = 512 * 1024 * 1024;

fn verify_installer(
    path: &Path,
    pin: &str,
    volume_check: fn(&fs::File) -> bool,
) -> Option<fs::File> {
    let mut file = open_regular(path, MAX_INSTALLER)?;
    if !volume_check(&file) {
        return None;
    }
    let mut digest = Sha256::new();
    let mut buffer = [0u8; 64 * 1024];
    let mut remaining = file.metadata().ok()?.len();
    while remaining != 0 {
        let count = file.read(&mut buffer).ok()?;
        if count == 0 || count as u64 > remaining {
            return None;
        }
        remaining -= count as u64;
        digest.update(&buffer[..count]);
    }
    let actual: String = digest
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    (actual == pin).then_some(file)
}

fn still_selected(original: &fs::File, path: &Path) -> bool {
    let Some(current) = open_regular(path, MAX_INSTALLER) else {
        return false;
    };
    let (Ok(a), Ok(b)) = (original.metadata(), current.metadata()) else {
        return false;
    };
    a.nlink() == 1 && a.dev() == b.dev() && a.ino() == b.ino() && a.len() == b.len()
}

/// Reveal only. No parameter can supply a path, digest, URI or launch flag.
/// The human must open the package and approve any system installation.
#[tauri::command]
pub(crate) async fn reveal_codex_installer(window: tauri::WebviewWindow) -> crate::Ipc<bool> {
    use objc2_app_kit::NSWorkspace;
    use objc2_foundation::NSString;
    crate::only_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let core = window.state::<crate::Core>();
        let _guard = core.updates.begin_agent_operation().map_err(|_| "busy")?;
        if crate::provider_stats::no_provider_mode() || crate::mac_desktop::root().is_none() {
            return Err("restricted".into());
        }
        if core.control.requested().unwrap_or(true)
            || !crate::collect_active_tasks(window.app_handle()).is_empty()
        {
            return Err("busy".into());
        }
        let pin = installer_pin().ok_or("unbound")?;
        let path = Path::new(INSTALLER);
        let file = verify_installer(path, pin, on_image).ok_or("unverified")?;
        let (send, receive) = std::sync::mpsc::sync_channel(1);
        window
            .run_on_main_thread(move || {
                let revealed = !crate::provider_stats::no_provider_mode()
                    && on_image(&file)
                    && still_selected(&file, path)
                    && NSWorkspace::sharedWorkspace().selectFile_inFileViewerRootedAtPath(
                        Some(&NSString::from_str(INSTALLER)),
                        &NSString::from_str(""),
                    );
                let _ = send.send(revealed);
            })
            .map_err(|_| "unverified")?;
        receive.recv().map_err(|_| "unverified".into())
    })
    .await
    .map_err(|_| "unverified")?
}

fn executable(file: &Path) -> bool {
    file.metadata()
        .is_ok_and(|m| m.is_file() && m.len() > 0 && m.mode() & 0o111 != 0)
}

pub(crate) fn github_cli() -> Option<PathBuf> {
    GH_PATHS.iter().find_map(|s| {
        let link = Path::new(s);
        let target = link.canonicalize().ok()?;
        // A Homebrew link must resolve inside that prefix's gh formula.
        let cellar = link.parent()?.parent()?.join("Cellar/gh");
        if !(target == link || target.starts_with(cellar))
            || target.file_name()? != "gh"
            || !executable(&target)
        {
            return None;
        }
        for part in target.ancestors() {
            let m = part.symlink_metadata().ok()?;
            if m.file_type().is_symlink()
                || m.mode() & 0o002 != 0
                || !(m.uid() == 0 || m.uid() == unsafe { libc::geteuid() })
            {
                return None;
            }
        }
        Some(target)
    })
}

fn app_version(path: &Path) -> Option<String> {
    let file = open_regular(&path.join("Contents/Info.plist"), 1024 * 1024)?;
    let mut bytes = Vec::new();
    file.take(1024 * 1024 + 1).read_to_end(&mut bytes).ok()?;
    if bytes.len() > 1024 * 1024 {
        return None;
    }
    let info = plist::Value::from_reader(std::io::Cursor::new(bytes)).ok()?;
    let version = info
        .as_dictionary()?
        .get("CFBundleShortVersionString")?
        .as_string()?;
    version_label(version)
}

fn version_label(value: &str) -> Option<String> {
    (value.len() <= 40
        && (2..=4).contains(&value.split('.').count())
        && value
            .split('.')
            .all(|part| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit())))
    .then(|| value.to_owned())
}

fn nvm_nodes(home: &Path) -> Vec<(semver::Version, PathBuf)> {
    let mut nodes: Vec<_> = home
        .join(".nvm/versions/node")
        .read_dir()
        .into_iter()
        .flatten()
        .flatten()
        .take(128)
        .filter_map(|entry| {
            let ver =
                semver::Version::parse(entry.file_name().to_str()?.strip_prefix('v')?).ok()?;
            let path = entry.path().join("bin");
            (ver.pre.is_empty()
                && ver.build.is_empty()
                && entry.file_type().ok()?.is_dir()
                && executable(&path.join("node")))
            .then_some((ver, path))
        })
        .collect();
    nodes.sort_unstable_by(|a, b| b.0.cmp(&a.0));
    nodes
}

fn brew_version(candidate: &Path, prefix: &Path, agent: LocalAgent) -> Option<String> {
    let path = candidate.strip_prefix(prefix).ok()?;
    let mut parts = path.iter();
    if !matches!(parts.next()?.to_str()?, "Cellar" | "Caskroom")
        || !agent.commands().contains(&parts.next()?.to_str()?)
    {
        return None;
    }
    version_label(parts.next()?.to_str()?)
}

// A candidate is display-only. Follow a launcher link only to check its
// product-specific name. Never treat one product's executable as another.
fn cli_candidate(dir: &Path, agent: LocalAgent) -> Option<PathBuf> {
    for name in agent.commands() {
        let Ok(target) = dir.join(name).canonicalize() else {
            continue;
        };
        let Some(file) = target.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        let codex_bundle = agent == LocalAgent::Codex
            && (target.ends_with("@openai/codex/bin/codex.js")
                || file == "codex-aarch64-apple-darwin");
        // A single display row is not evidence of CLI equivalence. In
        // particular, do not identify a grok symlink as cursor-agent.
        let alias = agent == LocalAgent::GrokBuild && *name != file;
        let minimax_package = agent == LocalAgent::MiniMaxCode && *name == "mcode"
            && target.ends_with("lib/node_modules/@minimax-ai/code/cli.js");
        if !alias && (agent.commands().contains(&file) || codex_bundle || minimax_package) && executable(&target) {
            return Some(target);
        }
    }
    None
}

fn inventory(home: &Path, applications: &Path, mut bins: Vec<PathBuf>) -> Value {
    let app = |names: &[&str]| {
        names
            .iter()
            .flat_map(|name| {
                [
                    applications.join(name),
                    home.join("Applications").join(name),
                ]
            })
            .find(|p| p.symlink_metadata().is_ok_and(|m| m.is_dir()))
    };
    for name in [
        ".local/bin",
        ".cargo/bin",
        ".antigravity/bin",
        ".cursor/bin",
        ".grok/bin",
        ".dsh/bin",
        ".minimax-code/bin",
    ] {
        bins.push(home.join(name));
    }
    let mut nvm = nvm_nodes(home);
    nvm.extend(home.join(".local/share/fnm/node-versions").read_dir().into_iter()
        .flatten().flatten().take(128).filter_map(|entry| {
            let version = semver::Version::parse(entry.file_name().to_str()?.strip_prefix('v')?).ok()?;
            let bin = entry.path().join("installation/bin");
            (version.pre.is_empty() && version.build.is_empty() && entry.file_type().ok()?.is_dir()
                && executable(&bin.join("node"))).then_some((version, bin))
        }));
    nvm.sort_unstable_by(|a,b| b.0.cmp(&a.0));
    bins.extend(nvm.iter().map(|(_, bin)| bin.clone()));
    let cli = |names: &[&str]| {
        bins.iter()
            .any(|dir| names.iter().any(|file| executable(&dir.join(file))))
    };
    let agents = LocalAgent::ALL.map(|id| {
        let bundle = app(id.bundles());
        let embedded = id == LocalAgent::Codex
            && [bundle.clone(), app(&["ChatGPT.app"])]
                .into_iter()
                .flatten()
                .any(|p| {
                    executable(
                        &p.join("Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex"),
                    )
                });
        let mut candidates = discovery::candidates(&bins, id);
        if id == LocalAgent::DeepSeekHarness {
            if let Some(app) = &bundle {
                if let Some(path) = cli_candidate(&app.join("Contents/Resources/runtime/cli/bin"), id) {
                    candidates.insert(path);
                }
            }
        }
        let candidate = (candidates.len() == 1).then(|| candidates.first()).flatten();
        let version = candidate.as_ref().and_then(|target| {
            ["/opt/homebrew", "/usr/local"]
                .iter()
                .find_map(|prefix| brew_version(target, Path::new(prefix), id))
        });
        json!({"id":id,"app":bundle.is_some(),"version":bundle.as_deref().and_then(app_version),
               "cli":!candidates.is_empty(),"candidateCount":candidates.len(),
               "cliVersion":version,"embedded":embedded})
    });
    json!({
        "agents":agents,
        "git":cli(&["git"]), "node":cli(&["node"]),
        "nvmVersion":nvm.first().map(|(v,_)|v.to_string()),"npm":cli(&["npm"]),
        "python":cli(&["python3"]), "rust":cli(&["cargo"]) && cli(&["rustc"]),
        "localSkills":crate::local_resources::skill_count(&home.join(".codex/skills")),
        "sharedSkills":crate::local_resources::skill_count(&home.join(".agents/skills")),
        "mcpConfig":crate::local_resources::has_mcp_config(home)
    })
}

fn system_proxy() -> Option<bool> {
    use system_configuration::{
        core_foundation::number::CFNumber,
        dynamic_store::SCDynamicStoreBuilder,
        sys::schema_definitions::{
            kSCPropNetProxiesHTTPEnable, kSCPropNetProxiesHTTPSEnable,
            kSCPropNetProxiesProxyAutoConfigEnable, kSCPropNetProxiesProxyAutoDiscoveryEnable,
        },
    };
    let flags = SCDynamicStoreBuilder::new("Libravion")
        .build()?
        .get_proxies()?;
    // Only enable bits, never hostnames, PAC contents, URLs or credentials.
    let keys = unsafe {
        [
            kSCPropNetProxiesHTTPEnable,
            kSCPropNetProxiesHTTPSEnable,
            kSCPropNetProxiesProxyAutoConfigEnable,
            kSCPropNetProxiesProxyAutoDiscoveryEnable,
        ]
    };
    for key in keys {
        if let Some(flag) = flags.find(key) {
            if flag.downcast::<CFNumber>()?.to_i32()? == 1 {
                return Some(true);
            }
        }
    }
    Some(false)
}

/// A reviewed path stays native. Binding it never grants permission to
/// launch. Other agents get only a local file compatibility check.
#[derive(Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum CliCheck {
    Cancelled,
    WrongName,
    Unsafe,
    Unverified,
    Rejected,
    Arm64,
    Verified,
    AntigravityBound,
    NotFound,
}

fn acceptable_mode(mode: u32) -> bool {
    mode & 0o111 != 0 && mode & 0o6022 == 0
}

fn inspect_choice(
    agent: LocalAgent,
    path: &Path,
    package: &Path,
    inspect: impl FnOnce() -> Option<PathBuf>,
) -> CliCheck {
    if !path.is_absolute()
        || path.canonicalize().ok().as_deref().map(Path::as_os_str) != Some(path.as_os_str())
        || !path.symlink_metadata().is_ok_and(|m| {
            m.is_file()
                && m.len() > 0
                && m.nlink() == 1
                && acceptable_mode(m.mode())
                && (m.uid() == 0 || m.uid() == unsafe { libc::geteuid() })
        })
    {
        return CliCheck::Unsafe;
    }
    let name = path.file_name().and_then(|s| s.to_str()).unwrap_or("");
    if !agent.commands().contains(&name) {
        return CliCheck::WrongName;
    }
    if agent != LocalAgent::Codex {
        let mut header = [0;16];
        return if open_regular(path, 512 * 1024 * 1024)
            .is_some_and(|mut f| f.read_exact(&mut header).is_ok()) &&
                header[..8] == [0xcf, 0xfa, 0xed, 0xfe, 12, 0, 0, 1] && header[12..] == [2,0,0,0] {
            CliCheck::Arm64
        } else { CliCheck::Unverified };
    }
    if path.as_os_str() != package.join("bin/codex").as_os_str() {
        return CliCheck::Unverified;
    }
    if inspect().as_deref() != Some(path) {
        return CliCheck::Rejected;
    }
    CliCheck::Verified
}

fn choose_file(agent: LocalAgent) -> crate::Ipc<Option<PathBuf>> {
    use objc2_app_kit::NSOpenPanel;
    use objc2_foundation::{MainThreadMarker, NSString, NSURL};
    let mtm = MainThreadMarker::new().ok_or("picker")?;
    let panel = NSOpenPanel::openPanel(mtm);
    panel.setCanChooseDirectories(false);
    panel.setCanChooseFiles(true);
    panel.setCanCreateDirectories(false);
    panel.setAllowsMultipleSelection(false);
    panel.setResolvesAliases(false);
    panel.setCanDownloadUbiquitousContents(false);
    panel.setMessage(Some(&NSString::from_str(&format!(
        "选择本机的 {} 可执行文件。{}不会运行所选文件。",
        agent.commands().join(" 或 "),
        match agent {
            LocalAgent::Codex => "核验通过后保存此选择。更改选择将关闭原有自动连接。",
            LocalAgent::Antigravity => "仅保存已核验的官方 ARM64 版本。此操作不会登录或启用连接。",
            _ => "仅检查文件类型，无法启用连接。",
        }
    ))));
    if agent == LocalAgent::Antigravity {
        if let Some(dir) = antigravity::install_dir().filter(|p| p.is_dir()) {
            panel.setDirectoryURL(Some(&NSURL::fileURLWithPath(
                &NSString::from_str(&dir.to_string_lossy()),
            )));
        }
    }
    if agent == LocalAgent::Codex {
        let root = crate::native::chat::standalone_bin()
            .unwrap_or_else(|| Path::new(crate::native::mac_package_root()).join("bin"));
        if root.is_dir() {
            let url = NSURL::fileURLWithPath(&NSString::from_str(&root.to_string_lossy()));
            panel.setDirectoryURL(Some(&url));
        }
    }
    match panel.runModal() {
        0 => Ok(None),
        1 => {
            let url = panel.URL().filter(|u| u.isFileURL()).ok_or("picker")?;
            Ok(Some(PathBuf::from(url.path().ok_or("picker")?.to_string())))
        }
        _ => Err("picker".into()),
    }
}

// No renderer-supplied path and no shell/PATH execution. The explicit
// "reuse existing official CLI" action selects exactly the same immutable
// install location as the file picker. It still goes through the full pin,
// signature, permission, and profile checks below.
fn known_cli(agent: LocalAgent) -> Option<PathBuf> {
    match agent {
        LocalAgent::Codex => crate::native::chat::standalone_bin().map(|bin| bin.join("codex")),
        LocalAgent::Antigravity => antigravity::install_dir().map(|bin| bin.join("agy")),
        _ => None,
    }
}

#[tauri::command]
pub(crate) async fn choose_local_cli(
    window: tauri::WebviewWindow,
    agent: LocalAgent,
    automatic: Option<bool>,
) -> crate::Ipc<CliCheck> {
    crate::only_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let core = window.state::<crate::Core>();
        let _guard = core.updates.begin_agent_operation().map_err(|_| "busy")?;
        let allowed = || -> crate::Ipc<()> {
            if crate::provider_stats::no_provider_mode() {
                return Err("restricted".into());
            }
            if core.control.requested().unwrap_or(true)
                || !crate::collect_active_tasks(window.app_handle()).is_empty()
            {
                return Err("busy".into());
            }
            Ok(())
        };
        allowed()?;
        let mut expected_agy = None;
        let path = if automatic == Some(true) {
            // An absent or unreviewed candidate must not silently fall back
            // to a different installation or open the picker unexpectedly.
            let Some(path) = known_cli(agent).filter(|p| p.is_file()) else {
                return Ok(CliCheck::NotFound);
            };
            let (send, receive) = std::sync::mpsc::sync_channel(1);
            let detail = if agent == LocalAgent::Antigravity {
                let choice = match antigravity::Selection::inspect(&path) {
                    Ok(verified) => verified,
                    Err(reason) => return Ok(reason),
                };
                let notice = choice.binding_notice();
                expected_agy = Some(choice);
                notice
            } else {
                format!("将核验并保存以下官方安装位置：\n{}\n更改绑定会使旧连接许可失效。不会登录、启动 Agent 或发送请求。", path.display())
            };
            window.run_on_main_thread(move || {
                let _ = send.send(crate::mac_desktop::dialog(
                    "复用本机 CLI？", &detail, Some("核验并绑定"),
                ));
            }).map_err(|_| "picker")?;
            if !receive.recv().map_err(|_| "picker")? {
                return Ok(CliCheck::Cancelled);
            }
            path
        } else {
            let (send, receive) = std::sync::mpsc::sync_channel(1);
            window
                .run_on_main_thread(move || {
                    let _ = send.send(choose_file(agent));
                })
                .map_err(|_| "picker")?;
            let Some(path) = receive.recv().map_err(|_| "picker")?? else {
                return Ok(CliCheck::Cancelled);
            };
            path
        };
        allowed()?;
        if agent == LocalAgent::Antigravity {
            let choice = match antigravity::Selection::inspect(&path) {
                Ok(verified) => verified,
                Err(reason) => return Ok(reason),
            };
            if expected_agy.is_some_and(|expected| expected != choice) {
                return Ok(CliCheck::Rejected);
            }
            allowed()?;
            let db = core.db.try_lock().map_err(|_| "busy")?;
            window.state::<crate::native_preview::Host>()
                .replace_agy_binding(|| choice.save(&db.0))?;
            return Ok(CliCheck::AntigravityBound);
        }
        let root = crate::native::chat::approved_root(&path);
        let mut selected = None;
        let check = inspect_choice(agent, &path, root.unwrap_or(Path::new("")), || {
            let choice = crate::native::chat::Selection::select(&path).ok()?;
            selected = Some(choice);
            Some(path.clone())
        });
        if check == CliCheck::Verified {
            allowed()?;
            crate::mac_desktop::bind_choice(&core, selected.ok_or("package")?)?;
        }
        Ok(check)
    })
    .await
    .map_err(|_| "picker")?
}

pub(crate) fn snapshot(core: Option<&crate::Core>) -> Value {
    let blocked = crate::provider_stats::no_provider_mode();
    let personal = crate::mac_desktop::root().is_some();
    if blocked {
        return json!({"offline":true,"personal":personal});
    }
    let selected = !crate::mac_desktop::selection().is_default();
    let package = if !selected && !Path::new(crate::native::mac_package_root()).exists() {
        "missing"
    } else if crate::native::inspect_mac_package().is_ok() {
        "verified"
    } else {
        "rejected"
    };
    let mut tools = std::env::home_dir()
        .filter(|p| p.is_absolute())
        .map(|home| {
            inventory(
                &home,
                Path::new("/Applications"),
                discovery::search_dirs(&home, std::env::var_os("PATH").as_deref()),
            )
        });
    if let Some(data) = &mut tools {
        data["gh"] = json!(github_cli().is_some());
        data["systemProxy"] = json!(system_proxy());
    }
    let (binding, release) = antigravity::report(core);
    json!({"offline":false,"personal":personal,"package":package,
        "runtimeQuota":crate::native::quota::evidence::snapshot(
            crate::native::quota::evidence::now_secs()),
        "antigravity":binding, "agyVerifiedVersion":release,
        "agyCandidate":known_cli(LocalAgent::Antigravity).is_some_and(|p| p.is_file()),
        "installerBound":personal && installer_pin().is_some(),
        "selected":selected, "standalone":crate::native::chat::standalone_bin().is_some(),
        "enabled":crate::native::personal_mac_b1_chat_enabled(),
        "permitted":crate::mac_desktop::permits_chat(),
        "approved":crate::mac_desktop::next_launch(),"tools":tools})
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::{symlink, PermissionsExt};

    fn executable_fixture(root: &Path, name: &str) -> PathBuf {
        fs::create_dir_all(root).unwrap();
        let path = root.join(name);
        fs::write(&path, format!("#!/bin/sh\ntouch '{}/ran'", root.display())).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o700)).unwrap();
        path
    }

    #[test]
    fn installer_selection_rejects_links_wrong_volume_drift_and_unpinned_bytes() {
        let root = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("mac-image-{:016x}", rand::random::<u64>()));
        fs::create_dir_all(root.join("Codex")).unwrap();
        let pkg = root.join("Codex/candidate.pkg");
        fs::write(&pkg, b"abc").unwrap();
        let sha = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        assert!(verify_installer(&pkg, sha, on_image).is_none());
        assert!(verify_installer(&pkg, "", |_| true).is_none());
        assert!(verify_installer(&pkg, &"f".repeat(64), |_| true).is_none());
        let held = verify_installer(&pkg, sha, |_| true).unwrap();
        assert!(still_selected(&held, &pkg));
        let link = root.join("alias.pkg");
        symlink(&pkg, &link).unwrap();
        assert!(verify_installer(&link, sha, |_| true).is_none());
        let linked_dir = root.join("alias");
        symlink(root.join("Codex"), &linked_dir).unwrap();
        assert!(verify_installer(&linked_dir.join("candidate.pkg"), sha, |_| true).is_none());
        fs::rename(&pkg, root.join("older.pkg")).unwrap();
        fs::write(&pkg, b"abc").unwrap();
        assert!(!still_selected(&held, &pkg));
        fs::hard_link(&pkg, root.join("hard.pkg")).unwrap();
        assert!(verify_installer(&pkg, sha, |_| true).is_none());
        drop(held);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn five_mac_products_preserve_the_provenance_of_each_cli() {
        let root = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("mac-agents-{}", std::process::id()));
        let apps = root.join("Applications");
        fs::create_dir_all(apps.join("Cursor.app")).unwrap();
        fs::create_dir_all(apps.join("ChatGPT.app")).unwrap();
        let bin = root.join(".local/bin");
        executable_fixture(&bin, "agent");
        executable_fixture(&bin, "grok");
        symlink(bin.join("grok"), bin.join("cursor-agent")).unwrap();
        let info = inventory(&root, &apps, vec![]);
        let agents = info["agents"].as_array().unwrap();
        assert_eq!(
            agents
                .iter()
                .map(|a| a["id"].as_str().unwrap())
                .collect::<Vec<_>>(),
            [
                "codex",
                "antigravity",
                "deepseek-harness",
                "minimax-code",
                "grok-build"
            ]
        );
        assert_eq!(agents[0]["app"], false);
        assert_eq!(agents[0]["embedded"], false);
        assert_eq!(agents[4]["app"], true);
        assert_eq!(agents[4]["cli"], true);
        assert_eq!(
            cli_candidate(&bin, LocalAgent::GrokBuild).unwrap().file_name().unwrap(),
            "grok"
        );
        fs::remove_file(bin.join("grok")).unwrap();
        assert!(cli_candidate(&bin, LocalAgent::GrokBuild).is_none());
        fs::create_dir_all(apps.join("Grok Build.app")).unwrap();
        fs::remove_file(bin.join("cursor-agent")).unwrap();
        executable_fixture(&bin, "cursor-agent");
        executable_fixture(
            &apps.join("ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS"),
            "codex",
        );
        let info = inventory(&root, &apps, vec![]);
        assert_eq!(info["agents"][0]["embedded"], true);
        assert_eq!(info["agents"][0]["cli"], false);
        assert_eq!(info["agents"][4]["cli"], true);
        assert_eq!(info["agents"][4]["app"], true);
        assert_eq!(
            cli_candidate(&bin, LocalAgent::GrokBuild).unwrap().file_name().unwrap(),
            "cursor-agent"
        );
        assert!(!bin.join("ran").exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn candidate_versions_require_matching_formula_and_numeric_metadata() {
        let prefix = Path::new("/synthetic");
        let read = |path: &str| brew_version(&prefix.join(path), prefix, LocalAgent::Codex);
        assert_eq!(
            read("Cellar/codex/0.179.0/bin/codex").as_deref(),
            Some("0.179.0")
        );
        assert_eq!(
            read("Caskroom/codex/0.188.1/codex-aarch64-apple-darwin").as_deref(),
            Some("0.188.1")
        );
        for path in [
            "Cellar/grok/1.2.3/bin/codex",
            "Cellar/codex/1.2-secret/bin/codex",
            "tmp/codex/0.179.0/bin/codex",
        ] {
            assert!(read(path).is_none());
        }
    }

    #[test]
    fn automatic_binding_never_selects_unreviewed_providers() {
        for agent in [LocalAgent::DeepSeekHarness, LocalAgent::MiniMaxCode,
                      LocalAgent::LegacyCursor, LocalAgent::LegacyCursorAgent, LocalAgent::GrokBuild] {
            assert!(known_cli(agent).is_none());
        }
    }

    #[test]
    fn manual_choice_checks_canonical_identity_and_reuses_only_the_verified_package() {
        let root = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("mac-cli-{}", std::process::id()));
        let fixed = executable_fixture(&root.join("bin"), "codex");
        let other = executable_fixture(&root.join("elsewhere"), "codex");
        let alias = root.join("codex");
        symlink(&fixed, &alias).unwrap();
        let audit = || Some(fixed.clone());
        let no_audit = || panic!("unexpected package probe");
        assert_eq!(
            inspect_choice(LocalAgent::Codex, &fixed, &root, audit),
            CliCheck::Verified
        );
        assert_eq!(
            inspect_choice(LocalAgent::Codex, &other, &root, no_audit),
            CliCheck::Unverified
        );
        assert_eq!(
            inspect_choice(LocalAgent::Codex, &fixed, &root, || None),
            CliCheck::Rejected
        );
        assert_eq!(
            inspect_choice(LocalAgent::Codex, &fixed, &root, || Some(other.clone())),
            CliCheck::Rejected
        );
        assert_eq!(
            inspect_choice(LocalAgent::LegacyCursor, &fixed, &root, no_audit),
            CliCheck::WrongName
        );
        let grok = executable_fixture(&root, "grok");
        assert_eq!(
            inspect_choice(LocalAgent::LegacyCursor, &grok, &root, no_audit),
            CliCheck::WrongName
        );
        assert_eq!(
            inspect_choice(LocalAgent::GrokBuild, &grok, &root, no_audit),
            CliCheck::Unverified
        );
        for path in [alias, root.join("bin/../bin/codex"), PathBuf::from("codex")] {
            assert_eq!(
                inspect_choice(LocalAgent::Codex, &path, &root, no_audit),
                CliCheck::Unsafe
            );
        }
        // Some file systems strip privilege bits even on a successful chmod.
        assert!(!acceptable_mode(0o4755));
        assert!(!acceptable_mode(0o2755));
        for mode in [0o644, 0o777] {
            fs::set_permissions(&fixed, fs::Permissions::from_mode(mode)).unwrap();
            assert_eq!(
                inspect_choice(LocalAgent::Codex, &fixed, &root, no_audit),
                CliCheck::Unsafe
            );
        }
        assert!(!root.join("bin/ran").exists());
        assert!(serde_json::from_value::<LocalAgent>(json!("grok")).is_err());
        assert!(serde_json::from_value::<LocalAgent>(json!({"path":"codex"})).is_err());
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    #[ignore = "requires local installation metadata, never launches any agent"]
    fn mac_local_inventory_read_only() {
        let before = crate::provider_stats::start_counts();
        let data = snapshot(None);
        assert_eq!(before, crate::provider_stats::start_counts());
        assert_eq!(data["offline"], false);
        // Compatibility aliases must never create a sixth product entry.
        let ids = data["tools"]["agents"].as_array().unwrap().iter()
            .map(|row| row["id"].as_str().unwrap())
            .collect::<Vec<_>>();
        assert_eq!(ids, ["codex", "antigravity", "deepseek-harness", "minimax-code", "grok-build"]);
        assert!(!data.to_string().contains("/Users/"));
        println!("LOCAL_INVENTORY={data}");
    }

    #[test]
    fn mac_inventory_display_only_no_scripts_no_content_no_paths() {
        let root = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("mac-tools-{}", std::process::id()));
        let apps = root.join("Applications");
        fs::create_dir_all(apps.join("Antigravity.app/Contents")).unwrap();
        fs::write(apps.join("Antigravity.app/Contents/Info.plist"),
            "<plist version=\"1.0\"><dict><key>CFBundleShortVersionString</key><string>2.43.1</string></dict></plist>").unwrap();
        for v in ["v9.0.0", "v25.10.1", "vX"] {
            let bin = root.join(".nvm/versions/node").join(v).join("bin");
            fs::create_dir_all(&bin).unwrap();
            fs::write(
                bin.join("node"),
                format!("#!/bin/sh\ntouch '{}/ran'", root.display()),
            )
            .unwrap();
            fs::set_permissions(bin.join("node"), fs::Permissions::from_mode(0o700)).unwrap();
        }
        executable_fixture(&root.join(".nvm/versions/node/v9.0.0/bin"), "mcode");
        fs::create_dir_all(root.join(".cursor")).unwrap();
        fs::write(root.join(".cursor/mcp.json"), "private-config-never-read").unwrap();
        fs::create_dir_all(root.join(".agents/skills/guide")).unwrap();
        fs::write(
            root.join(".agents/skills/guide/SKILL.md"),
            "never displayed",
        )
        .unwrap();
        symlink(
            root.join(".agents/skills/guide"),
            root.join(".agents/skills/link"),
        )
        .unwrap();
        let info = inventory(&root, &apps, vec![]);
        assert_eq!(info["agents"][1]["version"], "2.43.1");
        assert_eq!(info["agents"][1]["cli"], false);
        assert_eq!(info["node"], true);
        assert_eq!(info["nvmVersion"], "25.10.1");
        assert_eq!(info["agents"][3]["cli"], true);
        assert_eq!(info["mcpConfig"], true);
        assert_eq!(info["sharedSkills"], 1);
        assert!(info["localSkills"].is_null());
        assert!(!root.join("ran").exists());
        let out = info.to_string();
        assert!(
            !out.contains("private-config")
                && !out.contains("never displayed")
                && !out.contains(root.to_str().unwrap())
        );
        fs::remove_dir_all(root).unwrap();
    }
}
