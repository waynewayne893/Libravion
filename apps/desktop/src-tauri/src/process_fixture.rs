//! Single-process, offline Node peers only. No descendant or Job evidence.
//! Both observers serialize wait and kill on the same owned child.
use std::{
    io,
    path::{Path, PathBuf},
    process::{Child, ChildStderr, ChildStdin, ChildStdout, Command, ExitStatus},
    sync::{Arc, Mutex, MutexGuard},
};

struct Owner(Mutex<Child>);

impl Owner {
    fn lock(&self) -> io::Result<MutexGuard<'_, Child>> {
        self.0
            .lock()
            .map_err(|_| io::Error::other("fixture child state unknown"))
    }
}

impl Drop for Owner {
    fn drop(&mut self) {
        let child = self.0.get_mut().unwrap_or_else(|e| e.into_inner());
        if !matches!(child.try_wait(), Ok(Some(_))) {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

pub(crate) struct FixtureChild {
    owner: Arc<Owner>,
    id: u32,
    pub stdin: Option<ChildStdin>,
    pub stdout: Option<ChildStdout>,
    pub stderr: Option<ChildStderr>,
}

impl From<Child> for FixtureChild {
    fn from(mut child: Child) -> Self {
        Self {
            id: child.id(),
            stdin: child.stdin.take(),
            stdout: child.stdout.take(),
            stderr: child.stderr.take(),
            owner: Arc::new(Owner(Mutex::new(child))),
        }
    }
}

impl FixtureChild {
    pub fn id(&self) -> u32 {
        self.id
    }
    pub fn try_wait(&mut self) -> io::Result<Option<ExitStatus>> {
        self.owner.lock()?.try_wait()
    }
    pub fn kill(&mut self) -> io::Result<()> {
        self.owner.lock()?.kill()
    }
    pub fn wait(&mut self) -> io::Result<ExitStatus> {
        self.owner.lock()?.wait()
    }
}

pub(super) struct Peer(Arc<Owner>);

impl Peer {
    pub(super) fn spawn(cmd: &mut Command) -> io::Result<(FixtureChild, Self)> {
        let node = std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default())
            .filter(|p| p.is_absolute())
            .map(|p| p.join("node"))
            .find(|p| p.is_file())
            .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "fixture node"))?;
        let script =
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/native-preview-peer.mjs");
        let mut args = cmd.get_args();
        let allowed = match (args.next(), args.next(), args.next()) {
            (Some(flag), Some(body), None) if flag == "-e" => {
                cmd.get_program() == "node"
                    && (body == "process.exit(0)" || body == "setInterval(() => {}, 1000)")
            }
            (Some(file), Some(agent), None) => {
                Path::new(cmd.get_program()) == node
                    && file == script.as_os_str()
                    && matches!(
                        agent.to_str(),
                        Some("dsh" | "antigravity" | "minimax-code" | "cursor-agent")
                    )
            }
            _ => false,
        };
        if !allowed {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "unexpected fixture",
            ));
        }
        // Rebuild from the resolved executable and the sole scenario input.
        let mut peer = Command::new(node);
        peer.env_clear().args(cmd.get_args());
        if let Some(dir) = cmd.get_current_dir() {
            peer.current_dir(dir);
        }
        for (key, value) in cmd.get_envs() {
            if key == "LIBRAVION_PREVIEW_SCENARIO" {
                if let Some(value) = value {
                    peer.env(key, value);
                }
            }
        }
        use std::process::Stdio;
        let child = FixtureChild::from(
            peer.stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .spawn()?,
        );
        let tree = Self(Arc::clone(&child.owner));
        Ok((child, tree))
    }

    pub(super) fn active(&self) -> io::Result<u32> {
        Ok(u32::from(self.0.lock()?.try_wait()?.is_none()))
    }

    pub(super) fn terminate(&self) -> io::Result<()> {
        let mut child = self.0.lock()?;
        if child.try_wait()?.is_none() {
            child.kill()?;
        }
        Ok(())
    }
}
