//! Windows runtime discovery and isolated session helpers.
//!
//! Read-only inventory of existing Codex / DSH / Antigravity / MiniMax /
//! Grok Build install locations. Connection, recovery and process ownership
//! stay on the existing native Registry and native_preview Host. This module
//! never starts a provider, never reads credentials, and never writes the
//! update trust chain.
//!
//! The Windows desktop_environment command returns this snapshot. Only the
//! account and connection workers can request a native program confirmation.

#![allow(dead_code)]

#[path = "provider_driver/windows_image.rs"]
mod windows_image;
#[path = "provider_driver/windows_acp.rs"]
mod windows_acp;
pub(crate) use windows_acp::{confirm_acp, pin_acp_launch};

use crate::agent_adapter::dsh_acp::DshInstallProbe;
use crate::native_preview::{
    agy_command_path_in, mcode_command_in, probe_cursor_install_in, CursorCliKind, Host,
    PreviewAgent,
};
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
};

const NPM_CODEX: &str = concat!(
    "node_modules/@openai/codex/node_modules/@openai/",
    "codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe"
);

#[derive(Clone, Debug)]
pub(crate) struct IsolatedRoots {
    pub local_app_data: PathBuf,
    pub user_profile: PathBuf,
    pub data_root: PathBuf,
    pub path_dirs: Vec<PathBuf>,
    pub explicit_codex: Option<PathBuf>,
    pub dsh_root: Option<PathBuf>,
}

impl IsolatedRoots {
    pub(crate) fn from_env() -> Result<Self, String> {
        let local = std::env::var_os("LOCALAPPDATA")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
            .ok_or_else(|| "LOCALAPPDATA 未设置".to_string())?;
        let profile = std::env::var_os("USERPROFILE")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
            .ok_or_else(|| "USERPROFILE 未设置".to_string())?;
        let data_root = std::env::var_os("LIBRAVION_DATA_ROOT")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| local.join(crate::app_data::DATA_DIR_NAME));
        let path_dirs = std::env::var_os("PATH")
            .map(|paths| std::env::split_paths(&paths).filter(|path| path.is_absolute()).take(128).collect())
            .unwrap_or_default();
        Ok(Self {
            local_app_data: local,
            user_profile: profile,
            data_root,
            path_dirs,
            explicit_codex: std::env::var_os("LIBRAVION_CODEX_EXE").map(PathBuf::from)
                .or_else(|| std::env::var_os("CODEX_APP_RUNTIME_CLI_PATH").map(PathBuf::from)
                    .filter(|p| p.is_absolute() && p.is_file() && p.file_name().is_some_and(|s| s == "codex.exe"))),
            dsh_root: std::env::var_os("LIBRAVION_DSH_ROOT").map(PathBuf::from),
        })
    }

    #[cfg(test)]
    pub(crate) fn isolated(base: &Path) -> Self {
        Self {
            local_app_data: base.join("Local AppData"),
            user_profile: base.join("用户 Profile"),
            data_root: base.join("Libravion 隔离 数据"),
            path_dirs: vec![base.join("Program Files").join("nodejs")],
            explicit_codex: None,
            dsh_root: None,
        }
    }
}

fn is_reparse(path: &Path) -> bool {
    let Ok(meta) = fs::symlink_metadata(path) else {
        return false;
    };
    use std::os::windows::fs::MetadataExt;
    meta.file_attributes() & 0x400 != 0
}

fn usable_file(path: &Path) -> bool {
    if is_reparse(path) {
        return false;
    }
    fs::metadata(path)
        .map(|meta| meta.is_file() && meta.len() > 0)
        .unwrap_or(false)
}

fn display(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

fn local_path(path: &Path) -> bool {
    use std::path::{Component, Prefix};
    path.is_absolute()
        && matches!(path.components().next(), Some(Component::Prefix(d)) if matches!(d.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_)))
        && !path.components().any(|c| matches!(c, Component::ParentDir))
        && !path.ancestors().any(is_reparse)
}

