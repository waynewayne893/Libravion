//! Windows ACP launch identity. Discovery and background recovery are
//! read-only. A native confirmation is offered only from a foreground
//! connection or login action. Neither a choice nor a PE header admits chat.
use super::{
    ask_owner, check_profile, local_path, open_image, usable_file,
    windows_image::{self, Product, Program},
    IsolatedRoots,
};
use crate::agent_adapter::dsh_acp::DshInstallProbe;
use crate::native_preview::{agy_command_path_in, mcode_command_in, PreviewAgent};
use std::{
    fs::File,
    path::{Path, PathBuf},
    process::Command,
};
use tauri::Manager;

const CHANGED: &str = "启动文件已变化或无法核验。请在「Agent 与账户」核对安装后重新连接。";
const UNCONFIRMED: &str = "本机程序尚未确认或已变更，请在「Agent 与账户」手动重新连接。";
const UNAVAILABLE: &str = "未找到完整的本机程序，请核对官方安装。";

#[derive(PartialEq, Eq)]
struct Entry {
    product: Product,
    exe: PathBuf,
    script: Option<PathBuf>,
}

// Use the same probed entry for onboarding and launch. A verified ASAR
// member has no independent file metadata in the Windows file system.
pub(super) fn dsh_available(probe: &DshInstallProbe) -> bool {
    Entry::dsh(probe).is_ok_and(|entry| {
        local_path(&entry.exe) && usable_file(&entry.exe) && matches!(entry.payload(), Ok(Some(_)))
    })
}

impl Entry {
    fn dsh(probe: &DshInstallProbe) -> Result<Self, String> {
        if !probe.installed {
            return Err(UNAVAILABLE.into());
        }
        Ok(Self {
            product: Product::DeepSeek,
            exe: PathBuf::from(probe.executable_path.as_deref().ok_or(UNAVAILABLE)?),
            script: Some(PathBuf::from(probe.cli_path.as_deref().ok_or(UNAVAILABLE)?)),
        })
    }

    fn locate(roots: &IsolatedRoots, agent: PreviewAgent) -> Result<Self, String> {
        let (product, exe, script) = match agent {
            PreviewAgent::Antigravity => (
                Product::Antigravity,
                agy_command_path_in(&roots.local_app_data).ok_or(UNAVAILABLE)?,
                None,
            ),
            PreviewAgent::MiniMaxCode => {
                let (node, js) = mcode_command_in(&roots.local_app_data).ok_or(UNAVAILABLE)?;
                (Product::MiniMax, node, Some(js))
            }
            PreviewAgent::Dsh => return Self::dsh(&super::dsh_probe(roots)),
            PreviewAgent::CursorAgent => return Err("当前版本未开放该本机连接。".into()),
        };
        Ok(Self {
            product,
            exe,
            script,
        })
    }

    fn matches(&self, cmd: &Command) -> bool {
        if cmd.get_program() != self.exe.as_os_str() {
            return false;
        }
        let mut args = cmd.get_args();
        let entry = match self.product {
            Product::MiniMax => args.next(),
            Product::DeepSeek
                if args.next() == Some(std::ffi::OsStr::new("--expose-internals")) =>
            {
                args.next()
            }
            Product::Antigravity => None,
            _ => return false,
        };
        entry == self.script.as_deref().map(Path::as_os_str)
    }

    fn payload(&self) -> Result<Option<&Path>, String> {
        let Some(script) = self.script.as_deref() else {
            return Ok(None);
        };
        if !local_path(script) {
            return Err(CHANGED.into());
        }
        if usable_file(script) {
            return Ok(Some(script));
        }
        // Installed DSH uses a virtual path inside Electron's resources/app.asar.
        // The existing probe verified the entry. Hold the actual backing file.
        if self.product == Product::DeepSeek {
            if let Some(path) = script
                .ancestors()
                .find(|p| p.file_name().is_some_and(|s| s == "app.asar") && usable_file(p))
            {
                return Ok(Some(path));
            }
        }
        Err(UNAVAILABLE.into())
    }

    fn open(&self) -> Result<Launch, String> {
        if !local_path(&self.exe) || !usable_file(&self.exe) {
            return Err(CHANGED.into());
        }
        let mut file = open_image(&self.exe)?;
        if windows_image::machine(&mut file) != Some(std::env::consts::ARCH) {
            return Err("本机程序不完整或架构不匹配，请核对安装版本。".into());
        }
        let mut program = Program::read(self.product, &self.exe, &mut file).map_err(|_| CHANGED)?;
        let mut files = vec![(self.exe.clone(), file)];
        if let Some(path) = self.payload()? {
            let mut payload = open_image(path)?;
            // Bind the command's complete entry path even if its bytes are
            // backed by a single ASAR containing several entry points.
            let entry = self.script.as_deref().ok_or(CHANGED)?;
            program = program
                .with_payload(entry, path, &mut payload)
                .map_err(|_| CHANGED)?;
            files.push((path.to_path_buf(), payload));
        }
        Ok(Launch { program, files })
    }
}

