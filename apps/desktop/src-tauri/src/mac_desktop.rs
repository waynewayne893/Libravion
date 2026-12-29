//! Finder entry point. The private directory and explicit B1 choice belong
//! to one local installation. Launching a development binary never adopts it.
use crate::{native, native::chat::Selection, project_folder, provider_stats, Result};
mod image;
use objc2_app_kit::NSAlert;
use objc2_foundation::{MainThreadMarker, NSString};
use std::{
    env,
    fs::{self, DirBuilder, File, OpenOptions},
    io::{ErrorKind, Read, Write},
    os::{
        fd::AsRawFd,
        unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt},
    },
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        OnceLock,
    },
};
use tauri::{
    menu::{Menu, MenuItem},
    Manager,
};

const PROFILE: &str = "com.libravion.desktop.personal";
const MARKER: &str = ".libravion-personal";
const PREFERENCE: &str = ".codex-b1-opt-in";
const NO_FOLLOW_ANY: i32 = 0x20000000;
const B1: &str = "LIBRAVION_PERSONAL_MVP_MAC_CHAT_B1";
static SESSION: OnceLock<Profile> = OnceLock::new();

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Upgrade {
    Unconfirmed,
    Isolated,
    Confirmed(u32),
}

impl Upgrade {
    fn allows(self, version: i64) -> bool {
        match self {
            Self::Isolated => true,
            Self::Confirmed(approved) => i64::from(approved) == version,
            Self::Unconfirmed => false,
        }
    }
}

struct Profile {
    preview: Option<image::Preview>,
    upgrade: Upgrade,
    root: PathBuf,
    identity: String,
    // Set before Tauri starts, or after a native, cancel-first confirmation.
    // A request to turn off next launch never interrupts a running turn.
    active: AtomicBool,
    selection: std::sync::Mutex<Selection>,
    _lock: File,
}

fn owned_dir(dir: &Path) -> Result<()> {
    // Reuse the same local-volume, ACL and owner checks as the isolated runtime.
    native::chat::private_dir(dir)?;
    let info = dir.symlink_metadata()?;
    if !info.is_dir()
        || info.uid() != unsafe { libc::geteuid() }
        || info.mode() & 0o777 != 0o700
        || dir.canonicalize()?.as_os_str() != dir.as_os_str()
    {
        return Err("数据目录须为当前用户独占的本地目录，不能是链接。".into());
    }
    Ok(())
}

fn create_record(path: &Path, value: &str) -> Result<File> {
    let mut f = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .custom_flags(NO_FOLLOW_ANY)
        .open(path)?;
    f.write_all(value.as_bytes())?;
    f.sync_all()?;
    File::open(path.parent().ok_or("无效目录")?)?.sync_all()?;
    Ok(f)
}

fn read_record(path: &Path, value: &str) -> Result<File> {
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(NO_FOLLOW_ANY | libc::O_NONBLOCK)
        .open(path)?;
    let m = file.metadata()?;
    if !m.is_file()
        || m.uid() != unsafe { libc::geteuid() }
        || m.nlink() != 1
        || m.mode() & 0o777 != 0o600
        || m.len() != value.len() as u64
    {
        return Err("专属数据目录标识异常。".into());
    }
    let mut bytes = Vec::new();
    (&file)
        .take(value.len() as u64 + 1)
        .read_to_end(&mut bytes)?;
    if bytes != value.as_bytes() {
        return Err("数据目录身份不匹配。".into());
    }
    Ok(file)
}