// Match the launcher's source order, but never silently select a PATH
// fallback when an update has left multiple versions at a higher priority.
fn codex_choices(roots: &IsolatedRoots) -> Vec<PathBuf> {
    let usable = |p: &Path| local_path(p)
        && p.file_name().is_some_and(|s| s == "codex.exe")
        && usable_file(p);
    if let Some(path) = &roots.explicit_codex {
        return usable(path).then(|| path.clone()).into_iter().collect();
    }
    let root = roots.local_app_data.join("OpenAI").join("Codex").join("bin");
    if root.is_absolute() && !is_reparse(&root) {
        let versions: Vec<_> = fs::read_dir(root).into_iter().flatten().flatten()
            .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
            .map(|entry| entry.path().join("codex.exe"))
            .filter(|path| usable(path)).take(2).collect();
        if !versions.is_empty() { return versions; }
    }
    let mut paths = Vec::new();
    for dir in roots.path_dirs.iter().filter(|p| p.is_absolute()) {
        let path = dir.join(NPM_CODEX);
        if !paths.contains(&path) && usable(&path) {
            paths.push(path);
            if paths.len() == 2 { break; }
        }
    }
    paths
}

pub(crate) fn discover_codex(roots: &IsolatedRoots) -> Option<PathBuf> {
    let mut candidates = codex_choices(roots);
    if candidates.len() == 1 { candidates.pop() } else { None }
}

/// Keep the Registry epoch, running connections and account while refreshing
/// inventory. A login may also need a temporary launch after maintain() has
/// noticed that an old process exited, so it always checks the program.
fn inspect_codex(
    registry: &mut crate::native::Registry,
) -> Result<Option<(fs::File, &'static windows_image::Program)>, String> {
    let checked = discover_codex(&IsolatedRoots::from_env()?);
    if checked != crate::native::Registry::discover().codex
        || (registry.codex.is_some() && registry.codex != checked)
    {
        return Err("Codex 安装位置已变化或存在多个候选版本。请核对安装并重新打开应用。".into());
    }
    let image = checked.as_deref().map(check_image).transpose()?;
    registry.codex = checked;
    Ok(image)
}

fn check_profile(root: &Path) -> Result<(), String> {
    if !local_path(root) || !root.is_dir() {
        return Err("请在本机应用数据目录中核对程序。".into());
    }
    Ok(())
}

// Only user-initiated decisions use this guard. Never queue a second native
// prompt behind a choice for a different provider or a cancelled login.
fn choice_lock() -> Result<std::sync::MutexGuard<'static, ()>, String> {
    static PROMPT: std::sync::Mutex<()> = std::sync::Mutex::new(());
    PROMPT.try_lock().map_err(|_| "已有程序正在核对，请稍后重试。".to_owned())
}

/// Only inventory reads this hint. Neither a renderer response nor a
/// successful inventory can authorize an executable.
pub(crate) fn refresh_idle(
    registry: &mut crate::native::Registry,
    root: &Path,
) -> Result<bool, String> {
    if registry.connection.is_some() || crate::provider_stats::no_provider_mode() {
        return Ok(false);
    }
    let Some((_file, program)) = inspect_codex(registry)? else {
        return Ok(false);
    };
    check_profile(root)?;
    program.needs_confirmation(root)
}

fn open_image(path: &Path) -> Result<fs::File, String> {
    use std::os::windows::fs::OpenOptionsExt;
    use windows_sys::Win32::Storage::FileSystem::{FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ};
    let image = fs::OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)
        .map_err(|_| "无法核对启动文件。请等待安装或更新结束后再试。")?;
    crate::updates::single_file(&image).map_err(|_| "请核对安装，不能运行链接或目录。")?;
    Ok(image)
}

fn check_image(path: &Path) -> Result<(fs::File, &'static windows_image::Program), String> {
    use std::sync::OnceLock;
    static OBSERVED: OnceLock<windows_image::ImageBinding> = OnceLock::new();
    let mut image = open_image(path)?;
    let arch = windows_image::machine(&mut image)
        .ok_or("未识别到完整的 Windows 64 位 Codex 程序。请核对官方安装。")?;
    if arch != std::env::consts::ARCH {
        return Err("Codex 与当前 Windows 版本架构不匹配。请核对官方安装包。".into());
    }
    let program = OBSERVED
        .get_or_init(Default::default)
        .observe(path, &mut image)
        .map_err(|_| "无法读取 Codex 程序，连接已暂停。")?
        .ok_or("Codex 程序已变化。请核对官方安装并重新打开 Libravion。")?;
    Ok((image, program))
}

