//! Darwin/XNU executable containment, continuous kernel attribution, and
//! zombie-pinned safe-termination prototype for PROVIDER-R2-LIFECYCLE-001.
//!
//! Strictly `#[cfg(test)]`: absent from every shipped release artifact and not
//! wired into `Profile::Official`, `Owner::start()`, or `Owner::close()`.
//!
//! Design pillars:
//! 1. **Session lock + irreversible `RLIMIT_NPROC = (0, 0)`** (`ZeroForkSessionLock`):
//!    executed in `pre_exec` behind a synchronized `rdy`/`go` pipe barrier so the
//!    child cannot fork, `posix_spawn`, call `setsid`/`setpgid`, or raise its
//!    process limit before the target image executes. Threads (`pthread_create`)
//!    and GCD (`dispatch_semaphore_*`) continue to work in-process.
//! 2. **Continuous kernel lifecycle telemetry (`kqueue` `EVFILT_PROC`)**:
//!    registered *before* releasing the `go` barrier with
//!    `NOTE_FORK | NOTE_EXEC | NOTE_EXIT | NOTE_EXITSTATUS`.
//!    Note: Darwin `NOTE_TRACK`, `NOTE_TRACKERR`, and `NOTE_CHILD` have been
//!    unsupported since macOS 10.5 (`<sys/event.h>:357`), so this module never
//!    relies on them.
//! 3. **D2-compliant identity pinning (`PROC_PIDTBSDINFO`)**:
//!    captures `(pid, ppid, pgid, uid, (pbi_start_tvsec, pbi_start_tvusec))` only.
//!    Zero environment, argv, memory, fd, or credential reads. Note: Darwin
//!    returns `EPERM` for `getsid(pid)` across sessions from an unprivileged
//!    parent, so session-leader verification is performed inside the child
//!    before closing the `rdy` barrier.
//! 4. **Zombie-pinned observation & safe termination (`waitid(..., WNOWAIT)`)**:
//!    pins the exited root as an unreaped zombie while querying
//!    `proc_listpgrppids(pid)` and `proc_listchildpids(pid)`, preventing PID/PGID
//!    reuse races prior to reaping. Any forced `SIGKILL` re-verifies the pinned
//!    identity first and never signals an unverified PID.
//!
//! Limits explicitly preserved:
//! - Does not produce a completeness proof or release `Profile::Official`.
//! - In-process Mach/XPC delegation and live-window writes/requests remain
//!   residual risks documented in `PROVIDER-R2-CONTAINMENT-ARCHITECTURE-CANDIDATE.md`.

