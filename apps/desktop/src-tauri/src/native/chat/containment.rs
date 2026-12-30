//! Darwin/XNU executable containment, continuous kernel attribution, and
//! zombie-pinned safe-termination prototype for PROVIDER-R2-LIFECYCLE-001.
//!
//! Strictly `#[cfg(test)]`: absent from every shipped release artifact and not
//! wired into `Profile::Official`, `Owner::start()`, or `Owner::close()`.
//!
//! Shared Darwin `ObserveOnly` lifecycle primitives (structs, FFI, D2 pinning,
//! sticky `kqueue EVFILT_PROC`, zombie-pinned residual scan, and identity-
//! verified termination) are promoted to `crate::native::darwin_session` and
//! **reused directly** here with zero duplication.
//!
//! `ContainmentPolicy::ZeroForkSessionLock` and irreversible
//! `RLIMIT_NPROC = (0, 0)` remain strictly `#[cfg(test)]` in this module as
//! the falsified monolithic ZeroFork research control.

use super::{decision, Result};
pub(super) use crate::native::darwin_session::{
    drain_proc_kqueue, format_wait_status_code, make_cloexec_pipe, probe_pgrp_empty, read_bsd_info,
    read_byte_exact, register_proc_kqueue, reverify_and_kill_root, spawn_line_reader,
    verify_identity_match, wait_for_pid, write_byte_all, zombie_pin_and_scan, KEvent,
    PinnedIdentity, ProcBsdInfo, ProcTelemetry, ResidualMember, ResidualSource, SigInfo,
    CLD_EXITED, P_PID, STDERR_FILENO, STDIN_FILENO, STDOUT_FILENO, WEXITED, WNOHANG, WNOWAIT,
};
use crate::native::darwin_session::{
    _exit, chdir, close, dup2, execve, fork, geteuid, getpgid, getpid, getsid, setsid, waitid,
};
use std::{
    ffi::CString,
    fs::File,
    io,
    os::unix::{ffi::OsStrExt, io::FromRawFd},
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

pub(super) const RLIMIT_NPROC: i32 = 7;

#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct RLimit {
    pub rlim_cur: u64,
    pub rlim_max: u64,
}