struct Launch {
    program: Program,
    files: Vec<(PathBuf, File)>,
}

impl Launch {
    fn current(&self) -> Result<(), String> {
        for (path, held) in &self.files {
            if !local_path(path)
                || crate::updates::single_file(held)?
                    != crate::updates::single_file(&open_image(path)?)?
            {
                return Err(CHANGED.into());
            }
        }
        Ok(())
    }

    fn pin(self, root: &Path) -> Result<Vec<File>, String> {
        self.current()?;
        if self.program.needs_confirmation(root)? {
            return Err(UNCONFIRMED.into());
        }
        Ok(self.files.into_iter().map(|(_, f)| f).collect())
    }
}

pub(crate) fn pin_acp_launch(agent: PreviewAgent, cmd: &Command) -> Result<Vec<File>, String> {
    if crate::provider_stats::no_provider_mode() {
        return Err("本次启动已禁用连接。".into());
    }
    let roots = IsolatedRoots::from_env()?;
    check_profile(&roots.data_root)?;
    let entry = Entry::locate(&roots, agent)?;
    if !entry.matches(cmd) {
        return Err(CHANGED.into());
    }
    if !entry.product.has_choice(&roots.data_root)? {
        return Err(UNCONFIRMED.into());
    }
    entry.open()?.pin(&roots.data_root)
}