use super::{decision, Result};
use std::{
    ffi::{c_void, CString},
    fs::File,
    io::{self, Read},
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
const F_GETFD: i32 = 1;
const F_SETFD: i32 = 2;
const FD_CLOEXEC: i32 = 1;
const P_PID: u32 = 1;
const WEXITED: i32 = 0x0000_0004;
const STDIN_FILENO: i32 = 0;
const STDOUT_FILENO: i32 = 1;
const STDERR_FILENO: i32 = 2;
const WNOHANG: i32 = 0x0000_0001;
const WNOWAIT: i32 = 0x0000_0020;
const EVFILT_PROC: i16 = -5;
const EV_ADD: u16 = 0x0001;
const EV_ENABLE: u16 = 0x0004;
const NOTE_EXIT: u32 = 0x8000_0000;
const NOTE_FORK: u32 = 0x4000_0000;
const NOTE_EXEC: u32 = 0x2000_0000;
const NOTE_EXITSTATUS: u32 = 0x0400_0000;
const PROC_PIDTBSDINFO: i32 = 3;
const SIGKILL: i32 = 9;
const ESRCH: i32 = 3;
const EINTR: i32 = 4;
const CLD_EXITED: i32 = 1;
const MAX_CAPTURED_LINES: usize = 64;
const MAX_LINE_BYTES: usize = 1024;
const MAX_PID_SLOTS: usize = 1024;

#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct RLimit {
    pub rlim_cur: u64,
    pub rlim_max: u64,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub(super) struct KEvent {
    pub ident: usize,
    pub filter: i16,
    pub flags: u16,
    pub fflags: u32,
    pub data: isize,
    pub udata: *mut c_void,
}

impl Default for KEvent {
    fn default() -> Self {
        Self {
            ident: 0,
            filter: 0,
            flags: 0,
            fflags: 0,
            data: 0,
            udata: std::ptr::null_mut(),
        }
    }
}

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct TimeSpec {
    tv_sec: isize,
    tv_nsec: isize,
}

/// Exact Darwin arm64 `struct proc_bsdinfo` layout (136 bytes).
#[repr(C)]
#[derive(Clone, Copy)]
pub(super) struct ProcBsdInfo {
    pub pbi_flags: u32,
    pub pbi_status: u32,
    pub pbi_xstatus: u32,
    pub pbi_pid: u32,
    pub pbi_ppid: u32,
    pub pbi_uid: u32,
    pub pbi_gid: u32,
    pub pbi_ruid: u32,
    pub pbi_rgid: u32,
    pub pbi_svuid: u32,
    pub pbi_svgid: u32,
    pub rfu_1: u32,
    pub pbi_comm: [u8; 16],
    pub pbi_name: [u8; 32],
    pub pbi_nfiles: u32,
    pub pbi_pgid: u32,
    pub pbi_pjobc: u32,
    pub e_tdev: u32,
    pub e_tpgid: u32,
    pub pbi_nice: i32,
    pub pbi_start_tvsec: u64,
    pub pbi_start_tvusec: u64,
}

impl Default for ProcBsdInfo {
    fn default() -> Self {
        Self {
            pbi_flags: 0,
            pbi_status: 0,
            pbi_xstatus: 0,
            pbi_pid: 0,
            pbi_ppid: 0,
            pbi_uid: 0,
            pbi_gid: 0,
            pbi_ruid: 0,
            pbi_rgid: 0,
            pbi_svuid: 0,
            pbi_svgid: 0,
            rfu_1: 0,
            pbi_comm: [0; 16],
            pbi_name: [0; 32],
            pbi_nfiles: 0,
            pbi_pgid: 0,
            pbi_pjobc: 0,
            e_tdev: 0,
            e_tpgid: 0,
            pbi_nice: 0,
            pbi_start_tvsec: 0,
            pbi_start_tvusec: 0,
        }
    }
}

/// Exact Darwin arm64 `siginfo_t` layout (104 bytes).
#[repr(C)]
#[derive(Clone, Copy)]
pub(super) struct SigInfo {
    pub si_signo: i32,
    pub si_errno: i32,
    pub si_code: i32,
    pub si_pid: i32,
    pub si_uid: u32,
    pub si_status: i32,
    pub _rest: [u8; 80],
}

impl Default for SigInfo {
    fn default() -> Self {
        Self {
            si_signo: 0,
            si_errno: 0,
            si_code: 0,
            si_pid: 0,
            si_uid: 0,
            si_status: 0,
            _rest: [0; 80],
        }
    }
}

extern "C" {
    fn fork() -> i32;
    fn dup2(oldfd: i32, newfd: i32) -> i32;
    fn chdir(path: *const i8) -> i32;
    fn execve(
        path: *const i8,
        argv: *const *const i8,
        envp: *const *const i8,
    ) -> i32;
    fn _exit(status: i32) -> !;
    fn waitpid(pid: i32, status: *mut i32, options: i32) -> i32;
    fn setsid() -> i32;
    fn getsid(pid: i32) -> i32;
    fn getpgid(pid: i32) -> i32;
    fn getpid() -> i32;
    fn geteuid() -> u32;
    fn kill(pid: i32, sig: i32) -> i32;
    fn setrlimit(resource: i32, rlp: *const RLimit) -> i32;
    fn getrlimit(resource: i32, rlp: *mut RLimit) -> i32;
    fn pipe(fds: *mut i32) -> i32;
    fn fcntl(fd: i32, cmd: i32, ...) -> i32;
    fn read(fd: i32, buf: *mut c_void, count: usize) -> isize;
    fn write(fd: i32, buf: *const c_void, count: usize) -> isize;
    fn close(fd: i32) -> i32;
    fn kqueue() -> i32;
    fn kevent(
        kq: i32,
        changelist: *const KEvent,
        nchanges: i32,
        eventlist: *mut KEvent,
        nevents: i32,
        timeout: *const TimeSpec,
    ) -> i32;
    fn waitid(idtype: u32, id: u32, infop: *mut SigInfo, options: i32) -> i32;
    fn proc_pidinfo(
        pid: i32,
        flavor: i32,
        arg: u64,
        buffer: *mut c_void,
        buffersize: i32,
    ) -> i32;
    fn proc_listpgrppids(pgrpid: i32, buffer: *mut c_void, buffersize: i32) -> i32;
    fn proc_listchildpids(ppid: i32, buffer: *mut c_void, buffersize: i32) -> i32;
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

/// D2-allowed process identity metadata captured from `PROC_PIDTBSDINFO`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct PinnedIdentity {
    pub pid: i32,
    pub ppid: i32,
    pub pgid: i32,
    pub uid: u32,
    pub start: (u64, u64),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum ResidualSource {
    Pgrp,
    DirectChild,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct ResidualMember {
    pub identity: PinnedIdentity,
    pub source: ResidualSource,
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

fn set_cloexec(fd: i32) -> io::Result<()> {
    // SAFETY: valid owned file descriptor.
    let flags = unsafe { fcntl(fd, F_GETFD) };
    if flags < 0 {
        return Err(io::Error::last_os_error());
    }
    if unsafe { fcntl(fd, F_SETFD, flags | FD_CLOEXEC) } < 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

fn make_cloexec_pipe() -> io::Result<[i32; 2]> {
    let mut fds = [-1i32; 2];
    // SAFETY: fds points to two writable i32 slots.
    if unsafe { pipe(fds.as_mut_ptr()) } != 0 {
        return Err(io::Error::last_os_error());
    }
    if let Err(e) = set_cloexec(fds[0]).and_then(|()| set_cloexec(fds[1])) {
        unsafe {
            close(fds[0]);
            close(fds[1]);
        }
        return Err(e);
    }
    Ok(fds)
}

fn write_byte_all(fd: i32, byte: u8) -> io::Result<()> {
    loop {
        // SAFETY: valid fd and 1-byte buffer.
        let n = unsafe { write(fd, (&byte as *const u8).cast(), 1) };
        if n == 1 {
            return Ok(());
        }
        if n < 0 {
            let err = io::Error::last_os_error();
            if err.raw_os_error() == Some(EINTR) {
                continue;
            }
            return Err(err);
        }
        return Err(io::Error::new(io::ErrorKind::WriteZero, "short barrier write"));
    }
}

fn read_byte_exact(fd: i32) -> io::Result<u8> {
    let mut byte = 0u8;
    loop {
        // SAFETY: valid fd and 1-byte writable buffer.
        let n = unsafe { read(fd, (&mut byte as *mut u8).cast(), 1) };
        if n == 1 {
            return Ok(byte);
        }
        if n == 0 {
            return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "barrier closed"));
        }
        let err = io::Error::last_os_error();
        if err.raw_os_error() == Some(EINTR) {
            continue;
        }
        return Err(err);
    }
}

fn read_bsd_info(pid: i32) -> Result<PinnedIdentity> {
    if pid <= 0 {
        return Err("无效进程号".into());
    }
    let mut info = ProcBsdInfo::default();
    let expected = std::mem::size_of::<ProcBsdInfo>() as i32;
    // SAFETY: info is properly aligned, zero-initialized, and sized exactly to struct proc_bsdinfo.
    let rc = unsafe {
        proc_pidinfo(
            pid,
            PROC_PIDTBSDINFO,
            0,
            (&mut info as *mut ProcBsdInfo).cast(),
            expected,
        )
    };
    if rc != expected {
        return Err(format!("PROC_PIDTBSDINFO 不可用 pid={pid} rc={rc}").into());
    }
    Ok(PinnedIdentity {
        pid: info.pbi_pid as i32,
        ppid: info.pbi_ppid as i32,
        pgid: info.pbi_pgid as i32,
        uid: info.pbi_uid,
        start: (info.pbi_start_tvsec, info.pbi_start_tvusec),
    })
}

fn list_pids_pgrp(pgid: i32) -> Result<Vec<i32>> {
    // On Darwin/XNU, proc_listpgrppids() returns the COUNT of PIDs (not bytes!),
    // unlike the legacy byte-count convention assumed by some docs. Passing the
    // buffer byte size works, and truncating by the returned count yields every
    // member in the process group while avoiding truncation of small groups.
    let mut buf = vec![0i32; MAX_PID_SLOTS];
    let cap = (buf.len() * std::mem::size_of::<i32>()) as i32;
    // SAFETY: buf provides cap writable bytes.
    let count = unsafe { proc_listpgrppids(pgid, buf.as_mut_ptr().cast(), cap) };
    if count < 0 {
        return Err(format!("proc_listpgrppids 失败 pgid={pgid} rc={count}").into());
    }
    let len = (count as usize).min(buf.len());
    buf.truncate(len);
    buf.retain(|&p| p > 0);
    Ok(buf)
}

fn list_pids_children(ppid: i32) -> Result<Vec<i32>> {
    // Same Darwin/XNU quirk: proc_listchildpids() returns the COUNT of PIDs.
    let mut buf = vec![0i32; MAX_PID_SLOTS];
    let cap = (buf.len() * std::mem::size_of::<i32>()) as i32;
    // SAFETY: buf provides cap writable bytes.
    let count = unsafe { proc_listchildpids(ppid, buf.as_mut_ptr().cast(), cap) };
    if count < 0 {
        return Err(format!("proc_listchildpids 失败 ppid={ppid} rc={count}").into());
    }
    let len = (count as usize).min(buf.len());
    buf.truncate(len);
    buf.retain(|&p| p > 0);
    Ok(buf)
}

fn collect_residuals(root_pid: i32, pids: Vec<i32>, source: ResidualSource) -> Vec<ResidualMember> {
    let mut out = Vec::new();
    for pid in pids {
        if pid == root_pid || pid <= 0 {
            continue;
        }
        let identity = read_bsd_info(pid).unwrap_or(PinnedIdentity {
            pid,
            ppid: -1,
            pgid: -1,
            uid: u32::MAX,
            start: (0, 0),
        });
        out.push(ResidualMember { identity, source });
    }
    out
}

fn format_wait_status(status: i32) -> decision::RootStatus {
    // Darwin wait status encoding: WIFEXITED => (status & 0x7f) == 0,
    // WEXITSTATUS => (status >> 8) & 0xff, WTERMSIG => status & 0x7f.
    if (status & 0x7f) == 0 {
        let code = (status >> 8) & 0xff;
        if code == 0 {
            decision::RootStatus::ExitedZero
        } else {
            decision::RootStatus::Other(format!("WAIT:{code}"))
        }
    } else {
        let sig = status & 0x7f;
        decision::RootStatus::Other(format!("WAIT:signal:{sig}"))
    }
}

fn wait_for_pid(pid: i32, options: i32) -> io::Result<Option<i32>> {
    let mut status = 0i32;
    loop {
        // SAFETY: status points to a writable i32.
        let rc = unsafe { waitpid(pid, &mut status, options) };
        if rc == pid {
            return Ok(Some(status));
        }
        if rc == 0 {
            return Ok(None);
        }
        let err = io::Error::last_os_error();
        if err.raw_os_error() == Some(EINTR) {
            continue;
        }
        return Err(err);
    }
}

fn spawn_line_reader<R: Read + Send + 'static>(
    mut reader: R,
    eof_flag: Arc<AtomicBool>,
    lines: Arc<Mutex<Vec<String>>>,
) -> JoinHandle<()> {
    thread::spawn(move || {
        let mut buf = [0u8; 4096];
        let mut pending = Vec::<u8>::new();
        loop {
            match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    for &b in &buf[..n] {
                        if b == b'\n' {
                            let mut guard = lines.lock().unwrap_or_else(|e| e.into_inner());
                            if guard.len() < MAX_CAPTURED_LINES {
                                guard.push(String::from_utf8_lossy(&pending).into_owned());
                            }
                            pending.clear();
                        } else if pending.len() < MAX_LINE_BYTES {
                            pending.push(b);
                        }
                    }
                }
                Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
                Err(_) => break,
            }
        }
        if !pending.is_empty() {
            let mut guard = lines.lock().unwrap_or_else(|e| e.into_inner());
            if guard.len() < MAX_CAPTURED_LINES {
                guard.push(String::from_utf8_lossy(&pending).into_owned());
            }
        }
        eof_flag.store(true, Ordering::Release);
    })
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
    fork_observed: bool,
    initial_exec_observed: bool,
    initial_exec_acknowledged: bool,
    post_launch_exec_observed: bool,
    exit_event_seen: bool,
    kqueue_error: Option<String>,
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
        // Pre-allocate all C strings and pointer arrays in parent before fork()
        // so the child performs zero heap allocations between fork and execve.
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
        let go = match make_cloexec_pipe() {
            Ok(p) => p,
            Err(e) => {
                unsafe {
                    close(rdy[0]);
                    close(rdy[1]);
                }
                return Err(e.into());
            }
        };
        let in_pipe = match make_cloexec_pipe() {
            Ok(p) => p,
            Err(e) => {
                unsafe {
                    close(rdy[0]);
                    close(rdy[1]);
                    close(go[0]);
                    close(go[1]);
                }
                return Err(e.into());
            }
        };
        let out_pipe = match make_cloexec_pipe() {
            Ok(p) => p,
            Err(e) => {
                unsafe {
                    for fd in [rdy[0], rdy[1], go[0], go[1], in_pipe[0], in_pipe[1]] {
                        close(fd);
                    }
                }
                return Err(e.into());
            }
        };
        let err_pipe = match make_cloexec_pipe() {
            Ok(p) => p,
            Err(e) => {
                unsafe {
                    for fd in [
                        rdy[0], rdy[1], go[0], go[1], in_pipe[0], in_pipe[1], out_pipe[0],
                        out_pipe[1],
                    ] {
                        close(fd);
                    }
                }
                return Err(e.into());
            }
        };

        let parent_pid = unsafe { getpid() };
        let parent_uid = unsafe { geteuid() };
        let enforce_zero_fork = matches!(policy, ContainmentPolicy::ZeroForkSessionLock);

        // Direct fork() avoids std::process::Command::spawn's internal CLOEXEC
        // status pipe, which blocks the parent until execve() returns and would
        // deadlock any pre_exec parent/child barrier.
        let pid = unsafe { fork() };
        if pid < 0 {
            let err = io::Error::last_os_error();
            unsafe {
                for fd in [
                    rdy[0], rdy[1], go[0], go[1], in_pipe[0], in_pipe[1], out_pipe[0], out_pipe[1],
                    err_pipe[0], err_pipe[1],
                ] {
                    close(fd);
                }
            }
            return Err(err.into());
        }

        if pid == 0 {
            // Child: async-signal-safe syscalls only until execve/_exit.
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
                // Signal parent: session lock and RLIMIT_NPROC are active.
                if write_byte_all(rdy[1], b'R').is_err() {
                    _exit(116);
                }
                close(rdy[1]);
                // Block until parent pins identity and attaches kqueue EVFILT_PROC.
                match read_byte_exact(go[0]) {
                    Ok(b'G') => {}
                    _ => _exit(117),
                }
                // go[0] carries FD_CLOEXEC, so execve closes it atomically.
                execve(exe_c.as_ptr(), argv_ptrs.as_ptr(), env_ptrs.as_ptr());
                _exit(127);
            }
        }

        // Parent closes child-side ends immediately.
        unsafe {
            close(rdy[1]);
            close(go[0]);
            close(in_pipe[0]);
            close(out_pipe[1]);
            close(err_pipe[1]);
        }

        let ready = read_byte_exact(rdy[0]);
        unsafe {
            close(rdy[0]);
        }
        if !matches!(ready, Ok(b'R')) {
            unsafe {
                close(go[1]);
                close(in_pipe[1]);
                close(out_pipe[0]);
                close(err_pipe[0]);
            }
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
            let kq = unsafe { kqueue() };
            if kq < 0 {
                return Err(io::Error::last_os_error().into());
            }
            let change = KEvent {
                ident: pid as usize,
                filter: EVFILT_PROC,
                flags: EV_ADD | EV_ENABLE,
                fflags: NOTE_FORK | NOTE_EXEC | NOTE_EXIT | NOTE_EXITSTATUS,
                data: 0,
                udata: std::ptr::null_mut(),
            };
            let reg = unsafe { kevent(kq, &change, 1, std::ptr::null_mut(), 0, std::ptr::null()) };
            if reg < 0 {
                let err = io::Error::last_os_error();
                unsafe {
                    close(kq);
                }
                return Err(err.into());
            }
            Ok((pinned, kq))
        })();

        let (pinned, kq) = match setup {
            Ok(v) => v,
            Err(e) => {
                // Closing go[1] without writing 'G' aborts child before execve.
                unsafe {
                    close(go[1]);
                    close(in_pipe[1]);
                    close(out_pipe[0]);
                    close(err_pipe[0]);
                }
                let _ = wait_for_pid(pid, 0);
                return Err(e);
            }
        };

        // Release barrier so child proceeds into execve under active kqueue watch.
        if let Err(e) = write_byte_all(go[1], b'G') {
            unsafe {
                close(go[1]);
                close(kq);
                close(in_pipe[1]);
                close(out_pipe[0]);
                close(err_pipe[0]);
            }
            let _ = wait_for_pid(pid, 0);
            return Err(e.into());
        }
        unsafe {
            close(go[1]);
        }

        // SAFETY: each fd is exclusively owned here and closed once by File::drop.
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
            fork_observed: false,
            initial_exec_observed: false,
            initial_exec_acknowledged: false,
            post_launch_exec_observed: false,
            exit_event_seen: false,
            kqueue_error: None,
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
        if self.kq < 0 {
            return;
        }
        let mut events = [KEvent::default(); 16];
        let zero = TimeSpec {
            tv_sec: 0,
            tv_nsec: 0,
        };
        loop {
            let n = unsafe {
                kevent(
                    self.kq,
                    std::ptr::null(),
                    0,
                    events.as_mut_ptr(),
                    events.len() as i32,
                    &zero,
                )
            };
            if n == 0 {
                break;
            }
            if n < 0 {
                let err = io::Error::last_os_error();
                if err.raw_os_error() == Some(EINTR) {
                    continue;
                }
                self.kqueue_error = Some(format!("kevent error: {err}"));
                break;
            }
            for ev in &events[..n as usize] {
                if ev.filter != EVFILT_PROC || ev.ident != self.pinned.pid as usize {
                    continue;
                }
                if (ev.fflags & NOTE_FORK) != 0 {
                    self.fork_observed = true;
                }
                if (ev.fflags & NOTE_EXEC) != 0 {
                    if self.initial_exec_acknowledged {
                        self.post_launch_exec_observed = true;
                    } else {
                        self.initial_exec_observed = true;
                    }
                }
                if (ev.fflags & NOTE_EXIT) != 0 {
                    self.exit_event_seen = true;
                }
            }
            if (n as usize) < events.len() {
                break;
            }
        }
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
                self.initial_exec_acknowledged = true;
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
        let ok = self.verify_pinned_identity().unwrap_or(false);
        self.identity_reverified_before_kill = Some(ok);
        if !ok {
            return Ok(false);
        }
        let rc = unsafe { kill(self.pinned.pid, SIGKILL) };
        if rc == 0 {
            Ok(true)
        } else {
            let err = io::Error::last_os_error();
            if err.raw_os_error() == Some(ESRCH) {
                Ok(false)
            } else {
                Err(err.into())
            }
        }
    }

    pub(super) fn close_and_observe(
        mut self,
        graceful: Duration,
        total: Duration,
    ) -> Result<ContainmentReport> {
        // Request graceful shutdown via stdin EOF.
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

        // Final telemetry drain before residual inspection and reaping.
        self.drain_kqueue_nonblocking();

        let (zombie_pgrp_members, zombie_child_members, root, exit_confirmed, post_reap_group) =
            if zombie_pinned {
                let pgrp = match list_pids_pgrp(self.pinned.pgid) {
                    Ok(pids) => collect_residuals(self.pinned.pid, pids, ResidualSource::Pgrp),
                    Err(e) => {
                        self.kqueue_error = Some(match self.kqueue_error.take() {
                            Some(prev) => format!("{prev}; {e}"),
                            None => e.to_string(),
                        });
                        Vec::new()
                    }
                };
                let children = match list_pids_children(self.pinned.pid) {
                    Ok(pids) => {
                        collect_residuals(self.pinned.pid, pids, ResidualSource::DirectChild)
                    }
                    Err(e) => {
                        self.kqueue_error = Some(match self.kqueue_error.take() {
                            Some(prev) => format!("{prev}; {e}"),
                            None => e.to_string(),
                        });
                        Vec::new()
                    }
                };
                // Reap zombie only after residual scan finishes.
                let status = wait_for_pid(self.pinned.pid, 0)?
                    .ok_or("waitpid unexpectedly returned 0")?;
                self.reaped = true;
                let root = format_wait_status(status);
                let post_reap_group = probe_pgrp_after_reap(self.pinned.pgid);
                (pgrp, children, root, true, post_reap_group)
            } else {
                // Deadline expired without confirmed zombie: fail closed.
                let _ = self.safe_kill_verified();
                if let Ok(Some(status)) = wait_for_pid(self.pinned.pid, WNOHANG) {
                    self.reaped = true;
                    let root = format_wait_status(status);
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
            fork_observed: self.fork_observed,
            initial_exec_observed: self.initial_exec_observed,
            post_launch_exec_observed: self.post_launch_exec_observed,
            kqueue_error: self.kqueue_error.clone(),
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

pub(super) fn verify_identity_match(
    pinned: &PinnedIdentity,
    current: &PinnedIdentity,
) -> Result<bool> {
    if pinned.start == (0, 0) || current.start == (0, 0) {
        return Ok(false);
    }
    Ok(pinned.pid == current.pid
        && pinned.ppid == current.ppid
        && pinned.pgid == current.pgid
        && pinned.uid == current.uid
        && pinned.start == current.start)
}

fn probe_pgrp_after_reap(pgid: i32) -> decision::GroupState {
    if pgid <= 1 {
        return decision::GroupState::Unknown;
    }
    let rc = unsafe { kill(-pgid, 0) };
    if rc == 0 {
        decision::GroupState::KnownResidual
    } else {
        let err = io::Error::last_os_error();
        if err.raw_os_error() == Some(ESRCH) {
            decision::GroupState::EmptyObserved
        } else {
            decision::GroupState::Unknown
        }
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