extern "C" {
    fn setrlimit(resource: i32, rlp: *const RLimit) -> i32;
    fn getrlimit(resource: i32, rlp: *mut RLimit) -> i32;
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum ContainmentPolicy {
    /// New session + irreversible `RLIMIT_NPROC=(0,0)` + pre-exec barrier +
    /// `kqueue` telemetry + zombie-pinned residual scan.
    ZeroForkSessionLock,
    /// Same session/barrier/telemetry/zombie-pinning without `RLIMIT_NPROC=0`.
    /// Used for adversarial detection verification and fallback comparison.
    ObserveOnlySessionLock,
}

#[derive(Clone, Debug)]
pub(super) struct ContainmentReport {
    pub policy: ContainmentPolicy,
    pub pinned: PinnedIdentity,
    pub identity_reverified_before_kill: Option<bool>,
    pub forced: bool,
    pub root: decision::RootStatus,
    pub exit_confirmed: bool,
    pub pipes_drained: bool,
    pub fork_observed: bool,
    pub initial_exec_observed: bool,
    pub post_launch_exec_observed: bool,
    pub kqueue_error: Option<String>,
    pub zombie_pgrp_members: Vec<ResidualMember>,
    pub zombie_child_members: Vec<ResidualMember>,
    pub post_reap_group: decision::GroupState,
    pub stdout_lines: Vec<String>,
    pub stderr_lines: Vec<String>,
}

fn close_fds(fds: &[i32]) {
    for &fd in fds {
        if fd >= 0 {
            unsafe {
                close(fd);
            }
        }
    }
}

pub(super) struct ContainedChild {
    policy: ContainmentPolicy,
    stdin: Option<File>,
    pinned: PinnedIdentity,
    kq: i32,
    stdout_eof: Arc<AtomicBool>,
    stderr_eof: Arc<AtomicBool>,
    stdout_lines: Arc<Mutex<Vec<String>>>,
    stderr_lines: Arc<Mutex<Vec<String>>>,
    stdout_thread: Option<JoinHandle<()>>,
    stderr_thread: Option<JoinHandle<()>>,
    telemetry: ProcTelemetry,
    reaped: bool,
    forced: bool,
    identity_reverified_before_kill: Option<bool>,
}

impl ContainedChild {
    pub(super) fn spawn(
        exe: &Path,
        args: &[&str],
        env: &[(String, String)],
        cwd: &Path,
        policy: ContainmentPolicy,
    ) -> Result<Self> {
        let exe_c = CString::new(exe.as_os_str().as_bytes())?;
        let cwd_c = CString::new(cwd.as_os_str().as_bytes())?;
        let mut argv_c = Vec::with_capacity(args.len() + 1);
        argv_c.push(exe_c.clone());
        for arg in args {
            argv_c.push(CString::new(*arg)?);
        }
        let mut argv_ptrs: Vec<*const i8> = argv_c.iter().map(|s| s.as_ptr()).collect();
        argv_ptrs.push(std::ptr::null());

        let mut env_c = Vec::with_capacity(env.len());
        for (k, v) in env {
            env_c.push(CString::new(format!("{k}={v}"))?);
        }
        let mut env_ptrs: Vec<*const i8> = env_c.iter().map(|s| s.as_ptr()).collect();
        env_ptrs.push(std::ptr::null());

        let rdy = make_cloexec_pipe()?;
        let go = make_cloexec_pipe().map_err(|e| {
            close_fds(&rdy);
            e
        })?;
        let in_pipe = make_cloexec_pipe().map_err(|e| {
            close_fds(&rdy);
            close_fds(&go);
            e
        })?;
        let out_pipe = make_cloexec_pipe().map_err(|e| {
            close_fds(&rdy);
            close_fds(&go);
            close_fds(&in_pipe);
            e
        })?;
        let err_pipe = make_cloexec_pipe().map_err(|e| {
            close_fds(&rdy);
            close_fds(&go);
            close_fds(&in_pipe);
            close_fds(&out_pipe);
            e
        })?;

        let parent_pid = unsafe { getpid() };
        let parent_uid = unsafe { geteuid() };
        let enforce_zero_fork = matches!(policy, ContainmentPolicy::ZeroForkSessionLock);

        // Direct fork() avoids std::process::Command::spawn's internal CLOEXEC
        // status pipe, which deadlocks pre_exec parent/child barriers.
        let pid = unsafe { fork() };
        if pid < 0 {
            let err = io::Error::last_os_error();
            close_fds(&rdy);
            close_fds(&go);
            close_fds(&in_pipe);
            close_fds(&out_pipe);
            close_fds(&err_pipe);
            return Err(err.into());
        }

        if pid == 0 {
            unsafe {
                close(rdy[0]);
                close(go[1]);
                close(in_pipe[1]);
                close(out_pipe[0]);
                close(err_pipe[0]);

                if dup2(in_pipe[0], STDIN_FILENO) < 0
                    || dup2(out_pipe[1], STDOUT_FILENO) < 0
                    || dup2(err_pipe[1], STDERR_FILENO) < 0
                {
                    _exit(110);
                }
                if in_pipe[0] > STDERR_FILENO {
                    close(in_pipe[0]);
                }
                if out_pipe[1] > STDERR_FILENO {
                    close(out_pipe[1]);
                }
                if err_pipe[1] > STDERR_FILENO {
                    close(err_pipe[1]);
                }
                if chdir(cwd_c.as_ptr()) != 0 {
                    _exit(111);
                }
                if setsid() < 0 {
                    _exit(112);
                }
                let me = getpid();
                if getpgid(0) != me || getsid(0) != me {
                    _exit(113);
                }
                if enforce_zero_fork {
                    let rl = RLimit {
                        rlim_cur: 0,
                        rlim_max: 0,
                    };
                    if setrlimit(RLIMIT_NPROC, &rl) != 0 {
                        _exit(114);
                    }
                    let mut got = RLimit {
                        rlim_cur: u64::MAX,
                        rlim_max: u64::MAX,
                    };
                    if getrlimit(RLIMIT_NPROC, &mut got) != 0
                        || got.rlim_cur != 0
                        || got.rlim_max != 0
                    {
                        _exit(115);
                    }
                }
                if write_byte_all(rdy[1], b'R').is_err() {
                    _exit(116);
                }
                close(rdy[1]);
                match read_byte_exact(go[0]) {
                    Ok(b'G') => {}
                    _ => _exit(117),
                }
                execve(exe_c.as_ptr(), argv_ptrs.as_ptr(), env_ptrs.as_ptr());
                _exit(127);
            }
        }

        close_fds(&[rdy[1], go[0], in_pipe[0], out_pipe[1], err_pipe[1]]);

        let ready = read_byte_exact(rdy[0]);
        close_fds(&[rdy[0]]);
        if !matches!(ready, Ok(b'R')) {
            close_fds(&[go[1], in_pipe[1], out_pipe[0], err_pipe[0]]);
            let _ = wait_for_pid(pid, 0);
            return Err("子进程未到达同步屏障".into());
        }

        let setup = (|| -> Result<(PinnedIdentity, i32)> {
            let pinned = read_bsd_info(pid)?;
            if pinned.pid != pid
                || pinned.ppid != parent_pid
                || pinned.pgid != pid
                || pinned.uid != parent_uid
                || pinned.start == (0, 0)
            {
                return Err(format!("初始进程身份核验失败: {pinned:?}").into());
            }
            if unsafe { getpgid(pid) } != pid {
                return Err("初始进程组归属未确认".into());
            }
            let kq = register_proc_kqueue(pid)?;
            Ok((pinned, kq))
        })();

        let (pinned, kq) = match setup {
            Ok(v) => v,
            Err(e) => {
                close_fds(&[go[1], in_pipe[1], out_pipe[0], err_pipe[0]]);
                let _ = wait_for_pid(pid, 0);
                return Err(e);
            }
        };

        if let Err(e) = write_byte_all(go[1], b'G') {
            close_fds(&[go[1], kq, in_pipe[1], out_pipe[0], err_pipe[0]]);
            let _ = wait_for_pid(pid, 0);
            return Err(e.into());
        }
        close_fds(&[go[1]]);

        let stdin = Some(unsafe { File::from_raw_fd(in_pipe[1]) });
        let stdout_file = unsafe { File::from_raw_fd(out_pipe[0]) };
        let stderr_file = unsafe { File::from_raw_fd(err_pipe[0]) };

        let stdout_eof = Arc::new(AtomicBool::new(false));
        let stderr_eof = Arc::new(AtomicBool::new(false));
        let stdout_lines = Arc::new(Mutex::new(Vec::new()));
        let stderr_lines = Arc::new(Mutex::new(Vec::new()));
        let stdout_thread = Some(spawn_line_reader(
            stdout_file,
            Arc::clone(&stdout_eof),
            Arc::clone(&stdout_lines),
        ));
        let stderr_thread = Some(spawn_line_reader(
            stderr_file,
            Arc::clone(&stderr_eof),
            Arc::clone(&stderr_lines),
        ));

        Ok(Self {
            policy,
            stdin,
            pinned,
            kq,
            stdout_eof,
            stderr_eof,
            stdout_lines,
            stderr_lines,
            stdout_thread,
            stderr_thread,
            telemetry: ProcTelemetry::default(),
            reaped: false,
            forced: false,
            identity_reverified_before_kill: None,
        })
    }

    pub(super) fn pinned_identity(&self) -> PinnedIdentity {
        self.pinned
    }

    pub(super) fn send_stdin(&mut self, bytes: &[u8]) -> Result<()> {
        use std::io::Write;
        let stdin = self.stdin.as_mut().ok_or("stdin 已关闭")?;
        stdin.write_all(bytes)?;
        stdin.flush()?;
        Ok(())
    }

    pub(super) fn verify_pinned_identity(&self) -> Result<bool> {
        verify_identity_match(&self.pinned, &read_bsd_info(self.pinned.pid)?)
    }

    pub(super) fn drain_kqueue_nonblocking(&mut self) {
        drain_proc_kqueue(self.kq, self.pinned.pid, &mut self.telemetry);
    }

    pub(super) fn wait_for_initial_exec_and_line(&mut self, timeout: Duration) -> Result<String> {
        let start = Instant::now();
        while start.elapsed() < timeout {
            self.drain_kqueue_nonblocking();
            let first = self
                .stdout_lines
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .first()
                .cloned();
            if let Some(first) = first {
                self.drain_kqueue_nonblocking();
                self.telemetry.initial_exec_acknowledged = true;
                return Ok(first);
            }
            thread::sleep(Duration::from_millis(10));
        }
        Err("等待子进程首行输出超时".into())
    }

    pub(super) fn safe_kill_verified(&mut self) -> Result<bool> {
        if self.reaped {
            return Ok(false);
        }
        let (verified, signaled) = reverify_and_kill_root(&self.pinned)?;
        self.identity_reverified_before_kill = Some(verified);
        Ok(signaled)
    }

    pub(super) fn close_and_observe(
        mut self,
        graceful: Duration,
        total: Duration,
    ) -> Result<ContainmentReport> {
        self.stdin.take();
        let start = Instant::now();
        let mut zombie_pinned = false;

        while start.elapsed() < total {
            self.drain_kqueue_nonblocking();
            if !zombie_pinned {
                let mut si = SigInfo::default();
                let rc = unsafe {
                    waitid(
                        P_PID,
                        self.pinned.pid as u32,
                        &mut si,
                        WEXITED | WNOHANG | WNOWAIT,
                    )
                };
                if rc == 0 && si.si_pid == self.pinned.pid && si.si_code != 0 {
                    let _ = CLD_EXITED;
                    zombie_pinned = true;
                } else if !self.forced && start.elapsed() >= graceful {
                    self.forced = true;
                    let _ = self.safe_kill_verified();
                }
            }
            let pipes_drained = self.stdout_eof.load(Ordering::Acquire)
                && self.stderr_eof.load(Ordering::Acquire);
            if zombie_pinned && pipes_drained {
                break;
            }
            thread::sleep(Duration::from_millis(10));
        }

        self.drain_kqueue_nonblocking();

        let (zombie_pgrp_members, zombie_child_members, root, exit_confirmed, post_reap_group) =
            if zombie_pinned {
                let (pgrp, children) = zombie_pin_and_scan(&self.pinned, &mut self.telemetry);
                let status = wait_for_pid(self.pinned.pid, 0)?
                    .ok_or("waitpid unexpectedly returned 0")?;
                self.reaped = true;
                let root = decision::RootStatus::from_code(&format_wait_status_code(status));
                let post_reap_group = probe_pgrp_after_reap(self.pinned.pgid);
                (pgrp, children, root, true, post_reap_group)
            } else {
                let _ = self.safe_kill_verified();
                if let Ok(Some(status)) = wait_for_pid(self.pinned.pid, WNOHANG) {
                    self.reaped = true;
                    let root = decision::RootStatus::from_code(&format_wait_status_code(status));
                    (
                        Vec::new(),
                        Vec::new(),
                        root,
                        false,
                        probe_pgrp_after_reap(self.pinned.pgid),
                    )
                } else {
                    (
                        Vec::new(),
                        Vec::new(),
                        decision::RootStatus::Unknown,
                        false,
                        decision::GroupState::Unknown,
                    )
                }
            };

        if let Some(h) = self.stdout_thread.take() {
            let _ = h.join();
        }
        if let Some(h) = self.stderr_thread.take() {
            let _ = h.join();
        }
        let pipes_drained =
            self.stdout_eof.load(Ordering::Acquire) && self.stderr_eof.load(Ordering::Acquire);

        let stdout_lines = self
            .stdout_lines
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        let stderr_lines = self
            .stderr_lines
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone();

        Ok(ContainmentReport {
            policy: self.policy,
            pinned: self.pinned,
            identity_reverified_before_kill: self.identity_reverified_before_kill,
            forced: self.forced,
            root,
            exit_confirmed,
            pipes_drained,
            fork_observed: self.telemetry.fork_observed,
            initial_exec_observed: self.telemetry.initial_exec_observed,
            post_launch_exec_observed: self.telemetry.post_launch_exec_observed,
            kqueue_error: self.telemetry.kqueue_error.clone(),
            zombie_pgrp_members,
            zombie_child_members,
            post_reap_group,
            stdout_lines,
            stderr_lines,
        })
    }
}

impl Drop for ContainedChild {
    fn drop(&mut self) {
        if !self.reaped {
            let _ = self.safe_kill_verified();
            let _ = wait_for_pid(self.pinned.pid, 0);
            self.reaped = true;
        }
        if self.kq >= 0 {
            unsafe {
                close(self.kq);
            }
            self.kq = -1;
        }
    }
}

fn probe_pgrp_after_reap(pgid: i32) -> decision::GroupState {
    match probe_pgrp_empty(pgid) {
        Some(false) => decision::GroupState::KnownResidual,
        Some(true) => decision::GroupState::EmptyObserved,
        None => decision::GroupState::Unknown,
    }
}

/// Pure, test-only bridge from containment observations to `decision::CloseEvidence`.
///
/// Preserves `official` and `helpers_cleared` unchanged so `Profile::Official`
/// (`official = true, helpers_cleared = false`) can never be released by this
/// bridge. Never produces a completeness proof.
pub(super) fn containment_to_close_evidence(
    report: &ContainmentReport,
    official: bool,
    helpers_cleared: bool,
    identity_ok: bool,
    identity_recheck_ok: bool,
) -> decision::CloseEvidence {
    let anomaly = report.fork_observed
        || report.post_launch_exec_observed
        || report.kqueue_error.is_some();
    let group =
        if !report.zombie_pgrp_members.is_empty() || !report.zombie_child_members.is_empty() {
            decision::GroupState::KnownResidual
        } else {
            report.post_reap_group.clone()
        };
    decision::CloseEvidence {
        official,
        helpers_cleared,
        child_live: true,
        exit_confirmed: report.exit_confirmed && report.kqueue_error.is_none(),
        identity_ok,
        identity_recheck_ok,
        anomaly,
        forced: report.forced,
        drained: report.pipes_drained,
        group,
        root: report.root.clone(),
    }
}