// Display-only resource metadata. The program digest, never its declared
// version, binds the choice. https://learn.microsoft.com/windows/win32/api/winver/nf-winver-verqueryvaluew
fn declared_version(path: &Path) -> Option<String> {
    use std::{mem::size_of, os::windows::ffi::OsStrExt, ptr};
    use windows_sys::Win32::Storage::FileSystem::{
        GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW, VS_FFI_SIGNATURE,
        VS_FIXEDFILEINFO,
    };
    let name: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    let mut ignored = 0;
    // SAFETY: name is NUL-terminated and the output DWORD is initialized.
    let size = unsafe { GetFileVersionInfoSizeW(name.as_ptr(), &mut ignored) };
    if !(1..=1024 * 1024).contains(&size) {
        return None;
    }
    let mut data = vec![0u8; size as usize];
    let (mut info, mut bytes) = (ptr::null_mut(), 0);
    // SAFETY: use the reported byte count and query the root block while
    // the version buffer is live. Validate its range before reading.
    if unsafe {
        GetFileVersionInfoW(name.as_ptr(), 0, size, data.as_mut_ptr().cast()) == 0
            || VerQueryValueW(
                data.as_ptr().cast(),
                windows_sys::core::w!("\\"),
                &mut info,
                &mut bytes,
            ) == 0
    } || bytes as usize != size_of::<VS_FIXEDFILEINFO>()
    {
        return None;
    }
    let start = info.addr().checked_sub(data.as_ptr().addr())?;
    let block = data.get(start..start.checked_add(bytes as usize)?)?;
    // SAFETY: a complete VS_FIXEDFILEINFO is a sequence of DWORDs. No
    // alignment or provenance assumption is made about the OS output pointer.
    let version = unsafe { ptr::read_unaligned(block.as_ptr().cast::<VS_FIXEDFILEINFO>()) };
    let (ms, ls) = (version.dwFileVersionMS, version.dwFileVersionLS);
    (version.dwSignature == VS_FFI_SIGNATURE as u32 && (ms, ls) != (0, 0))
        .then(|| format!("{}.{}.{}.{}", ms >> 16, ms & 0xffff, ls >> 16, ls & 0xffff))
}

fn ask_owner(app: &tauri::AppHandle, path: &Path, prompt: &str) -> bool {
    use tauri::Manager;
    use windows::{
        core::{w, PCWSTR},
        Win32::{
            Foundation::HWND,
            UI::WindowsAndMessaging::{
                MessageBoxW, IDYES, MB_DEFBUTTON2, MB_ICONWARNING, MB_YESNO,
            },
        },
    };
    let Some(owner) = app.get_webview_window("main").and_then(|w| w.hwnd().ok()) else {
        return false;
    };
    let version = declared_version(path).unwrap_or_else(|| "未提供或无法读取".to_owned());
    let prompt = format!("文件声明版本（未经验证） {version}\n{prompt}");
    let wide: Vec<u16> = prompt.encode_utf16().chain(Some(0)).collect();
    // SAFETY: the native main window owns this synchronous prompt. Both
    // UTF-16 strings live through the call. Default No, errors never approve.
    unsafe {
        MessageBoxW(
            Some(HWND(owner.0)),
            PCWSTR(wide.as_ptr()),
            w!("Libravion · 核对本机程序"),
            MB_YESNO | MB_DEFBUTTON2 | MB_ICONWARNING,
        ) == IDYES
    }
}

pub(crate) const PROGRAM_CANCELLED: &str = windows_image::CANCELLED;

// Both callers hold the update admission and the registry guard. No database
// lock is held across the modal. Hold the non-write/non-delete image handle
// through the actual launch, including a temporary login-only server.
pub(crate) fn confirm_codex(
    app: &tauri::AppHandle,
    registry: &mut crate::native::Registry,
    cancelled: impl Fn() -> bool,
) -> Result<fs::File, String> {
    use tauri::Manager;
    let core = app.state::<crate::Core>();
    let check = || -> Result<(), String> {
        if cancelled() {
            return Err(PROGRAM_CANCELLED.into());
        }
        if crate::provider_stats::no_provider_mode()
            || core.control.requested().unwrap_or(true)
            || app.get_webview_window("main").is_none()
        {
            return Err("当前无法启动 Codex，请等待未决操作结束。".into());
        }
        check_profile(&core.data_root)?;
        core.guard()?;
        drop(core.db()?);
        Ok(())
    };
    check()?;
    let (file, program) = inspect_codex(registry)?.ok_or("未找到 Codex，请先核对官方安装。")?;
    let path = registry
        .codex
        .as_deref()
        .ok_or("请先确认 Codex 的安装位置。")?;
    let _choice = choice_lock()?;
    program.authorize(
        &core.data_root,
        |prompt| ask_owner(app, path, prompt),
        || {
            check()?;
            if discover_codex(&IsolatedRoots::from_env()?).as_deref() != Some(path)
                || crate::native::Registry::discover().codex.as_deref() != Some(path)
                || crate::updates::single_file(&file)?
                    != crate::updates::single_file(&open_image(path)?)?
            {
                return Err("核对期间 Codex 程序已变化。请重新打开应用。".into());
            }
            Ok(())
        },
    )?;
    Ok(file)
}