pub(crate) fn confirm_acp(app: &tauri::AppHandle, agent: PreviewAgent) -> Result<(), String> {
    let core = app.state::<crate::Core>();
    let available = || -> Result<(), String> {
        if crate::provider_stats::no_provider_mode()
            || core.control.requested().unwrap_or(true)
            || app.get_webview_window("main").is_none()
        {
            return Err("当前无法启动程序，请等待未决操作结束。".into());
        }
        check_profile(&core.data_root)?;
        drop(core.db()?);
        Ok(())
    };
    available()?;
    let roots = IsolatedRoots::from_env()?;
    if roots.data_root != core.data_root {
        return Err(CHANGED.into());
    }
    let entry = Entry::locate(&roots, agent)?;
    let launch = entry.open()?;
    let _choice = super::choice_lock()?;
    launch.program.authorize(
        &core.data_root,
        |prompt| ask_owner(app, &entry.exe, prompt),
        || {
            available()?;
            let current = IsolatedRoots::from_env()?;
            if current.data_root != core.data_root || Entry::locate(&current, agent)? != entry {
                return Err(CHANGED.into());
            }
            launch.current()?;
            if agent == PreviewAgent::MiniMaxCode
                && launch.program.needs_confirmation(&core.data_root)?
            {
                app.state::<crate::agent_auth::Host>()
                    .changing_minimax_program()?;
            }
            Ok(())
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, io::Write};
    fn write(path: &Path, bytes: &[u8]) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, bytes).unwrap();
    }

    #[test]
    fn passive_launch_needs_a_choice_and_never_mutates_it() {
        let dir = tempfile::Builder::new()
            .prefix("确认 安装 ")
            .tempdir()
            .unwrap();
        let roots = IsolatedRoots::isolated(dir.path());
        let data = &roots.data_root;
        fs::create_dir_all(data).unwrap();
        // Commands compare raw OS strings. Construct the positive case just
        // like agy_command_path_in, using the platform separator at every join.
        let exe = roots.local_app_data.join("agy").join("bin").join("agy.exe");
        fs::create_dir_all(exe.parent().unwrap()).unwrap();
        fs::copy(std::env::current_exe().unwrap(), &exe).unwrap();
        let entry = Entry::locate(&roots, PreviewAgent::Antigravity).unwrap();
        assert!(entry.matches(Command::new(&exe).arg("acp")));
        let mixed = roots.local_app_data.join("agy/bin/agy.exe");
        assert_eq!(mixed, exe);
        assert_ne!(mixed.as_os_str(), exe.as_os_str());
        assert!(!entry.matches(Command::new(&mixed).arg("acp")));
        assert!(!entry.matches(Command::new("agy.exe").arg("acp")));
        assert!(Entry::locate(&roots, PreviewAgent::CursorAgent).is_err());
        let first = entry.open().unwrap();
        assert!(first.pin(data).is_err());
        assert_eq!(fs::read_dir(data).unwrap().count(), 0);
        let first = entry.open().unwrap();
        first
            .program
            .authorize(data, |_| true, || first.current())
            .unwrap();
        drop(first);
        let held = entry.open().unwrap().pin(data).unwrap();
        assert_eq!(held.len(), 1);
        assert!(fs::OpenOptions::new().write(true).open(&exe).is_err());
        drop(held);
        let record = fs::read_dir(data).unwrap().next().unwrap().unwrap().path();
        let approved = fs::read(&record).unwrap();
        fs::OpenOptions::new()
            .append(true)
            .open(&exe)
            .unwrap()
            .write_all(b"upgrade")
            .unwrap();
        assert!(entry.open().unwrap().pin(data).is_err());
        assert_eq!(fs::read(record).unwrap(), approved);
    }

    #[test]
    fn empty_dsh_override_matches_the_native_launcher_but_a_missing_override_stays_missing() {
        let dir = tempfile::tempdir().unwrap();
        let mut roots = IsolatedRoots::isolated(dir.path());
        let install = roots
            .local_app_data
            .join("Programs")
            .join("DeepSeek Harness");
        let exe = install.join("DeepSeek Harness.exe");
        let script = install
            .join("resources")
            .join("app.asar")
            .join("dsh")
            .join("node_modules")
            .join("@deepseek-ai")
            .join("dsh-desktop-host")
            .join("lib")
            .join("cli.js");
        write(&exe, b"discovery only");
        write(&script, b"discovery only");
        let mut cmd = Command::new(&exe);
        cmd.arg("--expose-internals")
            .arg(&script)
            .args(["--profile", "acp"]);
        for value in [None, Some(PathBuf::new())] {
            roots.dsh_root = value;
            assert!(Entry::locate(&roots, PreviewAgent::Dsh)
                .unwrap()
                .matches(&cmd));
        }
        roots.dsh_root = Some(dir.path().join("absent"));
        assert!(Entry::locate(&roots, PreviewAgent::Dsh).is_err());
    }

    #[test]
    fn package_or_entry_swap_blocks_the_original_runtime_before_any_process_starts() {
        let dir = tempfile::tempdir().unwrap();
        let roots = IsolatedRoots::isolated(dir.path());
        let data = &roots.data_root;
        fs::create_dir_all(data).unwrap();
        let cli = roots.local_app_data.join("MiniMaxCode").join("cli");
        let node = cli.join("node.exe");
        let script = cli
            .join("node_modules")
            .join("@minimax-ai")
            .join("code")
            .join("cli.js");
        write(&script, b"entry point");
        fs::copy(std::env::current_exe().unwrap(), &node).unwrap();
        let mini = Entry::locate(&roots, PreviewAgent::MiniMaxCode).unwrap();
        for op in ["acp", "login", "provider"] {
            assert!(mini.matches(Command::new(&node).arg(&script).arg(op)));
        }
        assert!(!mini.matches(Command::new(&node).arg("other.js").arg("acp")));
        let mixed = cli.join("node_modules/@minimax-ai/code/cli.js");
        assert_eq!(mixed, script);
        assert_ne!(mixed.as_os_str(), script.as_os_str());
        assert!(!mini.matches(Command::new(&node).arg(&mixed).arg("acp")));
        let archive = dir.path().join("resources").join("app.asar");
        write(&archive, b"synthetic archive backing file");
        let virtual_file = archive
            .join("dsh")
            .join("node_modules")
            .join("@deepseek-ai")
            .join("dsh-desktop-host")
            .join("lib")
            .join("cli.js");
        let deepseek = Entry {
            product: Product::DeepSeek,
            exe: node.clone(),
            script: Some(virtual_file.clone()),
        };
        assert!(deepseek.matches(
            Command::new(&node)
                .arg("--expose-internals")
                .arg(&virtual_file)
        ));
        assert!(!deepseek.matches(Command::new(&node).arg("--other").arg(&virtual_file)));
        assert_eq!(deepseek.payload().unwrap(), Some(archive.as_path()));
        for (entry, source) in [(mini, script), (deepseek, archive)] {
            let first = entry.open().unwrap();
            first
                .program
                .authorize(data, |_| true, || first.current())
                .unwrap();
            drop(first);
            if entry.product == Product::DeepSeek {
                let other = Entry {
                    product: entry.product,
                    exe: entry.exe.clone(),
                    script: Some(source.join("other").join("cli.js")),
                };
                assert_eq!(other.payload().unwrap(), Some(source.as_path()));
                assert!(other.open().unwrap().pin(data).is_err());
            }
            let held = entry.open().unwrap().pin(data).unwrap();
            assert_eq!(held.len(), 2);
            assert!(fs::OpenOptions::new().write(true).open(&source).is_err());
            drop(held);
            fs::write(&source, b"changed").unwrap();
            assert!(entry.open().unwrap().pin(data).is_err());
        }
    }
}