impl Profile {
    fn attach(parent: &Path) -> Result<Self> {
        let owner = unsafe { libc::geteuid() };
        if owner == 0
            || owner != unsafe { libc::getuid() }
            || !parent.is_absolute()
            || parent.canonicalize()?.as_os_str() != parent.as_os_str()
            || parent.metadata()?.uid() != owner
            || parent.metadata()?.mode() & 0o022 != 0
        {
            return Err("无法确认 Application Support 的本地用户身份。".into());
        }
        let root = parent.join(PROFILE);
        let created = match DirBuilder::new().mode(0o700).create(&root) {
            Ok(_) => true,
            Err(e) if e.kind() == ErrorKind::AlreadyExists => false,
            Err(e) => return Err(e.into()),
        };
        owned_dir(&root)?;
        let id = project_folder::darwin_directory_identity(&root)?;
        let identity = format!("personal-v1 {owner} {} {}\n", id.volume_uuid, id.inode);
        let marker = root.join(MARKER);
        let lock = if created {
            create_record(&marker, &identity)?
        } else {
            read_record(&marker, &identity).map_err(|_| "拒绝接管无有效标识的既有数据目录。")?
        };
        // Kept open for the process lifetime. A second launch cannot race recovery.
        if unsafe { libc::flock(lock.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } != 0 {
            return Err("此数据目录已在使用，请切换到已打开的 Libravion。".into());
        }
        for name in [
            "workspace-v1",
            "webview2-data",
            "providers",
            "providers/codex",
            "providers/codex/personal-b1-chat",
            "updater",
            "workspace-v1/native-preview",
        ] {
            let dir = root.join(name);
            match dir.symlink_metadata() {
                Ok(m) if !m.is_dir() || m.uid() != owner => {
                    return Err("工作台目录异常，请保留现场并核对权限。".into())
                }
                Err(e) if e.kind() != ErrorKind::NotFound => return Err(e.into()),
                _ => {}
            }
        }
        for suffix in ["", "-wal", "-shm", "-journal"] {
            let db = root.join(format!("workspace-v1/workspace.sqlite3{suffix}"));
            match db.symlink_metadata() {
                Ok(m) if !m.is_file() || m.uid() != owner || m.nlink() != 1 => {
                    return Err("数据库路径异常，已停止打开。".into())
                }
                Err(e) if e.kind() != ErrorKind::NotFound => return Err(e.into()),
                _ => {}
            }
        }
        Ok(Self {
            preview: None,
            upgrade: Upgrade::Unconfirmed,
            root,
            identity,
            active: AtomicBool::new(false),
            selection: Default::default(),
            _lock: lock,
        })
    }

    // Inspect only the existing SQLite header before normal startup. A newer
    // version in a WAL or restored by recovery must match again under lock.
    fn confirm_upgrade(&mut self, confirm: impl FnOnce(u32) -> bool) -> Result<bool> {
        use crate::store::WORKSPACE_SCHEMA_VERSION;
        self.upgrade = Upgrade::Unconfirmed;
        let path = self.root.join("workspace-v1/workspace.sqlite3");
        let mut file = match OpenOptions::new()
            .read(true)
            .custom_flags(NO_FOLLOW_ANY | libc::O_NONBLOCK)
            .open(&path)
        {
            Ok(f) => f,
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(true),
            Err(e) => return Err(e.into()),
        };
        let mut header = [0; 64];
        if file.metadata()?.len() < 64 {
            return Ok(true); // Leave empty or damaged files to startup recovery.
        }
        file.read_exact(&mut header)?;
        if !header.starts_with(b"SQLite format 3\0") {
            return Ok(true);
        }
        let mut version = u32::from_be_bytes(header[60..64].try_into()?);
        if header[18] == 2 && path.with_extension("sqlite3-wal").try_exists()? {
            use rusqlite::{Connection, OpenFlags};
            let db = Connection::open_with_flags(
                &path,
                OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NOFOLLOW,
            )?;
            version = db.query_row("PRAGMA user_version", [], |row| row.get(0))?;
        }
        if (1..WORKSPACE_SCHEMA_VERSION).contains(&version) {
            if !confirm(version) {
                return Ok(false);
            }
            self.upgrade = Upgrade::Confirmed(version);
        }
        Ok(true)
    }

    fn approved(&self) -> bool {
        read_record(
            &self.root.join(PREFERENCE),
            &format!("b1-only {}", self.identity),
        )
        .is_ok()
    }

    fn activate(
        &self,
        registry: &mut native::Registry,
        allowed: impl Fn() -> bool,
        inspect: impl Fn() -> Result<(PathBuf, String)>,
        confirm: impl FnOnce() -> bool,
    ) -> crate::Ipc<bool> {
        if !allowed() {
            return Err("restricted".into());
        }
        let approved = self.approved();
        if registry.connection.is_some()
            || (self.active.load(Ordering::Acquire) && (!approved || registry.codex.is_some()))
        {
            return Err("busy".into());
        }
        let proof = inspect().map_err(|_| "package")?;
        if !confirm() {
            return Ok(false);
        }
        // No path, pin or approval flag comes from the webview. Revalidate
        // after the modal, including a pending change via the native menu.
        if !allowed() || self.approved() != approved {
            return Err("restricted".into());
        }
        if inspect().map_err(|_| "package")? != proof {
            return Err("package".into());
        }
        if !approved {
            self.save(true).map_err(|_| "profile")?;
        }
        owned_dir(&self.root).map_err(|_| "profile")?;
        read_record(&self.root.join(MARKER), &self.identity).map_err(|_| "profile")?;
        if !self.approved() || !allowed() {
            return Err("restricted".into());
        }
        // Keep the existing generation and catalog epochs. The normal
        // connection path checks the pin again before it spawns anything.
        registry.codex = Some(proof.0);
        registry.mac_pin = Some(proof.1);
        self.active.store(true, Ordering::Release);
        Ok(true)
    }

    fn save(&self, enabled: bool) -> Result<()> {
        owned_dir(&self.root)?;
        read_record(&self.root.join(MARKER), &self.identity)?;
        let path = self.root.join(PREFERENCE);
        if enabled {
            create_record(&path, &format!("b1-only {}", self.identity))?;
        } else {
            read_record(&path, &format!("b1-only {}", self.identity))?;
            fs::remove_file(path)?;
            File::open(&self.root)?.sync_all()?;
        }
        Ok(())
    }
}

pub(crate) fn restore_selection(db: &rusqlite::Connection) -> Result<()> {
    if let Some(profile) = SESSION.get() {
        let mut saved = profile.selection.lock().map_err(|_| "无法核对连接设置")?;
        *saved = Selection::restore(db);
    }
    Ok(())
}

pub(crate) fn selection() -> Selection {
    let Some(profile) = SESSION.get() else { return Selection::default() };
    profile.selection.lock().map(|s| s.clone()).unwrap_or(Selection::Invalid)
}

// The picker only saves a preference. A change retires the previous opt-in
// and in-memory catalog before the new path can be used.
pub(crate) fn bind_choice(core: &crate::Core, choice: Selection) -> crate::Ipc<()> {
    let profile = SESSION.get().ok_or("restricted")?;
    let db = core.db.try_lock().map_err(|_| "busy")?;
    let mut registry = core.registry.try_lock().map_err(|_| "busy")?;
    if registry.connection.is_some() || !permits_chat() || core.control.requested().unwrap_or(true) {
        return Err("busy".into());
    }
    let mut saved = profile.selection.lock().map_err(|_| "profile")?;
    if *saved == choice { return Ok(()) }
    if profile.approved() { profile.save(false).map_err(|_| "profile")?; }
    profile.active.store(false, Ordering::Release);
    registry.codex = None;
    registry.mac_pin = None;
    choice.save(&db.0).map_err(|_| "profile")?;
    *saved = choice;
    Ok(())
}

pub(crate) fn root() -> Option<&'static Path> {
    SESSION.get().map(|profile| profile.root.as_path())
}

