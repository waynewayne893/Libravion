//! Safe, non-shell subprocess runner and explicit human authorization gate traits.

use super::model::{CloudError, CloudErrorKind, EvidenceSource};
use std::io::Read;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const MAX_OUTPUT_BYTES: usize = 512 * 1024;

#[derive(Debug, Clone)]
pub struct CommandSpec {
    pub program: PathBuf,
    pub args: Vec<String>,
    pub timeout: Duration,
}

#[derive(Debug, Clone)]
pub struct CommandOutput {
    pub exit_code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
    pub timed_out: bool,
    pub evidence_source: EvidenceSource,
}

impl CommandOutput {
    pub fn success(&self) -> bool {
        !self.timed_out && self.exit_code == Some(0)
    }
}

pub trait CommandRunner: Send + Sync {
    fn run(&self, spec: &CommandSpec) -> Result<CommandOutput, CloudError>;
}

pub trait ApprovalGate: Send + Sync {
    fn confirm(&self, title: &'static str, body: String, button: &'static str)
        -> Result<(), CloudError>;
}

/// Real OS runner: executes the target binary directly without a shell, clears
/// ambient environment except a strict allowlist, caps output bytes, and
/// enforces wall-clock timeouts.
#[derive(Debug, Default, Clone, Copy)]
pub struct OsCommandRunner;

impl CommandRunner for OsCommandRunner {
    fn run(&self, spec: &CommandSpec) -> Result<CommandOutput, CloudError> {
        let mut cmd = Command::new(&spec.program);
        cmd.args(&spec.args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .env_clear()
            .env("LANG", "en_US.UTF-8")
            .env(
                "PATH",
                "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
            );
        for key in ["HOME", "USER", "LOGNAME", "TMPDIR", "GH_HOST"] {
            if let Some(val) = std::env::var_os(key) {
                cmd.env(key, val);
            }
        }

        let mut child = cmd.spawn().map_err(|err| {
            CloudError::new(
                CloudErrorKind::CliUnavailable,
                format!("无法启动命令 {}: {err}", spec.program.display()),
            )
        })?;

        let mut stdout_pipe = child.stdout.take();
        let mut stderr_pipe = child.stderr.take();

        let out_handle = std::thread::spawn(move || {
            let mut buf = Vec::new();
            if let Some(mut r) = stdout_pipe.take() {
                let mut take = r.by_ref().take(MAX_OUTPUT_BYTES as u64);
                let _ = take.read_to_end(&mut buf);
                // Drain remaining bytes so the child cannot deadlock on pipe full.
                let mut sink = [0u8; 4096];
                while let Ok(n) = r.read(&mut sink) {
                    if n == 0 {
                        break;
                    }
                }
            }
            buf
        });

        let err_handle = std::thread::spawn(move || {
            let mut buf = Vec::new();
            if let Some(mut r) = stderr_pipe.take() {
                let mut take = r.by_ref().take(MAX_OUTPUT_BYTES as u64);
                let _ = take.read_to_end(&mut buf);
                let mut sink = [0u8; 4096];
                while let Ok(n) = r.read(&mut sink) {
                    if n == 0 {
                        break;
                    }
                }
            }
            buf
        });

        let deadline = Instant::now() + spec.timeout;
        let mut timed_out = false;
        let status = loop {
            match child.try_wait() {
                Ok(Some(s)) => break Some(s),
                Ok(None) => {
                    if Instant::now() >= deadline {
                        timed_out = true;
                        let _ = child.kill();
                        break child.wait().ok();
                    }
                    std::thread::sleep(Duration::from_millis(25));
                }
                Err(_) => break None,
            }
        };

        let stdout_bytes = out_handle.join().unwrap_or_default();
        let stderr_bytes = err_handle.join().unwrap_or_default();

        Ok(CommandOutput {
            exit_code: status.and_then(|s| s.code()),
            stdout: String::from_utf8_lossy(&stdout_bytes).into_owned(),
            stderr: String::from_utf8_lossy(&stderr_bytes).into_owned(),
            timed_out,
            evidence_source: EvidenceSource::LiveRemote,
        })
    }
}