fn dsh_probe(roots: &IsolatedRoots) -> DshInstallProbe {
    // Match agent_adapter::dsh_acp::default_dsh_root. An empty override
    // selects the official location. A nonempty override never falls back.
    if let Some(root) = roots.dsh_root.as_deref().filter(|p| !p.as_os_str().is_empty()) {
        return DshInstallProbe::probe_root(root);
    }
    let root = roots
        .local_app_data
        .join("Programs")
        .join("DeepSeek Harness")
        .join("resources")
        .join("app.asar")
        .join("dsh");
    DshInstallProbe::probe_root(&root)
}

fn grok_dirs(roots: &IsolatedRoots) -> Vec<PathBuf> {
    let mut dirs = roots.path_dirs.clone();
    dirs.push(roots.user_profile.join(".grok").join("bin"));
    dirs.push(roots.user_profile.join(".local").join("bin"));
    dirs.push(roots.local_app_data.join("grok"));
    dirs.push(roots.local_app_data.join("Programs").join("grok"));
    dirs
}

fn cursor_dirs(roots: &IsolatedRoots) -> Vec<PathBuf> {
    let mut dirs = roots.path_dirs.clone();
    dirs.push(roots.user_profile.join(".local").join("bin"));
    dirs.push(roots.local_app_data.join("cursor-agent"));
    dirs.push(roots.local_app_data.join("Programs").join("cursor-agent"));
    dirs
}

fn dedicated_agent_dirs(roots: &IsolatedRoots) -> Vec<PathBuf> {
    vec![
        roots.local_app_data.join("cursor-agent"),
        roots.local_app_data.join("Programs").join("cursor-agent"),
    ]
}

fn agent_view(available: bool, path: Option<String>, reason: Option<String>) -> Value {
    json!({
        "available": available,
        "path": path,
        "reason": reason,
        "startsProcess": false,
    })
}

/// Read-only Windows inventory. Discovery never launches a CLI.
pub(crate) fn snapshot(roots: &IsolatedRoots) -> Value {
    let choices = codex_choices(roots);
    let (codex_path, codex_reason) = match choices.as_slice() {
        [path] => (Some(display(path)), None),
        [] => (None, Some("未找到可用的 Windows Codex 运行时".into())),
        _ => (None, Some("发现多个 Codex 版本，请核对需要保留的安装。".into())),
    };
    let mut codex = agent_view(codex_path.is_some(), codex_path, codex_reason);
    codex["ambiguous"] = json!(choices.len() > 1);
    let arch = match choices.as_slice() {
        [path] => fs::File::open(path).ok().and_then(|mut file| windows_image::machine(&mut file)),
        _ => None,
    };
    codex["observedArchitecture"] = json!(arch);
    codex["architectureMatchesHost"] = json!(arch.map(|name| name == std::env::consts::ARCH));
    let dsh = dsh_probe(roots);
    let dsh_ready = windows_acp::dsh_available(&dsh);
    let agy = agy_command_path_in(&roots.local_app_data);
    let mcode = mcode_command_in(&roots.local_app_data);
    let grok = probe_cursor_install_in(
        &grok_dirs(roots),
        &cursor_dirs(roots),
        &dedicated_agent_dirs(roots),
        &[],
    );
    json!({
        "platform": "windows",
        "offline": crate::provider_stats::no_provider_mode(),
        "dataRoot": display(&roots.data_root),
        "previewRoot": display(&roots.data_root.join("native-preview")),
        "codex": codex,
        "dsh": agent_view(
            dsh_ready,
            dsh.executable_path.clone(),
            if dsh_ready { None } else { Some(dsh.detail) },
        ),
        "antigravity": agent_view(
            agy.is_some(),
            agy.as_ref().map(|path| display(path)),
            agy.is_none().then(|| "未找到可用的 Antigravity CLI（agy.exe）".into()),
        ),
        "minimaxCode": agent_view(
            mcode.is_some(),
            mcode.as_ref().map(|(_, cli)| display(cli)),
            mcode.is_none().then(|| "未找到可用的 MiniMax Code CLI".into()),
        ),
        "grokBuild": agent_view(
            grok.standalone_cli.is_some(),
            grok.standalone_cli.clone(),
            grok.blocked_reason.clone(),
        ),
        "grokKind": grok.cli_kind.map(CursorCliKind::as_str),
        "jobObject": true,
        "sessionHost": "native_preview",
        "nativeConnection": "native::Registry",
    })
}