pub(crate) fn image_preview() -> bool {
    SESSION.get().is_some_and(|profile| profile.preview.is_some())
}

pub(crate) fn installed_only() -> crate::Ipc<()> {
    if image_preview() {
        return Err("磁盘映像仅供离线预览，请安装后再使用此功能。".into());
    }
    Ok(())
}

pub(crate) fn finish_preview() {
    if let Some(profile) = SESSION.get() {
        if let Some(preview) = &profile.preview {
            preview.finish(profile);
        }
    }
}

pub(crate) fn temporary_webview() -> bool {
    provider_stats::no_provider_mode() || env::var_os("LIBRAVION_DATA_ROOT").is_some_and(|v| !v.is_empty())
}

pub(crate) fn next_launch() -> bool {
    SESSION.get().is_some_and(Profile::approved)
}

fn startup_consent(approved: bool, offline: bool, operator: Option<&std::ffi::OsStr>) -> bool {
    // Finder never inherits an opt-in from a launch environment. An operator
    // may still veto the saved preference. NO_PROVIDER always wins.
    approved && !offline && operator.is_none_or(|v| v == "1")
}

pub(crate) fn permits_chat() -> bool {
    startup_consent(
        true,
        provider_stats::no_provider_mode(),
        env::var_os(B1).as_deref(),
    )
}

pub(crate) fn active() -> Option<bool> {
    SESSION
        .get()
        .map(|profile| permits_chat() && profile.active.load(Ordering::Acquire))
}

pub(crate) fn check_upgrade(path: &Path, version: i64) -> Result<()> {
    if let Some(profile) = SESSION.get() {
        if path == profile.root.join("workspace-v1/workspace.sqlite3") && !profile.upgrade.allows(version) {
            return Err("数据库版本在确认后发生变化，请重新启动并确认升级。".into());
        }
    }
    Ok(())
}

pub(crate) fn prepare() -> Result<bool> {
    let exe = env::current_exe()?;
    if !exe.ends_with("Contents/MacOS/Libravion") {
        return Ok(true);
    }
    let external = env::var_os("LIBRAVION_DATA_ROOT").filter(|v| !v.is_empty());
    if external.is_none() && image::read_only(&exe)? {
        // Resolve this before inspecting home, migration or any saved consent.
        SESSION.set(image::start()?).map_err(|_| "工作台已经初始化。")?;
        return Ok(true);
    }
    // Explicit test roots stay isolated and offline. Never import a portable
    // database beside the executable or a Windows profile.
    let (parent, isolated) = match external {
        Some(path) => {
            let path = PathBuf::from(path);
            let parent = path.parent().ok_or("无效的临时目录。")?;
            if !provider_stats::no_provider_mode()
                || parent.parent() != Some(Path::new("/private/tmp"))
                || path.file_name() != Some(std::ffi::OsStr::new(PROFILE))
            {
                return Err("安装版不接受外部工作区，请移除数据路径覆盖后重开。".into());
            }
            owned_dir(parent)?;
            (parent.to_path_buf(), true)
        }
        None => (env::home_dir()
            .ok_or("无法确定用户主目录。")?
            .join("Library/Application Support"), false),
    };
    let mut profile = Profile::attach(&parent)?;
    if isolated {
        profile.upgrade = Upgrade::Isolated;
    } else if !profile.confirm_upgrade(|version| {
        dialog(
            "升级本机工作台数据？",
            &format!(
                "将先在数据库旁保存并校验备份，再从 v{version} 升至 v{}。升级后请勿用旧版打开此工作台。建议先另行备份整个数据目录。取消将退出应用。",
                crate::store::WORKSPACE_SCHEMA_VERSION,
            ),
            Some("备份并升级"),
        )
    })? {
        return Ok(false);
    }
    // Keep an explicit operator veto intact. Never rewrite process-wide
    // environment variables to grant consent to a running application.
    profile
        .active
        .store(profile.approved() && permits_chat(), Ordering::Release);
    SESSION.set(profile).map_err(|_| "工作台已经初始化。")?;
    Ok(true)
}

pub(crate) fn dialog(title: &str, detail: &str, action: Option<&str>) -> bool {
    let Some(mtm) = MainThreadMarker::new() else {
        return false;
    };
    let alert = NSAlert::new(mtm);
    alert.setMessageText(&NSString::from_str(title));
    alert.setInformativeText(&NSString::from_str(detail));
    let _ = alert.addButtonWithTitle(&NSString::from_str(if action.is_some() {
        "取消"
    } else {
        "好"
    }));
    if let Some(label) = action {
        let _ = alert.addButtonWithTitle(&NSString::from_str(label));
    }
    alert.runModal() == 1001
}