pub(crate) fn session_host(roots: &IsolatedRoots) -> Host {
    Host::new(roots.data_root.join("native-preview"))
}

pub(crate) fn preview_agent(name: &str) -> Option<PreviewAgent> {
    match name {
        "dsh" => Some(PreviewAgent::Dsh),
        "antigravity" => Some(PreviewAgent::Antigravity),
        "minimax-code" => Some(PreviewAgent::MiniMaxCode),
        "cursor-agent" => Some(PreviewAgent::CursorAgent),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::native_preview::Request;
    use serde_json::json;
    use std::fs;

    fn write(path: &Path, body: &str) {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(path, body).unwrap();
    }

    fn parse(value: Value) -> Request {
        serde_json::from_value(value).expect("preview request")
    }

    fn call(host: &Host, value: Value) -> Result<Value, String> {
        host.handle(parse(value), |_| {})
    }

    fn node() -> PathBuf {
        std::env::split_paths(&std::env::var_os("PATH").unwrap())
            .map(|dir| dir.join("node.exe"))
            .find(|path| path.is_file())
            .expect("node.exe on PATH")
    }

    fn peer() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/native-preview-peer.mjs")
    }

    fn isolated_base(label: &str) -> tempfile::TempDir {
        tempfile::Builder::new()
            .prefix(&format!("Libravion 隔离 数据 {label} "))
            .tempdir()
            .unwrap()
    }

    fn seed_codex(roots: &IsolatedRoots) -> PathBuf {
        let exe = roots
            .local_app_data
            .join("OpenAI")
            .join("Codex")
            .join("bin")
            .join("0.179.0")
            .join("codex.exe");
        write(&exe, "synthetic-codex");
        exe
    }

    fn seed_agy(roots: &IsolatedRoots) -> PathBuf {
        let exe = roots.local_app_data.join("agy").join("bin").join("agy.exe");
        write(&exe, "synthetic-agy");
        exe
    }

    fn seed_mcode(roots: &IsolatedRoots) {
        let cli = roots
            .local_app_data
            .join("MiniMaxCode")
            .join("cli");
        write(&cli.join("node.exe"), "synthetic-node");
        write(
            &cli.join("node_modules")
                .join("@minimax-ai")
                .join("code")
                .join("cli.js"),
            "synthetic-cli",
        );
    }

    fn seed_grok(roots: &IsolatedRoots) -> PathBuf {
        let exe = roots.local_app_data.join("Programs").join("grok").join("grok.exe");
        write(&exe, "synthetic-grok");
        exe
    }

    fn seed_dsh(roots: &IsolatedRoots) -> PathBuf {
        let install = roots
            .local_app_data
            .join("Programs")
            .join("DeepSeek Harness");
        write(&install.join("DeepSeek Harness.exe"), "synthetic-dsh");
        let dsh = install.join("resources").join("app").join("dsh");
        write(
            &dsh.join("node_modules")
                .join("@deepseek-ai")
                .join("dsh-desktop-host")
                .join("lib")
                .join("cli.js"),
            "synthetic-dsh-cli",
        );
        write(
            &dsh.join("package.json"),
            r#"{"name":"dsh","version":"0.0.0-fixture"}"#,
        );
        dsh
    }

    fn legacy_book() -> Value {
        json!({"schema":1,"sessions":[{
            "id":"local", "agent":"dsh", "title":"旧记录 中文", "nativeSessionId":"ns", "projectId":7,
            "cwd":"C:\\Libravion 隔离 数据\\项目", "createdAt":1, "model":null, "effort":null, "config":null,
            "turns":[{"request":"turn", "prompt":"hello", "state":"completed",
                "outcome":{"runtimeId":"rt","sessionId":"ns","requestId":"turn","jsonRpcId":1,
                    "text":"world","messageId":null,"stopReason":"end_turn","businessResult":"text",
                    "usageUpdates":[],"textChunks":1,"permissionRequested":false,"stopConfirmed":false},
                "cancelRegistered":false,"reconciled":false}]
        }]})
    }

    #[test]
    fn actual_windows_test_host_and_bare_user_inventory_are_distinct() {
        let mut file = fs::File::open(std::env::current_exe().unwrap()).unwrap();
        assert_eq!(windows_image::machine(&mut file), Some(std::env::consts::ARCH));
        let base = isolated_base("初装");
        let mut roots = IsolatedRoots::isolated(base.path());
        roots.path_dirs.clear();
        let empty = snapshot(&roots);
        for key in ["codex", "antigravity", "minimaxCode", "grokBuild", "dsh"] {
            assert_eq!(empty[key]["available"], false);
            assert_eq!(empty[key]["startsProcess"], false);
        }
        // Discovery during a partial install cannot launch the new image.
        let file = roots.local_app_data.join("OpenAI/Codex/bin/old/codex.exe");
        write(&file, "");
        assert_eq!(snapshot(&roots)["codex"]["available"], false);
        write(&file, "partial");
        assert!(check_image(&file).is_err());
        assert_eq!(snapshot(&roots)["codex"]["startsProcess"], false);
    }

    #[test]
    fn version_resource_distinguishes_a_windows_file_from_an_unfinished_install() {
        let base = isolated_base("版本信息");
        let path = seed_codex(&IsolatedRoots::isolated(base.path()));
        assert!(declared_version(&path).is_none());
        let system = PathBuf::from(std::env::var_os("SystemRoot").unwrap());
        let version = declared_version(&system.join("System32/kernel32.dll")).unwrap();
        assert_eq!(version.split('.').filter(|v| v.parse::<u16>().is_ok()).count(), 4);
    }

    #[test]
    fn selected_program_uses_the_same_handle_until_launch_and_detects_a_later_update() {
        use std::io::Write;
        let base = isolated_base("程序核对");
        let roots = IsolatedRoots::isolated(base.path());
        fs::create_dir_all(&roots.data_root).unwrap();
        check_profile(&roots.data_root).unwrap();
        assert!(check_profile(Path::new("relative")).is_err());
        // A copy of this test host supplies a real PE, never executed as a provider.
        let path = seed_codex(&roots);
        fs::copy(std::env::current_exe().unwrap(), &path).unwrap();
        let (guard, program) = check_image(&path).unwrap();
        assert!(program.needs_confirmation(&roots.data_root).unwrap());
        assert!(fs::OpenOptions::new().write(true).open(&path).is_err());
        assert_eq!(crate::updates::single_file(&guard).unwrap(),
                   crate::updates::single_file(&open_image(&path).unwrap()).unwrap());
        assert_eq!(fs::read_dir(&roots.data_root).unwrap().count(), 0);
        program.authorize(&roots.data_root, |_| true, || Ok(())).unwrap();
        drop(guard);
        let (again, program) = check_image(&path).unwrap();
        assert!(!program.needs_confirmation(&roots.data_root).unwrap());
        drop(again);
        fs::OpenOptions::new().append(true).open(&path).unwrap().write_all(b"update").unwrap();
        assert!(check_image(&path).is_err());
    }

    #[test]
    fn dsh_inventory_checks_the_virtual_cli_and_the_real_archive_without_launching() {
        use crate::agent_adapter::dsh_acp::tests::synthetic_asar_root;
        let base = isolated_base("归档入口");
        let roots = IsolatedRoots::isolated(base.path());
        let install = roots.local_app_data.join("Programs").join("DeepSeek Harness");
        let archive = install.join("resources").join("app.asar");
        let exe = install.join("DeepSeek Harness.exe");
        fs::create_dir_all(archive.parent().unwrap()).unwrap();
        for include_cli in [false, true] {
            let (fixture, _) = synthetic_asar_root("dsh-inventory", Some("fixture"), include_cli);
            assert_eq!(fixture.parent(), Some(std::env::temp_dir().as_path()));
            let source = fixture.join("resources").join("app.asar");
            fs::copy(&source, &archive).unwrap();
            fs::remove_file(source).unwrap();
            fs::remove_dir(fixture.join("resources")).unwrap();
            fs::remove_dir(fixture).unwrap();

            let probe = dsh_probe(&roots);
            assert_eq!(probe.read_method.as_deref(), Some("asar"));
            assert_eq!(probe.cli_path.is_some(), include_cli);
            assert_eq!(snapshot(&roots)["dsh"]["available"], false, "also needs an executable");
            write(&exe, "inert");
            if let Some(cli) = probe.cli_path.as_deref() {
                // A valid archive member is never a stand-alone disk file.
                assert!(!usable_file(Path::new(cli)));
            }
            let view = snapshot(&roots);
            assert_eq!(view["dsh"]["available"], include_cli);
            assert_eq!(view["dsh"]["startsProcess"], false);
            assert_eq!(view["dsh"]["path"], display(&exe));
            write(&archive, "truncated");
            assert_eq!(snapshot(&roots)["dsh"]["available"], false);
            fs::remove_file(&exe).unwrap();
        }
    }

    #[test]
    fn discovery_accepts_spaced_chinese_roots_and_rejects_empty_or_ambiguous_codex() {
        let base = isolated_base("发现");
        let mut roots = IsolatedRoots::isolated(base.path());
        fs::create_dir_all(&roots.local_app_data).unwrap();
        fs::create_dir_all(&roots.data_root).unwrap();
        assert!(roots.data_root.to_string_lossy().contains(' '));
        assert!(roots.data_root.to_string_lossy().contains("隔离"));

        let empty = snapshot(&roots);
        assert_eq!(empty["codex"]["available"], false);
        assert_eq!(empty["dsh"]["available"], false);
        assert_eq!(empty["antigravity"]["available"], false);
        assert_eq!(empty["startsProcess"], Value::Null);
        assert_eq!(empty["codex"]["startsProcess"], false);

        let first = seed_codex(&roots);
        seed_agy(&roots);
        seed_mcode(&roots);
        seed_grok(&roots);
        let dsh = seed_dsh(&roots);
        roots.dsh_root = Some(dsh);
        let found = snapshot(&roots);
        assert_eq!(found["codex"]["available"], true);
        assert_eq!(found["codex"]["path"], display(&first));
        assert!(found["codex"]["observedArchitecture"].is_null());
        assert!(found["codex"]["architectureMatchesHost"].is_null());
        assert!(check_image(&first).is_err(), "a name and non-empty file cannot prove a valid PE");
        assert_eq!(found["antigravity"]["available"], true);
        assert_eq!(found["minimaxCode"]["available"], true);
        assert_eq!(found["grokBuild"]["available"], true);
        assert_eq!(found["jobObject"], true);

        write(
            &roots
                .local_app_data
                .join("OpenAI/Codex/bin/0.180.0/codex.exe"),
            "second-codex",
        );
        assert!(discover_codex(&roots).is_none(), "two desktop Codex installs must stay undiscovered");
        assert_eq!(snapshot(&roots)["codex"]["ambiguous"], true);
        write(&roots.path_dirs[0].join(NPM_CODEX), "also-installed");
        assert!(discover_codex(&roots).is_none(), "ambiguous desktop versions cannot select npm");
        roots.explicit_codex = Some(first.clone());
        assert_eq!(discover_codex(&roots), Some(first));
        roots.explicit_codex = Some(PathBuf::from("codex.exe"));
        assert!(discover_codex(&roots).is_none(), "invalid explicit path cannot select npm");

        write(&roots.local_app_data.join("agy/bin/agy.exe"), "");
        assert!(agy_command_path_in(&roots.local_app_data).is_none());
    }

    #[test]
    fn missing_runtime_connect_fails_and_status_refresh_does_not_start() {
        let base = isolated_base("连接失败");
        let roots = IsolatedRoots::isolated(base.path());
        fs::create_dir_all(roots.data_root.join("native-preview")).unwrap();
        let host = session_host(&roots).with_test_peer(node(), peer(), "fail-agy");
        let failed = call(&host, json!({"op":"connect","agent":"antigravity"}));
        assert!(failed.is_err(), "{failed:?}");
        let status = call(&host, json!({"op":"status"})).unwrap();
        assert_eq!(status["agents"]["antigravity"]["connected"], false);
        assert!(status["agents"]["antigravity"]["lastError"].is_string());
        let refreshed = call(&host, json!({"op":"status"})).unwrap();
        assert_eq!(
            refreshed["agents"]["antigravity"]["startAttempts"],
            status["agents"]["antigravity"]["startAttempts"]
        );
        assert_eq!(refreshed["agents"]["antigravity"]["connected"], false);
    }

    #[test]
    fn session_recovery_and_legacy_records_survive_reopen_on_spaced_chinese_root() {
        let base = isolated_base("会话恢复");
        let roots = IsolatedRoots::isolated(base.path());
        let preview = roots.data_root.join("native-preview");
        fs::create_dir_all(&preview).unwrap();
        write(
            &preview.join("preview.json"),
            &serde_json::to_string(&legacy_book()).unwrap(),
        );

        let host = session_host(&roots);
        let status = call(&host, json!({"op":"status"})).unwrap();
        let sessions = status["sessions"].as_array().unwrap();
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0]["title"], "旧记录 中文");
        assert_eq!(sessions[0]["id"], "local");
        drop(host);

        let restored = session_host(&roots);
        let again = call(&restored, json!({"op":"status"})).unwrap();
        assert_eq!(again["sessions"][0]["title"], "旧记录 中文");
        assert_eq!(again["sessions"][0]["nativeSessionId"], "ns");
    }

    #[test]
    fn connected_session_can_be_listed_after_host_reopen() {
        let base = isolated_base("恢复连接");
        let roots = IsolatedRoots::isolated(base.path());
        fs::create_dir_all(roots.data_root.join("native-preview")).unwrap();
        let host = session_host(&roots).with_test_peer(node(), peer(), "normal");
        call(&host, json!({"op":"connect","agent":"dsh"})).unwrap();
        let created = call(&host, json!({"op":"new","agent":"dsh"})).unwrap();
        let id = created["sessions"][0]["id"].as_str().unwrap().to_string();
        drop(host);

        let restored = session_host(&roots).with_test_peer(node(), peer(), "normal");
        let status = call(&restored, json!({"op":"status"})).unwrap();
        assert!(status["sessions"]
            .as_array()
            .unwrap()
            .iter()
            .any(|row| row["id"] == id));
    }

    #[test]
    fn offline_mode_refuses_connect_without_creating_provider_state() {
        if std::env::var("LIBRAVION_WINDOWS_OFFLINE_CHILD").is_err() {
            let exe = std::env::current_exe().unwrap();
            let output = std::process::Command::new(exe)
                .args([
                    "--exact",
                    "windows_runtime::tests::offline_mode_refuses_connect_without_creating_provider_state",
                    "--nocapture",
                ])
                .env("LIBRAVION_WINDOWS_OFFLINE_CHILD", "1")
                .env("LIBRAVION_GUI_NO_PROVIDER", "1")
                .output()
                .expect("spawn offline child");
            assert!(
                output.status.success(),
                "offline child failed: stdout={} stderr={}",
                String::from_utf8_lossy(&output.stdout),
                String::from_utf8_lossy(&output.stderr),
            );
            return;
        }
        let base = isolated_base("离线");
        let roots = IsolatedRoots::isolated(base.path());
        fs::create_dir_all(&roots.data_root).unwrap();
        let snap = snapshot(&roots);
        assert_eq!(snap["offline"], true);
        let host = session_host(&roots);
        let status = call(&host, json!({"op":"status"})).unwrap();
        assert_eq!(status["noProviderMode"], true);
        assert!(call(&host, json!({"op":"connect","agent":"dsh"})).is_err());
        assert_eq!(status["providerStarts"]["dsh"], 0);
        assert_eq!(status["providerStarts"]["codex"], 0);
    }

    #[test]
    fn preview_agent_keys_stay_on_the_existing_session_host() {
        assert_eq!(preview_agent("dsh"), Some(PreviewAgent::Dsh));
        assert_eq!(preview_agent("antigravity"), Some(PreviewAgent::Antigravity));
        assert!(preview_agent("codex").is_none());
    }
}