pub(crate) fn request_chat(
    window: &tauri::WebviewWindow,
    registry: &mut native::Registry,
) -> crate::Ipc<bool> {
    let profile = SESSION.get().ok_or("restricted")?;
    profile.activate(registry, permits_chat, native::inspect_mac_package, || {
        let (reply, answer) = std::sync::mpsc::sync_channel(1);
        if window.run_on_main_thread(move || {
            let approved = dialog(
                "在这台 Mac 上连接 Codex？",
                "Libravion 将启动已核验的 Codex 0.179.0，使用独立登录，并在下次打开时尝试恢复连接。不会读取其他客户端的凭据或自动发送消息。发送前仍需核对账号和额度。可在菜单栏的「Codex 连接偏好」中关闭下次连接。",
                Some("启用并连接"),
            );
            let _ = reply.send(approved);
        }).is_err() {
            return false;
        }
        answer.recv().unwrap_or(false)
    })
}

pub(crate) fn close_refused() {
    dialog(
        "暂时无法退出",
        "工作台仍在处理任务或确认连接关闭。请先检查活动状态，稍后再试。",
        None,
    );
}

pub(crate) fn startup_error(detail: &str) {
    dialog("无法安全打开 Libravion", detail, None);
}

pub(crate) fn preference(allow_enable: bool) -> Result<()> {
    let profile = SESSION.get().ok_or("此操作仅适用于安装版的独立工作区。")?;
    let enabled = profile.approved();
    // The secondary window may only revoke an existing preference. In
    // particular a second click on stale UI must never re-enable anything.
    if !enabled && !allow_enable {
        return Ok(());
    }
    let proof = if !enabled {
        if !permits_chat() {
            return Err("本次启动已限制连接。".into());
        }
        Some(native::inspect_mac_package()
            .map_err(|_| "无法验证 Codex。请在「Agent 与账户」里选择或修复官方独立版。")?)
    } else {
        None
    };
    let (title, detail, button) = if enabled {
        (
            "停止在启动时自动连接 Codex？",
            "本次连接不受影响，保留登录和会话记录。下次打开时可以手动连接。",
            "关闭自动连接",
        )
    } else {
        ("允许启动时自动连接 Codex？", "下次打开时将连接已校验的官方 Codex，使用独立登录。不会读取已有 Codex 客户端的凭据，不自动发送消息。发送前仍需核对账号和额度。工具执行和终端继续关闭。", "下次启用")
    };
    if dialog(title, detail, Some(button)) {
        if profile.approved() != enabled || proof.as_ref().is_some_and(|before| {
            !allow_enable || !permits_chat()
                || native::inspect_mac_package().ok().as_ref() != Some(before)
        }) {
            return Err("连接设置或安装已变化，请重新确认。".into());
        }
        profile.save(!enabled)?;
        dialog(
            "偏好已保存",
            if enabled {
                "下次打开时不自动连接，当前连接不受影响。"
            } else {
                "下次打开时将尝试连接。若现在使用，请在「Agent 与账户」选择连接。"
            },
            None,
        );
    }
    Ok(())
}

pub(crate) fn install_menu(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::{PredefinedMenuItem as System, Submenu};
    use crate::mac_settings::{self, Destination};
    let item = |id: &str, text: &str, key: Option<&str>| MenuItem::with_id(app, id, text, true, key);
    let root_menu = Submenu::with_items(app, "Libravion", true, &[
        &System::about(app, Some("关于 Libravion"), Some(tauri::menu::AboutMetadata {
            name: Some("Libravion".into()),
            version: Some(app.package_info().version.to_string()),
            ..Default::default()
        }))?,
        &System::separator(app)?,
        &item("libra.settings", "设置…", Some("CmdOrCtrl+,"))?,
        &item("libra.agents", "Agent 与账户", None)?,
        &item("libra.quota", "额度中心", None)?,
    ])?;
    if root().is_some() && !image_preview() {
        root_menu.append(&item("libra.b1", "Codex 连接偏好…", None)?)?;
    }
    // Cmd-Q follows the same host interlocks as a main-window close request.
    root_menu.append_items(&[
        &System::separator(app)?,
        &System::services(app, Some("服务"))?,
        &System::separator(app)?,
        &System::hide(app, Some("隐藏 Libravion"))?,
        &System::hide_others(app, Some("隐藏其他"))?,
        &System::show_all(app, Some("全部显示"))?,
        &System::separator(app)?,
        &item("libra.quit", "退出 Libravion", Some("CmdOrCtrl+Q"))?,
    ])?;
    let file = Submenu::with_items(app, "文件", true, &[
        &item("libra.new", "新建会话", Some("CmdOrCtrl+N"))?,
        &item("libra.search", "搜索会话…", Some("CmdOrCtrl+K"))?,
        &System::separator(app)?,
        &System::close_window(app, Some("关闭窗口"))?,
    ])?;
    let edit = Submenu::with_items(app, "编辑", true, &[
        &System::undo(app, Some("撤销"))?,
        &System::redo(app, Some("重做"))?,
        &System::separator(app)?,
        &System::cut(app, Some("剪切"))?,
        &System::copy(app, Some("拷贝"))?,
        &System::paste(app, Some("粘贴"))?,
        &System::select_all(app, Some("全选"))?,
    ])?;
    let view = Submenu::with_items(app, "显示", true, &[
        &item("libra.resources", "本机资源", None)?,
        &item("libra.diagnostics", "开发者诊断", None)?,
        &System::separator(app)?,
        &System::fullscreen(app, Some("切换全屏幕"))?,
    ])?;
    let window_menu = Submenu::with_items(app, "窗口", true, &[
        &System::minimize(app, Some("最小化"))?,
        &System::maximize(app, Some("缩放"))?,
    ])?;
    app.set_menu(Menu::with_items(app, &[&root_menu, &file, &edit, &view, &window_menu])?)?;
    app.on_menu_event(|app, event| match event.id().as_ref() {
        "libra.quit" => {
            if let Some(w) = app.get_webview_window("main") { let _ = w.close(); }
        }
        "libra.settings" => {
            let app = app.clone();
            let ui = app.clone();
            let _ = app.run_on_main_thread(move || {
                if mac_settings::open(&ui).is_err() {
                    dialog("设置暂不可用", "请关闭其他设置窗口后重试。", None);
                }
            });
        }
        "libra.agents" => { let _ = mac_settings::navigate(app, Destination::Agents); }
        "libra.quota" => { let _ = mac_settings::navigate(app, Destination::Quota); }
        "libra.resources" => { let _ = mac_settings::navigate(app, Destination::Resources); }
        "libra.diagnostics" => { let _ = mac_settings::navigate(app, Destination::Diagnostics); }
        "libra.search" | "libra.new" => {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
                let _ = w.eval(if event.id().as_ref() == "libra.search" {
                    "window.dispatchEvent(new Event('libravion:open-search'))"
                } else {
                    "window.dispatchEvent(new Event('libravion:new-session'))"
                });
            }
        }
        "libra.b1" => {
            let window = app.get_webview_window("main");
            let _ = app.run_on_main_thread(move || {
                if let Err(e) = preference(true) {
                    dialog("无法更改 Codex 连接偏好", &e.to_string(), None);
                } else if let Some(window) = window {
                    let _ =
                        window.eval("window.dispatchEvent(new Event('libravion:mac-preference'))");
                }
            });
        }
        _ => {}
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;
    #[test]
    fn cancel_keeps_the_old_workspace_and_approval_is_version_bound() -> Result<()> {
        let parent = crate::app_data::fixture_dir("consent-upgrade");
        let mut profile = Profile::attach(&parent)?;
        assert!(profile.confirm_upgrade(|_| panic!("new workspace"))?);
        let dir = profile.root.join("workspace-v1");
        fs::create_dir(&dir)?;
        let path = dir.join("workspace.sqlite3");
        {
            let db = crate::store::Store::open(&path)?;
            crate::store::prior_fixture(&db.0, 11)?;
            db.0.execute_batch("INSERT INTO projects VALUES(1,'keep')")?;
        }
        let original = fs::read(&path)?;
        assert!(!profile.confirm_upgrade(|v| { assert_eq!(v, 11); false })?);
        assert_eq!(fs::read(&path)?, original);
        assert_eq!(fs::read_dir(&dir)?.count(), 1);
        assert!(!profile.upgrade.allows(11));
        assert!(profile.confirm_upgrade(|v| v == 11)?);
        assert!(profile.upgrade.allows(11));
        assert!(!profile.upgrade.allows(10));
        {
            let db = crate::store::Store::open(&path)?;
            assert_eq!(db.schema_version(), crate::store::WORKSPACE_SCHEMA_VERSION);
            assert_eq!(db.0.query_row("SELECT count(*) FROM projects", [], |r| r.get::<_, i64>(0))?, 1);
        }
        assert!(profile.confirm_upgrade(|_| panic!("already migrated"))?);
        let backup = fs::read_dir(&dir)?.flatten()
            .find(|f| f.file_name().to_string_lossy().contains("pre-stage02-v11-")).unwrap();
        let prior = rusqlite::Connection::open_with_flags(
            backup.path(), rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
        )?;
        assert_eq!(prior.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))?, 11);
        assert_eq!(prior.query_row("SELECT count(*) FROM projects", [], |r| r.get::<_, i64>(0))?, 1);
        drop(prior);
        drop(profile);
        fs::remove_dir_all(parent)?;
        Ok(())
    }

    #[test]
    fn consent_reads_a_committed_wal_without_reusing_an_earlier_choice() -> Result<()> {
        let parent = crate::app_data::fixture_dir("consent-wal");
        let mut profile = Profile::attach(&parent)?;
        let dir = profile.root.join("workspace-v1");
        fs::create_dir(&dir)?;
        let db = rusqlite::Connection::open(dir.join("workspace.sqlite3"))?;
        db.execute_batch("PRAGMA journal_mode=WAL; PRAGMA user_version=10;")?;
        assert!(profile.confirm_upgrade(|version| version == 10)?);
        db.execute_batch("PRAGMA user_version=11;")?;
        assert!(!profile.upgrade.allows(11));
        assert!(!profile.confirm_upgrade(|version| {
            assert_eq!(version, 11);
            false
        })?);
        assert_eq!(profile.upgrade, Upgrade::Unconfirmed);
        drop(db);
        drop(profile);
        fs::remove_dir_all(parent)?;
        Ok(())
    }

    #[test]
    fn finder_requires_private_consent_and_defers_to_operator_veto() {
        use std::ffi::OsStr;
        assert!(!startup_consent(false, false, Some(OsStr::new("1"))));
        assert!(!startup_consent(true, false, Some(OsStr::new("0"))));
        assert!(!startup_consent(true, true, Some(OsStr::new("1"))));
        assert!(!startup_consent(true, true, None));
        assert!(startup_consent(true, false, None));
        assert!(startup_consent(true, false, Some(OsStr::new("1"))));
    }

    #[test]
    fn native_consent_requires_live_permissions_an_unchanged_package_and_an_intact_profile() {
        let parent = env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("libra-confirm-{}", std::process::id()));
        DirBuilder::new().mode(0o700).create(&parent).unwrap();
        let profile = Profile::attach(&parent).unwrap();
        let mut registry = native::Registry {
            codex: None,
            connection: None,
            catalog_epoch: 7,
            mac_pin: None,
            mac_generation: 3,
        };
        let verify = || Ok((PathBuf::from("synthetic"), "fixture-pin".to_owned()));
        let refuse = || panic!("prompt must not run");
        assert_eq!(
            profile.activate(&mut registry, || false, verify, refuse),
            Err("restricted".into())
        );
        assert_eq!(
            profile.activate(&mut registry, || true, || Err("invalid".into()), refuse),
            Err("package".into())
        );
        assert_eq!(
            profile.activate(&mut registry, || true, verify, || false),
            Ok(false)
        );
        let policy = std::cell::Cell::new(true);
        assert_eq!(
            profile.activate(
                &mut registry,
                || policy.get(),
                verify,
                || {
                    policy.set(false);
                    true
                }
            ),
            Err("restricted".into())
        );
        let changed = std::cell::Cell::new(false);
        let drift = || {
            if changed.replace(true) {
                Ok((PathBuf::from("synthetic"), "other-pin".to_owned()))
            } else {
                verify()
            }
        };
        assert_eq!(
            profile.activate(&mut registry, || true, drift, || true),
            Err("package".into())
        );
        assert!(!profile.approved() && !profile.active.load(Ordering::Acquire));
        assert!(registry.codex.is_none() && registry.mac_pin.is_none());
        let marker = profile.root.join(MARKER);
        let backup = profile.root.join("backup");
        fs::rename(&marker, &backup).unwrap();
        assert_eq!(
            profile.activate(&mut registry, || true, verify, || true),
            Err("profile".into())
        );
        fs::rename(&backup, &marker).unwrap();
        assert!(!profile.approved());
        assert_eq!(
            profile.activate(&mut registry, || true, verify, || true),
            Ok(true)
        );
        assert!(profile.approved() && profile.active.load(Ordering::Acquire));
        assert_eq!(registry.mac_pin.as_deref(), Some("fixture-pin"));
        assert_eq!(registry.codex.as_deref(), Some(Path::new("synthetic")));
        assert!(registry.connection.is_none());
        assert_eq!((registry.catalog_epoch, registry.mac_generation), (7, 3));
        assert_eq!(
            profile.activate(&mut registry, || true, verify, refuse),
            Err("busy".into())
        );
        profile.save(false).unwrap();
        assert!(profile.active.load(Ordering::Acquire));
        assert!(!profile.approved());
        drop(profile);
        let reopened = Profile::attach(&parent).unwrap();
        assert!(!reopened.approved());
        drop(reopened);
        fs::remove_dir_all(parent).unwrap();
    }

    #[test]
    fn mac_profile_lock_consent_reopen_and_redirect_guards() {
        let parent = env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("libra-profile-{}", std::process::id()));
        DirBuilder::new().mode(0o700).create(&parent).unwrap();
        let first = Profile::attach(&parent).unwrap();
        let root = first.root.clone();
        assert!(!first.approved());
        assert!(Profile::attach(&parent).is_err());
        first.save(true).unwrap();
        drop(first);
        let second = Profile::attach(&parent).unwrap();
        assert!(second.approved());
        second.save(false).unwrap();
        symlink(root.join(MARKER), root.join(PREFERENCE)).unwrap();
        assert!(!second.approved());
        assert!(second.save(true).is_err());
        drop(second);
        symlink(&parent, root.join("workspace-v1")).unwrap();
        assert!(Profile::attach(&parent).is_err());
        fs::remove_file(root.join("workspace-v1")).unwrap();
        fs::remove_file(root.join(MARKER)).unwrap();
        assert!(Profile::attach(&parent).is_err());
        assert!(!root.join(MARKER).exists());
        fs::remove_dir_all(parent).unwrap();
    }
}

#[cfg(test)]
pub(crate) fn exclusive_test_login() -> Result<PathBuf> {
    let parent = env::home_dir()
        .ok_or("Missing home")?
        .join("Library/Application Support");
    let root = parent.join(PROFILE);
    if !root.join(PREFERENCE).is_file()
        || !root
            .join("providers/codex/personal-b1-chat/codex-home")
            .is_dir()
    {
        return Err("Requires an existing authorized installation".into());
    }
    let profile = Profile::attach(&parent)?;
    if !profile.approved() || !permits_chat() {
        return Err("B1 not authorized".into());
    }
    profile.active.store(true, Ordering::Release);
    SESSION.set(profile).map_err(|_| "Already in use")?;
    Ok(root.join("workspace-v1/runtime"))
}
